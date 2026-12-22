import { sha256Hex } from "./crypto.ts";
import { ApiError } from "./http.ts";

// Download and export limits, per person, kept in D1 (`rate_counters`): 60 document downloads a minute, and 10 exports
// a minute and 100 an hour. A View-only person's download counts as an export too. The counters and their checks run
// in the batch that writes the delivery's audit row, before the first byte, so two requests can't both slip under a
// limit and nothing is delivered when D1 is unavailable. Windows are the clock's minute and hour; housekeeping deletes
// those over two days old. The archive export doesn't count.

export const DOWNLOAD_LIMIT = { minute: 60 } as const;
export const EXPORT_LIMITS = { minute: 10, hour: 100 } as const;

type Scope = "download" | "export";
type Window = "minute" | "hour";

const WINDOW_MS: Record<Window, number> = { minute: 60_000, hour: 3_600_000 };

function bucket(window: Window, now: number): string {
  return `${window === "minute" ? "m" : "h"}:${Math.floor(now / WINDOW_MS[window])}`;
}

/** What a request counts against: downloads, and exports when it is one (or a View-only download). */
function limitsFor(scopes: { download?: boolean; export?: boolean }): { scope: Scope; window: Window; limit: number }[] {
  return [
    ...(scopes.download ? [{ scope: "download" as const, window: "minute" as const, limit: DOWNLOAD_LIMIT.minute }] : []),
    ...(scopes.export
      ? [{ scope: "export" as const, window: "minute" as const, limit: EXPORT_LIMITS.minute }, { scope: "export" as const, window: "hour" as const, limit: EXPORT_LIMITS.hour }]
      : []),
  ];
}

/**
 * One more request in each of its windows, then a check that each window is still within its limit. Over a limit,
 * the batch fails with "batch assertion failed" and nothing in it is written, the audit row included.
 */
export async function limitStatements(
  db: D1Database, userId: string, now: number, scopes: { download?: boolean; export?: boolean },
): Promise<D1PreparedStatement[]> {
  const keyHash = await sha256Hex(userId);
  const limits = limitsFor(scopes);
  return [
    ...limits.map(({ scope, window }) => db.prepare(
      `INSERT INTO rate_counters (scope, key_hash, bucket, count, updated_at) VALUES (?, ?, ?, 1, ?)
       ON CONFLICT (scope, key_hash, bucket) DO UPDATE SET count = count + 1, updated_at = excluded.updated_at`,
    ).bind(scope, keyHash, bucket(window, now), now)),
    ...limits.map(({ scope, window, limit }) => db.prepare(
      `INSERT INTO batch_assertions (ok)
       SELECT (SELECT count FROM rate_counters WHERE scope = ? AND key_hash = ? AND bucket = ?) <= ?`,
    ).bind(scope, keyHash, bucket(window, now), limit)),
  ];
}

/** The full window that refused the request (the longest wait when several are full), or null when none is. */
export async function fullWindow(
  db: D1Database, userId: string, now: number, scopes: { download?: boolean; export?: boolean },
): Promise<{ scope: Scope; seconds: number } | null> {
  const keyHash = await sha256Hex(userId);
  let full: { scope: Scope; seconds: number } | null = null;
  for (const { scope, window, limit } of limitsFor(scopes)) {
    const count = await db.prepare("SELECT count FROM rate_counters WHERE scope = ? AND key_hash = ? AND bucket = ?")
      .bind(scope, keyHash, bucket(window, now)).first<number>("count");
    if ((count ?? 0) < limit) continue;
    const seconds = Math.ceil(((Math.floor(now / WINDOW_MS[window]) + 1) * WINDOW_MS[window] - now) / 1000);
    if (!full || seconds > full.seconds) full = { scope, seconds };
  }
  return full;
}

/** 429 `rate_limited`, with the seconds to wait in `Retry-After`. */
export function rateLimited(full: { scope: Scope; seconds: number }): Response {
  const message = full.scope === "export"
    ? "Too many exports: each person has 10 a minute and 100 an hour. Try again once the window resets"
    : "Too many downloads: each person has 60 a minute. Try again in a minute";
  return new ApiError("rate_limited", message).toResponse({ "Retry-After": String(Math.max(1, full.seconds)) });
}

/**
 * Runs the batch with the request's counters and checks in front. Over a limit, answers the 429 instead (and writes
 * nothing); any other failure is thrown as it is.
 */
export async function runLimited(
  db: D1Database, userId: string, now: number, scopes: { download?: boolean; export?: boolean }, statements: D1PreparedStatement[],
): Promise<Response | null> {
  try {
    await db.batch([...await limitStatements(db, userId, now, scopes), ...statements]);
    return null;
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes("batch assertion failed")) throw error;
    return rateLimited((await fullWindow(db, userId, now, scopes)) ?? { scope: scopes.export ? "export" : "download", seconds: 1 });
  }
}
