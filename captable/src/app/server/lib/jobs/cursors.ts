import type { api } from "#shared";

// `job_cursors`: where each scheduled job stands. A company's row holds the company-local date its daily work last
// completed and a lease; the row with org_id '' holds the job's latest run across the app, for the System page.

/** How long a claim holds a company's daily work: longer than a tick may run, shorter than the gap between ticks. */
export const LEASE_MS = 120_000;
const APP = "";

export interface CompanyCursor {
  lastLocalDate: string | null;
  cursor: string | null;
}

/** The jobs that keep a day per company: the system jobs, and the outbox's daily failure digest. */
export type DayJob = api.SystemJob | "delivery-digest";

/**
 * Claims a company's work for `localDate`: only when its date is behind and no other tick holds a live lease. Returns
 * the row as it was, or null when another tick has it or the day is done.
 */
export async function claimDay(db: D1Database, job: DayJob, orgId: string, localDate: string, now: number): Promise<CompanyCursor | null> {
  const row = await db.prepare(
    `INSERT INTO job_cursors (job, org_id, lease_until, last_started_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)
     ON CONFLICT (job, org_id) DO UPDATE SET lease_until = excluded.lease_until, last_started_at = excluded.last_started_at,
       updated_at = excluded.updated_at
     WHERE (job_cursors.lease_until IS NULL OR job_cursors.lease_until <= ?4)
       AND (job_cursors.last_local_date IS NULL OR job_cursors.last_local_date < ?5)
     RETURNING last_local_date, cursor`,
  ).bind(job, orgId, now + LEASE_MS, now, localDate).first<{ last_local_date: string | null; cursor: string | null }>();
  return row ? { lastLocalDate: row.last_local_date, cursor: row.cursor } : null;
}

export interface DayOutcome {
  /** The day's work is done: the date moves on. Otherwise the next tick takes it up again. */
  done: boolean;
  status: api.JobStatus;
  error: string | null;
  cursor?: string | null;
}

/** Ends a claim: records the outcome, moves the date when the day is done, and releases the lease. */
export async function finishDay(db: D1Database, job: DayJob, orgId: string, localDate: string, now: number, outcome: DayOutcome): Promise<void> {
  await db.prepare(
    `UPDATE job_cursors SET
       last_local_date = CASE WHEN ?3 THEN ?4 ELSE last_local_date END,
       cursor = CASE WHEN ?5 THEN ?6 ELSE cursor END,
       lease_until = NULL, last_finished_at = ?7, last_status = ?8, last_error = ?9, updated_at = ?7
     WHERE job = ?1 AND org_id = ?2`,
  ).bind(job, orgId, outcome.done ? 1 : 0, localDate, outcome.cursor !== undefined ? 1 : 0, outcome.cursor ?? null, now, outcome.status, outcome.error).run();
}

/** Records a job's run across the app (no error text: it may be about any company). */
export async function recordJobRun(db: D1Database, job: api.SystemJob, startedAt: number, finishedAt: number, status: api.JobStatus): Promise<void> {
  await db.prepare(
    `INSERT INTO job_cursors (job, org_id, last_started_at, last_finished_at, last_status, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?4)
     ON CONFLICT (job, org_id) DO UPDATE SET last_started_at = excluded.last_started_at,
       last_finished_at = excluded.last_finished_at, last_status = excluded.last_status, updated_at = excluded.updated_at`,
  ).bind(job, APP, startedAt, finishedAt, status).run();
}

/** An error's code for the cursor: an ApiError's code, else its class. Never its message. */
export function errorCode(error: unknown): string {
  if (error && typeof error === "object" && "code" in error && typeof error.code === "string") return error.code;
  return error instanceof Error ? error.name || "Error" : "unknown";
}
