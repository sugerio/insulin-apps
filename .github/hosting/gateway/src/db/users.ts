import { log, logError } from '../log.ts'
import { emailKey } from '../owner-domain.ts'
import { freshSql } from './fresh.ts'

export interface UserRow {
  id: string
  /** As normalizeEmail gave it: what the apps receive and where mail goes. */
  email: string
  /**
   * emailKey(email), what accounts are matched by (DESIGN.md §5.1); null until the fill reaches a row that migration
   * 0014 couldn't key (a domain not in ASCII) or that the previous release wrote.
   */
  email_key: string | null
  name: string
  password_hash: string | null
  email_verified_at: number | null
  google_sub: string | null
  /**
   * How many organizations the user has created, as a record. It used to be a per-account limit; organizations are now
   * limited per owner domain instead (db/orgs.ts createOrg), and nothing limits by this count.
   */
  orgs_created: number
  /** Raised by every password set, change or reset and other security changes; sessions must match it. */
  credential_version: number
  /** Set by the operator console (DESIGN.md §11.3): a suspended or disabled account can't sign in or act. */
  status: AccountStatus
  last_active_at: number | null
  created_at: number
  updated_at: number
}

export type AccountStatus = 'active' | 'suspended' | 'disabled'

/**
 * The conditions on an address's key (DESIGN.md §5.1) for statements that create, confirm or decide by it, as SQL with
 * their parameters numbered from `at`: the key (?at) and the bounds of its local part (?at+1 `local@`, ?at+2 `localA`;
 * under BINARY collation every address `local@…`, and nothing else, falls between them, `@` and `A` being adjacent).
 * - READY: no row with this local part is still without its key, so every account the key may reach is keyed. Until
 *   the fill gets there, a write that would create or confirm an account waits, and a read counts the exact spelling
 *   only.
 * - FREE: no confirmed account holds the key. Only then may an account become, or be inserted, confirmed: a confirmed
 *   account owns its key; an unconfirmed one only its own spelling.
 */
export function keyGuards(email: string, at: number): { ready: string; free: string; params: [string, string, string] } {
  const key = emailKey(email)
  const local = key.slice(0, key.lastIndexOf('@'))
  return {
    ready: `NOT EXISTS (SELECT 1 FROM users kr WHERE kr.email_key IS NULL AND kr.email >= ?${at + 1} AND kr.email < ?${at + 2})`,
    free: `NOT EXISTS (SELECT 1 FROM users kf WHERE kf.email_key = ?${at} AND kf.email_verified_at IS NOT NULL)`,
    params: [key, `${local}@`, `${local}A`],
  }
}

/** READY (keyGuards) for `email`, alone. */
export async function keyReady(db: D1Database, email: string): Promise<boolean> {
  const guards = keyGuards(email, 1)
  const row = await db.prepare(`SELECT (${guards.ready}) AS ready`).bind(...guards.params).first<{ ready: number }>()
  return Boolean(row?.ready)
}

export interface Resolved {
  user: UserRow | null
  /** Two or more confirmed accounts holding the address's key, none with its exact spelling: their ids. */
  pair: string[] | null
  /** False while a row with the address's local part has no key yet: only the exact spelling counted. */
  ready: boolean
}

/**
 * What an address reaches (DESIGN.md §5.1), in this order: the confirmed account whose stored address is the typed one;
 * else, once every row with its local part has its key, the one confirmed account with the typed address's key (two or
 * more are a pair: none is chosen, and `account_pair` is logged with their ids); else the unconfirmed account with
 * exactly the typed spelling; else none.
 */
export async function resolveAddress(db: D1Database, email: string): Promise<Resolved> {
  const guards = keyGuards(email, 1)
  const [rows, readiness] = await db.batch([
    db.prepare('SELECT * FROM users WHERE email = ?2 OR (email_key = ?1 AND email_verified_at IS NOT NULL) ORDER BY id')
      .bind(guards.params[0], email),
    db.prepare(`SELECT (${guards.ready}) AS ready`).bind(...guards.params),
  ])
  const found = (rows?.results ?? []) as UserRow[]
  const ready = Boolean((readiness?.results[0] as { ready?: number } | undefined)?.ready)
  const exact = found.find((user) => user.email === email) ?? null
  if (exact && exact.email_verified_at !== null) return { user: exact, pair: null, ready }
  if (ready) {
    const holders = found.filter((user) => user.email_key === guards.params[0] && user.email_verified_at !== null)
    if (holders.length === 1) return { user: holders[0]!, pair: null, ready }
    if (holders.length > 1) {
      log('account_pair', { users: holders.map((user) => user.id).join(' ') })
      return { user: exact, pair: holders.map((user) => user.id), ready }
    }
  }
  return { user: exact, pair: null, ready }
}

/** The account an address reaches (resolveAddress), or null. */
export async function findUserByAddress(db: D1Database, email: string): Promise<UserRow | null> {
  return (await resolveAddress(db, email)).user
}

export function findUserById(db: D1Database, id: string): Promise<UserRow | null> {
  return db.prepare('SELECT * FROM users WHERE id = ?1').bind(id).first<UserRow>()
}

export function findUserByGoogleSub(db: D1Database, sub: string): Promise<UserRow | null> {
  return db.prepare('SELECT * FROM users WHERE google_sub = ?1').bind(sub).first<UserRow>()
}

/**
 * Inserts a user with its key, only while no confirmed account holds that key and every row with its local part has
 * its key (keyGuards). 'exists' when the address or the Google subject is taken, or a confirmed account holds the key;
 * 'not_ready' while a row with the local part has no key yet (try again in a minute).
 */
export async function insertUser(db: D1Database, user: {
  id: string
  email: string
  name: string
  passwordHash: string | null
  verifiedAt: number | null
  googleSub: string | null
  now: number
}): Promise<'inserted' | 'exists' | 'not_ready'> {
  const guards = keyGuards(user.email, 8)
  const ready = keyGuards(user.email, 1)
  const [inserted, readiness] = await db.batch([
    db.prepare(
      `INSERT INTO users (id, email, email_key, name, password_hash, email_verified_at, google_sub, created_at, updated_at)
       SELECT ?1, ?2, ?8, ?3, ?4, ?5, ?6, ?7, ?7 WHERE ${guards.ready} AND ${guards.free}
       ON CONFLICT DO NOTHING`,
    ).bind(user.id, user.email, user.name, user.passwordHash, user.verifiedAt, user.googleSub, user.now, ...guards.params),
    db.prepare(`SELECT (${ready.ready}) AS ready`).bind(...ready.params),
  ])
  if ((inserted?.meta.changes ?? 0) > 0) return 'inserted'
  return (readiness?.results[0] as { ready?: number } | undefined)?.ready ? 'exists' : 'not_ready'
}

export async function setUserName(db: D1Database, id: string, name: string, now: number): Promise<void> {
  await db.prepare('UPDATE users SET name = ?2, updated_at = ?3 WHERE id = ?1').bind(id, name, now).run()
}

/**
 * Sets a password (a change, or a first password) only if the credential version is still the one the request
 * verified, and raises it. In the same transaction the current session moves to the new version and every other
 * session ends. False when the credentials changed meanwhile: a reset that landed after this request verified the
 * old password is never overwritten.
 */
export async function changePassword(db: D1Database, change: {
  userId: string
  passwordHash: string
  verifiedVersion: number
  sessionHash: string
  now: number
}): Promise<boolean> {
  // The fresh hash has a random salt, so "the user now has this hash" tells the later statements that the first won.
  // A first password (the account had none) needs this session fresh, in the statement itself (DESIGN.md §5.1): a
  // stolen session can't give itself a password and then pass Confirm it's you with it, nor one that stopped being
  // fresh, ended or changed version since the check.
  const [updated] = await db.batch([
    db.prepare(
      `UPDATE users SET password_hash = ?2, credential_version = credential_version + 1, updated_at = ?4
       WHERE id = ?1 AND credential_version = ?3
         AND (password_hash IS NOT NULL OR EXISTS (SELECT 1 FROM sessions s WHERE s.id_hash = ?5 AND s.user_id = ?1
           AND s.credential_version = ?3 AND s.expires_at > ?4 AND ${freshSql('s', '?4')}))`,
    ).bind(change.userId, change.passwordHash, change.verifiedVersion, change.now, change.sessionHash),
    db.prepare(
      `UPDATE sessions SET credential_version = credential_version + 1
       WHERE id_hash = ?2 AND user_id = ?1 AND credential_version = ?3
         AND (SELECT password_hash FROM users WHERE id = ?1) = ?4`,
    ).bind(change.userId, change.sessionHash, change.verifiedVersion, change.passwordHash),
    db.prepare(
      `DELETE FROM sessions WHERE user_id = ?1 AND id_hash <> ?2 AND (SELECT password_hash FROM users WHERE id = ?1) = ?3`,
    ).bind(change.userId, change.sessionHash, change.passwordHash),
  ])
  return (updated?.meta.changes ?? 0) > 0
}

/** What using an e-mailed link did: 'done'; 'taken' (the link is used up, nothing else changed); 'not_ready'; 'invalid'. */
export type LinkOutcome = { outcome: 'done'; version: number } | { outcome: 'taken' | 'not_ready' | 'invalid' }

/**
 * The write and the link's consumption, in one batch (DESIGN.md §5.1): the write first, only while the link is unused,
 * unexpired, of its purpose and for the account's stored address, every row with its local part has a key (READY) and,
 * where it confirms the account, no confirmed account holds its key (FREE); then the consumption, which also needs
 * READY, so a link waiting for the fill stays usable. A second submission of the link finds it used and changes nothing,
 * even in the same millisecond. Consumed without the write: an ownership refusal, 'taken'.
 */
async function useLink(db: D1Database, link: {
  tokenHash: string
  purpose: 'verify_email' | 'reset_password'
  userId: string
  email: string
  now: number
  /** The write's SET clause, with the token's hash at ?1, now at ?2, the user at ?3 and its own parameters from ?7. */
  set: string
  params: unknown[]
  /** Statements between the write and the consumption, which must check themselves that the write happened. */
  after: D1PreparedStatement[]
}): Promise<LinkOutcome> {
  const guards = keyGuards(link.email, 4)
  const ready = keyGuards(link.email, 1)
  const results = await db.batch([
    db.prepare(
      `UPDATE users SET ${link.set}
       WHERE id = ?3 AND EXISTS (SELECT 1 FROM email_tokens t WHERE t.token_hash = ?1 AND t.purpose = '${link.purpose}'
           AND t.user_id = ?3 AND t.used_at IS NULL AND t.expires_at > ?2 AND t.email = users.email)
         AND ${guards.ready} AND (email_verified_at IS NOT NULL OR ${guards.free})
       RETURNING credential_version`,
    ).bind(link.tokenHash, link.now, link.userId, ...guards.params, ...link.params),
    ...link.after,
    db.prepare(
      `UPDATE email_tokens SET used_at = ?4
       WHERE token_hash = ?5 AND purpose = '${link.purpose}' AND used_at IS NULL AND expires_at > ?4 AND ${ready.ready}
         AND email = (SELECT u.email FROM users u WHERE u.id = email_tokens.user_id)
       RETURNING user_id`,
    ).bind(...ready.params, link.now, link.tokenHash),
    db.prepare(`SELECT (${ready.ready}) AS ready`).bind(...ready.params),
  ])
  const written = results[0]?.results?.[0] as { credential_version?: unknown } | undefined
  const consumed = (results[results.length - 2]?.results.length ?? 0) > 0
  if (consumed && typeof written?.credential_version === 'number') return { outcome: 'done', version: written.credential_version }
  if (consumed) return { outcome: 'taken' }
  return (results[results.length - 1]?.results[0] as { ready?: number } | undefined)?.ready ? { outcome: 'invalid' } : { outcome: 'not_ready' }
}

/**
 * A password reset with its link (the link proves the inbox): sets the password, confirms the address, raises the
 * credential version and ends every session, with the link's consumption, in one transaction (useLink). The sessions
 * end only if the password was set: the fresh hash has a random salt, so "the user now has this hash" says so.
 */
export function resetPassword(db: D1Database, reset: { tokenHash: string; userId: string; email: string; passwordHash: string; now: number }): Promise<LinkOutcome> {
  return useLink(db, {
    ...reset,
    purpose: 'reset_password',
    set: 'password_hash = ?7, email_verified_at = COALESCE(email_verified_at, ?2), credential_version = credential_version + 1, updated_at = ?2',
    params: [reset.passwordHash],
    after: [db.prepare('DELETE FROM sessions WHERE user_id = ?1 AND (SELECT password_hash FROM users WHERE id = ?1) = ?2').bind(reset.userId, reset.passwordHash)],
  })
}

/** Confirms an address with its link, and consumes the link, in one transaction (useLink). */
export function verifyEmailLink(db: D1Database, link: { tokenHash: string; userId: string; email: string; now: number }): Promise<LinkOutcome> {
  return useLink(db, { ...link, purpose: 'verify_email', set: 'email_verified_at = COALESCE(email_verified_at, ?2), updated_at = ?2', params: [], after: [] })
}

/**
 * Links a Google account to an existing user found by e-mail. If that account was never verified, it is marked
 * verified AND its password is cleared (a credential change, so the version rises), and its sessions and unused links
 * end, in the same batch: whoever chose that password never proved they own the address (account pre-hijacking). That
 * confirmation needs every row with its local part keyed and no confirmed account holding its key (keyGuards); the
 * cleanup runs first, on the same conditions, so a refused confirmation ends nothing. False when the user already has
 * a Google account linked, or the confirmation is refused.
 */
export async function linkGoogle(db: D1Database, user: { id: string; email: string }, sub: string, now: number): Promise<boolean> {
  const guards = keyGuards(user.email, 3)
  const confirming = `EXISTS (SELECT 1 FROM users c WHERE c.id = ?1 AND c.email = ?2 AND c.google_sub IS NULL AND c.email_verified_at IS NULL
    AND ${guards.ready} AND ${guards.free})`
  const [, , linked] = await db.batch([
    db.prepare(`DELETE FROM sessions WHERE user_id = ?1 AND ${confirming}`).bind(user.id, user.email, ...guards.params),
    db.prepare(`DELETE FROM email_tokens WHERE user_id = ?1 AND used_at IS NULL AND ${confirming}`).bind(user.id, user.email, ...guards.params),
    db.prepare(
      `UPDATE users SET google_sub = ?6,
         password_hash = CASE WHEN email_verified_at IS NULL THEN NULL ELSE password_hash END,
         credential_version = credential_version + CASE WHEN email_verified_at IS NULL THEN 1 ELSE 0 END,
         email_verified_at = COALESCE(email_verified_at, ?7),
         updated_at = ?7
       WHERE id = ?1 AND email = ?2 AND google_sub IS NULL AND (email_verified_at IS NOT NULL OR (${guards.ready} AND ${guards.free}))`,
    ).bind(user.id, user.email, ...guards.params, sub, now),
  ])
  return (linked?.meta.changes ?? 0) > 0
}

/** Undoes a sign-up whose verification e-mail could not be sent, so trying again starts afresh. */
export async function deleteUnverifiedUser(db: D1Database, id: string): Promise<void> {
  await db.prepare('DELETE FROM users WHERE id = ?1 AND email_verified_at IS NULL').bind(id).run()
}

// An organization the user may not leave behind: they are its only OWNER and it has other members.
const BLOCKING_ORGS = `
  SELECT m.org_id FROM memberships m
  WHERE m.user_id = ?1 AND m.role = 'OWNER'
    AND NOT EXISTS (SELECT 1 FROM memberships o WHERE o.org_id = m.org_id AND o.role = 'OWNER' AND o.user_id <> ?1)
    AND EXISTS (SELECT 1 FROM memberships x WHERE x.org_id = m.org_id AND x.user_id <> ?1)`

export async function orgsBlockingDeletion(db: D1Database, userId: string): Promise<{ id: string; name: string }[]> {
  const { results } = await db.prepare(
    `SELECT o.id, o.name FROM orgs o WHERE o.id IN (${BLOCKING_ORGS}) ORDER BY o.name`,
  ).bind(userId).all<{ id: string; name: string }>()
  return results
}

/**
 * Deletes the account, and with it every organization where the user is the only member, unless an organization
 * would be left without an OWNER (checked inside the same transaction). Sessions, tokens and memberships cascade. An
 * organization the operators suspended or disabled stays, still counting for its owner domain (DESIGN.md §11.3), so
 * deleting its only member's account can't clear it away or free its place.
 */
export async function deleteAccount(db: D1Database, userId: string): Promise<boolean> {
  const [, deleted] = await db.batch([
    db.prepare(
      `DELETE FROM orgs WHERE status = 'active' AND id IN (
         SELECT m.org_id FROM memberships m WHERE m.user_id = ?1
           AND NOT EXISTS (SELECT 1 FROM memberships o WHERE o.org_id = m.org_id AND o.user_id <> ?1))
       AND NOT EXISTS (${BLOCKING_ORGS})`,
    ).bind(userId),
    db.prepare(`DELETE FROM users WHERE id = ?1 AND NOT EXISTS (${BLOCKING_ORGS})`).bind(userId),
  ])
  return (deleted?.meta.changes ?? 0) > 0
}

/** The most rows one run of fillEmailKeys keys. */
export const EMAIL_KEY_FILL_BATCH = 500

/**
 * Keys up to `limit` rows still without one (migration 0014 keys every address whose domain is in ASCII; the rest, and
 * rows the previous release writes while this one deploys, wait for this), after state-changing requests and on every
 * scheduled trigger. Never throws: a failed run is logged, with counts only, and the next one tries again. Returns how
 * many rows it keyed.
 */
export async function fillEmailKeys(db: D1Database, limit = EMAIL_KEY_FILL_BATCH): Promise<number> {
  try {
    const { results } = await db.prepare('SELECT id, email FROM users WHERE email_key IS NULL ORDER BY id LIMIT ?1')
      .bind(Math.min(Math.max(Math.trunc(limit) || 0, 0), EMAIL_KEY_FILL_BATCH)).all<{ id: string; email: string }>()
    if (!results.length) return 0
    // A hundred rows a statement, as one JSON parameter: one batch, whatever the backlog.
    const chunks: { id: string; key: string }[][] = []
    for (let i = 0; i < results.length; i += 100) chunks.push(results.slice(i, i + 100).map((row) => ({ id: row.id, key: emailKey(row.email) })))
    const written = await db.batch(chunks.map((chunk) => db.prepare(
      `UPDATE users SET email_key = (SELECT json_extract(j.value, '$.key') FROM json_each(?1) j WHERE json_extract(j.value, '$.id') = users.id)
       WHERE email_key IS NULL AND id IN (SELECT json_extract(j.value, '$.id') FROM json_each(?1) j)`,
    ).bind(JSON.stringify(chunk))))
    const keyed = written.reduce((sum, result) => sum + (result.meta.changes ?? 0), 0)
    const left = await db.prepare('SELECT COUNT(*) AS n FROM users WHERE email_key IS NULL').first<{ n: number }>()
    log('email_keys_filled', { keyed, remaining: left?.n ?? 0 })
    return keyed
  } catch (error) {
    logError('email_keys_fill_failed', error)
    return 0
  }
}
