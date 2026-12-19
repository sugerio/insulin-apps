import type { api } from "#shared";
import { prepareNotification } from "./queue.ts";
import type { NotificationParams } from "./templates.ts";

// Who the admin notices go to. An app can't list its admins' addresses, so Cap Table keeps the people it has seen with
// an app role that records changes (`seen_members`): each request by such a person upserts their row, at most once an
// hour unless something changed, and a request by someone already listed keeps their role current. Notices go to the
// app admins seen, who haven't left.

/** How long a seen person's row may go unchanged before a request refreshes its time. */
const REFRESH_MS = 3_600_000;
/** Needs attention warns when no app admin has been seen for this long. */
export const ADMIN_SEEN_WITHIN_MS = 30 * 86_400_000;

export interface SeenPerson {
  userId: string;
  email: string | null;
  displayName: string | null;
  role: string;
}

/** The statements that record a person seen in the companies they reached. Holders and API clients aren't recorded. */
export function recordSeen(db: D1Database, person: SeenPerson, orgIds: readonly string[], now: number): D1PreparedStatement[] {
  // The Insulin console still sends OWNER, which Cap Table treats as ADMIN (shared/api/auth.ts).
  const role = person.role === "OWNER" ? "ADMIN" : person.role;
  const staff = role === "ADMIN" || role === "EDITOR";
  return orgIds.map((orgId) => staff
    ? db.prepare(
      `INSERT INTO seen_members (org_id, user_id, email, display_name, app_role, first_seen_at, last_seen_at, left_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, NULL)
       ON CONFLICT (org_id, user_id) DO UPDATE SET email = excluded.email, display_name = excluded.display_name,
         app_role = excluded.app_role, last_seen_at = excluded.last_seen_at, left_at = NULL
       WHERE seen_members.last_seen_at < excluded.last_seen_at - ${REFRESH_MS} OR seen_members.left_at IS NOT NULL
         OR seen_members.app_role IS NOT excluded.app_role OR seen_members.email IS NOT excluded.email
         OR seen_members.display_name IS NOT excluded.display_name`,
    ).bind(orgId, person.userId, person.email, person.displayName?.slice(0, 200) ?? null, role, now)
    : db.prepare(
      `UPDATE seen_members SET app_role = ?3, last_seen_at = ?4
       WHERE org_id = ?1 AND user_id = ?2 AND app_role IS NOT ?3`,
    ).bind(orgId, person.userId, role, now));
}

/** The addresses of the company's app admins Cap Table has seen and who haven't left. */
export async function seenAdminEmails(db: D1Database, orgId: string): Promise<string[]> {
  const { results } = await db.prepare(
    `SELECT DISTINCT lower(email) AS email FROM seen_members
     WHERE org_id = ? AND app_role = 'ADMIN' AND left_at IS NULL AND email IS NOT NULL ORDER BY email`,
  ).bind(orgId).all<{ email: string }>();
  return results.map((row) => row.email);
}

/**
 * One notice for each app admin seen, to put in a batch; `dedupe` makes each recipient's key, so a retried job never
 * queues a second one. Returns the statements and the new rows' ids.
 */
export async function adminNotices<T extends api.NotificationType>(
  db: D1Database,
  now: number,
  orgId: string,
  type: T,
  params: NotificationParams<T>,
  dedupe: string,
  related?: { type: string; id: string },
): Promise<{ ids: string[]; statements: D1PreparedStatement[] }> {
  const prepared = (await seenAdminEmails(db, orgId)).map((email) => prepareNotification(db, now, {
    orgId, type, toEmail: email, params, dedupeKey: `${dedupe}:${email}`,
    relatedType: related?.type ?? null, relatedId: related?.id ?? null,
  }));
  return { ids: prepared.map((item) => item.id), statements: prepared.map((item) => item.statement) };
}
