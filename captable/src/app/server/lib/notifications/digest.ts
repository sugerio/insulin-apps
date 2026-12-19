import { adminNotices } from "./admins.ts";
import { mailOrganization } from "./templates.ts";

/** Failed messages one digest lists; the rest are counted. */
const DIGEST_ROWS = 30;

/**
 * The daily delivery-failure digest (N18) for a company-local date: when messages have failed for good, each app
 * admin seen gets one message listing them, the newest first, to resend from Company › System. Returns the statements
 * to commit and the new rows' ids; nothing when nothing failed.
 */
export async function deliveryDigest(
  db: D1Database,
  org: { id: string; displayName: string },
  localDate: string,
  now: number,
): Promise<{ ids: string[]; statements: D1PreparedStatement[] }> {
  const failed = "org_id = ?1 AND status = 'failed' AND next_attempt_at IS NULL AND type <> 'ops.delivery_failures'";
  const total = await db.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE ${failed}`).bind(org.id).first<number>("n") ?? 0;
  if (total === 0) return { ids: [], statements: [] };
  const { results } = await db.prepare(
    `SELECT id, type, created_at,
       (SELECT a.outcome FROM notification_attempts a WHERE a.notification_id = notifications.id ORDER BY a.attempt_no DESC LIMIT 1) AS outcome
     FROM notifications WHERE ${failed} ORDER BY created_at DESC, id DESC LIMIT ${DIGEST_ROWS}`,
  ).bind(org.id).all<{ id: string; type: string; created_at: number; outcome: string | null }>();
  return adminNotices(db, now, org.id, "ops.delivery_failures", {
    organization: mailOrganization(org.displayName),
    localDate,
    total,
    failures: results.map((row) => ({
      notificationId: row.id,
      type: row.type,
      createdAt: row.created_at,
      outcome: row.outcome === "unknown" ? "unknown" as const : "failed" as const,
    })),
  }, `delivery-failures:${localDate}`, { type: "org", id: org.id });
}
