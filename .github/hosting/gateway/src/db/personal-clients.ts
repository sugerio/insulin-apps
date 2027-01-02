// A person's own API clients in a personal app that opts in (DESIGN.md §2.6, §5.3.2): OAuth client-credentials clients
// owned by the person only, with the access they chose (Viewer or Editor), and their one-hour access tokens, which reach
// their owner through their client, never a column of their own. Secrets and tokens are stored as SHA-256 only.
//
// Every write names the request's session in its own statement (`live` below), and the writes that make a secret or
// raise the access also its fresh sign-in (`fresh`): a session that ended, or whose credential version changed, between
// the page load and the write writes nothing, and the person comes from the session, never from the form. Issuance and
// use check the owner (active, confirmed, at the client's credential version) and the secret in the same statement, so
// a rotation, a revocation, a credential change or a suspension between two steps leaves nothing usable.
import { freshSql } from './fresh.ts'

/** The most API clients one person may have for one personal app, counted in the insert. */
export const PERSONAL_CLIENT_LIMIT = 5

/** The account of session `?s` at `?now` (SQL): active, confirmed, at the session's credential version; else none. */
function live(s: string, now: string): string {
  return `(SELECT s.user_id FROM sessions s JOIN users u ON u.id = s.user_id AND u.status = 'active' AND u.email_verified_at IS NOT NULL
    AND u.credential_version = s.credential_version WHERE s.id_hash = ${s} AND s.expires_at > ${now})`
}

/** As `live`, for a session whose holder proved a credential in the last ten minutes (db/fresh.ts). */
function fresh(s: string, now: string): string {
  return `(SELECT s.user_id FROM sessions s JOIN users u ON u.id = s.user_id AND u.status = 'active' AND u.email_verified_at IS NOT NULL
    AND u.credential_version = s.credential_version WHERE s.id_hash = ${s} AND s.expires_at > ${now} AND ${freshSql('s', now)})`
}

/** A client as the person's API access page lists it: never a secret or a hash, only whether they exist. */
export interface PersonalClientRow {
  id: string
  name: string
  access: 'VIEWER' | 'EDITOR'
  client_id: string
  needs_secret: 0 | 1
  previous_secret_expires_at: number | null
  created_at: number
  rotated_at: number | null
  last_used_at: number | null
}

const CLIENT_COLUMNS = 'id, name, access, client_id, needs_secret, previous_secret_expires_at, created_at, rotated_at, last_used_at'

/** The person's clients for one app, oldest first. */
export async function listPersonalClients(db: D1Database, userId: string, app: string): Promise<PersonalClientRow[]> {
  const { results } = await db.prepare(`SELECT ${CLIENT_COLUMNS} FROM personal_clients WHERE user_id = ?1 AND app = ?2 ORDER BY created_at, id`)
    .bind(userId, app).all<PersonalClientRow>()
  return results
}

/** One of the person's own clients for this app, or null: another person's, or another app's, is the same as none. */
export function findOwnPersonalClient(db: D1Database, client: { id: string; userId: string; app: string }): Promise<PersonalClientRow | null> {
  return db.prepare(`SELECT ${CLIENT_COLUMNS} FROM personal_clients WHERE id = ?1 AND user_id = ?2 AND app = ?3`)
    .bind(client.id, client.userId, client.app).first<PersonalClientRow>()
}

export async function countPersonalClients(db: D1Database, userId: string, app: string): Promise<number> {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM personal_clients WHERE user_id = ?1 AND app = ?2').bind(userId, app).first<{ n: number }>()
  return row?.n ?? 0
}

/** Whether session `sessionHash` is still live at `now`, and whether it is fresh: to say why a write changed nothing. */
export async function sessionStanding(db: D1Database, sessionHash: string, now: number): Promise<{ live: boolean; fresh: boolean }> {
  const row = await db.prepare(`SELECT ${live('?1', '?2')} AS live, ${fresh('?1', '?2')} AS fresh`).bind(sessionHash, now)
    .first<{ live: string | null; fresh: string | null }>()
  return { live: Boolean(row?.live), fresh: Boolean(row?.fresh) }
}

/**
 * Create: the owner and the credential version from the fresh session, the cap counted in the insert, so two creates
 * at four make one client. True when it was made.
 */
export async function insertPersonalClient(db: D1Database, client: {
  id: string; sessionHash: string; app: string; name: string; access: 'VIEWER' | 'EDITOR'; clientId: string; secretHash: string; now: number
}): Promise<boolean> {
  const result = await db.prepare(
    `INSERT INTO personal_clients (id, user_id, app, name, access, client_id, secret_hash, credential_version, created_at)
     SELECT ?1, s.user_id, ?3, ?4, ?5, ?6, ?7, u.credential_version, ?8
       FROM sessions s
       JOIN users u ON u.id = s.user_id AND u.status = 'active' AND u.email_verified_at IS NOT NULL AND u.credential_version = s.credential_version
      WHERE s.id_hash = ?2 AND s.expires_at > ?8 AND ${freshSql('s', '?8')}
        AND (SELECT COUNT(*) FROM personal_clients c WHERE c.user_id = s.user_id AND c.app = ?3) < ${PERSONAL_CLIENT_LIMIT}`,
  ).bind(client.id, client.sessionHash, client.app, client.name, client.access, client.clientId, client.secretHash, client.now).run()
  return result.meta.changes > 0
}

/**
 * Rotate: the current secret becomes the previous one, valid until `previousExpiresAt` (SET reads the row's old values),
 * so a previous one still valid is pushed out. Only a client with a secret, for the fresh session's person, made under
 * the account's credential version. True when rotated.
 */
export async function rotatePersonalClient(db: D1Database, client: {
  id: string; sessionHash: string; app: string; secretHash: string; previousExpiresAt: number; now: number
}): Promise<boolean> {
  const result = await db.prepare(
    `UPDATE personal_clients
        SET previous_secret_hash = secret_hash, previous_secret_expires_at = ?5, secret_hash = ?4, rotated_at = ?6
      WHERE id = ?1 AND app = ?3 AND needs_secret = 0
        AND user_id = ${fresh('?2', '?6')}
        AND credential_version = (SELECT u.credential_version FROM users u WHERE u.id = personal_clients.user_id)`,
  ).bind(client.id, client.sessionHash, client.app, client.secretHash, client.previousExpiresAt, client.now).run()
  return result.meta.changes > 0
}

/** New secret: only for a client that needs one, made under the account's credential version now. True when made. */
export async function newPersonalClientSecret(db: D1Database, client: { id: string; sessionHash: string; app: string; secretHash: string; now: number }): Promise<boolean> {
  const result = await db.prepare(
    `UPDATE personal_clients
        SET secret_hash = ?4, needs_secret = 0, rotated_at = ?5,
            credential_version = (SELECT u.credential_version FROM users u WHERE u.id = personal_clients.user_id)
      WHERE id = ?1 AND app = ?3 AND needs_secret = 1
        AND user_id = ${fresh('?2', '?5')}`,
  ).bind(client.id, client.sessionHash, client.app, client.secretHash, client.now).run()
  return result.meta.changes > 0
}

/**
 * Edit: a rename, a lowering to Viewer (neither needs a fresh sign-in), or a raise to Editor (which does). Asked for
 * Editor, one batch, which D1 runs as one transaction: first the raise, which only a Viewer client and a fresh session
 * pass, so a changed row there is the raise itself; then the rename of a client that is an Editor. `raised`, `saved`
 * (renamed or lowered), or null when nothing changed.
 */
export async function editPersonalClient(db: D1Database, client: {
  id: string; sessionHash: string; app: string; name: string; access: 'VIEWER' | 'EDITOR'; now: number
}): Promise<'raised' | 'saved' | null> {
  if (client.access === 'VIEWER') {
    const result = await db.prepare(`UPDATE personal_clients SET name = ?4, access = 'VIEWER' WHERE id = ?1 AND app = ?3 AND user_id = ${live('?2', '?5')}`)
      .bind(client.id, client.sessionHash, client.app, client.name, client.now).run()
    return result.meta.changes > 0 ? 'saved' : null
  }
  const [raise, rename] = await db.batch([
    db.prepare(`UPDATE personal_clients SET name = ?4, access = 'EDITOR' WHERE id = ?1 AND app = ?3 AND access = 'VIEWER' AND user_id = ${fresh('?2', '?5')}`)
      .bind(client.id, client.sessionHash, client.app, client.name, client.now),
    db.prepare(`UPDATE personal_clients SET name = ?4 WHERE id = ?1 AND app = ?3 AND access = 'EDITOR' AND user_id = ${live('?2', '?5')}`)
      .bind(client.id, client.sessionHash, client.app, client.name, client.now),
  ])
  if ((raise?.meta.changes ?? 0) > 0) return 'raised'
  return (rename?.meta.changes ?? 0) > 0 ? 'saved' : null
}

/** Revoke previous secret now: it, and the tokens it issued, stop at once (they are checked against it at each use). */
export async function revokePreviousPersonalSecret(db: D1Database, client: { id: string; sessionHash: string; app: string; now: number }): Promise<boolean> {
  const result = await db.prepare(
    `UPDATE personal_clients SET previous_secret_hash = NULL, previous_secret_expires_at = NULL
      WHERE id = ?1 AND app = ?3 AND previous_secret_hash IS NOT NULL AND user_id = ${live('?2', '?4')}`,
  ).bind(client.id, client.sessionHash, client.app, client.now).run()
  return result.meta.changes > 0
}

/** Delete: the client and, by cascade, its tokens. */
export async function deletePersonalClient(db: D1Database, client: { id: string; sessionHash: string; app: string; now: number }): Promise<boolean> {
  const result = await db.prepare(`DELETE FROM personal_clients WHERE id = ?1 AND app = ?3 AND user_id = ${live('?2', '?4')}`)
    .bind(client.id, client.sessionHash, client.app, client.now).run()
  return result.meta.changes > 0
}

/** What the token endpoint reads by client id, before it checks the app's opt-in and then the secret. */
export interface PersonalClientCredentialRow {
  id: string
  user_id: string
  app: string
  secret_hash: string | null
  previous_secret_hash: string | null
  previous_secret_expires_at: number | null
}

export function findPersonalClientByClientId(db: D1Database, clientId: string): Promise<PersonalClientCredentialRow | null> {
  return db.prepare('SELECT id, user_id, app, secret_hash, previous_secret_hash, previous_secret_expires_at FROM personal_clients WHERE client_id = ?1')
    .bind(clientId).first<PersonalClientCredentialRow>()
}

/**
 * An access token for a client, recording the secret that issued it, only while that secret is still one of the
 * client's valid ones and its owner is active, confirmed and at the client's credential version (all in the statement):
 * a second rotation, Revoke previous secret now, a credential change, a disable or a suspension between the caller's
 * check and here issues nothing. True when issued.
 */
export async function issuePersonalClientToken(db: D1Database, token: {
  hash: string; clientRowId: string; secretHash: string; now: number; expiresAt: number; app: string
}): Promise<boolean> {
  const result = await db.prepare(
    `INSERT INTO personal_client_tokens (token_hash, personal_client_id, kind, client_secret_hash, created_at, expires_at)
     SELECT ?1, c.id, 'access', ?3, ?4, ?5
       FROM personal_clients c
       JOIN users u ON u.id = c.user_id AND u.status = 'active' AND u.email_verified_at IS NOT NULL AND u.credential_version = c.credential_version
      WHERE c.id = ?2 AND c.app = ?6 AND c.needs_secret = 0
        AND (c.secret_hash = ?3 OR (c.previous_secret_hash = ?3 AND c.previous_secret_expires_at > ?4))`,
  ).bind(token.hash, token.clientRowId, token.secretHash, token.now, token.expiresAt, token.app).run()
  return result.meta.changes > 0
}

/** A personal client's access token and whoever it acts for, in one statement (DESIGN.md §5.3.2): null unless all of it is live. */
export interface PersonalClientTokenRow {
  id: string
  client_id: string
  client_name: string
  access: 'VIEWER' | 'EDITOR'
  last_used_at: number | null
  user_id: string
  email: string
  user_name: string
}

/**
 * The token live, for this app, of a client that doesn't need a new secret, issued by a secret that still works, its
 * owner active, confirmed and at the client's credential version. The access is read from the client at each request.
 */
export function findPersonalClientToken(db: D1Database, hash: string, now: number, app: string): Promise<PersonalClientTokenRow | null> {
  return db.prepare(
    `SELECT c.id, c.client_id, c.name AS client_name, c.access, c.last_used_at, c.user_id, u.email, u.name AS user_name
       FROM personal_client_tokens t
       JOIN personal_clients c ON c.id = t.personal_client_id
       JOIN users u ON u.id = c.user_id AND u.status = 'active' AND u.email_verified_at IS NOT NULL AND u.credential_version = c.credential_version
      WHERE t.token_hash = ?1 AND t.kind = 'access' AND t.expires_at > ?2 AND c.app = ?3 AND c.needs_secret = 0
        AND (t.client_secret_hash = c.secret_hash OR (t.client_secret_hash = c.previous_secret_hash AND c.previous_secret_expires_at > ?2))`,
  ).bind(hash, now, app).first<PersonalClientTokenRow>()
}

/**
 * Revocation (RFC 7009) in one statement: the token, if the presented client id and secret (current, or previous
 * within its 24 hours) are its client's, checked where it is deleted. The client's row id when one went, else null.
 */
export async function revokePersonalClientToken(db: D1Database, token: { hash: string; clientId: string; secretHash: string; now: number }): Promise<string | null> {
  const row = await db.prepare(
    `DELETE FROM personal_client_tokens
      WHERE token_hash = ?1
        AND EXISTS (SELECT 1 FROM personal_clients c
                     WHERE c.id = personal_client_tokens.personal_client_id AND c.client_id = ?2
                       AND (c.secret_hash = ?3 OR (c.previous_secret_hash = ?3 AND c.previous_secret_expires_at > ?4)))
      RETURNING personal_client_id`,
  ).bind(token.hash, token.clientId, token.secretHash, token.now).first<{ personal_client_id: string }>()
  return row?.personal_client_id ?? null
}

/**
 * Notes a client's use (at most once an hour, after the request), and its person as active then, unless the operators
 * suspended or disabled them meanwhile.
 */
export async function touchPersonalClient(db: D1Database, id: string, now: number): Promise<void> {
  await db.batch([
    db.prepare('UPDATE personal_clients SET last_used_at = ?2 WHERE id = ?1').bind(id, now),
    db.prepare("UPDATE users SET last_active_at = ?2 WHERE status = 'active' AND id = (SELECT user_id FROM personal_clients WHERE id = ?1)").bind(id, now),
  ])
}

/**
 * The bounded cleanup (housekeeping.ts): expired tokens (those whose secret ended early too, unusable meanwhile) and
 * expired previous secrets. Clients don't expire: one lasts until the person deletes it.
 */
export function prunePersonalClientStatements(db: D1Database, now: number, limit: number): D1PreparedStatement[] {
  return [
    db.prepare('DELETE FROM personal_client_tokens WHERE token_hash IN (SELECT token_hash FROM personal_client_tokens WHERE expires_at <= ?1 LIMIT ?2)').bind(now, limit),
    db.prepare(
      'UPDATE personal_clients SET previous_secret_hash = NULL, previous_secret_expires_at = NULL WHERE id IN (SELECT id FROM personal_clients WHERE previous_secret_expires_at <= ?1 LIMIT ?2)',
    ).bind(now, limit),
  ]
}
