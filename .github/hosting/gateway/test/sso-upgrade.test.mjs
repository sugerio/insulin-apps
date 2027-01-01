// Upgrading to identity providers on verified domains (migration 0013, DESIGN.md §7 and §9), from a database migrated
// to 0012 and used: each kind of organization the design's Q1 table names, with its one connection; pending sign-ins,
// a SCIM token, a session and code steps waiting at that moment. What each connection becomes, what keeps working
// through the upgrade, the previous release's statements on the new schema (its Worker runs them between the
// migration and the new gateway's deploy), the single sign-on code steps the migration bound, or couldn't, and code
// steps answered across the release that stopped single sign-on adding people (S8). All data is synthetic.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { GOOGLE_CLIENT_ID, PASSWORD, SECRET_KEY, startGateway } from './helpers/harness.mjs'
import { encode, makeIdentityProviderKey, requestIdFrom, samlResponse, signResponse } from './helpers/saml-idp.mjs'
import { hashPassword, seal } from '../src/crypto.ts'
import { base32Decode, hotp, timeStep } from '../src/auth/totp.ts'

const IDP_KEY = makeIdentityProviderKey('Legacy IdP')
const SAML_ISSUER = 'https://idp.example.test/saml'
const IDP_ORIGIN = 'https://idp.example.test'
const OIDC_ISSUER = 'https://oidc-legacy.example.test'
// Where a code step continues: the test gateway's apex (the seed runs before the harness can say so).
const HOME = 'http://insulinapps.localhost/'
const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const MFA_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'

const sha256 = (text) => createHash('sha256').update(text).digest('hex')
/** A value shaped like the gateway's own tokens (43 base64url characters): cookies, SCIM tokens. */
const token = () => randomBytes(32).toString('base64url')
const requestId = () => `_${randomBytes(20).toString('hex')}`
const b64url = (value) => Buffer.from(value).toString('base64url')
const jwt = (claims) => `${b64url(JSON.stringify({ alg: 'RS256' }))}.${b64url(JSON.stringify(claims))}.c2lnbmF0dXJl`
const mfaCode = () => hotp(base32Decode(MFA_SECRET), timeStep(Date.now()))

// The texts the contract fixes (HTML escapes ' as &#x27;).
const NO_SSO = /There(?:'|&#x27;)s no single sign-on for that address\. Sign in with your password or Google instead\./
const SIGN_IN_AGAIN = /Please sign in again\./

/** A person at the 0012 database: confirmed, with a password; `mfa` has two-step sign-in on. */
const person = (email, name, mfa = false) => ({ id: randomUUID(), email, name, mfa })
const PEOPLE = {
  ownerOne: person('owner.one@example.test', 'Ona Owner'),
  ownerNone: person('owner.none@example.test', 'Noel Owner'),
  ownerTwo: person('owner.two@example.test', 'Tove Owner'),
  ownerBare: person('owner.bare@example.test', 'Bea Owner'),
  ownerOff: person('owner.off@example.test', 'Otto Owner'),
  ownerSaml: person('owner.saml@example.test', 'Sal Owner'),
  ownerOidc: person('owner.oidc@example.test', 'Odile Owner'),
  // At the code step: after single sign-on (two of them, for T26 and T36), unbindable, and after a password.
  ssoWaiting: person('waiting.sso@upgrade-one.test', 'Wade Waiting', true),
  ssoWaitingLater: person('waiting.sso.later@upgrade-one.test', 'Willa Waiting', true),
  ssoUnbound: person('waiting.unbound@upgrade-two-a.test', 'Uli Unbound', true),
  passwordWaiting: person('waiting.password@example.test', 'Pia Waiting', true),
  // Two-step sign-in on, for a code step the previous release starts in the deploy window.
  ssoInWindow: person('window.sso@upgrade-one.test', 'Wim Window', true),
  // S8, two-step sign-in on: a code step the release before this one stored, answered by this one, for someone who
  // isn't a member of the organization and for a member; and one this release stores, answered by the one before.
  lastNonMember: person('last.nonmember@upgrade-one.test', 'Nora Last', true),
  lastMember: person('last.member@upgrade-one.test', 'Max Last', true),
  nextNonMember: person('next.nonmember@upgrade-one.test', 'Rhea Next', true),
  nextMember: person('next.member@upgrade-one.test', 'Rolf Next', true),
  // People at the domains of the connections that stay off.
  atOff: person('person@upgrade-off.test', 'Ola Off'),
  atSaml: person('person@upgrade-saml-incomplete.test', 'Sam Incomplete'),
  atOidc: person('person@upgrade-oidc-incomplete.test', 'Ozzie Incomplete'),
}

/**
 * The organizations: Q1's four rows (one verified domain with an enabled connection that required SSO; no verified
 * domain; two verified domains; no connection), and T26's two more with one verified domain each, whose connection is
 * off: complete, and incomplete (SAML with no certificate; OIDC with no client secret).
 */
const ORGS = {
  one: { id: randomUUID(), name: 'Upgrade One Org', owner: PEOPLE.ownerOne, verified: ['upgrade-one.test'] },
  none: { id: randomUUID(), name: 'Upgrade None Org', owner: PEOPLE.ownerNone, verified: [], claimed: ['upgrade-none.test'] },
  two: { id: randomUUID(), name: 'Upgrade Two Org', owner: PEOPLE.ownerTwo, verified: ['upgrade-two-a.test', 'upgrade-two-b.test'] },
  bare: { id: randomUUID(), name: 'Upgrade Bare Org', owner: PEOPLE.ownerBare, verified: ['upgrade-bare.test'] },
  off: { id: randomUUID(), name: 'Upgrade Off Org', owner: PEOPLE.ownerOff, verified: ['upgrade-off.test'] },
  saml: { id: randomUUID(), name: 'Upgrade Saml Org', owner: PEOPLE.ownerSaml, verified: ['upgrade-saml-incomplete.test'] },
  oidc: { id: randomUUID(), name: 'Upgrade Oidc Org', owner: PEOPLE.ownerOidc, verified: ['upgrade-oidc-incomplete.test'] },
}
const SAML = { saml_entity_id: SAML_ISSUER, saml_sso_url: `${IDP_ORIGIN}/sso`, saml_certificates: JSON.stringify([IDP_KEY.certificate]) }
/** Each organization's connection as 0006 stored it (every release's save left an incomplete one off). */
const CONNECTIONS = {
  one: { id: randomUUID(), org: ORGS.one, protocol: 'saml', enabled: 1, require_sso: 1, default_role: 'EDITOR', ...SAML },
  none: { id: randomUUID(), org: ORGS.none, protocol: 'oidc', enabled: 1, require_sso: 1, default_role: 'EDITOR', oidc_issuer: OIDC_ISSUER, oidc_client_id: 'insulin-client', sealedSecret: true },
  two: { id: randomUUID(), org: ORGS.two, protocol: 'saml', enabled: 1, require_sso: 1, default_role: 'EDITOR', ...SAML },
  off: { id: randomUUID(), org: ORGS.off, protocol: 'saml', enabled: 0, require_sso: 1, default_role: 'EDITOR', ...SAML },
  saml: { id: randomUUID(), org: ORGS.saml, protocol: 'saml', enabled: 0, require_sso: 1, default_role: 'EDITOR', ...SAML, saml_certificates: null },
  oidc: { id: randomUUID(), org: ORGS.oidc, protocol: 'oidc', enabled: 0, require_sso: 1, default_role: 'EDITOR', oidc_issuer: OIDC_ISSUER, oidc_client_id: 'insulin-client' },
}
/** Sign-ins sent to the identity provider before the upgrade: the tied connection's, and the two-domain one's. */
const PENDING = {
  one: { requestId: requestId(), flow: token(), connection: CONNECTIONS.one },
  two: { requestId: requestId(), flow: token(), connection: CONNECTIONS.two },
}
const SCIM_TOKEN = token()
const SESSION = token()
/** Code steps waiting at the upgrade: the browser's cookie value for each. */
const CHALLENGES = {
  sso: { token: token(), person: PEOPLE.ssoWaiting, method: 'sso', org: ORGS.one },
  ssoLater: { token: token(), person: PEOPLE.ssoWaitingLater, method: 'sso', org: ORGS.one },
  unbound: { token: token(), person: PEOPLE.ssoUnbound, method: 'sso', org: ORGS.two },
  password: { token: token(), person: PEOPLE.passwordWaiting, method: 'password', org: null },
}

/** What a database of the release before 0013 held, in 0012's schema. */
async function seed(db) {
  const run = (sql, ...params) => db.prepare(sql).bind(...params).run()
  const now = Date.now()
  const key = Buffer.from(SECRET_KEY, 'base64')
  const passwordHash = await hashPassword(PASSWORD)
  const totp = await seal(key, 'totp', MFA_SECRET)
  for (const p of Object.values(PEOPLE)) {
    await run(`INSERT INTO users (id, email, name, password_hash, email_verified_at, totp_secret, totp_enabled_at, created_at, updated_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?5, ?5)`, p.id, p.email, p.name, passwordHash, now - DAY, p.mfa ? totp : null, p.mfa ? now - DAY : null)
  }
  for (const org of Object.values(ORGS)) {
    await run('INSERT INTO orgs (id, name, created_by, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)', org.id, org.name, org.owner.id, now - DAY)
    await run("INSERT INTO memberships (org_id, user_id, role, created_at, updated_at) VALUES (?1, ?2, 'OWNER', ?3, ?3)", org.id, org.owner.id, now - DAY)
    for (const domain of org.verified) {
      await run('INSERT INTO sso_domains (org_id, domain, token, created_at, verified_at) VALUES (?1, ?2, ?3, ?4, ?4)', org.id, domain, `legacy-${domain}`, now - DAY)
    }
    for (const domain of org.claimed ?? []) {
      await run('INSERT INTO sso_domains (org_id, domain, token, created_at) VALUES (?1, ?2, ?3, ?4)', org.id, domain, `legacy-${domain}`, now - DAY)
    }
  }
  for (const c of Object.values(CONNECTIONS)) {
    await run(`INSERT INTO sso_connections (id, org_id, protocol, enabled, require_sso, default_role, saml_entity_id, saml_sso_url,
        saml_certificates, oidc_issuer, oidc_client_id, oidc_client_secret, created_by, created_at, updated_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?14)`,
    c.id, c.org.id, c.protocol, c.enabled, c.require_sso, c.default_role, c.saml_entity_id ?? null, c.saml_sso_url ?? null,
    c.saml_certificates ?? null, c.oidc_issuer ?? null, c.oidc_client_id ?? null,
    c.sealedSecret ? await seal(key, 'oidc-client-secret', 'synthetic-client-secret') : null, c.org.owner.id, now - DAY)
  }
  for (const [org, member] of [
    [ORGS.one, PEOPLE.ssoWaiting], [ORGS.one, PEOPLE.ssoWaitingLater], [ORGS.one, PEOPLE.ssoInWindow], [ORGS.two, PEOPLE.ssoUnbound],
    [ORGS.one, PEOPLE.lastMember], [ORGS.one, PEOPLE.nextMember],
  ]) {
    await run("INSERT INTO memberships (org_id, user_id, role, created_at, updated_at) VALUES (?1, ?2, 'VIEWER', ?3, ?3)", org.id, member.id, now - DAY)
  }
  for (const p of Object.values(PENDING)) {
    await run(`INSERT INTO sso_requests (id_hash, connection_id, binding_hash, nonce, verifier, return_to, created_at, expires_at)
      VALUES (?1, ?2, ?3, NULL, NULL, NULL, ?4, ?5)`, sha256(p.requestId), p.connection.id, sha256(p.flow), now, now + 30 * MINUTE)
  }
  await run("INSERT INTO scim_tokens (id, org_id, name, token_hash, created_by, created_at) VALUES (?1, ?2, 'Legacy IdP', ?3, ?4, ?5)",
    randomUUID(), ORGS.one.id, sha256(SCIM_TOKEN), PEOPLE.ownerOne.id, now - DAY)
  await run('INSERT INTO sessions (id_hash, user_id, active_org_id, credential_version, created_at, last_seen_at, expires_at) VALUES (?1, ?2, ?3, 0, ?4, ?4, ?5)',
    sha256(SESSION), PEOPLE.ownerOne.id, ORGS.one.id, now, now + DAY)
  for (const c of Object.values(CHALLENGES)) {
    await run(`INSERT INTO mfa_challenges (id_hash, user_id, credential_version, method, next, active_org_id, created_at, expires_at)
      VALUES (?1, ?2, 0, ?3, ?4, ?5, ?6, ?7)`, sha256(c.token), c.person.id, c.method, HOME, c.org?.id ?? null, now, now + 30 * MINUTE)
  }
}

let h
before(async () => { h = await startGateway({ upgrade: { before: '0013_sso_providers.sql', seed } }) })
after(async () => { await h?.close() })

const count = async (query, ...params) => (await h.sql(query, ...params))[0].n
const sessionCookies = (response) => response.cookies.filter((cookie) => cookie.startsWith('insulin_session='))
const roleIn = async (orgId, userId) => (await h.sql('SELECT role FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, userId))[0]?.role ?? null
const connection = async (id) => (await h.sql('SELECT * FROM sso_connections WHERE id = ?1', id))[0] ?? null

/** An organization's app, asked with a session that has no active organization: refused as such, never reached. */
async function assertNoOrganization(client) {
  const app = await client.get(h.url('captable', '/api/echo'))
  assert.equal(app.status, 403, app.text.slice(0, 300))
  assert.deepEqual(JSON.parse(app.text), { error: 'no_organization' })
}

/** A browser holding a cookie the gateway set before the upgrade (flow, code step or session). */
function browserWith(name, value) {
  const client = h.client()
  client.jar.store(new URL(h.url('apex', '/')), [`${name}=${value}; Path=/; HttpOnly`])
  return client
}

/** The identity provider's signed answer to request `id` of provider `providerId`, posted by `client`. */
function answer(client, providerId, id, email) {
  const acs = h.url('apex', `/sso/saml/${providerId}/acs`)
  const xml = signResponse(samlResponse({ acs, entityId: h.url('apex', `/sso/saml/${providerId}`), requestId: id, email, displayName: 'Uma Upgrade' }), IDP_KEY)
  return client.post(acs, { SAMLResponse: encode(xml) }, { origin: IDP_ORIGIN })
}

/** "Sign in with SSO": the list (which must offer the provider), the choice, and the identity provider's address. */
async function startSso(client, email, providerId) {
  const list = await client.post(h.url('apex', '/sso'), { email })
  assert.equal(list.status, 200, list.text.slice(0, 300))
  assert.ok(list.text.includes(`value="${providerId}"`), 'the list offers the provider')
  const page = await client.post(h.url('apex', '/sso/start'), { email, provider: providerId })
  assert.equal(page.status, 200, page.text.slice(0, 300))
  return /<meta http-equiv="refresh" content="0; url=([^"]+)"/.exec(page.text)[1].replaceAll('&amp;', '&')
}

/** Start → Google → callback for a new address, with a valid ID token. */
async function googleSignIn(email, sub) {
  const client = h.client()
  const start = await client.get(h.url('auth', '/auth/google/start'))
  assert.equal(start.status, 302)
  const authorize = new URL(start.location)
  const now = Math.floor(Date.now() / 1000)
  h.outbound.google = () => ({
    access_token: 'synthetic-access-token',
    token_type: 'Bearer',
    id_token: jwt({ iss: 'https://accounts.google.com', aud: GOOGLE_CLIENT_ID, exp: now + 300, iat: now, nonce: authorize.searchParams.get('nonce'), email_verified: true, sub, email, name: 'Gus Google' }),
  })
  return client.get(h.url('auth', `/auth/google/callback?${new URLSearchParams({ state: authorize.searchParams.get('state'), code: 'synthetic-code' })}`))
}

/** An owner from the 0012 database, signed in with their password (their addresses are at example.test, never covered). */
async function signedInOwner(owner) {
  const client = h.client()
  const signedIn = await h.signIn(client, { email: owner.email })
  assert.equal(signedIn.status, 303, signedIn.text.slice(0, 300))
  return client
}

/** Password and Google sign-in for addresses at `domain` work as before. */
async function passwordAndGoogleWork(atDomain, domain) {
  const password = await h.signIn(h.client(), { email: atDomain.email })
  assert.equal(password.status, 303, `password at ${domain}: ${password.text.slice(0, 200)}`)
  assert.equal(sessionCookies(password).length, 1)
  const google = await googleSignIn(`google.person@${domain}`, `sub-${domain}`)
  assert.equal(google.status, 302, `Google at ${domain}: ${google.text.slice(0, 200)}`)
  assert.equal(sessionCookies(google).length, 1)
}

test('T26: each organization\'s connection becomes what Q1\'s table says, with its id; the role and the setting are copied; foreign keys hold', async () => {
  const rows = Object.fromEntries((await h.sql('SELECT * FROM sso_connections')).map((row) => [row.id, row]))
  assert.deepEqual(Object.keys(rows).sort(), Object.values(CONNECTIONS).map((c) => c.id).sort(), 'every connection kept its id, and nothing else was added')
  const expect = (c, values) => {
    const row = rows[c.id]
    assert.equal(row.org_id, c.org.id)
    assert.equal(row.protocol, c.protocol)
    // Kept for the previous release, which reads them during the deploy window.
    assert.equal(row.require_sso, c.require_sso)
    assert.equal(row.default_role, c.default_role)
    assert.equal(row.version, 0, 'no Disable or Enable yet')
    assert.equal(row.last_used_at, null)
    for (const [column, value] of Object.entries(values)) assert.equal(row[column], value, `${c.org.name}: ${column}`)
  }
  // One verified domain: tied to it, enabled as it was, named for its protocol.
  expect(CONNECTIONS.one, { domain: 'upgrade-one.test', enabled: 1, name: 'SAML' })
  // No verified domain, and two: kept, untied and off.
  expect(CONNECTIONS.none, { domain: null, enabled: 0, name: 'OpenID Connect' })
  expect(CONNECTIONS.two, { domain: null, enabled: 0, name: 'SAML' })
  // One verified domain, off (complete or not): tied, still off.
  expect(CONNECTIONS.off, { domain: 'upgrade-off.test', enabled: 0, name: 'SAML' })
  expect(CONNECTIONS.saml, { domain: 'upgrade-saml-incomplete.test', enabled: 0, name: 'SAML' })
  expect(CONNECTIONS.oidc, { domain: 'upgrade-oidc-incomplete.test', enabled: 0, name: 'OpenID Connect' })
  // The settings it carried: the role, copied wherever there was a connection; "Require SSO" only where the copied
  // connection is on (tied and enabled).
  const orgs = Object.fromEntries((await h.sql('SELECT id, sso_required, sso_default_role FROM orgs')).map((row) => [row.id, row]))
  for (const [org, required, role] of [
    [ORGS.one, 1, 'EDITOR'], [ORGS.none, 0, 'EDITOR'], [ORGS.two, 0, 'EDITOR'], [ORGS.bare, 0, 'VIEWER'],
    [ORGS.off, 0, 'EDITOR'], [ORGS.saml, 0, 'EDITOR'], [ORGS.oidc, 0, 'EDITOR'],
  ]) {
    assert.deepEqual({ sso_required: orgs[org.id].sso_required, sso_default_role: orgs[org.id].sso_default_role }, { sso_required: required, sso_default_role: role }, org.name)
  }
  // Every pending sign-in kept, with no domain and version 0 (as the previous release started them).
  for (const p of Object.values(PENDING)) {
    assert.deepEqual(await h.sql('SELECT connection_id, domain, provider_version FROM sso_requests WHERE id_hash = ?1', sha256(p.requestId)),
      [{ connection_id: p.connection.id, domain: null, provider_version: 0 }])
  }
  // The single sign-on code steps bound to their organization's one enabled connection; the others unbound.
  const bound = async (c) => (await h.sql('SELECT sso_connection_id, sso_connection_version FROM mfa_challenges WHERE id_hash = ?1', sha256(c.token)))[0]
  assert.deepEqual(await bound(CHALLENGES.sso), { sso_connection_id: CONNECTIONS.one.id, sso_connection_version: 0 })
  assert.deepEqual(await bound(CHALLENGES.ssoLater), { sso_connection_id: CONNECTIONS.one.id, sso_connection_version: 0 })
  assert.deepEqual(await bound(CHALLENGES.unbound), { sso_connection_id: null, sso_connection_version: 0 }, 'its connection is untied, so off')
  assert.deepEqual(await bound(CHALLENGES.password), { sso_connection_id: null, sso_connection_version: 0 })
  assert.equal(await count('SELECT COUNT(*) AS n FROM scim_tokens WHERE token_hash = ?1', sha256(SCIM_TOKEN)), 1)
  assert.equal(await count('SELECT COUNT(*) AS n FROM sessions WHERE id_hash = ?1', sha256(SESSION)), 1)
  assert.equal(await count('SELECT COUNT(*) AS n FROM sso_retired_connections'), 0, 'nothing was deleted')
  // The rebuilt pending sign-ins reference the renamed table, and nothing points at a row that isn't there.
  const [{ sql }] = await h.sql("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'sso_requests'")
  assert.match(sql, /REFERENCES\s+"?sso_connections"?\s*\(id\)/)
  assert.deepEqual(await h.sql('PRAGMA foreign_key_check'), [])
})

test('T26: /sso lists the tied provider with its organization\'s name, and nothing for the others; the list marks the untied ones', async () => {
  const list = await h.client().post(h.url('apex', '/sso'), { email: 'someone@upgrade-one.test' })
  assert.equal(list.status, 200, list.text.slice(0, 300))
  assert.ok(list.text.includes(`value="${CONNECTIONS.one.id}"`))
  assert.match(list.text, /Upgrade One Org/)
  assert.match(list.text, />SAML</)
  for (const domain of ['upgrade-none.test', 'upgrade-two-a.test', 'upgrade-two-b.test', 'upgrade-bare.test', 'upgrade-off.test', 'upgrade-saml-incomplete.test', 'upgrade-oidc-incomplete.test']) {
    const none = await h.client().post(h.url('apex', '/sso'), { email: `someone@${domain}` })
    assert.equal(none.status, 404, domain)
    assert.match(none.text, NO_SSO, domain)
  }
  // An owner sees what to do with an untied one.
  for (const org of [ORGS.none, ORGS.two]) {
    const page = await (await signedInOwner(org.owner)).get(h.url('apex', `/settings/sso?org=${org.id}`))
    assert.equal(page.status, 200, org.name)
    assert.match(page.text, /Not tied to a domain/, org.name)
  }
  // The two-domain connection's pending sign-in was kept, but its provider is off: its answer signs nobody in.
  const refused = await answer(browserWith('insulin_sso', PENDING.two.flow), CONNECTIONS.two.id, PENDING.two.requestId, 'pending.two@upgrade-two-a.test')
  assert.equal(refused.status, 404)
  assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email = ?1', 'pending.two@upgrade-two-a.test'), 0)
})

test('T26: a sign-in started before the upgrade completes afterwards through its tied provider', async () => {
  const email = 'pending.person@upgrade-one.test'
  const client = browserWith('insulin_sso', PENDING.one.flow)
  const signedIn = await answer(client, CONNECTIONS.one.id, PENDING.one.requestId, email)
  assert.equal(signedIn.status, 303, signedIn.text.slice(0, 300))
  assert.equal(sessionCookies(signedIn).length, 1)
  const [user] = await h.sql('SELECT id, password_hash, email_verified_at FROM users WHERE email = ?1', email)
  assert.equal(user.password_hash, null)
  assert.ok(user.email_verified_at > 0)
  // Single sign-on adds nobody now (DESIGN.md §7), whatever role the connection and the organization saved: a session
  // with no active organization, which an organization's app answers as such.
  assert.equal(await roleIn(ORGS.one.id, user.id), null, 'not added: the saved role (EDITOR) decides nothing')
  assert.deepEqual(await h.sql('SELECT active_org_id FROM sessions WHERE user_id = ?1', user.id), [{ active_org_id: null }])
  await assertNoOrganization(client)
  assert.equal(await count('SELECT COUNT(*) AS n FROM sso_requests WHERE id_hash = ?1', sha256(PENDING.one.requestId)), 0, 'used up')
})

test('T26: a SCIM token and a session from before the upgrade still work', async () => {
  const listed = await h.client().request(h.url('apex', '/scim/v2/Users'), { headers: { Authorization: `Bearer ${SCIM_TOKEN}` } })
  assert.equal(listed.status, 200, listed.text.slice(0, 300))
  assert.ok(JSON.parse(listed.text).totalResults >= 1)
  const page = await browserWith('insulin_session', SESSION).get(h.url('apex', `/settings/sso?org=${ORGS.one.id}`))
  assert.equal(page.status, 200, page.text.slice(0, 300))
  assert.match(page.text, /<h2[^>]*>Identity providers<\/h2>/)
})

test('T26: a password code step waiting at the upgrade completes with a right code', async () => {
  const client = browserWith('insulin_mfa', CHALLENGES.password.token)
  const answered = await client.post(h.url('apex', '/login/mfa'), { code: await mfaCode() })
  assert.equal(answered.status, 303, answered.text.slice(0, 300))
  assert.equal(sessionCookies(answered).length, 1)
  assert.equal(await count('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1', PEOPLE.passwordWaiting.id), 1)
})

test('T26: a single sign-on code step waiting at the upgrade, bound to its organization\'s provider, completes through it', async () => {
  assert.equal((await h.sql('SELECT sso_connection_id FROM mfa_challenges WHERE id_hash = ?1', sha256(CHALLENGES.sso.token)))[0].sso_connection_id, CONNECTIONS.one.id)
  const client = browserWith('insulin_mfa', CHALLENGES.sso.token)
  const answered = await client.post(h.url('apex', '/login/mfa'), { code: await mfaCode() })
  assert.equal(answered.status, 303, answered.text.slice(0, 300))
  assert.equal(sessionCookies(answered).length, 1)
  const echo = JSON.parse((await client.get(h.url('captable', '/api/echo'))).text)
  assert.equal(echo.headers['x-suger-organization-id'], ORGS.one.id, 'signed in to its organization')
})

test('T26: a legacy connection that was off is tied and stays off, carries no requirement 4, and can be turned on to sign someone in through its id', async () => {
  const id = CONNECTIONS.off.id
  assert.deepEqual((({ domain, enabled, version }) => ({ domain, enabled, version }))(await connection(id)), { domain: 'upgrade-off.test', enabled: 0, version: 0 })
  assert.deepEqual(await h.sql('SELECT sso_required, sso_default_role FROM orgs WHERE id = ?1', ORGS.off.id), [{ sso_required: 0, sso_default_role: 'EDITOR' }])
  const unlisted = await h.client().post(h.url('apex', '/sso'), { email: 'someone@upgrade-off.test' })
  assert.equal(unlisted.status, 404)
  assert.match(unlisted.text, NO_SSO)
  await passwordAndGoogleWork(PEOPLE.atOff, 'upgrade-off.test')

  // Its owner turns it on: version 1.
  const owner = await signedInOwner(PEOPLE.ownerOff)
  const enabled = await owner.post(h.url('apex', `/orgs/${ORGS.off.id}/sso/providers/${id}/enable`), {})
  assert.equal(enabled.status, 303, enabled.text.slice(0, 300))
  assert.match(enabled.location, /notice=provider-enabled/)
  assert.deepEqual((({ enabled: on, version }) => ({ enabled: on, version }))(await connection(id)), { enabled: 1, version: 1 })

  // It signs someone in, through the id the identity provider has held all along.
  const client = h.client()
  const email = 'sam@upgrade-off.test'
  const target = await startSso(client, email, id)
  assert.ok(target.startsWith(`${IDP_ORIGIN}/sso?SAMLRequest=`))
  const request = requestIdFrom(target)
  assert.ok(request.xml.includes(`/sso/saml/${id}/acs`))
  const signedIn = await answer(client, id, request.id, email)
  assert.equal(signedIn.status, 303, signedIn.text.slice(0, 300))
  assert.equal(sessionCookies(signedIn).length, 1)
  const [user] = await h.sql('SELECT id FROM users WHERE email = ?1', email)
  // Single sign-on adds nobody (DESIGN.md §7): no membership, whatever role the organization saved (EDITOR).
  assert.equal(await roleIn(ORGS.off.id, user.id), null)
  assert.deepEqual(await h.sql('SELECT active_org_id FROM sessions WHERE user_id = ?1', user.id), [{ active_org_id: null }])
  // Requirement 4 stays off: "Require SSO" on a connection that was off carried nothing.
  assert.equal((await h.sql('SELECT sso_required FROM orgs WHERE id = ?1', ORGS.off.id))[0].sso_required, 0)
  assert.equal((await h.signIn(h.client(), { email: PEOPLE.atOff.email })).status, 303)
})

for (const [kind, c, org, atDomain, domain, name] of [
  ['SAML connection with no certificate', CONNECTIONS.saml, ORGS.saml, PEOPLE.atSaml, 'upgrade-saml-incomplete.test', 'SAML'],
  ['OpenID Connect connection with no client secret', CONNECTIONS.oidc, ORGS.oidc, PEOPLE.atOidc, 'upgrade-oidc-incomplete.test', 'OpenID Connect'],
]) {
  test(`T26: an incomplete legacy ${kind} is tied and stays off, carries no requirement 4, and can't be turned on`, async () => {
    const before = await connection(c.id)
    assert.deepEqual((({ domain: tied, enabled, name: called }) => ({ domain: tied, enabled, name: called }))(before), { domain, enabled: 0, name })
    assert.deepEqual(await h.sql('SELECT sso_required, sso_default_role FROM orgs WHERE id = ?1', org.id), [{ sso_required: 0, sso_default_role: 'EDITOR' }])
    const unlisted = await h.client().post(h.url('apex', '/sso'), { email: `someone@${domain}` })
    assert.equal(unlisted.status, 404)
    assert.match(unlisted.text, NO_SSO)
    await passwordAndGoogleWork(atDomain, domain)
    // Its settings can't be completed (no edit), so it can't be turned on: replaced, not finished.
    const owner = await signedInOwner(org.owner)
    const refused = await owner.post(h.url('apex', `/orgs/${org.id}/sso/providers/${c.id}/enable`), {})
    assert.equal(refused.status, 409, refused.text.slice(0, 300))
    assert.match(refused.text, /is missing settings/)
    assert.deepEqual(await connection(c.id), before, 'nothing changed')
    assert.equal((await h.sql('SELECT sso_required FROM orgs WHERE id = ?1', org.id))[0].sso_required, 0)
  })
}

// The previous release's statements, as src/db/sso.ts had them before 0013 (its Worker runs them between the migration
// and the new gateway's deploy).
const PREVIOUS_COLUMNS = `id, org_id, protocol, enabled, require_sso, default_role, saml_entity_id, saml_sso_url, saml_certificates,
  oidc_issuer, oidc_client_id, oidc_client_secret, created_at, updated_at`
const PREVIOUS_OWNER = (org, actor) => `EXISTS (SELECT 1 FROM memberships a JOIN orgs ao ON ao.id = a.org_id AND ao.status = 'active'
    WHERE a.org_id = ${org} AND a.user_id = ${actor} AND a.role = 'OWNER')`
const PREVIOUS = {
  findConnection: `SELECT ${PREVIOUS_COLUMNS} FROM sso_connections WHERE org_id = ?1`,
  findConnectionById: `SELECT ${PREVIOUS_COLUMNS} FROM sso_connections WHERE id = ?1`,
  connectionForDomain: `SELECT ${PREVIOUS_COLUMNS.split(',').map((column) => `c.${column.trim()}`).join(', ')}
     FROM sso_domains d JOIN sso_connections c ON c.org_id = d.org_id
     WHERE d.domain = ?1 AND d.verified_at IS NOT NULL AND c.enabled = 1`,
  ssoRequiredForDomain: `SELECT 1 AS found FROM sso_domains d JOIN sso_connections c ON c.org_id = d.org_id
     WHERE d.domain = ?1 AND d.verified_at IS NOT NULL AND c.enabled = 1 AND c.require_sso = 1`,
  insertPendingSignIn: `INSERT INTO sso_requests (id_hash, connection_id, binding_hash, nonce, verifier, return_to, created_at, expires_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
  consumePendingSignIn: `DELETE FROM sso_requests WHERE id_hash = ?1 AND connection_id = ?2 AND binding_hash = ?3 AND expires_at > ?4
     RETURNING nonce, verifier, return_to`,
  saveConnection: `INSERT INTO sso_connections (id, org_id, protocol, enabled, require_sso, default_role, saml_entity_id, saml_sso_url,
       saml_certificates, oidc_issuer, oidc_client_id, oidc_client_secret, created_by, created_at, updated_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?14 WHERE ${PREVIOUS_OWNER('?2', '?13')}
     ON CONFLICT (org_id) DO UPDATE SET protocol = excluded.protocol, enabled = excluded.enabled,
       require_sso = excluded.require_sso, default_role = excluded.default_role, saml_entity_id = excluded.saml_entity_id,
       saml_sso_url = excluded.saml_sso_url,
       saml_certificates = COALESCE(excluded.saml_certificates, sso_connections.saml_certificates), oidc_issuer = excluded.oidc_issuer,
       oidc_client_id = excluded.oidc_client_id,
       oidc_client_secret = CASE
         WHEN excluded.oidc_client_secret IS NOT NULL THEN excluded.oidc_client_secret
         WHEN sso_connections.oidc_issuer IS excluded.oidc_issuer AND sso_connections.oidc_client_id IS excluded.oidc_client_id
           THEN sso_connections.oidc_client_secret
         ELSE NULL END,
       updated_at = excluded.updated_at`,
}
const previous = (statement, ...params) => h.db.prepare(PREVIOUS[statement]).bind(...params)

/** A pending sign-in for the tied provider, as the previous release's Worker inserts it: no domain, version 0. */
async function previousPendingSignIn() {
  const pending = { requestId: requestId(), flow: token() }
  const now = Date.now()
  await previous('insertPendingSignIn', sha256(pending.requestId), CONNECTIONS.one.id, sha256(pending.flow), null, null, null, now, now + 10 * MINUTE).run()
  return pending
}

test('T27: the previous release\'s reads and its pending sign-in statements run on the new schema; its settings upsert is refused and stores nothing', async () => {
  // Its reads: the tied provider is its one connection, unchanged to it; an untied one is off.
  const one = await previous('findConnectionById', CONNECTIONS.one.id).first()
  assert.deepEqual((({ org_id, protocol, enabled, require_sso, default_role }) => ({ org_id, protocol, enabled, require_sso, default_role }))(one),
    { org_id: ORGS.one.id, protocol: 'saml', enabled: 1, require_sso: 1, default_role: 'EDITOR' })
  assert.equal((await previous('findConnection', ORGS.two.id).first()).enabled, 0)
  assert.equal((await previous('connectionForDomain', 'upgrade-one.test').first()).id, CONNECTIONS.one.id)
  assert.equal(await previous('connectionForDomain', 'upgrade-two-a.test').first(), null)
  assert.equal(await previous('connectionForDomain', 'upgrade-saml-incomplete.test').first(), null)
  // Its "Require SSO", as every password sign-in of the window checks it.
  assert.notEqual(await previous('ssoRequiredForDomain', 'upgrade-one.test').first(), null)
  assert.equal(await previous('ssoRequiredForDomain', 'upgrade-two-a.test').first(), null)
  assert.equal(await previous('ssoRequiredForDomain', 'upgrade-saml-incomplete.test').first(), null)

  // Its pending sign-in: inserted without a domain, at version 0, and used up by its own consume.
  const pending = { idHash: sha256(requestId()), binding: sha256(token()) }
  const now = Date.now()
  await previous('insertPendingSignIn', pending.idHash, CONNECTIONS.one.id, pending.binding, 'synthetic-nonce', 'synthetic-verifier', HOME, now, now + 10 * MINUTE).run()
  assert.deepEqual(await h.sql('SELECT domain, provider_version FROM sso_requests WHERE id_hash = ?1', pending.idHash), [{ domain: null, provider_version: 0 }])
  assert.deepEqual({ ...await previous('consumePendingSignIn', pending.idHash, CONNECTIONS.one.id, pending.binding, Date.now()).first() },
    { nonce: 'synthetic-nonce', verifier: 'synthetic-verifier', return_to: HOME })
  assert.equal(await count('SELECT COUNT(*) AS n FROM sso_requests WHERE id_hash = ?1', pending.idHash), 0)

  // Its save, for an organization with a connection and for one without: refused at prepare (no unique key for its
  // ON CONFLICT any more), storing nothing.
  const stored = await connection(CONNECTIONS.one.id)
  for (const org of [ORGS.one, ORGS.bare]) {
    await assert.rejects(
      () => previous('saveConnection', randomUUID(), org.id, 'saml', 1, 0, 'VIEWER', 'https://evil.example.test/saml', 'https://evil.example.test/sso',
        JSON.stringify([IDP_KEY.certificate]), null, null, null, org.owner.id, Date.now()).run(),
      /ON CONFLICT clause does not match/,
      org.name,
    )
  }
  assert.deepEqual(await connection(CONNECTIONS.one.id), stored, 'the tied provider is as it was')
  assert.equal(await count('SELECT COUNT(*) AS n FROM sso_connections WHERE org_id = ?1', ORGS.bare.id), 0)
})

test('T27: a sign-in the previous release starts in the deploy window completes through the new gateway: a new address gets its account', async () => {
  const pending = await previousPendingSignIn()
  const email = 'window.newcomer@upgrade-one.test'
  const client = browserWith('insulin_sso', pending.flow)
  const signedIn = await answer(client, CONNECTIONS.one.id, pending.requestId, email)
  assert.equal(signedIn.status, 303, signedIn.text.slice(0, 300))
  assert.equal(sessionCookies(signedIn).length, 1)
  const [user] = await h.sql('SELECT id, password_hash, email_verified_at FROM users WHERE email = ?1', email)
  assert.equal(user.password_hash, null)
  assert.ok(user.email_verified_at > 0)
  // Single sign-on adds nobody (DESIGN.md §7): no membership, and a session with no active organization.
  assert.equal(await roleIn(ORGS.one.id, user.id), null)
  assert.deepEqual(await h.sql('SELECT active_org_id FROM sessions WHERE user_id = ?1', user.id), [{ active_org_id: null }])
})

test('T27: a sign-in the previous release starts in the deploy window completes through the new gateway: an unconfirmed account is confirmed', async () => {
  // An account at the domain whose address was never confirmed, with a password, a session and a confirmation link.
  const id = randomUUID()
  const email = 'window.unconfirmed@upgrade-one.test'
  const now = Date.now()
  const session = token()
  const link = token()
  await h.sql(`INSERT INTO users (id, email, email_key, name, password_hash, email_verified_at, credential_version, created_at, updated_at)
    VALUES (?1, ?2, ?2, 'Una Unconfirmed', ?3, NULL, 0, ?4, ?4)`, id, email, await hashPassword(PASSWORD), now)
  await h.sql('INSERT INTO sessions (id_hash, user_id, active_org_id, credential_version, created_at, last_seen_at, expires_at) VALUES (?1, ?2, NULL, 0, ?3, ?3, ?4)', sha256(session), id, now, now + DAY)
  await h.sql("INSERT INTO email_tokens (token_hash, user_id, purpose, email, created_at, expires_at) VALUES (?1, ?2, 'verify_email', ?3, ?4, ?5)", sha256(link), id, email, now, now + DAY)
  const pending = await previousPendingSignIn()
  const signedIn = await answer(browserWith('insulin_sso', pending.flow), CONNECTIONS.one.id, pending.requestId, email)
  assert.equal(signedIn.status, 303, signedIn.text.slice(0, 300))
  assert.equal(sessionCookies(signedIn).length, 1)
  const [user] = await h.sql('SELECT password_hash, email_verified_at, credential_version FROM users WHERE id = ?1', id)
  assert.equal(user.password_hash, null)
  assert.ok(user.email_verified_at > 0)
  assert.equal(user.credential_version, 1)
  assert.equal(await count('SELECT COUNT(*) AS n FROM sessions WHERE id_hash = ?1', sha256(session)), 0, 'the seeded session ended')
  assert.equal(await count('SELECT COUNT(*) AS n FROM email_tokens WHERE token_hash = ?1', sha256(link)), 0, 'and its link')
  assert.deepEqual(await h.sql('SELECT active_org_id FROM sessions WHERE user_id = ?1', id), [{ active_org_id: null }], 'the new session, with no active organization')
  // Single sign-on adds nobody (DESIGN.md §7).
  assert.equal(await roleIn(ORGS.one.id, id), null)
})

test('T36: a single sign-on code step without a provider is refused, with a right code: one the migration couldn\'t bind, and one the previous release made in the deploy window', async () => {
  // The migration left it unbound: its organization's connection is untied, so off.
  assert.equal((await h.sql('SELECT sso_connection_id FROM mfa_challenges WHERE id_hash = ?1', sha256(CHALLENGES.unbound.token)))[0].sso_connection_id, null)
  // The previous release's challenge insert, for a member of the organization whose provider is on: no provider either.
  const inWindow = token()
  const now = Date.now()
  await h.db.prepare(`INSERT INTO mfa_challenges (id_hash, user_id, credential_version, method, next, active_org_id, created_at, expires_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`).bind(sha256(inWindow), PEOPLE.ssoInWindow.id, 0, 'sso', HOME, ORGS.one.id, now, now + 10 * MINUTE).run()
  for (const [why, cookie, who] of [['unbound by the migration', CHALLENGES.unbound.token, PEOPLE.ssoUnbound], ['made in the deploy window', inWindow, PEOPLE.ssoInWindow]]) {
    const answered = await browserWith('insulin_mfa', cookie).post(h.url('apex', '/login/mfa'), { code: await mfaCode() })
    assert.equal(answered.status, 410, `${why}: ${answered.text.slice(0, 300)}`)
    assert.match(answered.text, SIGN_IN_AGAIN, why)
    assert.equal(sessionCookies(answered).length, 0, why)
    assert.equal(await count('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1', who.id), 0, why)
  }
})

test('T36: a single sign-on code step the migration bound completes through its provider', async () => {
  assert.deepEqual(await h.sql('SELECT sso_connection_id, sso_connection_version FROM mfa_challenges WHERE id_hash = ?1', sha256(CHALLENGES.ssoLater.token)),
    [{ sso_connection_id: CONNECTIONS.one.id, sso_connection_version: 0 }])
  const client = browserWith('insulin_mfa', CHALLENGES.ssoLater.token)
  const answered = await client.post(h.url('apex', '/login/mfa'), { code: await mfaCode() })
  assert.equal(answered.status, 303, answered.text.slice(0, 300))
  assert.equal(sessionCookies(answered).length, 1)
  assert.deepEqual(await h.sql('SELECT active_org_id FROM sessions WHERE user_id = ?1', PEOPLE.ssoWaitingLater.id), [{ active_org_id: ORGS.one.id }])
})

// S8: the release before this one, whose single sign-on still added the person to the organization first, so its
// code step's challenge always carries the provider's organization and its session insert stores the organization it
// is given. Its statements as src/db/mfa.ts and src/db/sessions.ts had them, with single sign-on's condition
// (signInCondition: the provider's authority on the account's stored address). Either release may answer a code step
// the other stored: in the deploy window, and after a rollback.
const LAST_AUTHORITY = (at) => `email = ?${at} AND EXISTS (SELECT 1 FROM sso_connections pa_c
      JOIN orgs pa_o ON pa_o.id = pa_c.org_id AND pa_o.status = 'active'
      JOIN sso_domains pa_d ON pa_d.org_id = pa_c.org_id AND pa_d.domain = pa_c.domain AND pa_d.verified_at IS NOT NULL
      WHERE pa_c.id = ?${at + 1} AND pa_c.version = ?${at + 2} AND pa_c.enabled = 1 AND pa_c.domain = ?${at + 3})`
const LAST_RELEASE = {
  insertChallenge: `INSERT INTO mfa_challenges (id_hash, user_id, credential_version, method, next, active_org_id, created_at, expires_at, sso_connection_id,
       sso_connection_version)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10 FROM users WHERE id = ?2 AND ${LAST_AUTHORITY(11)}`,
  takeChallenge: 'DELETE FROM mfa_challenges WHERE id_hash = ?1',
  insertSession: `INSERT INTO sessions (id_hash, user_id, active_org_id, credential_version, created_at, last_seen_at, expires_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?5, ?6 FROM users WHERE id = ?2 AND credential_version = ?4 AND status = 'active' AND ${LAST_AUTHORITY(7)}`,
  findSession: `SELECT s.id_hash, s.user_id, s.active_org_id, s.credential_version, s.created_at, s.last_seen_at, s.expires_at,
       u.email, u.name, u.email_verified_at, (u.password_hash IS NOT NULL) AS has_password,
       m.role AS active_role, o.name AS active_org_name
     FROM sessions s
     JOIN users u ON u.id = s.user_id AND u.credential_version = s.credential_version AND u.status = 'active'
     LEFT JOIN orgs o ON o.id = s.active_org_id AND o.status = 'active'
     LEFT JOIN memberships m ON m.org_id = o.id AND m.user_id = s.user_id
     WHERE s.id_hash = ?1 AND s.expires_at > ?2`,
}
const lastRelease = (statement, ...params) => h.db.prepare(LAST_RELEASE[statement]).bind(...params)
const ONE_DOMAIN = 'upgrade-one.test'

test('S8: a code step the release before this one stored (the organization, for someone who isn\'t a member) completes with no active organization; a member\'s, in the organization', async () => {
  const { version } = await connection(CONNECTIONS.one.id)
  for (const [who, member] of [[PEOPLE.lastNonMember, false], [PEOPLE.lastMember, true]]) {
    const why = member ? 'a member' : 'not a member'
    assert.equal(await roleIn(ORGS.one.id, who.id), member ? 'VIEWER' : null, why)
    // Its challenge, for the organization's tied provider, carrying the organization either way.
    const cookie = token()
    const now = Date.now()
    const stored = await lastRelease('insertChallenge', sha256(cookie), who.id, 0, 'sso', HOME, ORGS.one.id, now, now + 10 * MINUTE,
      CONNECTIONS.one.id, version, who.email, CONNECTIONS.one.id, version, ONE_DOMAIN).run()
    assert.equal(stored.meta.changes, 1, why)
    assert.deepEqual(await h.sql('SELECT active_org_id FROM mfa_challenges WHERE id_hash = ?1', sha256(cookie)), [{ active_org_id: ORGS.one.id }], why)
    // This release answers the code: the session's insert keeps the organization only for a member.
    const client = browserWith('insulin_mfa', cookie)
    const answered = await client.post(h.url('apex', '/login/mfa'), { code: await mfaCode() })
    assert.equal(answered.status, 303, `${why}: ${answered.text.slice(0, 300)}`)
    assert.equal(sessionCookies(answered).length, 1, why)
    assert.deepEqual(await h.sql('SELECT active_org_id FROM sessions WHERE user_id = ?1', who.id), [{ active_org_id: member ? ORGS.one.id : null }], why)
    if (member) {
      const echo = JSON.parse((await client.get(h.url('captable', '/api/echo'))).text)
      assert.equal(echo.headers['x-suger-organization-id'], ORGS.one.id, `${why}: signed in to its organization`)
    } else {
      await assertNoOrganization(client)
    }
    assert.equal(await roleIn(ORGS.one.id, who.id), member ? 'VIEWER' : null, `${why}: nobody added`)
  }
})

test('S8: the release before this one answers a code step this one stored (none for someone who isn\'t a member, the organization for a member): its session insert and read give no active organization, or the member\'s', async () => {
  for (const [who, member] of [[PEOPLE.nextNonMember, false], [PEOPLE.nextMember, true]]) {
    const why = member ? 'a member' : 'not a member'
    // This release's sign-in, up to the code step.
    const client = h.client()
    const request = requestIdFrom(await startSso(client, who.email, CONNECTIONS.one.id))
    const signedIn = await answer(client, CONNECTIONS.one.id, request.id, who.email)
    assert.equal(signedIn.status, 303, `${why}: ${signedIn.text.slice(0, 300)}`)
    assert.equal(signedIn.location, h.url('apex', '/login/mfa'), why)
    assert.equal(sessionCookies(signedIn).length, 0, why)
    assert.equal(await roleIn(ORGS.one.id, who.id), member ? 'VIEWER' : null, `${why}: single sign-on added nobody`)
    const [challenge] = await h.sql('SELECT id_hash, credential_version, active_org_id, sso_connection_id, sso_connection_version FROM mfa_challenges WHERE user_id = ?1', who.id)
    assert.equal(challenge.active_org_id, member ? ORGS.one.id : null, `${why}: the challenge`)
    assert.equal(challenge.sso_connection_id, CONNECTIONS.one.id, why)
    // The release before answers the right code: it takes the challenge and inserts the session with its organization...
    assert.equal((await lastRelease('takeChallenge', challenge.id_hash).run()).meta.changes, 1, why)
    const idHash = sha256(token())
    const now = Date.now()
    const inserted = await lastRelease('insertSession', idHash, who.id, challenge.active_org_id, challenge.credential_version, now, now + DAY,
      who.email, challenge.sso_connection_id, challenge.sso_connection_version, ONE_DOMAIN).run()
    assert.equal(inserted.meta.changes, 1, `${why}: a session`)
    // ...and reads it: no active organization for someone who isn't a member, the organization and role for a member.
    const session = await lastRelease('findSession', idHash, Date.now()).first()
    assert.deepEqual((({ active_org_id, active_role, active_org_name }) => ({ active_org_id, active_role, active_org_name }))(session),
      member ? { active_org_id: ORGS.one.id, active_role: 'VIEWER', active_org_name: ORGS.one.name } : { active_org_id: null, active_role: null, active_org_name: null }, why)
    assert.equal(await roleIn(ORGS.one.id, who.id), member ? 'VIEWER' : null, `${why}: still`)
  }
})
