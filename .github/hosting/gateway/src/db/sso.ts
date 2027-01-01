// Enterprise SSO and SCIM (DESIGN.md §7): verified domains, the identity providers on them, pending sign-ins, SCIM
// tokens and the people SCIM provisioned. An owner's changes re-check the OWNER role in their own statement; every
// statement on the way from an identity provider's answer to a session carries the provider's authority.
import { domainOf, emailKey } from '../owner-domain.ts'
import { owner } from './grants.ts'
import { keyGuards, type UserRow } from './users.ts'

export interface SsoDomainRow {
  org_id: string
  domain: string
  token: string
  created_at: number
  verified_at: number | null
}

/** An identity provider: a row of sso_connections, which keeps its name and its ids from before providers. */
export interface SsoConnectionRow {
  id: string
  org_id: string
  /** The verified domain it signs in, as domainOf writes it; null for an untied connection from before 0013. */
  domain: string | null
  /** Shown to owners and, while it is on, on /sso to anyone who types an address at its domain. */
  name: string
  protocol: 'saml' | 'oidc'
  enabled: number
  saml_entity_id: string | null
  saml_sso_url: string | null
  /** JSON array of PEM certificates. */
  saml_certificates: string | null
  oidc_issuer: string | null
  oidc_client_id: string | null
  /** Sealed with GATEWAY_SECRET_KEY ('oidc-client-secret'). */
  oidc_client_secret: string | null
  /** Raised by every Disable and Enable: a sign-in started under another version can't finish. */
  version: number
  last_used_at: number | null
  created_at: number
  updated_at: number
}

export interface ScimTokenRow {
  id: string
  org_id: string
  name: string
  created_at: number
  last_used_at: number | null
}

export interface PendingSignIn {
  nonce: string | null
  verifier: string | null
  return_to: string | null
  /** The domain of the address typed on /sso; null for a sign-in the previous release started. */
  domain: string | null
  /** The provider's version when the sign-in started. */
  provider_version: number
}

/** The provider a sign-in goes through, at the version it started under. */
export interface SignInAuthority {
  provider: string
  version: number
}

/** The organization's own single sign-on settings. */
export interface SsoOrgSettings {
  sso_required: number
  sso_default_role: 'EDITOR' | 'VIEWER'
}

/** The most identity providers an organization may have, on or off. */
export const PROVIDER_LIMIT = 5

// Domains are compared in the form domainOf writes (lower case, punycode); it lives with the owner-domain rules.
export { domainOf }

/**
 * The domain of account `u`'s key (SQL), which SCIM compares with its verified domains: punycode for a key, which every
 * row has once the fill has run (db/users.ts fillEmailKeys); until then the stored address's, as before.
 */
const KEY_DOMAIN = `substr(COALESCE(u.email_key, u.email), instr(COALESCE(u.email_key, u.email), '@') + 1)`

/**
 * SCIM's authority (SQL): token hash `token` still belongs to organization `org`, the organization is active, and domain
 * `domain` is verified by it now. Every SCIM statement that grants something carries it, so a token revoked, an
 * organization suspended or a domain removed during a request grants nothing from then on.
 */
function scimAuthority(org: string, token: string, domain: string): string {
  return `EXISTS (SELECT 1 FROM scim_tokens sa_t JOIN orgs sa_o ON sa_o.id = sa_t.org_id AND sa_o.status = 'active'
    JOIN sso_domains sa_d ON sa_d.org_id = sa_t.org_id AND sa_d.domain = ${domain} AND sa_d.verified_at IS NOT NULL
    WHERE sa_t.token_hash = ${token} AND sa_t.org_id = ${org})`
}

/**
 * PROVIDER_AUTHORITY, with its parameters numbered from `at`: the provider is on and hasn't been turned off since the
 * sign-in started (the same version), its organization is active, and the domain of `email` (the address the
 * statement acts on) is the provider's domain, verified by that organization now. The domain is domainOf(email), never
 * derived in SQL: an address keeps an internationalized domain as typed, while domains are stored in punycode.
 */
export function providerAuthority(authority: SignInAuthority, email: string, at: number): { sql: string; params: [string, number, string] } {
  return {
    sql: `EXISTS (SELECT 1 FROM sso_connections pa_c
      JOIN orgs pa_o ON pa_o.id = pa_c.org_id AND pa_o.status = 'active'
      JOIN sso_domains pa_d ON pa_d.org_id = pa_c.org_id AND pa_d.domain = pa_c.domain AND pa_d.verified_at IS NOT NULL
      WHERE pa_c.id = ?${at} AND pa_c.version = ?${at + 1} AND pa_c.enabled = 1 AND pa_c.domain = ?${at + 2})`,
    params: [authority.provider, authority.version, domainOf(email)],
  }
}

/** Requirement 4 covers the domain bound at ?`at`: its organization turned off password and Google sign-in for it. */
function ssoRequiredSql(at: number): string {
  return `SELECT 1 FROM sso_domains rq_d JOIN orgs rq_o ON rq_o.id = rq_d.org_id AND rq_o.sso_required = 1
    WHERE rq_d.domain = ?${at} AND rq_d.verified_at IS NOT NULL
      AND EXISTS (SELECT 1 FROM sso_connections rq_c WHERE rq_c.org_id = rq_d.org_id AND rq_c.domain = rq_d.domain AND rq_c.enabled = 1)`
}

/**
 * Requirement 4 doesn't cover `email`, as a condition with its parameter at `at`, for a sign-in's session and challenge
 * inserts: a setting turned on after the last check still grants nothing. The domain is domainOf(email).
 */
export function notSsoRequired(email: string, at: number): { sql: string; params: [string] } {
  return { sql: `NOT EXISTS (${ssoRequiredSql(at)})`, params: [domainOf(email)] }
}

export async function listDomains(db: D1Database, orgId: string): Promise<SsoDomainRow[]> {
  const { results } = await db.prepare('SELECT org_id, domain, token, created_at, verified_at FROM sso_domains WHERE org_id = ?1 ORDER BY domain')
    .bind(orgId).all<SsoDomainRow>()
  return results
}

/** Whether another organization holds `domain` verified. */
export async function verifiedElsewhere(db: D1Database, orgId: string, domain: string): Promise<boolean> {
  const row = await db.prepare('SELECT 1 AS found FROM sso_domains WHERE domain = ?1 AND verified_at IS NOT NULL AND org_id <> ?2')
    .bind(domain, orgId).first<{ found: number }>()
  return row !== null
}

/** Claims a domain while the actor is an OWNER and the organization has fewer than `limit`; false otherwise or if claimed. */
export async function claimDomain(db: D1Database, claim: { orgId: string; domain: string; token: string; actorId: string; now: number; limit: number }): Promise<boolean> {
  const result = await db.prepare(
    `INSERT INTO sso_domains (org_id, domain, token, created_at)
     SELECT ?1, ?2, ?3, ?4 WHERE ${owner('?1', '?5')}
       AND (SELECT COUNT(*) FROM sso_domains d WHERE d.org_id = ?1) < ?6
     ON CONFLICT DO NOTHING`,
  ).bind(claim.orgId, claim.domain, claim.token, claim.now, claim.actorId, claim.limit).run()
  return result.meta.changes > 0
}

/**
 * Marks a claimed domain verified while the actor is an OWNER and the claim still has the token whose DNS record was
 * found (a claim removed and made again during the lookup has a new one); false otherwise, or when another
 * organization verified it first.
 */
export async function markDomainVerified(db: D1Database, verify: { orgId: string; domain: string; token: string; actorId: string; now: number }): Promise<boolean> {
  const result = await db.prepare(
    `UPDATE OR IGNORE sso_domains SET verified_at = ?3 WHERE org_id = ?1 AND domain = ?2 AND token = ?5 AND verified_at IS NULL AND ${owner('?1', '?4')}`,
  ).bind(verify.orgId, verify.domain, verify.now, verify.actorId, verify.token).run()
  return result.meta.changes > 0
}

/** SCIM-provisioned people of organization ?1 whose address's key is in domain ?2 (SQL, for the statements below). */
const PROVISIONED_IN_DOMAIN = `SELECT s.user_id FROM scim_users s JOIN users u ON u.id = s.user_id
  WHERE s.org_id = ?1 AND ${KEY_DOMAIN} = ?2`

/** Domain ?2 of organization ?1 has no identity provider (SQL): only then can it be removed. */
const NO_PROVIDERS = 'NOT EXISTS (SELECT 1 FROM sso_connections c WHERE c.org_id = ?1 AND c.domain = ?2)'

/**
 * Removes a claimed domain while the actor is an OWNER and the domain has no identity provider (they are deleted
 * first, deliberately). With it go the people SCIM provisioned on it: their membership (never an OWNER's, so never the
 * last one) and their SCIM link, in the same batch, so the identity provider keeps no hold on addresses the
 * organization no longer vouches for.
 */
export async function removeDomain(db: D1Database, orgId: string, domain: string, actorId: string): Promise<boolean> {
  const [, , removed] = await db.batch([
    db.prepare(
      `DELETE FROM memberships WHERE org_id = ?1 AND role <> 'OWNER' AND user_id IN (${PROVISIONED_IN_DOMAIN})
         AND EXISTS (SELECT 1 FROM sso_domains d WHERE d.org_id = ?1 AND d.domain = ?2) AND ${NO_PROVIDERS} AND ${owner('?1', '?3')}`,
    ).bind(orgId, domain, actorId),
    db.prepare(
      `DELETE FROM scim_users WHERE org_id = ?1 AND user_id IN (${PROVISIONED_IN_DOMAIN})
         AND EXISTS (SELECT 1 FROM sso_domains d WHERE d.org_id = ?1 AND d.domain = ?2) AND ${NO_PROVIDERS} AND ${owner('?1', '?3')}`,
    ).bind(orgId, domain, actorId),
    db.prepare(`DELETE FROM sso_domains WHERE org_id = ?1 AND domain = ?2 AND ${NO_PROVIDERS} AND ${owner('?1', '?3')}`).bind(orgId, domain, actorId),
  ])
  return (removed?.meta.changes ?? 0) > 0
}

/** Whether `domain` is one of the organization's verified domains. */
export async function isVerifiedDomain(db: D1Database, orgId: string, domain: string): Promise<boolean> {
  const row = await db.prepare('SELECT 1 AS found FROM sso_domains WHERE org_id = ?1 AND domain = ?2 AND verified_at IS NOT NULL')
    .bind(orgId, domain).first<{ found: number }>()
  return row !== null
}

const CONNECTION_COLUMNS = ['id', 'org_id', 'domain', 'name', 'protocol', 'enabled', 'saml_entity_id', 'saml_sso_url', 'saml_certificates',
  'oidc_issuer', 'oidc_client_id', 'oidc_client_secret', 'version', 'last_used_at', 'created_at', 'updated_at']
const COLUMNS = CONNECTION_COLUMNS.join(', ')
const C_COLUMNS = CONNECTION_COLUMNS.map((column) => `c.${column}`).join(', ')

/** The organization's identity providers, oldest first. */
export async function listProviders(db: D1Database, orgId: string): Promise<SsoConnectionRow[]> {
  const { results } = await db.prepare(`SELECT ${COLUMNS} FROM sso_connections WHERE org_id = ?1 ORDER BY created_at, id`)
    .bind(orgId).all<SsoConnectionRow>()
  return results
}

export function findProvider(db: D1Database, orgId: string, id: string): Promise<SsoConnectionRow | null> {
  return db.prepare(`SELECT ${COLUMNS} FROM sso_connections WHERE id = ?1 AND org_id = ?2`).bind(id, orgId).first<SsoConnectionRow>()
}

export function findConnectionById(db: D1Database, id: string): Promise<SsoConnectionRow | null> {
  return db.prepare(`SELECT ${COLUMNS} FROM sso_connections WHERE id = ?1`).bind(id).first<SsoConnectionRow>()
}

/** An enabled provider on /sso's list, with the name of the organization that verified its domain. */
export interface ListedProvider extends SsoConnectionRow {
  org_name: string
}

/**
 * The enabled providers of `domain`, by the domain alone (never by account), each with its organization's name: the
 * organization that holds the domain verified now.
 */
export async function providersForDomain(db: D1Database, domain: string): Promise<ListedProvider[]> {
  const { results } = await db.prepare(
    `SELECT ${C_COLUMNS}, o.name AS org_name FROM sso_domains d JOIN orgs o ON o.id = d.org_id
     JOIN sso_connections c ON c.org_id = d.org_id AND c.domain = d.domain AND c.enabled = 1
     WHERE d.domain = ?1 AND d.verified_at IS NOT NULL ORDER BY c.created_at, c.id`,
  ).bind(domain).all<ListedProvider>()
  return results
}

/**
 * Provider `id` when it is on and belongs to `domain` (the typed address's), verified by its organization now: the
 * second check when someone chooses a provider from the list.
 */
export function providerForAddress(db: D1Database, id: string, domain: string): Promise<SsoConnectionRow | null> {
  return db.prepare(
    `SELECT ${C_COLUMNS} FROM sso_connections c
     JOIN sso_domains d ON d.org_id = c.org_id AND d.domain = c.domain AND d.verified_at IS NOT NULL
     WHERE c.id = ?1 AND c.domain = ?2 AND c.enabled = 1`,
  ).bind(id, domain).first<SsoConnectionRow>()
}

export interface ProviderInput {
  id: string
  protocol: 'saml' | 'oidc'
  name: string
  domain: string
  enabled: boolean
  samlEntityId: string | null
  samlSsoUrl: string | null
  samlCertificates: string[] | null
  oidcIssuer: string | null
  oidcClientId: string | null
  /** Sealed. */
  oidcClientSecret: string | null
}

/**
 * Adds an identity provider, complete, in one statement: while the actor is an OWNER, the domain is verified by this
 * organization now, the organization has fewer than five, and the id was never used (nor retired). The role column
 * the previous release reads gets the organization's role. False when any of that fails, or the name is taken on the
 * domain.
 */
export async function addProvider(db: D1Database, add: { orgId: string; input: ProviderInput; actorId: string; now: number }): Promise<boolean> {
  const { input } = add
  const result = await db.prepare(
    `INSERT INTO sso_connections (id, org_id, domain, name, protocol, enabled, require_sso, default_role, saml_entity_id, saml_sso_url,
       saml_certificates, oidc_issuer, oidc_client_id, oidc_client_secret, created_by, created_at, updated_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, 0, o.sso_default_role, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?14 FROM orgs o
     WHERE o.id = ?2 AND ${owner('?2', '?13')}
       AND EXISTS (SELECT 1 FROM sso_domains d WHERE d.org_id = ?2 AND d.domain = ?3 AND d.verified_at IS NOT NULL)
       AND (SELECT COUNT(*) FROM sso_connections c WHERE c.org_id = ?2) < ?15
       AND NOT EXISTS (SELECT 1 FROM sso_retired_connections r WHERE r.id = ?1)
     ON CONFLICT DO NOTHING`,
  ).bind(
    input.id, add.orgId, input.domain, input.name, input.protocol, input.enabled ? 1 : 0, input.samlEntityId, input.samlSsoUrl,
    input.samlCertificates ? JSON.stringify(input.samlCertificates) : null, input.oidcIssuer, input.oidcClientId, input.oidcClientSecret,
    add.actorId, add.now, PROVIDER_LIMIT,
  ).run()
  return result.meta.changes > 0
}

/** Whether `id` is, or was, a provider's id anywhere: Add never takes it again. */
export async function providerIdUsed(db: D1Database, id: string): Promise<boolean> {
  const row = await db.prepare(
    'SELECT 1 AS found FROM sso_connections WHERE id = ?1 UNION ALL SELECT 1 FROM sso_retired_connections WHERE id = ?1 LIMIT 1',
  ).bind(id).first<{ found: number }>()
  return row !== null
}

/**
 * Turns a provider off, in one batch: it raises the version and deletes its pending sign-ins and waiting code steps.
 * Each statement proves the provider is this organization's, so an owner posting another organization's provider id
 * (public in /sso's forms) touches nothing of it. False when nothing changed (already off, or not allowed).
 */
export async function disableProvider(db: D1Database, orgId: string, id: string, actorId: string, now: number): Promise<boolean> {
  const ours = `EXISTS (SELECT 1 FROM sso_connections c WHERE c.id = ?2 AND c.org_id = ?1) AND ${owner('?1', '?3')}`
  const [disabled] = await db.batch([
    db.prepare(
      `UPDATE sso_connections SET enabled = 0, version = version + 1, updated_at = ?4
       WHERE id = ?2 AND org_id = ?1 AND enabled = 1 AND ${owner('?1', '?3')}`,
    ).bind(orgId, id, actorId, now),
    db.prepare(`DELETE FROM sso_requests WHERE connection_id = ?2 AND ${ours}`).bind(orgId, id, actorId),
    db.prepare(`DELETE FROM mfa_challenges WHERE sso_connection_id = ?2 AND ${ours}`).bind(orgId, id, actorId),
  ])
  return (disabled?.meta.changes ?? 0) > 0
}

/**
 * Turns a provider on, raising its version, while it is tied to a domain this organization holds verified now and
 * the actor is an OWNER. The caller has checked that its stored settings are complete (they can't change).
 */
export async function enableProvider(db: D1Database, orgId: string, id: string, actorId: string, now: number): Promise<boolean> {
  const result = await db.prepare(
    `UPDATE sso_connections SET enabled = 1, version = version + 1, updated_at = ?4
     WHERE id = ?2 AND org_id = ?1 AND enabled = 0 AND domain IS NOT NULL
       AND EXISTS (SELECT 1 FROM sso_domains d WHERE d.org_id = ?1 AND d.domain = sso_connections.domain AND d.verified_at IS NOT NULL)
       AND ${owner('?1', '?3')}`,
  ).bind(orgId, id, actorId, now).run()
  return result.meta.changes > 0
}

/** Deletes a provider: its pending sign-ins and waiting code steps go by the cascade, and a trigger retires its id. */
export async function deleteProvider(db: D1Database, orgId: string, id: string, actorId: string): Promise<boolean> {
  const result = await db.prepare(`DELETE FROM sso_connections WHERE id = ?2 AND org_id = ?1 AND ${owner('?1', '?3')}`).bind(orgId, id, actorId).run()
  return result.meta.changes > 0
}

export function ssoOrgSettings(db: D1Database, orgId: string): Promise<SsoOrgSettings | null> {
  return db.prepare('SELECT sso_required, sso_default_role FROM orgs WHERE id = ?1').bind(orgId).first<SsoOrgSettings>()
}

/**
 * Saves the organization's role for new members and requirement 4's setting while the actor is an OWNER. Only turning
 * the setting on needs an enabled provider on a verified domain, so an owner can still change the role while the
 * setting is on and covers nothing.
 */
export async function saveSsoSettings(db: D1Database, save: { orgId: string; role: 'EDITOR' | 'VIEWER'; required: boolean; actorId: string }): Promise<boolean> {
  const result = await db.prepare(
    `UPDATE orgs SET sso_default_role = ?2, sso_required = ?3 WHERE id = ?1 AND ${owner('?1', '?4')}
       AND (?3 = 0 OR sso_required = 1 OR EXISTS (SELECT 1 FROM sso_connections c
         JOIN sso_domains d ON d.org_id = c.org_id AND d.domain = c.domain AND d.verified_at IS NOT NULL
         WHERE c.org_id = ?1 AND c.enabled = 1))`,
  ).bind(save.orgId, save.role, save.required ? 1 : 0, save.actorId).run()
  return result.meta.changes > 0
}

/** Whether requirement 4 covers addresses in `domain`: the domain alone, so it says nothing about accounts. */
export async function ssoRequiredForDomain(db: D1Database, domain: string): Promise<boolean> {
  const row = await db.prepare(ssoRequiredSql(1)).bind(domain).first()
  return row !== null
}

export async function insertPendingSignIn(db: D1Database, pending: {
  idHash: string; connectionId: string; domain: string | null; providerVersion: number; bindingHash: string; nonce: string | null
  verifier: string | null; returnTo: string | null; now: number; expiresAt: number
}): Promise<void> {
  await db.prepare(
    `INSERT INTO sso_requests (id_hash, connection_id, domain, provider_version, binding_hash, nonce, verifier, return_to, created_at, expires_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
  ).bind(pending.idHash, pending.connectionId, pending.domain, pending.providerVersion, pending.bindingHash, pending.nonce, pending.verifier,
    pending.returnTo, pending.now, pending.expiresAt).run()
}

/**
 * Uses up a pending sign-in: it must be this provider's, unexpired and tied to the browser's flow cookie, and the
 * provider must still be on at the version the sign-in started under, its organization active and its domain verified
 * by that organization (the domain the sign-in recorded, when it recorded one). One statement, so a replayed response
 * or callback finds nothing. It returns the version for the rest of the sign-in.
 */
export function consumePendingSignIn(db: D1Database, idHash: string, connectionId: string, bindingHash: string, now: number): Promise<PendingSignIn | null> {
  return db.prepare(
    `DELETE FROM sso_requests
     WHERE id_hash = ?1 AND connection_id = ?2 AND binding_hash = ?3 AND expires_at > ?4
       AND EXISTS (SELECT 1 FROM sso_connections c
                   JOIN sso_domains d ON d.org_id = c.org_id AND d.domain = c.domain AND d.verified_at IS NOT NULL
                   JOIN orgs o ON o.id = c.org_id AND o.status = 'active'
                   WHERE c.id = ?2 AND c.enabled = 1 AND c.version = sso_requests.provider_version
                     AND (sso_requests.domain IS NULL OR sso_requests.domain = c.domain))
     RETURNING nonce, verifier, return_to, domain, provider_version`,
  ).bind(idHash, connectionId, bindingHash, now).first<PendingSignIn>()
}

export function pruneSsoRequestsStatement(db: D1Database, now: number, limit: number): D1PreparedStatement {
  return db.prepare('DELETE FROM sso_requests WHERE rowid IN (SELECT rowid FROM sso_requests WHERE expires_at <= ?1 LIMIT ?2)').bind(now, limit)
}

export async function listScimTokens(db: D1Database, orgId: string): Promise<ScimTokenRow[]> {
  const { results } = await db.prepare('SELECT id, org_id, name, created_at, last_used_at FROM scim_tokens WHERE org_id = ?1 ORDER BY created_at')
    .bind(orgId).all<ScimTokenRow>()
  return results
}

export async function insertScimToken(db: D1Database, token: { id: string; orgId: string; name: string; tokenHash: string; actorId: string; now: number; limit: number }): Promise<boolean> {
  const result = await db.prepare(
    `INSERT INTO scim_tokens (id, org_id, name, token_hash, created_by, created_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE ${owner('?2', '?5')} AND (SELECT COUNT(*) FROM scim_tokens t WHERE t.org_id = ?2) < ?7`,
  ).bind(token.id, token.orgId, token.name, token.tokenHash, token.actorId, token.now, token.limit).run()
  return result.meta.changes > 0
}

export async function revokeScimToken(db: D1Database, orgId: string, id: string, actorId: string): Promise<boolean> {
  const result = await db.prepare(`DELETE FROM scim_tokens WHERE org_id = ?1 AND id = ?2 AND ${owner('?1', '?3')}`).bind(orgId, id, actorId).run()
  return result.meta.changes > 0
}

/**
 * The organization a SCIM token belongs to, noting its use (at most once a minute); null for an organization that isn't
 * active (DESIGN.md §11.3), whose identity provider then gets 401.
 */
export async function useScimToken(db: D1Database, tokenHash: string, now: number): Promise<string | null> {
  const row = await db.prepare(
    `UPDATE scim_tokens SET last_used_at = CASE WHEN last_used_at IS NULL OR ?2 - last_used_at >= 60000 THEN ?2 ELSE last_used_at END
     WHERE token_hash = ?1 AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = scim_tokens.org_id AND o.status = 'active') RETURNING org_id`,
  ).bind(tokenHash, now).first<{ org_id: string }>()
  return row?.org_id ?? null
}

/** What the account work of single sign-on or SCIM did (accountBySso, accountByScim). */
export interface AccountWork {
  /**
   * The account the address reaches afterwards (DESIGN.md §5.1): the confirmed account with that spelling, else the one
   * confirmed account holding its key; null when there is none (the authority failed, the key waits for the fill, or
   * two confirmed accounts hold it).
   */
  user: UserRow | null
  created: boolean
  confirmed: boolean
  /** Confirmed accounts holding the address's key: two or more are a pair, which nothing chooses between. */
  holders: number
  /** Every row with the address's local part has its key (keyGuards' READY). */
  ready: boolean
  /** The authority held when the batch ran. */
  authorized: boolean
}

/**
 * The account work for an address an identity provider (`authority`, SQL) vouched for, as one batch with no read
 * before its writes; `params` puts the address at ?1, the new account's id at ?2, its name at ?3, now at ?4, the
 * authority's own three parameters at ?5 to ?7 and the key's guards at ?8 to ?10 (keyGuards). Each write carries the authority, READY
 * and FREE (keyGuards): a new address gets an account in the asserted spelling, confirmed now and without a password,
 * when no row has that spelling; the asserted spelling's unconfirmed account is confirmed, and, since someone else may
 * have chosen its password, its sessions and e-mail links end first, its password goes and its version rises. An
 * account in another spelling is never confirmed: an unconfirmed one owns only its own spelling. Then the target, in
 * resolveAddress's order.
 */
async function accountWork(db: D1Database, authority: string, params: unknown[]): Promise<AccountWork> {
  const ready = 'NOT EXISTS (SELECT 1 FROM users kr WHERE kr.email_key IS NULL AND kr.email >= ?9 AND kr.email < ?10)'
  const free = 'NOT EXISTS (SELECT 1 FROM users kf WHERE kf.email_key = ?8 AND kf.email_verified_at IS NOT NULL)'
  const guard = `${authority} AND ${ready} AND ${free}`
  const unconfirmed = 'SELECT id FROM users WHERE email = ?1 AND email_verified_at IS NULL'
  const [created, , , confirmed, current, state] = await db.batch([
    db.prepare(
      `INSERT INTO users (id, email, email_key, name, password_hash, email_verified_at, google_sub, created_at, updated_at)
       SELECT ?2, ?1, ?8, ?3, NULL, ?4, NULL, ?4, ?4 WHERE ${guard} AND NOT EXISTS (SELECT 1 FROM users x WHERE x.email = ?1)
       ON CONFLICT DO NOTHING`,
    ).bind(...params),
    db.prepare(`DELETE FROM sessions WHERE user_id = (${unconfirmed}) AND ${guard}`).bind(...params),
    db.prepare(`DELETE FROM email_tokens WHERE user_id = (${unconfirmed}) AND ${guard}`).bind(...params),
    db.prepare(
      `UPDATE users SET password_hash = NULL, credential_version = credential_version + 1, email_verified_at = ?4, updated_at = ?4
       WHERE email = ?1 AND email_verified_at IS NULL AND ${guard}`,
    ).bind(...params),
    db.prepare(
      `SELECT * FROM users WHERE id = COALESCE(
         (SELECT id FROM users WHERE email = ?1 AND email_verified_at IS NOT NULL),
         (SELECT CASE WHEN COUNT(*) = 1 THEN MAX(id) END FROM users WHERE email_key = ?8 AND email_verified_at IS NOT NULL AND ${ready}))`,
    ).bind(...params),
    db.prepare(
      `SELECT (SELECT COUNT(*) FROM users WHERE email_key = ?8 AND email_verified_at IS NOT NULL) AS holders,
         (${ready}) AS ready, (${authority}) AS authorized`,
    ).bind(...params),
  ])
  const row = state?.results[0] as { holders?: number; ready?: number; authorized?: number } | undefined
  return {
    user: (current?.results[0] as UserRow | undefined) ?? null,
    created: (created?.meta.changes ?? 0) > 0,
    confirmed: (confirmed?.meta.changes ?? 0) > 0,
    holders: row?.holders ?? 0,
    ready: Boolean(row?.ready),
    authorized: Boolean(row?.authorized),
  }
}

/**
 * The account work after single sign-on came through, for the address the identity provider vouched for, under the
 * provider's authority (accountWork). An account already confirmed isn't changed. As before, the target may be an
 * existing account when the authority failed: the join, the challenge and the session carry it, and refuse.
 */
export function accountBySso(db: D1Database, work: { provider: string; version: number; email: string; name: string; id: string; now: number }): Promise<AccountWork> {
  const guard = providerAuthority({ provider: work.provider, version: work.version }, work.email, 5)
  return accountWork(db, guard.sql, [work.email, work.id, work.name, work.now, ...guard.params, ...keyGuards(work.email, 8).params])
}

/**
 * SCIM's account work for an address its client sent (written with an ASCII domain), under SCIM's authority on the
 * key's domain (accountWork): token `tokenHash` still the organization's, the organization active, the domain
 * verified by it now.
 */
export function accountByScim(db: D1Database, work: { orgId: string; tokenHash: string; email: string; name: string; id: string; now: number }): Promise<AccountWork> {
  const key = emailKey(work.email)
  return accountWork(db, scimAuthority('?5', '?6', '?7'),
    [work.email, work.id, work.name, work.now, work.orgId, work.tokenHash, key.slice(key.lastIndexOf('@') + 1), ...keyGuards(work.email, 8).params])
}

/**
 * Adds a member through single sign-on with `role`, under the provider's authority (on the person's stored address)
 * and while the organization has fewer than `limit` members; an existing member keeps their role. 'member' while the
 * authority still holds and they are a member, 'refused' when the authority is gone (also for an existing member),
 * 'full' at the member limit.
 */
export async function joinOrgBySso(db: D1Database, join: { orgId: string; userId: string; email: string; role: 'EDITOR' | 'VIEWER'; authority: SignInAuthority; now: number; limit: number }): Promise<'member' | 'refused' | 'full'> {
  // The provider is this organization's, and the person's stored address is the one the authority was checked on.
  const insert = providerAuthority(join.authority, join.email, 7)
  const still = providerAuthority(join.authority, join.email, 4)
  const now = providerAuthority(join.authority, join.email, 4)
  const ours = (provider: string) => `EXISTS (SELECT 1 FROM sso_connections jc WHERE jc.id = ${provider} AND jc.org_id = ?1)`
  const [, member, authorized] = await db.batch([
    db.prepare(
      `INSERT INTO memberships (org_id, user_id, role, created_at, updated_at)
       SELECT ?1, ?2, ?3, ?4, ?4 WHERE (SELECT COUNT(*) FROM memberships m WHERE m.org_id = ?1) < ?5
         AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = ?1 AND o.status = 'active')
         AND EXISTS (SELECT 1 FROM users u WHERE u.id = ?2 AND u.email = ?6) AND ${ours('?7')} AND ${insert.sql}
       ON CONFLICT DO NOTHING`,
    ).bind(join.orgId, join.userId, join.role, join.now, join.limit, join.email, ...insert.params),
    db.prepare(
      `SELECT 1 AS found FROM memberships WHERE org_id = ?1 AND user_id = ?2
         AND EXISTS (SELECT 1 FROM users u WHERE u.id = ?2 AND u.email = ?3) AND ${ours('?4')} AND ${still.sql}`,
    ).bind(join.orgId, join.userId, join.email, ...still.params),
    db.prepare(`SELECT (EXISTS (SELECT 1 FROM users u WHERE u.id = ?2 AND u.email = ?3) AND ${ours('?4')} AND ${now.sql}) AS ok`)
      .bind(join.orgId, join.userId, join.email, ...now.params),
  ])
  if ((member?.results.length ?? 0) > 0) return 'member'
  return (authorized?.results[0] as { ok: number } | undefined)?.ok ? 'full' : 'refused'
}

/**
 * Adds a SCIM-provisioned member with `role`, in one statement that also requires SCIM's authority on their key's
 * domain (the token still the organization's, the organization active, the domain verified by it now) and the
 * organization to have room; an existing member keeps their role. True when they are a member afterwards and the
 * authority still holds.
 */
export async function joinOrgByScim(db: D1Database, join: { orgId: string; userId: string; tokenHash: string; role: 'EDITOR' | 'VIEWER'; now: number; limit: number }): Promise<boolean> {
  const authorized = (token: string) => `EXISTS (SELECT 1 FROM users u WHERE u.id = ?2 AND ${scimAuthority('?1', token, KEY_DOMAIN)})`
  const [, member] = await db.batch([
    db.prepare(
      `INSERT INTO memberships (org_id, user_id, role, created_at, updated_at)
       SELECT ?1, ?2, ?3, ?4, ?4 WHERE (SELECT COUNT(*) FROM memberships m WHERE m.org_id = ?1) < ?5 AND ${authorized('?6')}
       ON CONFLICT DO NOTHING`,
    ).bind(join.orgId, join.userId, join.role, join.now, join.limit, join.tokenHash),
    db.prepare(`SELECT 1 AS found FROM memberships WHERE org_id = ?1 AND user_id = ?2 AND ${authorized('?3')}`)
      .bind(join.orgId, join.userId, join.tokenHash),
  ])
  return (member?.results.length ?? 0) > 0
}

/**
 * Notes an existing account's first sign-in through single sign-on, under the provider's authority: true once, for an
 * account with a password or a Google link (the person is then told by e-mail); false for one made by single sign-on,
 * one already noted, or when the authority is gone (nothing is recorded, nothing sent; the next guarded insert decides).
 */
export async function markSsoLinked(db: D1Database, link: { userId: string; email: string; authority: SignInAuthority; now: number }): Promise<boolean> {
  const guard = providerAuthority(link.authority, link.email, 4)
  const result = await db.prepare(
    `UPDATE users SET sso_linked_at = ?3 WHERE id = ?1 AND email = ?2 AND sso_linked_at IS NULL
       AND (password_hash IS NOT NULL OR google_sub IS NOT NULL) AND ${guard.sql}`,
  ).bind(link.userId, link.email, link.now, ...guard.params).run()
  return result.meta.changes > 0
}

/**
 * Notes that the provider signed someone in (at most once a minute), under its authority, so a provider turned off
 * shows no use after it. Decides nothing.
 */
export async function touchProviderUse(db: D1Database, use: { authority: SignInAuthority; email: string; now: number }): Promise<boolean> {
  const guard = providerAuthority(use.authority, use.email, 2)
  const result = await db.prepare(
    `UPDATE sso_connections SET last_used_at = ?1
     WHERE id = ?2 AND (last_used_at IS NULL OR ?1 - last_used_at >= 60000) AND ${guard.sql}`,
  ).bind(use.now, ...guard.params).run()
  return result.meta.changes > 0
}

/** Removes a member, never the organization's last OWNER. 'removed', 'not_member' or 'last_owner'. */
export async function leaveBySso(db: D1Database, orgId: string, userId: string): Promise<'removed' | 'not_member' | 'last_owner'> {
  const result = await db.prepare(
    `DELETE FROM memberships WHERE org_id = ?1 AND user_id = ?2
       AND (role <> 'OWNER' OR (SELECT COUNT(*) FROM memberships o WHERE o.org_id = ?1 AND o.role = 'OWNER') > 1)`,
  ).bind(orgId, userId).run()
  if (result.meta.changes > 0) return 'removed'
  const still = await db.prepare('SELECT 1 AS found FROM memberships WHERE org_id = ?1 AND user_id = ?2').bind(orgId, userId).first()
  return still ? 'last_owner' : 'not_member'
}

export interface ScimUserRow {
  id: string
  email: string
  email_key: string | null
  /**
   * 1 when the account is the only confirmed account holding its key and every row with its local part has a key: SCIM
   * then shows the key as its userName (scim.ts).
   */
  sole: number
  name: string
  created_at: number
  updated_at: number
  member: number
  external_id: string | null
}

/** People whose key is in one of organization ?1's verified domains now (SQL): the only ones its SCIM client may see or touch. */
const IN_VERIFIED_DOMAIN = `${KEY_DOMAIN} IN (SELECT d.domain FROM sso_domains d WHERE d.org_id = ?1 AND d.verified_at IS NOT NULL)`

/** A SCIM user's columns (SQL, over `u`, `m` and `s`), with `sole` (ScimUserRow). */
const SCIM_COLUMNS = `u.id, u.email, u.email_key, u.name, u.created_at, u.updated_at, (m.user_id IS NOT NULL) AS member, s.external_id,
  (u.email_key IS NOT NULL AND u.email_verified_at IS NOT NULL
    AND (SELECT COUNT(*) FROM users sh WHERE sh.email_key = u.email_key AND sh.email_verified_at IS NOT NULL) = 1
    AND NOT EXISTS (SELECT 1 FROM users sr WHERE sr.email_key IS NULL
      AND sr.email >= substr(u.email, 1, instr(u.email, '@')) AND sr.email < substr(u.email, 1, instr(u.email, '@') - 1) || 'A')) AS sole`

/**
 * The people a SCIM client sees: those it provisioned or linked, and members, whose key is in one of the
 * organization's verified domains now. `email` narrows to one stored address, exactly.
 */
export async function listScimUsers(db: D1Database, orgId: string, options: { email?: string | null; offset: number; count: number }): Promise<{ total: number; users: ScimUserRow[] }> {
  const where = `(s.user_id IS NOT NULL OR m.user_id IS NOT NULL) AND ${IN_VERIFIED_DOMAIN}
    AND (?2 IS NULL OR u.email = ?2)`
  const from = `FROM users u LEFT JOIN memberships m ON m.org_id = ?1 AND m.user_id = u.id
    LEFT JOIN scim_users s ON s.org_id = ?1 AND s.user_id = u.id`
  const [counted, listed] = await db.batch([
    db.prepare(`SELECT COUNT(*) AS total ${from} WHERE ${where}`).bind(orgId, options.email ?? null),
    db.prepare(`SELECT ${SCIM_COLUMNS} ${from} WHERE ${where} ORDER BY u.created_at, u.id LIMIT ?3 OFFSET ?4`)
      .bind(orgId, options.email ?? null, options.count, options.offset),
  ])
  return { total: (counted?.results[0] as { total: number } | undefined)?.total ?? 0, users: (listed?.results ?? []) as ScimUserRow[] }
}

export async function findScimUser(db: D1Database, orgId: string, userId: string): Promise<ScimUserRow | null> {
  return db.prepare(
    `SELECT ${SCIM_COLUMNS}
     FROM users u LEFT JOIN memberships m ON m.org_id = ?1 AND m.user_id = u.id
     LEFT JOIN scim_users s ON s.org_id = ?1 AND s.user_id = u.id
     WHERE u.id = ?2 AND (s.user_id IS NOT NULL OR m.user_id IS NOT NULL) AND ${IN_VERIFIED_DOMAIN}`,
  ).bind(orgId, userId).first<ScimUserRow>()
}

/**
 * Links a person to the organization's SCIM client, under SCIM's authority on their key's domain. True only when this
 * call created the link; an existing link keeps it, taking `externalId` when one is given.
 */
export async function linkScimUser(db: D1Database, link: { orgId: string; userId: string; tokenHash: string; externalId: string | null; now: number }): Promise<boolean> {
  const authorized = `EXISTS (SELECT 1 FROM users u WHERE u.id = ?2 AND ${scimAuthority('?1', '?5', KEY_DOMAIN)})`
  const [created] = await db.batch([
    db.prepare(
      `INSERT INTO scim_users (org_id, user_id, external_id, created_at, updated_at)
       SELECT ?1, ?2, ?3, ?4, ?4 WHERE ${authorized}
       ON CONFLICT DO NOTHING`,
    ).bind(link.orgId, link.userId, link.externalId, link.now, link.tokenHash),
    db.prepare(
      `UPDATE scim_users SET external_id = COALESCE(?3, external_id), updated_at = ?4
       WHERE org_id = ?1 AND user_id = ?2 AND ${authorized}`,
    ).bind(link.orgId, link.userId, link.externalId, link.now, link.tokenHash),
  ])
  return (created?.meta.changes ?? 0) > 0
}

export async function unlinkScimUser(db: D1Database, orgId: string, userId: string): Promise<void> {
  await db.prepare('DELETE FROM scim_users WHERE org_id = ?1 AND user_id = ?2').bind(orgId, userId).run()
}
