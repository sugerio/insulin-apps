import { api } from "#shared";
import { notFrozenSql } from "../access/freeze.ts";
import { log } from "../http.ts";
import { orgSettings } from "../read/org.ts";
import { appLink, relayConfig, sendThroughRelay, type MailEnv } from "./relay.ts";
import { renderNotification } from "./templates.ts";

// Delivery. Only the winner of a conditional claim calls the relay, under a 60-second lease; the outcome is written
// only while that lease still holds, so a worker whose lease ran out can't overwrite the next one's result. Each call
// to the relay has a `notification_attempts` row, which is also what Cap Table counts its sends by: at most 10 a
// minute for an organization, and fewer a day than the relay allows (500 for an organization, 5,000 for the app), so
// the relay's own limits are never what stops Cap Table's mail.

/** Tries a message gets before it is `failed` for good. */
export const MAX_ATTEMPTS = 5;
export const LEASE_MS = 60_000;
/** Backoff after a transient failure: 10, 20, 40 and 80 minutes. */
const BASE_RETRY_MS = 10 * 60_000;
export const ORG_SENDS_PER_MINUTE = 10;
/** Below the relay's 500 a day for each organization and app. */
export const COMPANY_SENDS_PER_DAY = 490;
/** Below the relay's 5,000 a day for each app. */
export const APP_SENDS_PER_DAY = 4_900;
/** A 429 with a Retry-After this long, while Cap Table is under its own counts, is the relay's per-recipient cap. */
const RECIPIENT_WAIT_MS = 10 * 60_000;
const DAY_MS = 86_400_000;
/** Messages one tick sends at most. */
export const SWEEP_LIMIT = 50;

export interface OutboxContext {
  db: D1Database;
  env: MailEnv;
  now: () => number;
}

export type DeliveryResult = "sent" | "failed" | "deferred" | "skipped";

interface ClaimedRow {
  id: string;
  org_id: string;
  type: string;
  to_email: string;
  params: string;
  attempts: number;
  lease_token: string;
}

/** Sends counted against the limits: every attempt that reached the relay, or still might. A 429 isn't a send. */
const COUNTED = "(a.outcome IS NULL OR a.outcome <> 'deferred')";

/** A company being restored from an archive: its rows stay as the archive has them until it arrives. */
const NOT_IMPORTING = "org_id NOT IN (SELECT id FROM orgs WHERE status = 'importing')";

/** The conditions under which a company's mail may go now: active, not frozen, not paused, under the counts. */
function mayGoSql(now: string): string {
  return `EXISTS (SELECT 1 FROM orgs o WHERE o.id = notifications.org_id AND o.status = 'active' AND ${notFrozenSql("o", now)}
      AND (notifications.type NOT IN (${api.HOLDER_NOTIFICATION_TYPES.map((type) => `'${type}'`).join(", ")})
        OR COALESCE(json_extract(o.settings, '$.notifications.hold'), 1) = 0))
    AND NOT EXISTS (SELECT 1 FROM job_cursors p WHERE p.job = 'outbox-pause' AND p.org_id = notifications.org_id AND p.lease_until > ${now})
    AND (SELECT COUNT(*) FROM notification_attempts a WHERE a.org_id = notifications.org_id AND a.started_at > ${now} - 60000 AND ${COUNTED}) < ${ORG_SENDS_PER_MINUTE}
    AND (SELECT COUNT(*) FROM notification_attempts a WHERE a.org_id = notifications.org_id AND a.started_at > ${now} - ${DAY_MS} AND ${COUNTED}) < ${COMPANY_SENDS_PER_DAY}
    AND (SELECT COUNT(*) FROM notification_attempts a WHERE a.started_at > ${now} - ${DAY_MS} AND ${COUNTED}) < ${APP_SENDS_PER_DAY}`;
}

/** A row the outbox may send now, by its own state. */
function dueSql(now: string): string {
  return `(
    (notifications.status = 'queued' AND COALESCE(notifications.next_attempt_at, 0) <= ${now})
    OR (notifications.status = 'failed' AND notifications.next_attempt_at IS NOT NULL AND notifications.next_attempt_at <= ${now})
    OR (notifications.status = 'sending' AND notifications.lease_until < ${now})
  ) AND notifications.attempts < ${MAX_ATTEMPTS}`;
}

async function claim(db: D1Database, id: string, now: number): Promise<ClaimedRow | null> {
  const lease = crypto.randomUUID();
  const [, claimed] = await db.batch<ClaimedRow>([
    // A lease that ran out leaves its attempt open: whether the relay sent it is unknown.
    db.prepare(
      `UPDATE notification_attempts SET finished_at = ?2, outcome = 'unknown', error = 'transient:expired_lease'
       WHERE notification_id = ?1 AND finished_at IS NULL
         AND EXISTS (SELECT 1 FROM notifications n WHERE n.id = ?1 AND n.status = 'sending' AND n.lease_until < ?2)`,
    ).bind(id, now),
    db.prepare(
      `UPDATE notifications SET status = 'sending', lease_token = ?3, lease_until = ?2 + ${LEASE_MS}, attempts = attempts + 1,
         updated_at = ?2
       WHERE id = ?1 AND ${dueSql("?2")} AND ${mayGoSql("?2")}
       RETURNING id, org_id, type, to_email, params, attempts, lease_token`,
    ).bind(id, now, lease),
    db.prepare(
      `INSERT INTO notification_attempts (notification_id, org_id, attempt_no, lease_token, started_at)
       SELECT n.id, n.org_id, (SELECT COUNT(*) + 1 FROM notification_attempts a WHERE a.notification_id = n.id), n.lease_token, ?2
       FROM notifications n WHERE n.id = ?1 AND n.lease_token = ?3`,
    ).bind(id, now, lease),
  ]);
  return claimed?.results[0] ?? null;
}

/** The open attempt of this lease, while the row still holds it. */
const LEASE_HOLDER = `notification_id = ?1 AND lease_token = ?2 AND finished_at IS NULL
  AND EXISTS (SELECT 1 FROM notifications n WHERE n.id = ?1 AND n.lease_token = ?2)`;

async function finish(db: D1Database, row: ClaimedRow, now: number, outcome: "sent" | "failed" | "unknown", error: string | null, retryAt: number | null) {
  await db.batch([
    db.prepare(`UPDATE notification_attempts SET finished_at = ?3, outcome = ?4, error = ?5 WHERE ${LEASE_HOLDER}`)
      .bind(row.id, row.lease_token, now, outcome, error),
    outcome === "sent"
      ? db.prepare(
        `UPDATE notifications SET status = 'sent', sent_at = ?3, lease_token = NULL, lease_until = NULL, last_error = NULL,
           next_attempt_at = NULL, updated_at = ?3
         WHERE id = ?1 AND lease_token = ?2`,
      ).bind(row.id, row.lease_token, now)
      : db.prepare(
        `UPDATE notifications SET status = 'failed', lease_token = NULL, lease_until = NULL, last_error = ?4,
           next_attempt_at = ?5, updated_at = ?3
         WHERE id = ?1 AND lease_token = ?2`,
      ).bind(row.id, row.lease_token, now, error, retryAt),
  ]);
}

/**
 * A 429: the message goes back to the queue without using up an attempt. A long Retry-After, while Cap Table is under
 * its own counts, is the relay's cap for that recipient (ten an hour, all apps together), so only that recipient's
 * messages wait; a short one pauses the company's mail for that long.
 */
async function defer(db: D1Database, row: ClaimedRow, now: number, retryAfterMs: number) {
  const until = now + retryAfterMs;
  const recipient = retryAfterMs >= RECIPIENT_WAIT_MS;
  await db.batch([
    db.prepare(`UPDATE notification_attempts SET finished_at = ?3, outcome = 'deferred', error = 'transient:rate_limited' WHERE ${LEASE_HOLDER}`)
      .bind(row.id, row.lease_token, now),
    db.prepare(
      `UPDATE notifications SET status = 'queued', attempts = attempts - 1, lease_token = NULL, lease_until = NULL,
         next_attempt_at = ?4, updated_at = ?3
       WHERE id = ?1 AND lease_token = ?2`,
    ).bind(row.id, row.lease_token, now, until),
    recipient
      ? db.prepare(
        `UPDATE notifications SET next_attempt_at = ?2, updated_at = ?3
         WHERE to_email = ?1 AND status = 'queued' AND COALESCE(next_attempt_at, 0) < ?2 AND ${NOT_IMPORTING}`,
      ).bind(row.to_email, until, now)
      : db.prepare(
        `INSERT INTO job_cursors (job, org_id, lease_until, updated_at) VALUES ('outbox-pause', ?1, ?2, ?3)
         ON CONFLICT (job, org_id) DO UPDATE SET lease_until = MAX(COALESCE(job_cursors.lease_until, 0), excluded.lease_until),
           updated_at = excluded.updated_at`,
      ).bind(row.org_id, until, now),
  ]);
}

/** Claims and sends one message. Never throws. */
export async function deliverNotification(ctx: OutboxContext, id: string): Promise<DeliveryResult> {
  if (!relayConfig(ctx.env)) return "skipped";
  const now = ctx.now();
  let row: ClaimedRow | null;
  try {
    row = await claim(ctx.db, id, now);
  } catch (error) {
    log("notification_claim_failed", { notificationId: id, errorClass: (error as Error)?.name ?? "Error" });
    return "skipped";
  }
  if (!row) return "skipped";
  try {
    const org = await ctx.db.prepare("SELECT console_organization_id, settings FROM orgs WHERE id = ?")
      .bind(row.org_id).first<{ console_organization_id: string | null; settings: string }>();
    if (!org?.console_organization_id) {
      await finish(ctx.db, row, ctx.now(), "failed", "permanent:no_organization", null);
      return "failed";
    }
    let message;
    try {
      message = renderNotification(row.type, row.params, {
        link: (path) => appLink(ctx.env, path),
        contact: orgSettings(org.settings).companyContact,
      });
    } catch {
      await finish(ctx.db, row, ctx.now(), "failed", "permanent:template", null);
      return "failed";
    }
    const outcome = await sendThroughRelay(ctx.env, org.console_organization_id, { to: row.to_email, ...message });
    const finished = ctx.now();
    if (outcome.kind === "sent") {
      await finish(ctx.db, row, finished, "sent", null, null);
      return "sent";
    }
    if (outcome.kind === "rate_limited") {
      await defer(ctx.db, row, finished, outcome.retryAfterMs);
      return "deferred";
    }
    if (outcome.kind === "unknown") {
      await finish(ctx.db, row, finished, "unknown", outcome.label, null);
      log("notification_unknown", { notificationId: id, type: row.type, errorClass: outcome.label });
      return "failed";
    }
    const retryAt = outcome.permanent || row.attempts >= MAX_ATTEMPTS ? null : finished + BASE_RETRY_MS * 2 ** (row.attempts - 1);
    await finish(ctx.db, row, finished, "failed", outcome.label, retryAt);
    log("notification_failed", { notificationId: id, type: row.type, errorClass: outcome.label });
    return "failed";
  } catch (error) {
    log("notification_outcome_write_failed", { notificationId: id, errorClass: (error as Error)?.name ?? "Error" });
    return "failed";
  }
}

/** Leases that ran out on a row with no tries left: the row is `failed` for good, its attempt unknown. */
async function finalizeSpentLeases(db: D1Database, now: number): Promise<void> {
  await db.batch([
    db.prepare(
      `UPDATE notification_attempts SET finished_at = ?1, outcome = 'unknown', error = 'transient:expired_lease'
       WHERE finished_at IS NULL AND notification_id IN (
         SELECT id FROM notifications WHERE status = 'sending' AND lease_until < ?1 AND attempts >= ${MAX_ATTEMPTS} AND ${NOT_IMPORTING})`,
    ).bind(now),
    db.prepare(
      `UPDATE notifications SET status = 'failed', lease_token = NULL, lease_until = NULL, last_error = 'transient:expired_lease',
         next_attempt_at = NULL, updated_at = ?1
       WHERE status = 'sending' AND lease_until < ?1 AND attempts >= ${MAX_ATTEMPTS} AND ${NOT_IMPORTING}`,
    ).bind(now),
  ]);
}

/** The tick's outbox job: the oldest due messages first, while the tick has time. */
export async function sweepOutbox(ctx: OutboxContext, timeLeft: () => boolean): Promise<{ sent: number; failed: number; cutOff: boolean }> {
  const counts = { sent: 0, failed: 0, cutOff: false };
  if (!relayConfig(ctx.env)) return counts;
  const now = ctx.now();
  await finalizeSpentLeases(ctx.db, now);
  const { results } = await ctx.db.prepare(
    `SELECT id FROM notifications WHERE ${dueSql("?1")} AND ${mayGoSql("?1")}
     ORDER BY COALESCE(next_attempt_at, created_at), created_at, id LIMIT ${SWEEP_LIMIT}`,
  ).bind(now).all<{ id: string }>();
  for (const { id } of results) {
    if (!timeLeft()) {
      counts.cutOff = true;
      break;
    }
    const result = await deliverNotification(ctx, id);
    if (result === "sent") counts.sent += 1;
    if (result === "failed") counts.failed += 1;
  }
  return counts;
}

/**
 * Sends messages a change just queued, after its response: with the request's waitUntil when the runtime gives one,
 * else before answering (the local preview and tests).
 */
export async function deliverSoon(ctx: OutboxContext, ids: readonly string[], waitUntil?: (work: Promise<unknown>) => void): Promise<void> {
  if (ids.length === 0 || !relayConfig(ctx.env)) return;
  const work = (async () => {
    for (const id of ids) await deliverNotification(ctx, id);
  })().catch((error: unknown) => log("notification_delivery_failed", { errorClass: (error as Error)?.name ?? "Error" }));
  if (waitUntil) waitUntil(work);
  else await work;
}
