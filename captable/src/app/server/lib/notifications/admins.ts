import type { api } from "#shared";
import { log } from "../http.ts";
import { notificationRecipient, prepareNotification } from "./queue.ts";
import type { NotificationParams } from "./templates.ts";

// Who the admin notices go to. An app can't list its admins' addresses, so Cap Table keeps the people it has seen with
// staff access (`seen_members`, kept current by their requests and the platform's member events: lib/access/members.ts).
// Notices go to the app admins seen who haven't left; someone known only from a member event has no address yet.

/** Needs attention warns when no app admin has been seen for this long. */
export const ADMIN_SEEN_WITHIN_MS = 30 * 86_400_000;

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
 * queues a second one. An admin's address the outbox doesn't send to (the platform allows a local part over 64
 * characters) is skipped, and logged without the address, so the other admins still hear. Returns the statements and the
 * new rows' ids.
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
  const recipients: string[] = [];
  for (const email of await seenAdminEmails(db, orgId)) {
    if (notificationRecipient(email) !== null) recipients.push(email);
    else log("admin_notice_skipped", { orgId, type, reason: "recipient" });
  }
  const prepared = recipients.map((email) => prepareNotification(db, now, {
    orgId, type, toEmail: email, params, dedupeKey: `${dedupe}:${email}`,
    relatedType: related?.type ?? null, relatedId: related?.id ?? null,
  }));
  return { ids: prepared.map((item) => item.id), statements: prepared.map((item) => item.statement) };
}
