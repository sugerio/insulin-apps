import { FRESH_MS, freshSql } from './fresh.ts'
import { notSsoRequired, providerAuthority, type SignInAuthority } from './sso.ts'

export { FRESH_MS, freshSql }

export interface SessionRow {
  id_hash: string
  user_id: string
  active_org_id: string | null
  credential_version: number
  created_at: number
  /** When the holder last proved a credential a stolen cookie doesn't give (DESIGN.md §5.1); null when never. */
  authenticated_at: number | null
  last_seen_at: number
  expires_at: number
  email: string
  name: string
  email_verified_at: number | null
  has_password: number
  /** Null when the session has no active organization or the user is no longer a member of it. */
  active_role: string | null
  /** The active organization's name, only with the membership (active_role). */
  active_org_name: string | null
}

export function findSession(db: D1Database, idHash: string, now: number): Promise<SessionRow | null> {
  return db.prepare(
    `SELECT s.id_hash, s.user_id, s.active_org_id, s.credential_version, s.created_at, s.authenticated_at, s.last_seen_at, s.expires_at,
       u.email, u.name, u.email_verified_at, (u.password_hash IS NOT NULL) AS has_password,
       m.role AS active_role, CASE WHEN m.role IS NULL THEN NULL ELSE o.name END AS active_org_name
     FROM sessions s
     JOIN users u ON u.id = s.user_id AND u.credential_version = s.credential_version AND u.status = 'active'
     LEFT JOIN orgs o ON o.id = s.active_org_id AND o.status = 'active'
     LEFT JOIN memberships m ON m.org_id = o.id AND m.user_id = s.user_id
     WHERE s.id_hash = ?1 AND s.expires_at > ?2`,
  ).bind(idHash, now).first<SessionRow>()
}

/**
 * What a sign-in's session or challenge insert must still find true (DESIGN.md §7): for single sign-on, the provider's
 * authority on the account's stored address `email`; for every other method, that requirement 4 doesn't cover it.
 */
export interface SignInCheck {
  method: 'password' | 'google' | 'reset' | 'verify' | 'sso'
  /** The account's stored address. */
  email: string
  /** Single sign-on's provider and the version the sign-in started under. */
  authority?: SignInAuthority | null
}

/**
 * The sign-in's condition on the users row (?2 is its id), with its parameters numbered from `at`: single sign-on
 * without a provider is refused.
 */
export function signInCondition(check: SignInCheck, at: number): { sql: string; params: (string | number)[] } {
  if (check.method === 'sso') {
    if (!check.authority) return { sql: '0', params: [] }
    const guard = providerAuthority(check.authority, check.email, at + 1)
    return { sql: `email = ?${at} AND ${guard.sql}`, params: [check.email, ...guard.params] }
  }
  const guard = notSsoRequired(check.email, at + 1)
  return { sql: `email = ?${at} AND ${guard.sql}`, params: [check.email, ...guard.params] }
}

/**
 * Creates a session under the credential version the sign-in verified, only if that is still the user's version and
 * the account is active: a password reset, a suspension or a disabling (DESIGN.md §11.3) that lands between the check
 * and this insert means no session. A sign-in (`signIn`) also needs its condition to hold in the same statement, so a
 * provider turned off, or requirement 4 turned on, a moment before still grants nothing; the session re-issued after a
 * credential change isn't a sign-in and has none. False in that case. The sign-in counts as activity. `activeOrgId`
 * becomes the session's organization only if the person is a member of it now, checked in the same statement: single
 * sign-on adds nobody (DESIGN.md §7), and someone removed meanwhile gets no active organization.
 *
 * `authenticatedAt` is when the holder proved a credential for this session (a password, a mailbox link or a two-step
 * code, in this request), or null (Google and single sign-on alone, DESIGN.md §5.1), or what the replaced session had.
 *
 * `replaces` (the hashes of the sessions the browser presented) end in the same batch, and only if the new session was
 * stored: a sign-in refused here leaves the browser's session as it was. D1 runs a batch as one transaction, so a
 * delete that fails takes the new session with it, and the request fails with nothing changed. The answer is read
 * back at the end of the batch (`idHash` is a fresh token's, so a row with it is this insert's), not from the
 * insert's `changes`, which also counts rows a trigger writes.
 */
export async function insertSession(db: D1Database, session: {
  idHash: string
  userId: string
  activeOrgId: string | null
  credentialVersion: number
  now: number
  expiresAt: number
  authenticatedAt: number | null
  signIn?: SignInCheck
  replaces?: string[]
}): Promise<boolean> {
  const condition = session.signIn ? signInCondition(session.signIn, 8) : { sql: '1', params: [] }
  const replaces = session.replaces ?? []
  const results = await db.batch([
    db.prepare(
      `INSERT INTO sessions (id_hash, user_id, active_org_id, credential_version, created_at, last_seen_at, expires_at, authenticated_at)
       SELECT ?1, ?2, (SELECT m.org_id FROM memberships m WHERE m.org_id = ?3 AND m.user_id = ?2), ?4, ?5, ?5, ?6, ?7
       FROM users WHERE id = ?2 AND credential_version = ?4 AND status = 'active' AND ${condition.sql}`,
    ).bind(session.idHash, session.userId, session.activeOrgId, session.credentialVersion, session.now, session.expiresAt,
      session.authenticatedAt, ...condition.params),
    ...(replaces.length
      ? [db.prepare(
        `DELETE FROM sessions WHERE id_hash IN (${replaces.map((_, i) => `?${i + 2}`).join(', ')}) AND id_hash <> ?1
           AND EXISTS (SELECT 1 FROM sessions WHERE id_hash = ?1)`,
      ).bind(session.idHash, ...replaces)]
      : []),
    db.prepare('UPDATE users SET last_active_at = ?2 WHERE id = ?1 AND EXISTS (SELECT 1 FROM sessions WHERE id_hash = ?3)')
      .bind(session.userId, session.now, session.idHash),
    activeOrgStamp(db, session.idHash, session.now),
    db.prepare('SELECT 1 AS stored FROM sessions WHERE id_hash = ?1').bind(session.idHash),
  ])
  return (results.at(-1)?.results.length ?? 0) > 0
}

/**
 * Notes the session's organization as active now, if it is still active and the person still a member: an
 * organization the operators suspended, or one the person left, never looks used (the console's "last active").
 */
function activeOrgStamp(db: D1Database, idHash: string, now: number): D1PreparedStatement {
  return db.prepare(
    `UPDATE orgs SET last_active_at = ?2 WHERE status = 'active' AND id = (
       SELECT s.active_org_id FROM sessions s JOIN memberships m ON m.org_id = s.active_org_id AND m.user_id = s.user_id
       WHERE s.id_hash = ?1)`,
  ).bind(idHash, now)
}

/**
 * Slides the session's expiry (at most once an hour), and notes the person and the session's organization as active
 * then: the operator console's "last active", to within an hour.
 */
export async function touchSession(db: D1Database, idHash: string, now: number, expiresAt: number): Promise<void> {
  await db.batch([
    db.prepare('UPDATE sessions SET last_seen_at = ?2, expires_at = ?3 WHERE id_hash = ?1').bind(idHash, now, expiresAt),
    db.prepare('UPDATE users SET last_active_at = ?2 WHERE id = (SELECT user_id FROM sessions WHERE id_hash = ?1)').bind(idHash, now),
    activeOrgStamp(db, idHash, now),
  ])
}

/** Moves the session to an organization (the caller checked the membership), which counts as using it. */
export async function setSessionOrg(db: D1Database, idHash: string, orgId: string, now: number): Promise<void> {
  await db.batch([
    db.prepare('UPDATE sessions SET active_org_id = ?2 WHERE id_hash = ?1').bind(idHash, orgId),
    activeOrgStamp(db, idHash, now),
  ])
}

export async function deleteSession(db: D1Database, idHash: string): Promise<void> {
  await db.prepare('DELETE FROM sessions WHERE id_hash = ?1').bind(idHash).run()
}

export function deleteUserSessionsStatement(db: D1Database, userId: string): D1PreparedStatement {
  return db.prepare('DELETE FROM sessions WHERE user_id = ?1').bind(userId)
}

/** Deletes up to `limit` expired sessions (housekeeping). */
export function pruneSessionsStatement(db: D1Database, now: number, limit: number): D1PreparedStatement {
  return db.prepare('DELETE FROM sessions WHERE id_hash IN (SELECT id_hash FROM sessions WHERE expires_at <= ?1 LIMIT ?2)')
    .bind(now, limit)
}

// --- Confirm it's you (DESIGN.md §5.1) ----------------------------------------------------------------------------
// It only ever makes an existing session fresh: it never creates or replaces one. Every statement below names the
// exact session, user and credential version it acts for, and carries the way's own condition, so an organization
// that turns a way off, a provider losing its authority or a credential change at any moment grants nothing.

/** A pending confirmation through Google or single sign-on, with its account's stored address and Google subject. */
export interface ConfirmationRow {
  session_hash: string
  user_id: string
  credential_version: number
  method: 'google' | 'sso'
  connection_id: string | null
  connection_version: number | null
  request_hash: string
  return_to: string
  factor_at: number | null
  expires_at: number
  email: string
  google_sub: string | null
}

/** How a confirmation proves the person (what decides the condition it carries). */
export type ConfirmMethod =
  | { method: 'password' | 'google'; email: string }
  | { method: 'sso'; email: string; authority: SignInAuthority }

/**
 * The way's condition on users row `u`, with its parameters numbered from `at`: the account's stored address is `email`
 * and, for a password or Google, requirement 4 doesn't cover it; for single sign-on, the provider has authority over it
 * at the version the confirmation started under.
 */
function methodCondition(way: ConfirmMethod, at: number): { sql: string; params: (string | number)[] } {
  const guard = way.method === 'sso' ? providerAuthority(way.authority, way.email, at + 1) : notSsoRequired(way.email, at + 1)
  return { sql: `u.email = ?${at} AND ${guard.sql}`, params: [way.email, ...guard.params] }
}

const CONFIRMATION_COLUMNS = `c.session_hash, c.user_id, c.credential_version, c.method, c.connection_id, c.connection_version, c.request_hash,
  c.return_to, c.factor_at, c.expires_at, u.email, u.google_sub`

/** The live confirmation a provider's callback answers (by its request's hash), with its account; null otherwise. */
export function findConfirmation(db: D1Database, requestHash: string, now: number): Promise<ConfirmationRow | null> {
  return db.prepare(
    `SELECT ${CONFIRMATION_COLUMNS} FROM session_confirmations c JOIN users u ON u.id = c.user_id
     WHERE c.request_hash = ?1 AND c.expires_at > ?2`,
  ).bind(requestHash, now).first<ConfirmationRow>()
}

/** The session's live confirmation waiting for its two-step code (its provider step done in the last ten minutes). */
export function findCodeConfirmation(db: D1Database, sessionHash: string, now: number): Promise<ConfirmationRow | null> {
  return db.prepare(
    `SELECT ${CONFIRMATION_COLUMNS} FROM session_confirmations c JOIN users u ON u.id = c.user_id
     WHERE c.session_hash = ?1 AND c.expires_at > ?2 AND c.factor_at IS NOT NULL AND c.factor_at > ?2 - ${FRESH_MS}`,
  ).bind(sessionHash, now).first<ConfirmationRow>()
}

/**
 * Records a confirmation through Google or single sign-on for the session, replacing any earlier one of it (whose flow
 * then can't complete: its request no longer matches), while the session and its account are still at the version the
 * request read. The statement, for the caller's batch.
 */
export function startConfirmationStatement(db: D1Database, start: {
  sessionHash: string; userId: string; credentialVersion: number; method: 'google' | 'sso'; authority: SignInAuthority | null
  requestHash: string; returnTo: string; now: number; expiresAt: number
}): D1PreparedStatement {
  return db.prepare(
    `INSERT OR REPLACE INTO session_confirmations (session_hash, user_id, credential_version, method, connection_id, connection_version, request_hash,
       return_to, factor_at, created_at, expires_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, NULL, ?9, ?10
     WHERE EXISTS (SELECT 1 FROM sessions s JOIN users u ON u.id = s.user_id AND u.credential_version = s.credential_version AND u.status = 'active'
                   WHERE s.id_hash = ?1 AND s.user_id = ?2 AND s.credential_version = ?3 AND s.expires_at > ?9)`,
  ).bind(start.sessionHash, start.userId, start.credentialVersion, start.method, start.authority?.provider ?? null, start.authority?.version ?? null,
    start.requestHash, start.returnTo, start.now, start.expiresAt)
}

/** Whether the confirmation for `requestHash` is stored now (read back after its batch). */
export async function confirmationStored(db: D1Database, requestHash: string): Promise<boolean> {
  return (await db.prepare('SELECT 1 AS found FROM session_confirmations WHERE request_hash = ?1').bind(requestHash).first()) !== null
}

/**
 * Confirm it's you with the password (and the code, when two-step sign-in is on): the session is fresh from `now`, in
 * one statement, only while it and its account are still as the request found them and password sign-in is still
 * allowed for the address (requirement 4). False otherwise.
 */
export async function confirmWithPassword(db: D1Database, confirm: { idHash: string; userId: string; credentialVersion: number; email: string; now: number }): Promise<boolean> {
  const condition = methodCondition({ method: 'password', email: confirm.email }, 5)
  // RETURNING says what this statement changed (D1's `changes` can count more than its own rows).
  const updated = await db.prepare(
    `UPDATE sessions SET authenticated_at = ?4
     WHERE id_hash = ?1 AND user_id = ?2 AND credential_version = ?3 AND expires_at > ?4
       AND EXISTS (SELECT 1 FROM users u WHERE u.id = ?2 AND u.status = 'active' AND u.email_verified_at IS NOT NULL
                     AND u.credential_version = ?3 AND ${condition.sql})
     RETURNING id_hash`,
  ).bind(confirm.idHash, confirm.userId, confirm.credentialVersion, confirm.now, ...condition.params).first()
  return updated !== null
}

/**
 * Completes a confirmation: the provider's answer without two-step sign-in (`step` 'provider', `at` the provider's
 * instant), or the code after it (`step` 'code', `at` now). One batch bound to that pending confirmation: the session
 * records `at` only while the confirmation is live, at its step, and its way's condition holds; then the confirmation
 * goes, only with it. Two completions at once: the first consumes it, the second changes nothing and gets false. True
 * only for the call whose batch consumed it.
 */
export async function completeConfirmation(db: D1Database, done: { row: ConfirmationRow; way: ConfirmMethod; step: 'provider' | 'code'; at: number; now: number }): Promise<boolean> {
  const { row } = done
  const stepCondition = done.step === 'provider' ? 'c.factor_at IS NULL' : `c.factor_at IS NOT NULL AND c.factor_at > ?4 - ${FRESH_MS}`
  const condition = methodCondition(done.way, 8)
  const [updated, consumed] = await db.batch([
    db.prepare(
      `UPDATE sessions SET authenticated_at = ?5
       WHERE id_hash = ?1 AND user_id = ?2 AND credential_version = ?3 AND expires_at > ?4
         AND EXISTS (SELECT 1 FROM session_confirmations c
                       JOIN users u ON u.id = c.user_id AND u.status = 'active' AND u.email_verified_at IS NOT NULL
                                    AND u.credential_version = c.credential_version
                      WHERE c.session_hash = ?1 AND c.user_id = ?2 AND c.credential_version = ?3 AND c.request_hash = ?6
                        AND c.method = ?7 AND c.expires_at > ?4 AND ${stepCondition} AND ${condition.sql})
       RETURNING id_hash`,
    ).bind(row.session_hash, row.user_id, row.credential_version, done.now, done.at, row.request_hash, row.method, ...condition.params),
    db.prepare(
      `DELETE FROM session_confirmations WHERE session_hash = ?1 AND request_hash = ?2
         AND EXISTS (SELECT 1 FROM sessions s WHERE s.id_hash = ?1 AND s.authenticated_at = ?3)
       RETURNING session_hash`,
    ).bind(row.session_hash, row.request_hash, done.at),
  ])
  return (updated?.results.length ?? 0) > 0 && (consumed?.results.length ?? 0) > 0
}

/**
 * The provider's answer with two-step sign-in on: the confirmation records its first factor at `now` (the code comes
 * next), under the same conditions as a completion. False when it didn't.
 */
export async function confirmFirstFactor(db: D1Database, done: { row: ConfirmationRow; way: ConfirmMethod; now: number }): Promise<boolean> {
  const { row } = done
  const condition = methodCondition(done.way, 6)
  const updated = await db.prepare(
    `UPDATE session_confirmations SET factor_at = ?4
     WHERE session_hash = ?1 AND request_hash = ?2 AND method = ?3 AND factor_at IS NULL AND expires_at > ?4
       AND credential_version = ?5 AND credential_version = (SELECT s.credential_version FROM sessions s WHERE s.id_hash = ?1 AND s.expires_at > ?4)
       AND EXISTS (SELECT 1 FROM users u WHERE u.id = session_confirmations.user_id AND u.status = 'active' AND u.email_verified_at IS NOT NULL
                     AND u.credential_version = session_confirmations.credential_version AND ${condition.sql})
     RETURNING session_hash`,
  ).bind(row.session_hash, row.request_hash, row.method, done.now, row.credential_version, ...condition.params).first()
  return updated !== null
}
