import { api } from "#shared";
import { notFrozenSql } from "../access/freeze.ts";
import { syncMembers, type MembersEnv } from "../access/members.ts";
import type { AppConfig } from "../config.ts";
import { insertAudit } from "../audit.ts";
import { log } from "../http.ts";
import { processDue } from "../ledger/daily.ts";
import { parseCheckCursor, recordVerification, verifyCompany, writeCheckpoint } from "../ledger/checks.ts";
import { orgLocalDate } from "../read/org.ts";
import { reportUsage, type MetricsEnv, type UsageReportOutcome } from "../usage-metrics.ts";
import { alertRingProblem, resealValues } from "../sealed-values.ts";
import { alertUnreadableTaxIds, clearExpiredTaxIds, resealTaxIds } from "../tax/housekeeping.ts";
import type { EsignEnv } from "../esign/connection.ts";
import { esignTick } from "../esign/tick.ts";
import { adminNotices } from "../notifications/admins.ts";
import { deliveryDigest } from "../notifications/digest.ts";
import { sweepOutbox } from "../notifications/outbox.ts";
import type { MailEnv } from "../notifications/relay.ts";
import { mailOrganization } from "../notifications/templates.ts";
import { claimDay, errorCode, finishDay, recordJobRun, type DayJob } from "./cursors.ts";

// The platform's tick (`POST /api/scheduled`, every five minutes): a bounded slice of each job, in order, stopping
// once 20 seconds have gone. A job cut off resumes where it stopped on the next tick: its companies' cursors only move
// when their day is done, and every system command has an idempotency key, so nothing is done twice.

/** How long a tick may work. */
export const TICK_BUDGET_MS = 20_000;
/** Companies whose due work one tick runs. */
export const DUE_WORK_COMPANIES_PER_TICK = 3;
/** Companies whose daily checks one tick runs. */
export const DAILY_CHECK_COMPANIES_PER_TICK = 3;
/** Automatic expiries one company's due work runs per tick; the rest wait for the next tick. */
export const TICK_AUTOMATIC_EXPIRY_LIMIT = 10;
/** Due work waits until 00:15 company-local time, after the day's dates have turned. */
const DUE_WORK_START_MINUTES = 15;
/** Staging rows housekeeping deletes per tick. */
const STAGING_ROWS_PER_TICK = 500;
/** Ended messages whose params housekeeping blanks per tick, a year after they ended. */
const BLANKED_PER_TICK = 500;
/** Download and export windows housekeeping deletes per tick, two days after their last count. */
const RATE_WINDOWS_PER_TICK = 5_000;
/** Esign's send attempts housekeeping deletes per tick, two days after they were kept. */
const SEND_ATTEMPTS_PER_TICK = 500;
/** One-time file links housekeeping deletes per tick, a day after they expired. */
const FILE_TRANSFERS_PER_TICK = 500;
/** Companies whose delivery digest one tick writes. */
const DIGEST_COMPANIES_PER_TICK = 3;
const ONE_DAY_MS = 86_400_000;
const ONE_YEAR_MS = 365 * ONE_DAY_MS;

/** Whether the tick still has time: a wall clock, injectable for tests. */
export interface TickBudget { left(): boolean }
export function wallClockBudget(ms = TICK_BUDGET_MS): TickBudget {
  const end = Date.now() + ms;
  return { left: () => Date.now() < end };
}

export interface TickContext {
  db: D1Database;
  env: MetricsEnv & MailEnv & MembersEnv & EsignEnv;
  config: AppConfig | null;
  /** The clock: the time each step starts and finishes. */
  now: () => number;
  budget: TickBudget;
}

export interface TickResult {
  jobs: Partial<Record<api.SystemJob, { status: api.JobStatus; companies?: number }>>;
  metrics: UsageReportOutcome | null;
}

/** Minutes past midnight in the company's time zone (UTC when the zone can't be read). */
function localMinutes(timezone: string, now: number): number {
  const read = (timeZone: string) => {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
    return Number(parts.find((part) => part.type === "hour")?.value) * 60 + Number(parts.find((part) => part.type === "minute")?.value);
  };
  try {
    return read(timezone);
  } catch {
    return read("UTC");
  }
}

interface CompanyRow { id: string; timezone: string }

/**
 * Runs `work` for each company whose day is behind, at most `limit` a tick, claiming each first so two ticks never run
 * the same company. Returns how many ran, and whether the budget ran out first.
 */
async function eachCompanyDay<C extends CompanyRow>(
  ctx: TickContext,
  job: DayJob,
  companies: readonly C[],
  limit: number,
  ready: (company: C, now: number) => boolean,
  work: (company: C, localDate: string, cursor: string | null) => Promise<{ done: boolean; status: api.JobStatus; error: string | null; cursor?: string | null }>,
): Promise<{ ran: number; cutOff: boolean; failed: boolean }> {
  let ran = 0;
  let failed = false;
  for (const company of companies) {
    if (ran >= limit) break;
    if (!ctx.budget.left()) return { ran, cutOff: true, failed };
    const now = ctx.now();
    if (!ready(company, now)) continue;
    const localDate = orgLocalDate(company.timezone, now);
    const claimed = await claimDay(ctx.db, job, company.id, localDate, now);
    if (!claimed) continue;
    ran += 1;
    let outcome: Awaited<ReturnType<typeof work>>;
    try {
      outcome = await work(company, localDate, claimed.cursor);
    } catch (error) {
      log("tick_job_failed", { job, orgId: company.id, code: errorCode(error) });
      outcome = { done: false, status: "error", error: errorCode(error) };
    }
    if (outcome.status === "error") failed = true;
    await finishDay(ctx.db, job, company.id, localDate, ctx.now(), outcome);
  }
  return { ran, cutOff: false, failed };
}

/**
 * The outbox: the oldest due messages while the tick has time, then, after 00:15 company time, each company's daily
 * digest of messages that failed for good. A frozen company's messages wait; its digest is written, and waits too.
 * What a tick queues goes out on the next one, so a tick never waits on the relay beyond its sweep.
 */
async function outbox(ctx: TickContext) {
  const mail = { db: ctx.db, env: ctx.env, now: ctx.now };
  const sweep = await sweepOutbox(mail, () => ctx.budget.left());
  if (sweep.cutOff) return { ran: 0, cutOff: true, failed: false };
  const { results } = await ctx.db.prepare(
    `SELECT o.id, o.timezone, o.display_name FROM orgs o
     LEFT JOIN job_cursors c ON c.job = 'delivery-digest' AND c.org_id = o.id
     WHERE o.status = 'active'
     ORDER BY COALESCE(c.last_finished_at, 0), o.id`,
  ).all<CompanyRow & { display_name: string }>();
  const digests = await eachCompanyDay(ctx, "delivery-digest", results, DIGEST_COMPANIES_PER_TICK,
    (company, now) => localMinutes(company.timezone, now) >= DUE_WORK_START_MINUTES,
    async (company, localDate) => {
      const digest = await deliveryDigest(ctx.db, { id: company.id, displayName: company.display_name }, localDate, ctx.now());
      if (digest.statements.length > 0) await ctx.db.batch(digest.statements);
      return { done: true, status: "ok", error: null };
    });
  return { ran: 0, cutOff: digests.cutOff, failed: digests.failed };
}

/** Due work: scheduled terminations, then expiries, for companies that turned it on and aren't frozen. */
async function dueWork(ctx: TickContext) {
  const { results } = await ctx.db.prepare(
    `SELECT o.id, o.timezone FROM orgs o
     LEFT JOIN job_cursors c ON c.job = 'due-work' AND c.org_id = o.id
     WHERE o.status = 'active' AND json_extract(o.settings, '$.dueWork.onTick') = 1 AND ${notFrozenSql("o", String(Math.trunc(ctx.now())))}
     ORDER BY COALESCE(c.last_finished_at, 0), o.id`,
  ).all<CompanyRow>();
  return eachCompanyDay(ctx, "due-work", results, DUE_WORK_COMPANIES_PER_TICK,
    (company, now) => localMinutes(company.timezone, now) >= DUE_WORK_START_MINUTES,
    async (company) => {
      const result = await processDue(ctx.db, ctx.config, company.id, company.timezone, ctx.now(), { automaticExpiryLimit: TICK_AUTOMATIC_EXPIRY_LIMIT });
      return {
        // Expiries left over run on the next tick; failures wait for tomorrow, as on the dashboard.
        done: result.remainingExpirations === 0,
        status: result.failures > 0 ? "error" : "ok",
        error: result.failures > 0 ? `${result.failures} failed` : null,
      };
    });
}

/**
 * Member events (lib/access/members.ts): the platform's changes to who has access, with an audit row each, for every
 * active or archived company, frozen ones included. Keeps the admins seen current, and runs the approved-staff check.
 */
async function memberEvents(ctx: TickContext) {
  const outcome = await syncMembers({ db: ctx.db, env: ctx.env, now: ctx.now, left: () => ctx.budget.left() });
  return { ran: 0, cutOff: outcome.cutOff, failed: outcome.failed };
}

/**
 * The daily checks: a checkpoint and a verification for every active company, frozen ones included. A
 * failed verification is a system alert in the audit log and a Needs attention item until a later one passes.
 */
async function dailyChecks(ctx: TickContext) {
  const { results } = await ctx.db.prepare(
    `SELECT o.id, o.timezone, o.display_name FROM orgs o
     LEFT JOIN job_cursors c ON c.job = 'daily-checks' AND c.org_id = o.id
     WHERE o.status = 'active'
     ORDER BY COALESCE(c.last_finished_at, 0), o.id`,
  ).all<CompanyRow & { display_name: string }>();
  return eachCompanyDay(ctx, "daily-checks", results, DAILY_CHECK_COMPANIES_PER_TICK, () => true, async (company, localDate, cursor) => {
    const now = ctx.now();
    await writeCheckpoint(ctx.db, company.id, localDate, now);
    const verification = await verifyCompany(ctx.db, company.id, now, parseCheckCursor(cursor));
    const failed = verification.report.checks.filter((check) => !check.ok).map((check) => check.name);
    // A failure is a system alert to the app admins seen, once a company-local day.
    const alert = failed.length > 0
      ? await adminNotices(ctx.db, now, company.id, "ops.system_alert", {
        organization: mailOrganization(company.display_name), kind: "ledger_verification_failed", date: localDate,
      }, `system-alert:ledger_verification_failed:${localDate}`, { type: "org", id: company.id })
      : { ids: [], statements: [] };
    await ctx.db.batch([
      recordVerification(ctx.db, "daily", verification, now),
      ...(failed.length > 0 ? [insertAudit(ctx.db, {
        occurredAt: now, orgId: company.id, actorKind: "system", action: "ledger.verification_failed", targetType: "org",
        targetId: company.id, result: "error",
        details: { summary: "The daily ledger check found a problem", ledgerSeq: verification.report.ledgerSeq, failed },
      })] : []),
      ...alert.statements,
    ]);
    if (failed.length > 0) log("ledger_verification_failed", { orgId: company.id, failed });
    return { done: true, status: failed.length > 0 ? "error" : "ok", error: failed.length > 0 ? failed.join(",") : null, cursor: JSON.stringify(verification.next) };
  });
}

/**
 * Housekeeping: staging rows of uploads that never finished, a day after they were written; the params of messages
 * that ended a year ago (a moved company's own history keeps them); the outbox's lapsed pauses; Esign send attempts
 * never recorded, after two days; and the sealed values:
 * a missing or malformed key ring alerts the companies that keep one, and values under an older key are re-sealed.
 */
/** Companies being restored from an archive, or restored and not yet released: housekeeping leaves their rows as the archive has them. */
const RESTORING_SQL = "SELECT id FROM orgs WHERE status = 'importing' UNION SELECT org_id FROM archive_imports WHERE status = 'arrived'";

async function housekeeping(ctx: TickContext) {
  const now = ctx.now();
  await ctx.db.batch([
    ctx.db.prepare(
      `DELETE FROM document_upload_chunks WHERE rowid IN (
         SELECT rowid FROM document_upload_chunks WHERE created_at < ? ORDER BY created_at, rowid LIMIT ?
       )`,
    ).bind(now - ONE_DAY_MS, STAGING_ROWS_PER_TICK),
    ctx.db.prepare(
      `UPDATE notifications SET params = '{}' WHERE id IN (
         SELECT id FROM notifications WHERE status IN ('sent', 'cancelled') AND imported_at IS NULL AND params <> '{}'
           AND updated_at < ? AND org_id NOT IN (${RESTORING_SQL}) ORDER BY updated_at, id LIMIT ?
       )`,
    ).bind(now - ONE_YEAR_MS, BLANKED_PER_TICK),
    ctx.db.prepare("DELETE FROM job_cursors WHERE job = 'outbox-pause' AND lease_until < ?").bind(now - ONE_DAY_MS),
    // A send to Esign that never got recorded: after two days, a retry of it asks Esign afresh.
    ctx.db.prepare(
      `DELETE FROM esign_send_attempts WHERE rowid IN (
         SELECT rowid FROM esign_send_attempts WHERE created_at < ? AND org_id NOT IN (${RESTORING_SQL}) ORDER BY created_at, rowid LIMIT ?
       )`,
    ).bind(now - 2 * ONE_DAY_MS, SEND_ATTEMPTS_PER_TICK),
    // A one-time file link lasts 15 minutes; a day on, only the audit log remembers it.
    ctx.db.prepare(
      `DELETE FROM file_transfers WHERE rowid IN (
         SELECT rowid FROM file_transfers WHERE expires_at < ? ORDER BY expires_at, rowid LIMIT ?
       )`,
    ).bind(now - ONE_DAY_MS, FILE_TRANSFERS_PER_TICK),
    // Download and export windows last an hour at most; two days on, nothing reads them.
    ctx.db.prepare(
      `DELETE FROM rate_counters WHERE rowid IN (
         SELECT rowid FROM rate_counters WHERE updated_at < ? ORDER BY updated_at LIMIT ?
       )`,
    ).bind(now - 2 * ONE_DAY_MS, RATE_WINDOWS_PER_TICK),
  ]);
  await alertRingProblem(ctx.db, ctx.env.CAPTABLE_SEAL_KEY, now);
  await resealValues(ctx.db, ctx.env.CAPTABLE_SEAL_KEY);
  // Holders' tax ids: deleted four years after their last tax year, re-sealed under the current key, and a company
  // whose tax ids don't open told once a day.
  await clearExpiredTaxIds(ctx.db, now);
  await resealTaxIds(ctx.db, ctx.env.CAPTABLE_SEAL_KEY);
  await alertUnreadableTaxIds(ctx.db, ctx.env.CAPTABLE_SEAL_KEY, now);
  return { ran: 0, cutOff: false, failed: false };
}

/** Runs one tick: each job in order while the budget lasts, recording each job's run. */
export async function runTick(ctx: TickContext): Promise<TickResult> {
  const result: TickResult = { jobs: {}, metrics: null };
  const jobs: [api.SystemJob, () => Promise<{ ran: number; cutOff: boolean; failed: boolean }>][] = [
    ["outbox", () => outbox(ctx)],
    ["esign", async () => {
      const outcome = await esignTick({ db: ctx.db, env: ctx.env, config: ctx.config, now: ctx.now, left: () => ctx.budget.left() });
      return { ...outcome, ran: 0 };
    }],
    ["due-work", () => dueWork(ctx)],
    ["member-events", () => memberEvents(ctx)],
    ["daily-checks", () => dailyChecks(ctx)],
    ["housekeeping", () => housekeeping(ctx)],
    ["usage-report", async () => {
      result.metrics = await reportUsage(ctx.db, ctx.env, ctx.now());
      return { ran: 0, cutOff: false, failed: result.metrics === "failed" };
    }],
  ];
  for (const [job, run] of jobs) {
    // The usage report runs even when time is short: it is one claim and a request, once an hour.
    if (job !== "usage-report" && !ctx.budget.left()) {
      result.jobs[job] = { status: "cut_off" };
      continue;
    }
    const startedAt = ctx.now();
    let status: api.JobStatus;
    let companies: number | undefined;
    try {
      const outcome = await run();
      status = outcome.cutOff ? "cut_off" : outcome.failed ? "error" : "ok";
      companies = outcome.ran;
    } catch (error) {
      log("tick_job_failed", { job, code: errorCode(error) });
      status = "error";
    }
    result.jobs[job] = companies === undefined || job === "outbox" || job === "esign" || job === "member-events" || job === "housekeeping" || job === "usage-report" ? { status } : { status, companies };
    await recordJobRun(ctx.db, job, startedAt, ctx.now(), status).catch((error: unknown) => log("tick_record_failed", { job, code: errorCode(error) }));
  }
  return result;
}
