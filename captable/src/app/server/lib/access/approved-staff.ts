import type { api } from "#shared";
import { adminNotices } from "../notifications/admins.ts";
import { mailOrganization } from "../notifications/templates.ts";

// The approved-staff check: each company keeps a list, keyed by e-mail, of who may hold staff access and how much, as a
// Cap Table role and an organization role. Requests and the platform's member events record each person seen with staff
// access (`seen_members`, lib/access/members.ts); anyone not on the list, or above their entry, is listed under *Needs
// attention* and every app admin seen gets one "access changed" notice. It detects an unapproved grant and can't prevent
// one: the platform owns roles.
//
// The check is off until an app admin first saves the list (a row in `approved_staff_lists`). A person's platform id is
// bound to their entry on their first request, which carries both; a bound entry matches that id only, so an address
// that passes to someone else isn't approved with it. Someone seen only through a member event has no e-mail yet, and is
// checked from their first request.

const APP_RANK: Record<api.StaffAppRole, number> = { VIEWER: 0, EDITOR: 1, ADMIN: 2 };
const ORG_RANK: Record<api.OrgRole, number> = { APPS: 0, VIEWER: 1, EDITOR: 2, ADMIN: 3, OWNER: 4 };

/** Staff access: a Cap Table role that records changes, or an organization role (`APPS` is specific apps: none). */
export function hasStaffAccess(appRole: api.StaffAppRole, orgRole: api.OrgRole | null): boolean {
  return appRole !== "VIEWER" || (orgRole !== null && orgRole !== "APPS");
}

export interface SeenRow {
  user_id: string;
  email: string | null;
  display_name: string | null;
  app_role: api.StaffAppRole;
  org_role: api.OrgRole | null;
  first_seen_at: number;
  last_seen_at: number;
  access_changed_at: number;
  left_at: number | null;
}

export interface EntryRow {
  email: string;
  app_role: api.StaffAppRole;
  org_role: api.StaffOrgRole | null;
  user_id: string | null;
}

/** The entries that name someone: the one bound to their id, and an unbound one with their address. */
function entriesFor(entries: readonly EntryRow[], row: Pick<SeenRow, "user_id" | "email">): EntryRow[] {
  return entries.filter((entry) => entry.user_id === row.user_id || (entry.user_id === null && row.email !== null && entry.email === row.email));
}

/** How someone seen compares with the list. */
export function staffCheck(enabled: boolean, entries: readonly EntryRow[], row: SeenRow): api.StaffCheck {
  if (!enabled || row.left_at !== null || !hasStaffAccess(row.app_role, row.org_role)) return "not_checked";
  const named = entriesFor(entries, row);
  if (named.length === 0) return row.email === null ? "not_identified" : "not_listed";
  const covered = named.some((entry) => APP_RANK[entry.app_role] >= APP_RANK[row.app_role]
    && ORG_RANK[entry.org_role ?? "APPS"] >= ORG_RANK[row.org_role ?? "APPS"]);
  return covered ? "approved" : "above_level";
}

/** Whether someone's access is unapproved: what Needs attention lists, and what the notice is about. */
export const unapproved = (check: api.StaffCheck) => check === "not_listed" || check === "above_level";

export interface StaffReview {
  enabled: boolean;
  version: number;
  updatedAt: number | null;
  entries: EntryRow[];
  people: (SeenRow & { check: api.StaffCheck })[];
}

/** The list and the people seen in a company (or one of them), each with how they compare with it. */
export async function staffReview(db: D1Database, orgId: string, userId?: string): Promise<StaffReview> {
  const [list, entries, seen] = await db.batch([
    db.prepare("SELECT version, updated_at FROM approved_staff_lists WHERE org_id = ?").bind(orgId),
    db.prepare("SELECT email, app_role, org_role, user_id FROM approved_staff WHERE org_id = ? ORDER BY email").bind(orgId),
    db.prepare(
      `SELECT user_id, email, display_name, app_role, org_role, first_seen_at, last_seen_at, access_changed_at, left_at
       FROM seen_members WHERE org_id = ?1 AND (?2 IS NULL OR user_id = ?2)
       ORDER BY left_at IS NOT NULL, lower(COALESCE(display_name, email, user_id)), user_id`,
    ).bind(orgId, userId ?? null),
  ]);
  const listRow = (list!.results as { version: number; updated_at: number }[])[0];
  const entryRows = entries!.results as EntryRow[];
  const enabled = listRow !== undefined;
  return {
    enabled,
    version: listRow?.version ?? 0,
    updatedAt: listRow?.updated_at ?? null,
    entries: entryRows,
    people: (seen!.results as SeenRow[]).map((row) => ({ ...row, check: staffCheck(enabled, entryRows, row) })),
  };
}

/** How many people hold unapproved access: the Needs attention count. */
export async function unapprovedCount(db: D1Database, orgId: string): Promise<number> {
  return (await staffReview(db, orgId)).people.filter((person) => unapproved(person.check)).length;
}

/** The API's view of a review. */
export function staffReviewView(orgId: string, review: StaffReview): api.ApprovedStaff {
  return {
    orgId,
    enabled: review.enabled,
    version: review.version,
    updatedAt: review.updatedAt,
    entries: review.entries.map((entry) => ({ email: entry.email, appRole: entry.app_role, orgRole: entry.org_role, bound: entry.user_id !== null })),
    people: review.people.map((row) => ({
      userId: row.user_id,
      email: row.email,
      displayName: row.display_name,
      appRole: row.app_role,
      orgRole: row.org_role,
      firstSeenAt: row.first_seen_at,
      lastSeenAt: row.last_seen_at,
      accessChangedAt: row.access_changed_at,
      leftAt: row.left_at,
      check: row.check,
    })),
  };
}

/**
 * Checks one person after their roles or their entry changed, and queues an "access changed" notice to every app admin
 * seen when their access is unapproved: one per change of their access (`access_changed_at`), however often they are
 * seen, so parallel requests and a retried tick never send two. Returns the new messages' ids.
 */
export async function checkSeenPerson(db: D1Database, now: number, orgId: string, userId: string): Promise<string[]> {
  const review = await staffReview(db, orgId, userId);
  const row = review.people[0];
  if (!row || !unapproved(row.check)) return [];
  const org = await db.prepare("SELECT display_name FROM orgs WHERE id = ?").bind(orgId).first<{ display_name: string }>();
  // Someone known only by id has their bound entry's address.
  const person = row.email ?? entriesFor(review.entries, row)[0]?.email;
  if (!org || !person) return [];
  const notices = await adminNotices(db, now, orgId, "ops.access_changed", {
    organization: mailOrganization(org.display_name),
    person,
    appRole: row.app_role,
    orgRole: row.org_role === "APPS" ? null : row.org_role,
    reason: row.check === "above_level" ? "above_level" : "not_listed",
  }, `access-changed:${row.user_id}:${row.access_changed_at}`, { type: "member", id: row.user_id });
  if (notices.statements.length > 0) await db.batch(notices.statements);
  return notices.ids;
}

/** The statement that binds someone's platform id to the unbound entry with their address, unless an entry has it. */
export function bindEntryStatement(db: D1Database, orgId: string, userId: string, email: string, now: number): D1PreparedStatement {
  return db.prepare(
    `UPDATE approved_staff SET user_id = ?3, updated_at = ?4
     WHERE org_id = ?1 AND email = ?2 AND user_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM approved_staff b WHERE b.org_id = ?1 AND b.user_id = ?3)`,
  ).bind(orgId, email, userId, now);
}
