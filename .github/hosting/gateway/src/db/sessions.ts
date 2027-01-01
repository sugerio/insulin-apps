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
