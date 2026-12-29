import { ZodError } from "zod";
import type { api } from "#shared";
import { insertAudit } from "../audit.ts";
import { log } from "../http.ts";
import { bindEntryStatement, checkSeenPerson, hasStaffAccess } from "./approved-staff.ts";

// The people Cap Table has seen with staff access (`seen_members`), kept current two ways: each request by a person,
// and the platform's member events and member status (DESIGN.md §8.9 of the hosting platform). Who the admin notices go
// to, and whom the approved-staff check reads (lib/access/approved-staff.ts). The same events and status also mark the
// holders who visited their holdings (`portal_visits`) as left, or back: a holder whose only sign-in left is listed under
// Needs attention (read/stakeholders.ts).
//
// Member events come on the tick, with one cursor for the app saved in `job_cursors` (job `member-events`, org_id ''):
// each event is applied, with an audit row, in the same batch that moves the cursor past it. They apply to every active
// or archived company of the event's organization, frozen ones included; a company being imported is skipped. The first
// run, and any run after the platform answers 410 (a cursor older than its 90 days of events), resyncs: it takes a fresh
// cursor, checks everyone the companies have an id for with member status, 100 at a time and saving its progress, and
// only then reads events again from the saved cursor.

export type AppRole = api.StaffAppRole;
export type OrgRole = api.OrgRole;

/** How long a seen person's row may go unchanged before a request refreshes its time. */
const REFRESH_MS = 3_600_000;
const ORG_ROLES: readonly string[] = ["OWNER", "ADMIN", "EDITOR", "VIEWER", "APPS"];

/** Cap Table's role for the platform's app role: the console's OWNER counts as Admin, and anything else as Viewer. */
export function appRoleOf(role: unknown): AppRole {
  const value = typeof role === "string" ? role.trim().toUpperCase() : "";
  return value === "OWNER" || value === "ADMIN" ? "ADMIN" : value === "EDITOR" ? "EDITOR" : "VIEWER";
}

/** An organization role the platform sent, or null for a missing or unknown one. */
export function orgRoleOf(value: unknown): OrgRole | null {
  const role = typeof value === "string" ? value.trim().toUpperCase() : "";
  return ORG_ROLES.includes(role) ? (role as OrgRole) : null;
}

export interface SeenRequest {
  userId: string;
  email: string | null;
  displayName: string | null;
  appRole: AppRole;
  /** From `x-suger-org-role` when the deploy trusts it; null keeps the role Cap Table already holds. */
  orgRole: OrgRole | null;
}

/**
 * Records a person's request in their company: a row for someone with staff access (refreshed at most hourly unless
 * something changed), and their roles kept current on a row someone else already has; their platform id is bound to the
 * unbound approved-staff entry with their address. When their access or entry changed, the approved-staff check runs.
 */
export async function recordSeen(db: D1Database, person: SeenRequest, orgId: string, now: number): Promise<void> {
  const orgRole = "COALESCE(?6, seen_members.org_role)";
  const changed = `seen_members.left_at IS NOT NULL OR seen_members.app_role IS NOT ?5 OR seen_members.org_role IS NOT ${orgRole}`;
  const staff = hasStaffAccess(person.appRole, person.orgRole);
  const statements = [
    staff
      ? db.prepare(
        `INSERT INTO seen_members (org_id, user_id, email, display_name, app_role, org_role, first_seen_at, last_seen_at, access_changed_at, left_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7, ?7, NULL)
         ON CONFLICT (org_id, user_id) DO UPDATE SET email = COALESCE(?3, seen_members.email), display_name = ?4,
           app_role = ?5, org_role = ${orgRole}, last_seen_at = ?7,
           access_changed_at = CASE WHEN ${changed} THEN ?7 ELSE seen_members.access_changed_at END, left_at = NULL
         WHERE seen_members.last_seen_at < ?7 - ${REFRESH_MS} OR ${changed}
           OR seen_members.email IS NOT COALESCE(?3, seen_members.email) OR seen_members.display_name IS NOT ?4`,
      ).bind(orgId, person.userId, person.email, person.displayName?.slice(0, 200) ?? null, person.appRole, person.orgRole, now)
      : db.prepare(
        `UPDATE seen_members SET app_role = ?5, org_role = ${orgRole}, last_seen_at = ?7, access_changed_at = ?7, left_at = NULL
         WHERE org_id = ?1 AND user_id = ?2 AND (${changed})`,
      ).bind(orgId, person.userId, null, null, person.appRole, person.orgRole, now),
    ...(staff && person.email ? [bindEntryStatement(db, orgId, person.userId, person.email, now)] : []),
  ];
  const results = await db.batch(statements);
  if (results.some((result) => (result.meta?.changes ?? 0) > 0)) await checkRecorded(db, now, orgId, person.userId);
}

/**
 * The approved-staff check after a change to someone was recorded. A failure never fails their request or stops the
 * tick's other people: what was recorded stays, the failure is logged by its class alone (its message, or Zod's issues,
 * may hold an address), and the next change to their row checks again, under the same dedupe key.
 */
async function checkRecorded(db: D1Database, now: number, orgId: string, userId: string): Promise<void> {
  try {
    await checkSeenPerson(db, now, orgId, userId);
  } catch (error) {
    log("approved_staff_check_failed", { orgId, errorClass: errorClass(error) });
  }
}

/** An error's class as a fixed label: never a property the error carries, such as its `name`, which can be anything. */
function errorClass(error: unknown): string {
  if (error instanceof ZodError) return "ZodError";
  if (error instanceof TypeError) return "TypeError";
  if (error instanceof RangeError) return "RangeError";
  return error instanceof Error ? "Error" : "unknown";
}

/**
 * The statement for someone's roles as the platform says them: a row for staff access (with no e-mail until their
 * first request), and roles kept current on an existing row. Changes nothing when nothing changed.
 */
function rolesStatement(db: D1Database, orgId: string, userId: string, appRole: AppRole, orgRole: OrgRole | null, at: number): D1PreparedStatement {
  const changed = "seen_members.left_at IS NOT NULL OR seen_members.app_role IS NOT ?3 OR seen_members.org_role IS NOT ?4";
  return hasStaffAccess(appRole, orgRole)
    ? db.prepare(
      `INSERT INTO seen_members (org_id, user_id, email, display_name, app_role, org_role, first_seen_at, last_seen_at, access_changed_at, left_at)
       VALUES (?1, ?2, NULL, NULL, ?3, ?4, ?5, ?5, ?5, NULL)
       ON CONFLICT (org_id, user_id) DO UPDATE SET app_role = ?3, org_role = ?4, access_changed_at = ?5, left_at = NULL
       WHERE ${changed}`,
    ).bind(orgId, userId, appRole, orgRole, at)
    : db.prepare(
      `UPDATE seen_members SET app_role = ?3, org_role = ?4, access_changed_at = ?5, left_at = NULL
       WHERE org_id = ?1 AND user_id = ?2 AND (${changed})`,
    ).bind(orgId, userId, appRole, orgRole, at);
}

/** The statements for someone who no longer has access (everyone, with no user): as staff, and as a holder who visited. */
function leftStatements(db: D1Database, orgId: string, userId: string | null, at: number): D1PreparedStatement[] {
  return [
    db.prepare(
      "UPDATE seen_members SET left_at = ?3, access_changed_at = ?3 WHERE org_id = ?1 AND (?2 IS NULL OR user_id = ?2) AND left_at IS NULL",
    ).bind(orgId, userId, at),
    db.prepare("UPDATE portal_visits SET left_at = ?3 WHERE org_id = ?1 AND (?2 IS NULL OR user_id = ?2) AND left_at IS NULL").bind(orgId, userId, at),
  ];
}

/** The statement for a holder who visited, left, and has access again. */
function visitBackStatement(db: D1Database, orgId: string, userId: string): D1PreparedStatement {
  return db.prepare("UPDATE portal_visits SET left_at = NULL WHERE org_id = ? AND user_id = ? AND left_at IS NOT NULL").bind(orgId, userId);
}

// ------------------------------------------------------------------ the platform's member endpoints

export interface MembersEnv {
  SUGER_MEMBER_EVENTS_URL?: string;
  SUGER_MEMBER_STATUS_URL?: string;
  SUGER_APP_TOKEN?: string;
  /** The fetch the member endpoints are called with: the gateway's service binding when the deploy gave the app one. */
  MEMBERS_FETCH?: typeof fetch;
}

/** The time one call may take. */
const CALL_TIMEOUT_MS = 8_000;

/** An endpoint's address, when it and the token are set and the address is https (http only on loopback). */
function endpoint(url: string | undefined, token: string | undefined): { url: URL; token: string } | null {
  const address = url?.trim() ?? "", key = token?.trim() ?? "";
  if (!address || !key) return null;
  try {
    const parsed = new URL(address);
    const loopback = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname.endsWith(".localhost");
    return parsed.protocol === "https:" || (parsed.protocol === "http:" && loopback) ? { url: parsed, token: key } : null;
  } catch {
    return null;
  }
}

/** Whether the deploy gave Cap Table both member endpoints: without them (the local preview, most tests) nothing syncs. */
export function membersConfigured(env: MembersEnv): boolean {
  return endpoint(env.SUGER_MEMBER_EVENTS_URL, env.SUGER_APP_TOKEN) !== null && endpoint(env.SUGER_MEMBER_STATUS_URL, env.SUGER_APP_TOKEN) !== null;
}

/** Calls one member endpoint: its status and its JSON body (an empty object when there is none). Network failures throw. */
async function callMembers(env: MembersEnv, which: "events" | "status", init: { since?: string; body?: unknown }): Promise<{ status: number; body: Record<string, unknown> }> {
  const target = endpoint(which === "events" ? env.SUGER_MEMBER_EVENTS_URL : env.SUGER_MEMBER_STATUS_URL, env.SUGER_APP_TOKEN);
  if (!target) throw new Error("The member endpoints are not configured");
  const url = new URL(target.url);
  if (init.since !== undefined) url.searchParams.set("since", init.since);
  const response = await (env.MEMBERS_FETCH ?? fetch)(url.toString(), {
    method: init.body === undefined ? "GET" : "POST",
    headers: {
      authorization: `Bearer ${target.token}`,
      accept: "application/json",
      ...(init.body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    redirect: "manual",
    signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
  });
  const parsed: unknown = await response.json().catch(() => ({}));
  return { status: response.status, body: typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {} };
}

// ------------------------------------------------------------------ member events on the tick

const JOB = "member-events";
/** Pages of events one tick reads at most. */
const PAGES_PER_TICK = 20;
/** Ids one member-status request carries (the platform's limit). */
const STATUS_BATCH = 100;
/** The platform's user ids: random (version 4) UUIDs, the only ids its member status accepts. */
const PLATFORM_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** A user id, as Cap Table stores one. */
const isUserId = (value: unknown): value is string => typeof value === "string" && value.length >= 3 && value.length <= 80;

/**
 * Where the sync stands: the cursor to read events after, and, during a resync, the next people to check: the company
 * by id, and the last user id checked there (null: the whole company is done).
 */
interface SyncState {
  since: string | null;
  resync: { org: string; after: string | null } | null;
}

async function readState(db: D1Database): Promise<SyncState> {
  const raw = await db.prepare("SELECT cursor FROM job_cursors WHERE job = ? AND org_id = ''").bind(JOB).first<string | null>("cursor");
  try {
    const state = raw ? JSON.parse(raw) as Partial<SyncState> : {};
    return { since: typeof state.since === "string" ? state.since : null, resync: state.resync ?? null };
  } catch {
    return { since: null, resync: null };
  }
}

/** The statement that saves where the sync stands (the app's row of the job; the tick records its runs on the same row). */
function saveState(db: D1Database, state: SyncState, now: number): D1PreparedStatement {
  return db.prepare(
    `INSERT INTO job_cursors (job, org_id, cursor, updated_at) VALUES (?1, '', ?2, ?3)
     ON CONFLICT (job, org_id) DO UPDATE SET cursor = excluded.cursor, updated_at = excluded.updated_at`,
  ).bind(JOB, JSON.stringify(state), now);
}

export interface SyncContext {
  db: D1Database;
  env: MembersEnv;
  now: () => number;
  /** Whether the tick still has time. */
  left: () => boolean;
}

export interface SyncOutcome {
  applied: number;
  cutOff: boolean;
  failed: boolean;
}

interface Company { id: string }

/** The companies an organization's events apply to: active or archived, frozen or not; never one being imported. */
async function companiesOf(db: D1Database, consoleOrg: string): Promise<Company[]> {
  const { results } = await db.prepare(
    "SELECT id FROM orgs WHERE console_organization_id = ? AND status IN ('active', 'archived') ORDER BY id",
  ).bind(consoleOrg).all<Company>();
  return results;
}

const timeOf = (value: unknown, fallback: number): number => {
  const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : fallback;
};

const EVENT_SUMMARIES: Record<string, string> = {
  left: "A member lost access to Cap Table",
  returned: "A member gained access to Cap Table",
  role_changed: "A member's roles changed",
  owners: "The organization's owners changed",
  client_revoked: "An API client was revoked",
  org_deleted: "The organization was deleted",
};

/**
 * Applies one event, with its audit row, in the batch that also saves `next` (the cursor past it); then checks the
 * person it gave staff access. Each event is safe to apply twice.
 */
async function applyEvent(ctx: SyncContext, event: Record<string, unknown>, next: D1PreparedStatement): Promise<void> {
  const db = ctx.db;
  const type = typeof event.type === "string" ? event.type : "";
  const summary = EVENT_SUMMARIES[type];
  const companies = summary && typeof event.org === "string" ? await companiesOf(db, event.org) : [];
  const now = ctx.now();
  const at = timeOf(event.at, now);
  const user = isUserId(event.user) ? event.user : null;
  const appRole = appRoleOf(event.appRole);
  const orgRole = orgRoleOf(event.orgRole);
  const statements: D1PreparedStatement[] = [];
  for (const company of companies) {
    let target: { type: string; id: string | null } = { type: "member", id: user };
    if (type === "left" && user) statements.push(...leftStatements(db, company.id, user, at));
    else if ((type === "returned" || type === "role_changed") && user) {
      statements.push(rolesStatement(db, company.id, user, appRole, orgRole, at), visitBackStatement(db, company.id, user));
    } else if (type === "org_deleted") {
      statements.push(...leftStatements(db, company.id, null, at));
      target = { type: "org", id: company.id };
    } else if (type === "client_revoked") target = { type: "api_client", id: typeof event.client === "string" ? event.client.slice(0, 128) : null };
    else if (type === "owners") target = { type: "org", id: company.id };
    else if (!user) continue;
    statements.push(insertAudit(db, {
      occurredAt: at, orgId: company.id, actorKind: "system", action: `member.${type}`, targetType: target.type, targetId: target.id,
      result: "success",
      details: {
        summary,
        ...(type === "returned" || type === "role_changed" ? { appRole, orgRole } : {}),
        ...(type === "owners" && Array.isArray(event.owners) ? { owners: event.owners.length } : {}),
      },
    }));
  }
  await db.batch([...statements, next]);
  if ((type === "returned" || type === "role_changed") && user && hasStaffAccess(appRole, orgRole)) {
    for (const company of companies) await checkRecorded(db, ctx.now(), company.id, user);
  }
}

/** A fresh cursor (a call without `since`), or null when the platform didn't give one. */
async function freshCursor(env: MembersEnv): Promise<string | null> {
  const answer = await callMembers(env, "events", {});
  const cursor = answer.body.cursor;
  return answer.status === 200 && (typeof cursor === "string" || typeof cursor === "number") ? String(cursor) : null;
}

/** Starts a resync: a fresh cursor saved with the mark, from the first company. False when the platform gave none. */
async function startResync(ctx: SyncContext): Promise<boolean> {
  const since = await freshCursor(ctx.env);
  if (since === null) return false;
  await saveState(ctx.db, { since, resync: { org: "", after: "" } }, ctx.now()).run();
  return true;
}

interface StatusEntry { id?: unknown; type?: unknown; status?: unknown; appRole?: unknown; orgRole?: unknown; permissions?: unknown; standing?: unknown }

/**
 * One person's standing now, from member status: their roles, and their permissions when the platform lists them,
 * while they are a member of the organization (a person, not an API client) with an active account in an active
 * organization; null otherwise. Member status still counts a suspended account or organization as a member, since the
 * gateway enforces suspension on the requests it signs in, so a caller acting on a person's earlier request checks it
 * here. Throws when the deploy has no member endpoints or the platform doesn't answer: a caller refuses then rather
 * than guess (a one-time file link, routes/transfers.ts).
 */
export async function currentMember(
  env: MembersEnv, consoleOrganizationId: string, userId: string,
): Promise<{ appRole: AppRole; orgRole: OrgRole | null; permissions: string[] | null } | null> {
  const answer = await callMembers(env, "status", { body: { org: consoleOrganizationId, ids: [userId] } });
  if (answer.status === 404) return null;
  if (answer.status !== 200) throw new Error(`Member status answered ${answer.status}`);
  if (answer.body.standing !== "active") return null;
  const members = (Array.isArray(answer.body.members) ? answer.body.members : []) as StatusEntry[];
  const entry = members.find((candidate) => candidate.id === userId);
  if (entry?.status !== "member" || entry.type !== "person" || entry.standing !== "active") return null;
  const permissions = Array.isArray(entry.permissions)
    ? entry.permissions.filter((permission): permission is string => typeof permission === "string")
    : null;
  return { appRole: appRoleOf(entry.appRole), orgRole: orgRoleOf(entry.orgRole), permissions };
}

/**
 * Checks the next people with member status, 100 at a time per company, saving progress with each batch's changes,
 * until everyone is checked (true: the mark is cleared) or the tick runs out of time or the platform fails (false).
 */
async function continueResync(ctx: SyncContext, state: SyncState): Promise<{ done: boolean; failed: boolean }> {
  const db = ctx.db;
  let progress = state.resync ?? { org: "", after: "" };
  while (ctx.left()) {
    const { results } = await db.prepare(
      `SELECT o.id AS org_id, o.console_organization_id, x.user_id FROM orgs o
       JOIN (SELECT org_id, user_id FROM seen_members UNION SELECT org_id, user_id FROM approved_staff WHERE user_id IS NOT NULL
             UNION SELECT org_id, user_id FROM portal_visits) x
         ON x.org_id = o.id
       WHERE o.status IN ('active', 'archived') AND (o.id > ?1 OR (o.id = ?1 AND ?2 IS NOT NULL AND x.user_id > ?2))
       ORDER BY o.id, x.user_id LIMIT ?3`,
    ).bind(progress.org, progress.after, STATUS_BATCH).all<{ org_id: string; console_organization_id: string; user_id: string }>();
    if (results.length === 0) {
      await saveState(db, { since: state.since, resync: null }, ctx.now()).run();
      return { done: true, failed: false };
    }
    const orgId = results[0]!.org_id;
    const batch = results.filter((row) => row.org_id === orgId);
    const ids = batch.map((row) => row.user_id);
    // Only the platform's own ids are asked about: it refuses a whole batch holding anything else, and a company restored
    // from an archive can hold ids from other identities. Such an id is checked as one the platform doesn't know.
    const platformIds = ids.filter((id) => PLATFORM_ID.test(id));
    const answer = await callMembers(ctx.env, "status", { body: { org: batch[0]!.console_organization_id, ids: platformIds } });
    const now = ctx.now();
    const statements: D1PreparedStatement[] = [];
    const recheck: string[] = [];
    if (answer.status === 404 && answer.body.error === "org_deleted") {
      statements.push(...leftStatements(db, orgId, null, now), insertAudit(db, {
        occurredAt: now, orgId, actorKind: "system", action: "member.org_deleted", targetType: "org", targetId: orgId, result: "success",
        details: { summary: EVENT_SUMMARIES.org_deleted, source: "member status" },
      }));
      progress = { org: orgId, after: null };
    } else if (answer.status === 404) {
      // The app isn't used in the organization (yet): nothing to change for these people.
      log("member_status_unknown_organization", { orgId });
      progress = { org: orgId, after: null };
    } else if (answer.status !== 200) {
      log("member_status_failed", { orgId, status: answer.status });
      return { done: false, failed: true };
    } else {
      const members = (Array.isArray(answer.body.members) ? answer.body.members : []) as StatusEntry[];
      const { results: seen } = await db.prepare(
        "SELECT user_id, app_role, org_role, left_at FROM seen_members WHERE org_id = ? AND user_id IN (SELECT value FROM json_each(?))",
      ).bind(orgId, JSON.stringify(ids)).all<{ user_id: string; app_role: AppRole; org_role: OrgRole | null; left_at: number | null }>();
      const { results: visits } = await db.prepare(
        "SELECT user_id, left_at FROM portal_visits WHERE org_id = ? AND user_id IN (SELECT value FROM json_each(?))",
      ).bind(orgId, JSON.stringify(ids)).all<{ user_id: string; left_at: number | null }>();
      for (const id of ids) {
        const entry = members.find((candidate) => candidate.id === id);
        const row = seen.find((candidate) => candidate.user_id === id);
        const visit = visits.find((candidate) => candidate.user_id === id);
        const member = entry?.status === "member" && entry.type === "person";
        if (member) {
          const appRole = appRoleOf(entry.appRole), orgRole = orgRoleOf(entry.orgRole);
          const changed = row ? row.left_at !== null || row.app_role !== appRole || row.org_role !== orgRole : hasStaffAccess(appRole, orgRole);
          const visitBack = visit !== undefined && visit.left_at !== null;
          if (!changed && !visitBack) continue;
          const returned = (row?.left_at ?? null) !== null || visitBack;
          if (changed) statements.push(rolesStatement(db, orgId, id, appRole, orgRole, now));
          if (visitBack) statements.push(visitBackStatement(db, orgId, id));
          statements.push(insertAudit(db, {
            occurredAt: now, orgId, actorKind: "system", action: returned ? "member.returned" : "member.role_changed",
            targetType: "member", targetId: id, result: "success",
            details: { summary: returned ? EVENT_SUMMARIES.returned : EVENT_SUMMARIES.role_changed, appRole, orgRole, source: "member status" },
          }));
          if (changed && hasStaffAccess(appRole, orgRole)) recheck.push(id);
        } else if ((row && row.left_at === null) || (visit && visit.left_at === null)) {
          statements.push(...leftStatements(db, orgId, id, now), insertAudit(db, {
            occurredAt: now, orgId, actorKind: "system", action: "member.left", targetType: "member", targetId: id, result: "success",
            details: { summary: EVENT_SUMMARIES.left, source: "member status" },
          }));
        }
      }
      progress = { org: orgId, after: ids[ids.length - 1]! };
    }
    await db.batch([...statements, saveState(db, { since: state.since, resync: progress }, now)]);
    for (const id of recheck) await checkRecorded(db, ctx.now(), orgId, id);
  }
  return { done: false, failed: false };
}

/**
 * The tick's member-events job: a resync in progress first; then events after the saved cursor, page after page while
 * `more`, each applied in the batch that saves the cursor past it. The first run resyncs, and so does a 410.
 */
export async function syncMembers(ctx: SyncContext): Promise<SyncOutcome> {
  const outcome: SyncOutcome = { applied: 0, cutOff: false, failed: false };
  if (!membersConfigured(ctx.env)) return outcome;
  let state = await readState(ctx.db);
  const resync = async (): Promise<SyncOutcome> => {
    const result = await continueResync(ctx, state);
    return { ...outcome, cutOff: !result.done && !result.failed, failed: result.failed };
  };
  if (state.resync) {
    const result = await resync();
    if (result.cutOff || result.failed) return result;
    state = await readState(ctx.db);
  }
  if (state.since === null) {
    if (!(await startResync(ctx))) return { ...outcome, failed: true };
    state = await readState(ctx.db);
    return resync();
  }
  let since = state.since;
  for (let page = 0; page < PAGES_PER_TICK; page += 1) {
    if (!ctx.left()) return { ...outcome, cutOff: true };
    const answer = await callMembers(ctx.env, "events", { since });
    if (answer.status === 410) {
      if (!(await startResync(ctx))) return { ...outcome, failed: true };
      state = await readState(ctx.db);
      return resync();
    }
    if (answer.status !== 200) {
      log("member_events_failed", { status: answer.status });
      return { ...outcome, failed: true };
    }
    const events = (Array.isArray(answer.body.events) ? answer.body.events : []) as Record<string, unknown>[];
    for (const event of events) {
      // Out of time mid-page: the next tick goes on after the last event applied.
      if (!ctx.left()) return { ...outcome, cutOff: true };
      // An event's id is the cursor that continues after it.
      if (typeof event.id === "string" && /^\d{1,20}$/.test(event.id)) since = event.id;
      await applyEvent(ctx, event, saveState(ctx.db, { since, resync: null }, ctx.now()));
      outcome.applied += 1;
    }
    const cursor = answer.body.cursor;
    if (typeof cursor === "string" || typeof cursor === "number") since = String(cursor);
    await saveState(ctx.db, { since, resync: null }, ctx.now()).run();
    if (answer.body.more !== true) break;
  }
  return outcome;
}
