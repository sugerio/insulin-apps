import {
  PROFILE_ROLE_LABELS,
  SHARES_PER_PROFILE,
  SHARE_ROLE_DESCRIPTIONS,
  effectivePermissions,
  type CreateShare,
  type CreatedShare,
  type ProfileList,
  type ProfileRole,
  type Share,
  type ShareList,
  type ShareRole,
  type UpdateShare,
} from "#shared";
import { gatewayFetchOf } from "../gateway-fetch.ts";
import { ApiError, conflict, forbidden, isConstraintError, logError, notFound } from "./http.ts";
import type { Caller } from "./identity.ts";
import { audit, ensureProfile } from "./people.ts";

// Sharing a tax profile (shared/sharing.ts): the profile's owner, and the admins they share it with, give other people
// a role on it by their e-mail address. Everyone it is shared with sees the list; anyone may remove their own share to
// leave. Each change is one batch with its audit event; the e-mail that tells someone is sent after it, through the
// platform's mail relay, and a share stands whether or not it could be sent.

type Db = D1Database;

interface ShareRow {
  id: string;
  email: string;
  role: ShareRole;
  invited_by: string;
  created_at: number;
  updated_at: number;
}

const toShare = (row: ShareRow): Share => ({
  id: row.id,
  email: row.email,
  role: row.role,
  invitedBy: row.invited_by,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const SHARE_COLUMNS = "id, email, role, invited_by, created_at, updated_at";

/**
 * Your own profile, then those shared with you, by their owner's address, each with what you may do on it: for an AI
 * agent or API client, the role capped at its access, as on every other route (`effectivePermissions`).
 */
export async function listProfiles(db: Db, caller: Caller): Promise<ProfileList> {
  const { results } = await db
    .prepare(
      `SELECT h.id, h.org_id AS owner, h.owner_name, s.role, s.created_at
       FROM profile_shares s JOIN households h ON h.id = s.profile_id AND h.org_id = s.org_id
       WHERE s.email = ? ORDER BY h.org_id`,
    )
    .bind(caller.email)
    .all<{ id: string; owner: string; owner_name: string | null; role: ShareRole; created_at: number }>();
  const permissions = (role: ProfileRole) => effectivePermissions(role, caller.accessVia, caller.cap);
  return {
    profiles: [
      { id: caller.profileId, owner: { email: caller.email, name: caller.ownerName ?? caller.name }, own: true, role: "OWNER", permissions: permissions("OWNER"), sharedAt: null },
      ...results.map((row) => ({ id: row.id, owner: { email: row.owner, name: row.owner_name }, own: false, role: row.role, permissions: permissions(row.role), sharedAt: row.created_at })),
    ],
  };
}

/**
 * Whose the open profile is and everyone it is shared with, oldest first. Shares made in the same millisecond keep the
 * order they were made in: the table's rowid, which grows with each insert, breaks the tie, not the random id.
 */
export async function listShares(db: Db, caller: Caller): Promise<ShareList> {
  const owner = { email: caller.owner, name: caller.ownerName ?? (caller.owner === caller.email ? caller.name : null) };
  if (!caller.profileId) return { owner, shares: [] };
  const { results } = await db
    .prepare(`SELECT ${SHARE_COLUMNS} FROM profile_shares WHERE org_id = ? AND profile_id = ? ORDER BY created_at, rowid`)
    .bind(caller.owner, caller.profileId)
    .all<ShareRow>();
  return { owner, shares: results.map(toShare) };
}

/** Where the e-mail that tells someone goes out: the platform's relay, with the app's token, for this person. */
export interface MailConfig {
  url: string;
  token: string;
  fetch: typeof fetch;
}

export type MailEnv = { SUGER_MAIL_URL?: string; SUGER_APP_TOKEN?: string; MAIL_FETCH?: typeof fetch };

/** The relay's address and the app's token when both are set and the address is https (http only on loopback). */
export function mailConfig(env: MailEnv, request: Request): MailConfig | null {
  const url = env.SUGER_MAIL_URL?.trim() ?? "";
  const token = env.SUGER_APP_TOKEN?.trim() ?? "";
  if (!url || !token) return null;
  try {
    const parsed = new URL(url);
    const loopback = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname.endsWith(".localhost");
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && loopback)) return null;
  } catch {
    return null;
  }
  return { url, token, fetch: env.MAIL_FETCH ?? gatewayFetchOf(request) ?? fetch };
}

/** Shares the open profile with someone, and tells them by e-mail. */
export async function createShare(
  db: Db,
  caller: Caller,
  input: CreateShare,
  now: number,
  { origin, mail }: { origin: string; mail: MailConfig | null },
): Promise<CreatedShare> {
  const email = input.email.trim().toLowerCase();
  if (email === caller.owner) throw conflict("That is the owner's address: the profile is theirs already");
  const profileId = caller.profileId ?? (await ensureProfile(db, caller, now));
  const id = crypto.randomUUID();
  let inserted: D1Result<{ id: string }> | undefined;
  try {
    // The cap is counted in the insert itself, so shares sent together can't all pass it; the audit event is written
    // only when the share was.
    [inserted] = await db.batch<{ id: string }>([
      db
        .prepare(
          `INSERT INTO profile_shares (id, org_id, profile_id, email, role, invited_by, created_at, updated_at)
           SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7
           WHERE (SELECT COUNT(*) FROM profile_shares WHERE org_id = ?2 AND profile_id = ?3) < ?8
           RETURNING id`,
        )
        .bind(id, caller.owner, profileId, email, input.role, caller.email, now, SHARES_PER_PROFILE),
      db
        .prepare(
          `INSERT INTO audit_events (id, org_id, at, actor_id, actor_name, access_via, client_id, action, subject_id)
           SELECT ?, ?, ?, ?, ?, ?, ?, 'share.created', ? WHERE EXISTS (SELECT 1 FROM profile_shares WHERE id = ? AND org_id = ?)`,
        )
        .bind(crypto.randomUUID(), caller.owner, now, caller.userId, caller.name, caller.accessVia, caller.clientId, id, id, caller.owner),
    ]);
  } catch (error) {
    if (isConstraintError(error, "profile_shares.profile_id")) throw conflict(`It is shared with ${email} already. Change their role instead.`);
    throw error;
  }
  if (!inserted?.results.length) throw conflict(`A profile can be shared with at most ${SHARES_PER_PROFILE} people. Remove someone first.`);
  const share: Share = { id, email, role: input.role, invitedBy: caller.email, createdAt: now, updatedAt: now };
  return { share, emailed: await tellShared(mail, caller, share, origin) };
}

/** Changes someone's role on the open profile. */
export async function updateShare(db: Db, caller: Caller, id: string, input: UpdateShare, now: number): Promise<Share> {
  const [updated] = await db.batch<ShareRow>([
    db
      .prepare(`UPDATE profile_shares SET role = ?, updated_at = ? WHERE id = ? AND org_id = ? AND profile_id = ? RETURNING ${SHARE_COLUMNS}`)
      .bind(input.role, now, id, caller.owner, caller.profileId),
    // Its audit event, only when a share was changed.
    db
      .prepare(
        `INSERT INTO audit_events (id, org_id, at, actor_id, actor_name, access_via, client_id, action, subject_id)
         SELECT ?, ?, ?, ?, ?, ?, ?, 'share.role_changed', ? WHERE EXISTS (SELECT 1 FROM profile_shares WHERE id = ? AND org_id = ? AND updated_at = ?)`,
      )
      .bind(crypto.randomUUID(), caller.owner, now, caller.userId, caller.name, caller.accessVia, caller.clientId, id, id, caller.owner, now),
  ]);
  const row = updated?.results[0];
  if (!row) throw notFound("Nobody with that share has this profile");
  return toShare(row);
}

/** Stops sharing the open profile with someone: an owner or admin removes anyone; anyone removes themselves. */
export async function removeShare(db: Db, caller: Caller, id: string, now: number): Promise<void> {
  const row = await db
    .prepare(`SELECT ${SHARE_COLUMNS} FROM profile_shares WHERE id = ? AND org_id = ? AND profile_id = ?`)
    .bind(id, caller.owner, caller.profileId)
    .first<ShareRow>();
  if (!row) throw notFound("Nobody with that share has this profile");
  const leaving = row.email === caller.email;
  if (!leaving && !caller.permissions.has("taxi.share")) throw forbidden("Only the profile's owner and its admins remove someone else");
  await db.batch([
    db.prepare("DELETE FROM profile_shares WHERE id = ? AND org_id = ?").bind(id, caller.owner),
    audit(db, caller, leaving ? "share.left" : "share.removed", id, now),
  ]);
}

/** Who someone is, in a sentence: their name and address, or the address alone. */
function named(name: string | null, email: string): string {
  return name ? `${name} (${email})` : email;
}

/** The e-mail that tells someone a profile is shared with them; false when it couldn't be sent. */
async function tellShared(mail: MailConfig | null, caller: Caller, share: Share, origin: string): Promise<boolean> {
  if (!mail) return false;
  const actor = named(caller.name, caller.email);
  const own = caller.owner === caller.email;
  const whose = own ? "their tax profile" : `the tax profile of ${named(caller.ownerName, caller.owner)}`;
  const role = PROFILE_ROLE_LABELS[share.role];
  const text = [
    `${actor} shared ${whose} with you on Taxi, as ${role}: ${SHARE_ROLE_DESCRIPTIONS[share.role]}`,
    "",
    `To open it, sign in to Insulin Apps with this address (${share.email}) and open Taxi: ${origin}/sharing`,
    "It is listed under Shared with you. Taxi prepares Canadian and US personal income tax returns.",
    "",
    "If you weren't expecting this, you can ignore this e-mail. You can leave a profile shared with you at any time, from Taxi's Sharing page.",
  ].join("\n");
  try {
    const response = await mail.fetch(mail.url, {
      method: "POST",
      headers: { authorization: `Bearer ${mail.token}`, "x-suger-organization-id": caller.tenantId, "content-type": "application/json" },
      body: JSON.stringify({ to: share.email, subject: `${caller.name ?? caller.email} shared a tax profile with you on Taxi`, text, replyTo: caller.email }),
      redirect: "manual",
    });
    if (response.status === 202) return true;
    logError("share_mail_refused", new ApiError("unavailable", `The mail relay answered ${response.status}`));
    return false;
  } catch (error) {
    logError("share_mail_failed", error);
    return false;
  }
}
