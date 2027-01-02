// A person's own AI agents in a personal app that opts in (DESIGN.md §2.6, §5.2): grants, codes and tokens in tables of
// their own, owned by the person only. Codes and tokens reach their owner through their grant, never a column of their
// own. Every statement that issues or uses one requires the grant unexpired, the account active with a confirmed address,
// and the grant's credential version still the account's (LIVE below), so a disconnect, a credential change, a
// suspension or the grant's end between two steps leaves nothing usable. Stored codes and tokens are SHA-256 only.
import { freshSql } from './fresh.ts'

/** The most live agents one person may have connected to one personal app. */
export const PERSONAL_GRANT_LIMIT = 20

/** Grant `g` is live at `now` (SQL): unexpired, its account active and confirmed, at the grant's credential version. */
function live(g: string, now: string): string {
  return `${g}.expires_at > ${now} AND EXISTS (SELECT 1 FROM users lu WHERE lu.id = ${g}.user_id AND lu.status = 'active'
    AND lu.email_verified_at IS NOT NULL AND lu.credential_version = ${g}.credential_version)`
}

/** A consent request as stored, read without consuming it (a personal decision decides first, DESIGN.md §6). */
export interface OpenRequest {
  client_id: string
  app: string
  redirect_uri: string
  code_challenge: string
  state: string | null
}

export function findOpenRequest(db: D1Database, idHash: string, sessionHash: string, now: number): Promise<OpenRequest | null> {
  return db.prepare(
    'SELECT client_id, app, redirect_uri, code_challenge, state FROM oauth_requests WHERE id_hash = ?1 AND session_hash = ?2 AND expires_at > ?3',
  ).bind(idHash, sessionHash, now).first<OpenRequest>()
}

/**
 * Allow, for a personal app: the grant, its code and the request's end, in one batch (DESIGN.md §6). The grant is made
 * only while the request is open for this session, the session fresh (a password, code, mailbox link or Confirm it's
 * you in the last ten minutes), the account active and confirmed at the session's credential version (copied into the
 * grant), and the person has fewer than 20 live grants for the app: all in its own statement, so two Allows at once
 * make one grant, and neither a stale Allow nor the twenty-first consumes the request. The code and the request's
 * deletion only with the grant. True when the grant was made.
 */
export async function insertPersonalGrantWithCode(db: D1Database, grant: {
  id: string; requestHash: string; sessionHash: string; access: 'VIEWER' | 'EDITOR'; now: number; expiresAt: number; codeHash: string; codeExpiresAt: number
}): Promise<boolean> {
  const [inserted] = await db.batch([
    db.prepare(
      `INSERT INTO personal_grants (id, client_id, user_id, app, access, credential_version, created_at, expires_at)
       SELECT ?1, r.client_id, s.user_id, r.app, ?4, u.credential_version, ?5, ?6
         FROM oauth_requests r
         JOIN sessions s ON s.id_hash = r.session_hash
         JOIN users u ON u.id = s.user_id AND u.status = 'active' AND u.email_verified_at IS NOT NULL AND u.credential_version = s.credential_version
        WHERE r.id_hash = ?2 AND r.session_hash = ?3 AND r.expires_at > ?5 AND s.expires_at > ?5 AND ${freshSql('s', '?5')}
          AND (SELECT COUNT(*) FROM personal_grants g WHERE g.user_id = s.user_id AND g.app = r.app AND g.expires_at > ?5) < ${PERSONAL_GRANT_LIMIT}
       RETURNING id`,
    ).bind(grant.id, grant.requestHash, grant.sessionHash, grant.access, grant.now, grant.expiresAt),
    db.prepare(
      `INSERT INTO personal_codes (code_hash, grant_id, redirect_uri, code_challenge, created_at, expires_at)
       SELECT ?1, ?2, r.redirect_uri, r.code_challenge, ?3, ?4 FROM oauth_requests r
        WHERE r.id_hash = ?5 AND EXISTS (SELECT 1 FROM personal_grants g WHERE g.id = ?2)`,
    ).bind(grant.codeHash, grant.id, grant.now, grant.codeExpiresAt, grant.requestHash),
    db.prepare('DELETE FROM oauth_requests WHERE id_hash = ?1 AND EXISTS (SELECT 1 FROM personal_grants g WHERE g.id = ?2)')
      .bind(grant.requestHash, grant.id),
  ])
  return (inserted?.results.length ?? 0) > 0
}

/** How many live grants the person has for the app (to say why an Allow made none). */
export async function countLivePersonalGrants(db: D1Database, userId: string, app: string, now: number): Promise<number> {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM personal_grants WHERE user_id = ?1 AND app = ?2 AND expires_at > ?3')
    .bind(userId, app, now).first<{ n: number }>()
  return row?.n ?? 0
}

/**
 * Uses a code once, if it was issued to `clientId` for `app` and its grant is live: what it was issued for, or null
 * (unknown, expired, used, another client's or app's: left unused).
 */
export function redeemPersonalCode(db: D1Database, codeHash: string, now: number, clientId: string, app: string): Promise<{ grant_id: string; redirect_uri: string; code_challenge: string } | null> {
  return db.prepare(
    `UPDATE personal_codes SET used_at = ?2
     WHERE code_hash = ?1 AND used_at IS NULL AND expires_at > ?2
       AND EXISTS (SELECT 1 FROM personal_grants g WHERE g.id = personal_codes.grant_id AND g.client_id = ?3 AND g.app = ?4 AND ${live('g', '?2')})
     RETURNING grant_id, redirect_uri, code_challenge`,
  ).bind(codeHash, now, clientId, app).first()
}

/** A code that was used before: its grant, which a replay ends. */
export async function usedPersonalCodeGrant(db: D1Database, codeHash: string): Promise<string | null> {
  const row = await db.prepare('SELECT grant_id FROM personal_codes WHERE code_hash = ?1 AND used_at IS NOT NULL').bind(codeHash).first<{ grant_id: string }>()
  return row?.grant_id ?? null
}

/** The app of the grant a code or token belongs to, for the opt-in check before anything is used. */
export async function personalAppOf(db: D1Database, table: 'code' | 'token', hash: string): Promise<string | null> {
  const row = table === 'code'
    ? await db.prepare('SELECT g.app FROM personal_codes c JOIN personal_grants g ON g.id = c.grant_id WHERE c.code_hash = ?1').bind(hash).first<{ app: string }>()
    : await db.prepare('SELECT g.app FROM personal_grant_tokens t JOIN personal_grants g ON g.id = t.grant_id WHERE t.token_hash = ?1').bind(hash).first<{ app: string }>()
  return row?.app ?? null
}

/** Uses a refresh token once (it rotates), if it was issued to `clientId` for `app` and its grant is live: its grant. */
export async function redeemPersonalRefresh(db: D1Database, hash: string, now: number, clientId: string, app: string): Promise<string | null> {
  const row = await db.prepare(
    `UPDATE personal_grant_tokens SET used_at = ?2
     WHERE token_hash = ?1 AND kind = 'refresh' AND used_at IS NULL AND expires_at > ?2
       AND EXISTS (SELECT 1 FROM personal_grants g WHERE g.id = personal_grant_tokens.grant_id AND g.client_id = ?3 AND g.app = ?4 AND ${live('g', '?2')})
     RETURNING grant_id`,
  ).bind(hash, now, clientId, app).first<{ grant_id: string }>()
  return row?.grant_id ?? null
}

/** A refresh token that was used before: its grant, which a reuse ends (it was copied, or the client is confused). */
export async function usedPersonalRefreshGrant(db: D1Database, hash: string): Promise<string | null> {
  const row = await db.prepare("SELECT grant_id FROM personal_grant_tokens WHERE token_hash = ?1 AND kind = 'refresh' AND used_at IS NOT NULL")
    .bind(hash).first<{ grant_id: string }>()
  return row?.grant_id ?? null
}

/**
 * An access token (an hour, or less when the grant ends sooner) and a refresh token (as long as the grant) for a live
 * grant, in one batch: each only while the grant is live. The grant's expiry when both were issued, else null (a
 * disconnect, a credential change or a suspension between the redemption and here).
 */
export async function issuePersonalTokens(db: D1Database, tokens: { accessHash: string; refreshHash: string; grantId: string; now: number; accessExpiresAt: number }): Promise<number | null> {
  const [access, refresh] = await db.batch([
    db.prepare(
      `INSERT INTO personal_grant_tokens (token_hash, grant_id, kind, created_at, expires_at)
       SELECT ?1, g.id, 'access', ?3, MIN(?4, g.expires_at) FROM personal_grants g WHERE g.id = ?2 AND ${live('g', '?3')}
       RETURNING expires_at`,
    ).bind(tokens.accessHash, tokens.grantId, tokens.now, tokens.accessExpiresAt),
    db.prepare(
      `INSERT INTO personal_grant_tokens (token_hash, grant_id, kind, created_at, expires_at)
       SELECT ?1, g.id, 'refresh', ?3, g.expires_at FROM personal_grants g WHERE g.id = ?2 AND ${live('g', '?3')}
       RETURNING expires_at`,
    ).bind(tokens.refreshHash, tokens.grantId, tokens.now),
  ])
  const accessRow = access?.results[0] as { expires_at?: number } | undefined
  const refreshRow = refresh?.results[0] as { expires_at?: number } | undefined
  if (typeof accessRow?.expires_at !== 'number' || typeof refreshRow?.expires_at !== 'number') {
    // Half a pair is no use to anyone: the access token alone goes too.
    await db.prepare('DELETE FROM personal_grant_tokens WHERE token_hash IN (?1, ?2)').bind(tokens.accessHash, tokens.refreshHash).run()
    return null
  }
  return accessRow.expires_at
}

/** A personal access token and whoever it acts for, in one statement (DESIGN.md §7): null unless all of it is live. */
export interface PersonalTokenRow {
  token_hash: string
  grant_id: string
  user_id: string
  app: string
  access: 'VIEWER' | 'EDITOR'
  expires_at: number
  last_used_at: number | null
  client_id: string
  client_name: string
  email: string
  name: string
}

export function findPersonalAccessToken(db: D1Database, hash: string, now: number, app: string): Promise<PersonalTokenRow | null> {
  return db.prepare(
    `SELECT t.token_hash, g.id AS grant_id, g.user_id, g.app, g.access, g.expires_at, g.last_used_at,
       c.id AS client_id, c.name AS client_name, u.email, u.name
     FROM personal_grant_tokens t
     JOIN personal_grants g ON g.id = t.grant_id
     JOIN oauth_clients c ON c.id = g.client_id
     JOIN users u ON u.id = g.user_id AND u.status = 'active' AND u.email_verified_at IS NOT NULL AND u.credential_version = g.credential_version
     WHERE t.token_hash = ?1 AND t.kind = 'access' AND t.expires_at > ?2 AND g.expires_at > ?2 AND g.app = ?3`,
  ).bind(hash, now, app).first<PersonalTokenRow>()
}

/** A personal token by hash with its grant and client (revocation, RFC 7009). */
export function findPersonalTokenOwner(db: D1Database, hash: string): Promise<{ kind: 'access' | 'refresh'; grant_id: string; client_id: string } | null> {
  return db.prepare(
    'SELECT t.kind, t.grant_id, g.client_id FROM personal_grant_tokens t JOIN personal_grants g ON g.id = t.grant_id WHERE t.token_hash = ?1',
  ).bind(hash).first()
}

/** Ends a grant: its codes and tokens go with it. */
export async function deletePersonalGrant(db: D1Database, id: string): Promise<void> {
  await db.prepare('DELETE FROM personal_grants WHERE id = ?1').bind(id).run()
}

export async function deletePersonalToken(db: D1Database, hash: string): Promise<void> {
  await db.prepare('DELETE FROM personal_grant_tokens WHERE token_hash = ?1').bind(hash).run()
}

/**
 * Notes an agent's use (at most once an hour, after the request), and its person as active then, unless the operators
 * suspended or disabled them meanwhile.
 */
export async function touchPersonalGrant(db: D1Database, id: string, now: number): Promise<void> {
  await db.batch([
    db.prepare('UPDATE personal_grants SET last_used_at = ?2 WHERE id = ?1').bind(id, now),
    db.prepare("UPDATE users SET last_active_at = ?2 WHERE status = 'active' AND id = (SELECT user_id FROM personal_grants WHERE id = ?1)").bind(id, now),
  ])
}

/** A person's live personal grant, with its client's self-given name, for the Connect AI page and Account → AI agents. */
export interface PersonalGrantRow {
  id: string
  client_id: string
  client_name: string
  app: string
  access: 'VIEWER' | 'EDITOR'
  created_at: number
  expires_at: number
  last_used_at: number | null
}

/** The person's live personal grants, newest first: for one app, or every app (`app` null). */
export async function listPersonalGrants(db: D1Database, list: { userId: string; app: string | null; now: number }): Promise<PersonalGrantRow[]> {
  const { results } = await db.prepare(
    `SELECT g.id, g.client_id, c.name AS client_name, g.app, g.access, g.created_at, g.expires_at, g.last_used_at
     FROM personal_grants g JOIN oauth_clients c ON c.id = g.client_id
     WHERE g.user_id = ?1 AND (?2 IS NULL OR g.app = ?2) AND g.expires_at > ?3 ORDER BY g.created_at DESC, g.id`,
  ).bind(list.userId, list.app, list.now).all<PersonalGrantRow>()
  return results
}

/** Disconnect: the person's own grant (in `app`, when given). Its codes and tokens go with it. False when it isn't theirs. */
export async function deleteOwnPersonalGrant(db: D1Database, grant: { id: string; userId: string; app: string | null }): Promise<boolean> {
  const row = await db.prepare('DELETE FROM personal_grants WHERE id = ?1 AND user_id = ?2 AND (?3 IS NULL OR app = ?3) RETURNING id')
    .bind(grant.id, grant.userId, grant.app).first()
  return row !== null
}

/** Disconnect all: every grant of the person in the app. */
export async function deleteAllPersonalGrants(db: D1Database, userId: string, app: string): Promise<void> {
  await db.prepare('DELETE FROM personal_grants WHERE user_id = ?1 AND app = ?2').bind(userId, app).run()
}

/** The bounded cleanup (housekeeping.ts): expired personal codes, tokens, grants and pending confirmations. */
export function prunePersonalStatements(db: D1Database, now: number, limit: number): D1PreparedStatement[] {
  return [
    db.prepare('DELETE FROM personal_codes WHERE code_hash IN (SELECT code_hash FROM personal_codes WHERE expires_at <= ?1 LIMIT ?2)').bind(now, limit),
    db.prepare('DELETE FROM personal_grant_tokens WHERE token_hash IN (SELECT token_hash FROM personal_grant_tokens WHERE expires_at <= ?1 LIMIT ?2)').bind(now, limit),
    db.prepare('DELETE FROM personal_grants WHERE id IN (SELECT id FROM personal_grants WHERE expires_at <= ?1 LIMIT ?2)').bind(now, limit),
    db.prepare('DELETE FROM session_confirmations WHERE session_hash IN (SELECT session_hash FROM session_confirmations WHERE expires_at <= ?1 LIMIT ?2)').bind(now, limit),
  ]
}
