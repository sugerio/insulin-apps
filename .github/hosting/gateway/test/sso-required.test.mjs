// "Turn off password and Google sign-in" (requirement 4, DESIGN.md §7): an organization's setting that refuses every
// other way in for addresses in its verified domains that have an enabled identity provider, at the forms, where
// sign-ins finish and in the session and challenge inserts themselves; and the provider's authority in the statements
// a single sign-on runs after the consume (the account work, the join, the link, the use, the challenge and the
// session), called directly on the test database. Design §16, T19 to T23, T35, T37 and T39. All data is synthetic.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { GOOGLE_CLIENT_ID, PASSWORD, SECRET_KEY, TOKENS, startGateway } from './helpers/harness.mjs'
import { connect, form } from './helpers/oauth.mjs'
import { encode, makeIdentityProviderKey, requestIdFrom, samlResponse, signResponse } from './helpers/saml-idp.mjs'
import { hashPassword, seal } from '../src/crypto.ts'
import { base32Decode, hotp, timeStep } from '../src/auth/totp.ts'
import { insertSession } from '../src/db/sessions.ts'
import { insertChallenge } from '../src/db/mfa.ts'
import { accountBySso, joinOrgBySso, markSsoLinked, touchProviderUse } from '../src/db/sso.ts'
import { emailKey } from '../src/owner-domain.ts'
import { assertButtonLink, stylesheet } from './helpers/styles.mjs'

let h
before(async () => { h = await startGateway() })
after(async () => { await h?.close() })

const IDP_KEY = makeIdentityProviderKey('Test IdP')
const SAML_ISSUER = 'https://idp.example.test/saml'
const IDP_ORIGIN = 'https://idp.example.test'
const ISSUER = 'https://oidc-required.example.test'
// An internationalized domain: providers and sso_domains hold it in punycode, an account's address is stored as typed.
const IDN_DOMAIN = 'xn--bcher-kva.test'
const IDN_EMAIL = 'anna@bücher.test'
const MINUTE = 60 * 1000
const DAY = 24 * 60 * MINUTE
const METHODS = ['password', 'google', 'reset', 'verify']

const b64url = (value) => Buffer.from(value).toString('base64url')
const jwt = (claims) => `${b64url(JSON.stringify({ alg: 'RS256' }))}.${b64url(JSON.stringify(claims))}.c2lnbmF0dXJl`
const sha256 = (text) => createHash('sha256').update(text).digest('hex')
const count = async (query, ...params) => (await h.sql(query, ...params))[0].n
const sessionCookies = (response) => response.cookies.filter((cookie) => cookie.startsWith('insulin_session='))
const required = async (orgId) => (await h.sql('SELECT sso_required FROM orgs WHERE id = ?1', orgId))[0].sso_required
const roleIn = async (orgId, userId) => (await h.sql('SELECT role FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, userId))[0]?.role ?? null
const versionOf = async (userId) => (await h.sql('SELECT credential_version FROM users WHERE id = ?1', userId))[0].credential_version
const lastUsed = async (providerId) => (await h.sql('SELECT last_used_at FROM sso_connections WHERE id = ?1', providerId))[0]?.last_used_at ?? null
const sessionsOf = (userId) => count('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1', userId)
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

let serial = 0
/** A session or challenge id's hash that no other call used. */
const freshHash = () => sha256(`sso-required ${++serial} ${randomUUID()}`)

let storedPassword
/** PASSWORD as sign-up stores it (hashed once: hashing is slow on purpose). */
async function passwordHash() {
  storedPassword ??= await hashPassword(PASSWORD)
  return storedPassword
}

/** A verified domain, inserted directly (DNS has its own test). */
async function verifyDomain(orgId, domain) {
  await h.sql('INSERT INTO sso_domains (org_id, domain, token, created_at, verified_at) VALUES (?1, ?2, ?3, ?4, ?4)', orgId, domain, 'synthetic-token', Date.now())
}

/** An owner (at example.test, so never covered) with an organization and a verified domain. */
async function orgWithDomain(domain, name) {
  const owner = await h.user({ name: 'Olive Owner' })
  const orgId = await h.org(owner.client, name)
  await verifyDomain(orgId, domain)
  return { owner, orgId }
}

/**
 * The internationalized domain, verified by a new organization. One organization at a time holds a domain verified and
 * one account an address, so each test that needs it takes both over from the test before.
 */
async function idnOrg(name) {
  await h.sql('DELETE FROM sso_domains WHERE domain = ?1', IDN_DOMAIN)
  await h.sql("DELETE FROM users WHERE email LIKE '%@bücher.test'")
  return orgWithDomain(IDN_DOMAIN, name)
}

/** An identity provider straight in the database, complete, as Add stores it; `version` set where a test needs it. */
async function seedProvider(orgId, domain, { protocol = 'saml', name = 'Employees', enabled = true, version = 0 } = {}) {
  const id = randomUUID()
  const now = Date.now()
  if (protocol === 'saml') {
    await h.sql(
      `INSERT INTO sso_connections (id, org_id, domain, name, protocol, enabled, require_sso, default_role, saml_entity_id, saml_sso_url, saml_certificates, version, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, 'saml', ?5, 0, 'VIEWER', ?6, ?7, json_array(?8), ?9, ?10, ?10)`,
      id, orgId, domain, name, enabled ? 1 : 0, SAML_ISSUER, `${IDP_ORIGIN}/sso`, IDP_KEY.certificate, version, now,
    )
  } else {
    const secret = await seal(Buffer.from(SECRET_KEY, 'base64'), 'oidc-client-secret', 'synthetic-client-secret')
    await h.sql(
      `INSERT INTO sso_connections (id, org_id, domain, name, protocol, enabled, require_sso, default_role, oidc_issuer, oidc_client_id, oidc_client_secret, version, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, 'oidc', ?5, 0, 'VIEWER', ?6, 'insulin-client', ?7, ?8, ?9, ?9)`,
      id, orgId, domain, name, enabled ? 1 : 0, ISSUER, secret, version, now,
    )
  }
  return id
}

/**
 * An account straight in the database, with a password, a session and an e-mail link, so that what ends them shows.
 * Unconfirmed, it is what a sign-up leaves (its link a confirmation link).
 */
async function seedAccount(email, { confirmed = true, name = 'Seeded Person' } = {}) {
  const id = randomUUID()
  const now = Date.now()
  await h.sql(
    'INSERT INTO users (id, email, email_key, name, password_hash, email_verified_at, created_at, updated_at) VALUES (?1, ?2, ?7, ?3, ?4, ?5, ?6, ?6)',
    id, email, name, await passwordHash(), confirmed ? now : null, now, emailKey(email),
  )
  await h.sql(
    'INSERT INTO sessions (id_hash, user_id, active_org_id, credential_version, created_at, last_seen_at, expires_at) VALUES (?1, ?2, NULL, 0, ?3, ?3, ?4)',
    freshHash(), id, now, now + DAY,
  )
  await h.sql(
    'INSERT INTO email_tokens (token_hash, user_id, purpose, email, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)',
    freshHash(), id, confirmed ? 'reset_password' : 'verify_email', email, now, now + DAY,
  )
  return { id, email }
}

async function addMember(orgId, userId, role) {
  const now = Date.now()
  await h.sql('INSERT INTO memberships (org_id, user_id, role, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)', orgId, userId, role, now)
}

/** What the account work may change on an account, and what it ends. */
async function snapshot(userId) {
  const [user] = await h.sql('SELECT password_hash, credential_version, email_verified_at, sso_linked_at FROM users WHERE id = ?1', userId)
  return {
    password_hash: user.password_hash,
    credential_version: user.credential_version,
    email_verified_at: user.email_verified_at,
    sso_linked_at: user.sso_linked_at,
    sessions: await sessionsOf(userId),
    links: await count('SELECT COUNT(*) AS n FROM email_tokens WHERE user_id = ?1', userId),
  }
}

const saveSettings = (owner, orgId, fields) => owner.client.post(h.url('apex', `/orgs/${orgId}/sso/settings`), fields)

/** Turns requirement 4 on as the owner does, on Sign-in settings. */
async function turnOn(owner, orgId, role = 'VIEWER') {
  const saved = await saveSettings(owner, orgId, { default_role: role, sso_required: 'on' })
  assert.equal(saved.status, 303, saved.text.slice(0, 300))
  assert.match(saved.location ?? '', /notice=settings-saved/)
  assert.equal(await required(orgId), 1)
}

/** The Use single sign-on page, which leads to /sso with the address filled in; and no session. */
function assertUseSso(response, email, why) {
  assert.equal(response.status, 403, `${why}: ${response.text.slice(0, 300)}`)
  assert.match(response.text, /requires its own sign-in/, why)
  assert.ok(response.text.includes(`href="/sso?email=${encodeURIComponent(email)}`), `${why}: the link to single sign-on`)
  assert.equal(sessionCookies(response).length, 0, `${why}: no session`)
}

/** A Google sign-in whose ID token says `sub` and `email`. */
async function googleSignIn(client, { sub, email, name = 'Google Person' }) {
  const start = await client.get(h.url('auth', '/auth/google/start'))
  const authorize = new URL(start.location)
  const now = Math.floor(Date.now() / 1000)
  h.outbound.google = () => ({
    id_token: jwt({ iss: 'https://accounts.google.com', aud: GOOGLE_CLIENT_ID, exp: now + 300, iat: now, nonce: authorize.searchParams.get('nonce'), email_verified: true, sub, email, name }),
  })
  return client.get(h.url('auth', `/auth/google/callback?${new URLSearchParams({ state: authorize.searchParams.get('state'), code: 'c' })}`))
}

/** The sign-in: POST /sso lists, POST /sso/start chooses, the continue page's meta refresh is the identity provider. */
async function startSso(client, email, providerId) {
  const list = await client.post(h.url('apex', '/sso'), { email })
  assert.equal(list.status, 200, list.text.slice(0, 300))
  const page = await client.post(h.url('apex', '/sso/start'), { email, provider: providerId })
  assert.equal(page.status, 200, page.text.slice(0, 300))
  return /<meta http-equiv="refresh" content="0; url=([^"]+)"/.exec(page.text)[1].replaceAll('&amp;', '&')
}

/** A complete SAML sign-in through a provider, answered by the stand-in identity provider. */
async function samlSignIn(client, providerId, email) {
  const acs = h.url('apex', `/sso/saml/${providerId}/acs`)
  const entityId = h.url('apex', `/sso/saml/${providerId}`)
  const target = await startSso(client, email, providerId)
  const response = signResponse(samlResponse({ acs, entityId, requestId: requestIdFrom(target).id, email, displayName: 'Sam Saml' }), IDP_KEY)
  return client.post(acs, { SAMLResponse: encode(response) }, { origin: IDP_ORIGIN })
}

/** Turns two-step sign-in on for a user directly: a sealed secret, as Account → Security stores it. */
const MFA_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'
async function withMfa(userId) {
  const sealed = await seal(Buffer.from(SECRET_KEY, 'base64'), 'totp', MFA_SECRET)
  await h.sql('UPDATE users SET totp_secret = ?2, totp_enabled_at = ?3 WHERE id = ?1', userId, sealed, Date.now())
}
const mfaCode = () => hotp(base32Decode(MFA_SECRET), timeStep(Date.now()))

test('T19: requirement 4 refuses sign-up, password, confirmation link, forgot, reset and Google for a covered address, before any credential work; single sign-on still signs them in', async () => {
  const domain = 't19-covered.test'
  const { owner, orgId } = await orgWithDomain(domain, 'Covered Org')
  const existing = await h.user({ email: `existing@${domain}` })
  const unconfirmed = `unconfirmed@${domain}`
  assert.equal((await h.signUp(h.client(), { email: unconfirmed })).status, 200)
  // Links mailed before the setting is turned on: they must not get around it afterwards.
  await h.client().post(h.url('auth', '/forgot-password'), { email: existing.email, 'cf-turnstile-response': TOKENS.forgot })
  const resetLink = await h.link(existing.email, '/reset-password')
  const confirmLink = await h.link(unconfirmed, '/verify-email')
  const provider = await seedProvider(orgId, domain)
  await turnOn(owner, orgId)
  const [account] = await h.sql('SELECT password_hash, credential_version FROM users WHERE id = ?1', existing.id)
  const sessions = await sessionsOf(existing.id)
  const mails = (await h.mails(existing.email)).length

  // Sign-up: no account is made and nothing is mailed.
  const newcomer = `new@${domain}`
  assertUseSso(await h.signUp(h.client(), { email: newcomer }), newcomer, 'sign-up')
  assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email = ?1', newcomer), 0)
  assert.equal((await h.mails(newcomer)).length, 0)

  // Password: the right one, a wrong one, and an address without an account all get the same answer.
  assertUseSso(await h.signIn(h.client(), { email: existing.email }), existing.email, 'password sign-in')
  assertUseSso(await h.signIn(h.client(), { email: existing.email, password: 'wrong password!' }), existing.email, 'a wrong password')
  assertUseSso(await h.signIn(h.client(), { email: `nobody@${domain}`, password: 'wrong password!' }), `nobody@${domain}`, 'no account')
  assert.equal(await sessionsOf(existing.id), sessions, 'no session was made')

  // The confirmation link: the account stays unconfirmed and the link unused.
  const verify = await h.client().post(h.url('auth', '/verify-email'), { token: new URL(confirmLink).searchParams.get('token') })
  assertUseSso(verify, unconfirmed, 'confirmation link')
  const [pending] = await h.sql('SELECT id, email_verified_at FROM users WHERE email = ?1', unconfirmed)
  assert.equal(pending.email_verified_at, null)
  assert.equal(await count("SELECT COUNT(*) AS n FROM email_tokens WHERE user_id = ?1 AND purpose = 'verify_email' AND used_at IS NULL", pending.id), 1)

  // Forgot: refused before any mail.
  assertUseSso(await h.client().post(h.url('auth', '/forgot-password'), { email: existing.email, 'cf-turnstile-response': TOKENS.forgot }), existing.email, 'forgot')
  await wait(300)
  assert.equal((await h.mails(existing.email)).length, mails, 'no reset mail (it would go out after the response)')

  // Reset: the form and its post; the password and version stay, the link stays unused.
  assertUseSso(await h.client().get(resetLink), existing.email, 'reset form')
  const reset = await h.client().post(h.url('auth', '/reset-password'), { token: new URL(resetLink).searchParams.get('token'), password: 'a brand new password' })
  assertUseSso(reset, existing.email, 'reset post')
  assert.deepEqual({ ...(await h.sql('SELECT password_hash, credential_version FROM users WHERE id = ?1', existing.id))[0] }, { ...account })
  assert.equal(await count("SELECT COUNT(*) AS n FROM email_tokens WHERE user_id = ?1 AND purpose = 'reset_password' AND used_at IS NULL", existing.id), 1)

  // Google: an existing account isn't linked, a new address gets no account.
  assertUseSso(await googleSignIn(h.client(), { sub: 'sub-t19-existing', email: existing.email }), existing.email, 'Google, an existing account')
  assert.equal((await h.sql('SELECT google_sub FROM users WHERE id = ?1', existing.id))[0].google_sub, null, 'nothing was linked')
  const googleNew = `google.new@${domain}`
  assertUseSso(await googleSignIn(h.client(), { sub: 'sub-t19-new', email: googleNew }), googleNew, 'Google, a new address')
  assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email = ?1 OR google_sub = ?2', googleNew, 'sub-t19-new'), 0)
  assert.equal(await sessionsOf(existing.id), sessions, 'still no session')

  // Single sign-on still signs them in: the person refused above, and the address refused sign-up.
  const signedIn = h.client()
  const viaSso = await samlSignIn(signedIn, provider, existing.email)
  assert.equal(viaSso.status, 303, viaSso.text.slice(0, 300))
  assert.ok(sessionCookies(viaSso).length > 0, 'a session')
  assert.equal((await signedIn.get(h.url('auth', '/account'))).status, 200)
  const joined = await samlSignIn(h.client(), provider, newcomer)
  assert.equal(joined.status, 303, joined.text.slice(0, 300))
  const [made] = await h.sql('SELECT password_hash, email_verified_at FROM users WHERE email = ?1', newcomer)
  assert.equal(made.password_hash, null)
  assert.ok(made.email_verified_at > 0, 'signed up through single sign-on')

  // Turned off, everything works again: the refusals were the setting's.
  const off = await saveSettings(owner, orgId, { default_role: 'VIEWER' })
  assert.equal(off.status, 303, off.text.slice(0, 300))
  assert.equal(await required(orgId), 0)
  assert.equal((await h.signIn(h.client(), { email: existing.email })).status, 303)
  const before = (await h.mails(existing.email)).length
  assert.equal((await h.client().post(h.url('auth', '/forgot-password'), { email: existing.email, 'cf-turnstile-response': TOKENS.forgot })).status, 200)
  await h.waitForMail(existing.email, before + 1)
})

test("the Use single sign-on page's Sign in with SSO is a primary button: the message's link colour and underline don't reach it", async () => {
  const domain = 'button-covered.test'
  const { owner, orgId } = await orgWithDomain(domain, 'Button Org')
  const person = await h.user({ email: `person@${domain}` })
  await seedProvider(orgId, domain)
  await turnOn(owner, orgId)
  const page = await h.signIn(h.client(), { email: person.email })
  assertUseSso(page, person.email, 'password sign-in')
  assertButtonLink(page, await stylesheet(h), 'Sign in with SSO')
})

test('T20: requirement 4 holds where sign-ins finish: a Google account matched by its subject whose stored address is covered', async () => {
  const domain = 't20-subject.test'
  const { owner, orgId } = await orgWithDomain(domain, 'Subject Org')
  const person = await h.user({ email: `subject@${domain}` })
  await h.sql("UPDATE users SET google_sub = 'sub-t20-subject' WHERE id = ?1", person.id)
  await seedProvider(orgId, domain)
  await turnOn(owner, orgId)
  const sessions = await sessionsOf(person.id)
  // Google finds the account by its subject; its address at Google has since changed, but the account's hasn't.
  const callback = await googleSignIn(h.client(), { sub: 'sub-t20-subject', email: 'subject.personal@example.test' })
  assertUseSso(callback, person.email, 'a Google account matched by its subject')
  assert.equal(await sessionsOf(person.id), sessions)
})

test('T20: requirement 4 holds where sign-ins finish: a password code step waiting when it is turned on gets no session', async () => {
  const domain = 't20-waiting.test'
  const { owner, orgId } = await orgWithDomain(domain, 'Waiting Org')
  const person = await h.user({ email: `waiting@${domain}` })
  await seedProvider(orgId, domain)
  await withMfa(person.id)
  // A code step started before the setting, answered after it.
  const waiting = h.client()
  const signedIn = await h.signIn(waiting, { email: person.email })
  assert.equal(signedIn.location, h.url('apex', '/login/mfa'))
  assert.equal(await count("SELECT COUNT(*) AS n FROM mfa_challenges WHERE user_id = ?1 AND method = 'password'", person.id), 1)
  const sessions = await sessionsOf(person.id)
  await turnOn(owner, orgId)
  const answered = await waiting.post(h.url('apex', '/login/mfa'), { code: await mfaCode() })
  assert.equal(answered.status, 403, answered.text.slice(0, 300))
  assert.match(answered.text, /requires its own sign-in/)
  assert.equal(sessionCookies(answered).length, 0)
  assert.equal(await sessionsOf(person.id), sessions, 'no session was made')
})

test('T20: requirement 4 holds for an address at an internationalized domain, stored as typed, against its punycode domain', async () => {
  const { owner, orgId } = await idnOrg('Bücher Org')
  await seedProvider(orgId, IDN_DOMAIN)
  await seedAccount(IDN_EMAIL)
  // Positive control: with the setting off, the password signs in.
  assert.equal((await h.signIn(h.client(), { email: IDN_EMAIL })).status, 303)
  await turnOn(owner, orgId)
  const refused = await h.signIn(h.client(), { email: IDN_EMAIL })
  assert.equal(refused.status, 403, refused.text.slice(0, 300))
  assert.match(refused.text, /requires its own sign-in/)
  assert.equal(sessionCookies(refused).length, 0)
})

test('T21: requirement 4 covers only domains with an enabled provider', async () => {
  const main = 't21-main.test'
  const second = 't21-second.test'
  const { owner, orgId } = await orgWithDomain(main, 'Two Domains Org')
  await verifyDomain(orgId, second)
  const provider = await seedProvider(orgId, main)
  // The second domain's only provider is off, so it covers nothing.
  await seedProvider(orgId, second, { name: 'Contractors', enabled: false })
  const covered = await h.user({ email: `main.person@${main}` })
  const uncovered = await h.user({ email: `second.person@${second}` })
  const outside = await h.user({ name: 'Outside Member' })
  await h.join(owner, orgId, outside, 'EDITOR')
  await turnOn(owner, orgId)

  assertUseSso(await h.signIn(h.client(), { email: covered.email }), covered.email, 'the domain with an enabled provider')
  assert.equal((await h.signIn(h.client(), { email: uncovered.email })).status, 303, 'a verified domain without an enabled provider keeps password')
  // A member at another domain keeps password and Google: no provider of the organization can sign them in.
  assert.equal((await h.signIn(h.client(), { email: outside.email })).status, 303, 'a member at another domain keeps password')
  const google = await googleSignIn(h.client(), { sub: 'sub-t21-outside', email: outside.email })
  assert.equal(google.status, 302, google.text.slice(0, 300))
  assert.ok(sessionCookies(google).length > 0, 'and Google')
  assert.equal((await h.sql('SELECT google_sub FROM users WHERE id = ?1', outside.id))[0].google_sub, 'sub-t21-outside')

  // Disabling the covered domain's last provider uncovers it; the setting itself stays on.
  const disabled = await owner.client.post(h.url('apex', `/orgs/${orgId}/sso/providers/${provider}/disable`))
  assert.equal(disabled.status, 303, disabled.text.slice(0, 300))
  assert.equal((await h.sql('SELECT enabled FROM sso_connections WHERE id = ?1', provider))[0].enabled, 0)
  assert.equal(await required(orgId), 1)
  assert.equal((await h.signIn(h.client(), { email: covered.email })).status, 303, 'password works again there')
  // Turned on again, it covers the domain again.
  const enabled = await owner.client.post(h.url('apex', `/orgs/${orgId}/sso/providers/${provider}/enable`))
  assert.equal(enabled.status, 303, enabled.text.slice(0, 300))
  assertUseSso(await h.signIn(h.client(), { email: covered.email }), covered.email, 'covered again')
})

test('T22: requirement 4 can\'t be turned on without an enabled provider, and nothing changes', async () => {
  const domain = 't22-none.test'
  const { owner, orgId } = await orgWithDomain(domain, 'No Provider Org')
  const refusedWith = async (why) => {
    const saved = await saveSettings(owner, orgId, { default_role: 'EDITOR', sso_required: 'on' })
    assert.equal(saved.status, 409, `${why}: ${saved.text.slice(0, 300)}`)
    assert.ok(saved.text.includes('Turn on an identity provider first.'), why)
    assert.deepEqual({ ...(await h.sql('SELECT sso_required, sso_default_role FROM orgs WHERE id = ?1', orgId))[0] }, { sso_required: 0, sso_default_role: 'VIEWER' }, `${why}: unchanged`)
  }
  await refusedWith('no provider')
  await seedProvider(orgId, domain, { enabled: false })
  await refusedWith('only a disabled provider')
  // Positive control: with an enabled one it turns on.
  await seedProvider(orgId, domain, { name: 'Contractors' })
  await turnOn(owner, orgId, 'EDITOR')
  assert.equal((await h.sql('SELECT sso_default_role FROM orgs WHERE id = ?1', orgId))[0].sso_default_role, 'EDITOR')
})

test('T22: turning requirement 4 on ends no session, AI-agent grant or API client', async () => {
  const domain = 't22-on.test'
  const { owner, orgId } = await orgWithDomain(domain, 'Sessions Stay Org')
  const member = await h.user({ email: `member@${domain}` })
  await h.join(owner, orgId, member, 'VIEWER')
  await seedProvider(orgId, domain)
  // An API client of the organization's app, made on its API access page.
  const created = await owner.client.post(h.url('apex', '/apps/captable/settings/api/clients'), { org_id: orgId, name: 'Nightly export', role: 'EDITOR' })
  assert.equal(created.status, 200, created.text.slice(0, 300))
  const clientId = /(ia_sa_[A-Za-z0-9_-]{22})/.exec(created.text)[1]
  const secret = /(ia_sk_[A-Za-z0-9_-]{43})/.exec(created.text)[1]
  // An AI agent the covered member connected.
  await connect(h, member, orgId, { name: 'Member Agent' })
  const held = async () => ({
    sessions: await count('SELECT COUNT(*) AS n FROM sessions WHERE user_id IN (?1, ?2)', owner.id, member.id),
    grants: await count('SELECT COUNT(*) AS n FROM oauth_grants WHERE org_id = ?1 AND revoked_at IS NULL', orgId),
    grantTokens: await count('SELECT COUNT(*) AS n FROM oauth_tokens t JOIN oauth_grants g ON g.id = t.grant_id WHERE g.org_id = ?1', orgId),
    clients: await count('SELECT COUNT(*) AS n FROM service_accounts WHERE org_id = ?1 AND revoked_at IS NULL', orgId),
  })
  const before = await held()
  assert.ok(before.sessions >= 2 && before.grants >= 1 && before.grantTokens >= 1 && before.clients >= 1, JSON.stringify(before))

  await turnOn(owner, orgId)
  assert.deepEqual(await held(), before, 'nothing ended')
  assert.equal((await owner.client.get(h.url('auth', '/account'))).status, 200, "the owner's session")
  assert.equal((await owner.client.get(h.url('auth', `/settings/sso?org=${orgId}`))).status, 200, 'the owner can still turn it off')
  assert.equal((await member.client.get(h.url('auth', '/account'))).status, 200, "a covered member's session")
  const token = await form(h.client(), h.url('apex', '/oauth/token'), { grant_type: 'client_credentials', resource: h.url('captable').replace(/\/$/, '') }, {
    Authorization: `Basic ${Buffer.from(`${clientId}:${secret}`).toString('base64')}`,
  })
  assert.equal(token.status, 200, `the API client still gets tokens: ${token.text}`)
})

test('T22: while requirement 4 is on, the owner can still change the role after the last provider is turned off', async () => {
  const domain = 't22-role.test'
  const { owner, orgId } = await orgWithDomain(domain, 'Role Change Org')
  const provider = await seedProvider(orgId, domain)
  await turnOn(owner, orgId)
  const disabled = await owner.client.post(h.url('apex', `/orgs/${orgId}/sso/providers/${provider}/disable`))
  assert.equal(disabled.status, 303, disabled.text.slice(0, 300))
  // Only turning it on needs an enabled provider; it is already on.
  const saved = await saveSettings(owner, orgId, { default_role: 'EDITOR', sso_required: 'on' })
  assert.equal(saved.status, 303, saved.text.slice(0, 300))
  assert.deepEqual({ ...(await h.sql('SELECT sso_required, sso_default_role FROM orgs WHERE id = ?1', orgId))[0] }, { sso_required: 1, sso_default_role: 'EDITOR' })
  // Turned off, it can't be turned on again without an enabled provider.
  assert.equal((await saveSettings(owner, orgId, { default_role: 'EDITOR' })).status, 303)
  assert.equal(await required(orgId), 0)
  assert.equal((await saveSettings(owner, orgId, { default_role: 'EDITOR', sso_required: 'on' })).status, 409)
  assert.equal(await required(orgId), 0)
})

test('T23: requirement 4 still holds while the organization is suspended', async () => {
  const domain = 't23-suspended.test'
  const { owner, orgId } = await orgWithDomain(domain, 'Suspended Org')
  const person = await h.user({ email: `person@${domain}` })
  await seedProvider(orgId, domain)
  await turnOn(owner, orgId)
  assertUseSso(await h.signIn(h.client(), { email: person.email }), person.email, 'before the suspension')
  await h.sql("UPDATE orgs SET status = 'suspended' WHERE id = ?1", orgId)
  // A suspension must not hand the covered addresses back their passwords (DESIGN.md §11.3).
  assertUseSso(await h.signIn(h.client(), { email: person.email }), person.email, 'password, suspended')
  assertUseSso(await h.signUp(h.client(), { email: `new@${domain}` }), `new@${domain}`, 'sign-up, suspended')
  assertUseSso(await googleSignIn(h.client(), { sub: 'sub-t23-person', email: person.email }), person.email, 'Google, suspended')
  assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email = ?1', `new@${domain}`), 0)
})

/** insertSession for `user` under their current credential version; the answer must be what the table holds. */
async function trySession(user, signIn, activeOrgId = null) {
  const idHash = freshHash()
  const now = Date.now()
  const created = await insertSession(h.db, {
    idHash, userId: user.id, activeOrgId, credentialVersion: await versionOf(user.id), now, expiresAt: now + DAY, ...(signIn ? { signIn } : {}),
  })
  assert.equal(await count('SELECT COUNT(*) AS n FROM sessions WHERE id_hash = ?1', idHash), created ? 1 : 0, 'the answer is what the table holds')
  return created
}

/** insertChallenge for `user`; returns the answer and the provider and version the row records. */
async function tryChallenge(user, { method, email, authority = null }, activeOrgId = null) {
  const idHash = freshHash()
  const now = Date.now()
  const created = await insertChallenge(h.db, {
    idHash, userId: user.id, credentialVersion: await versionOf(user.id), method, next: h.url('apex', '/'), activeOrgId, now, expiresAt: now + 5 * MINUTE, email, authority,
  })
  const [row] = await h.sql('SELECT sso_connection_id, sso_connection_version FROM mfa_challenges WHERE id_hash = ?1', idHash)
  assert.equal(created, Boolean(row), 'the answer is what the table holds')
  return { created, row: row ? { sso_connection_id: row.sso_connection_id, sso_connection_version: row.sso_connection_version } : null }
}

const sso = (email, authority) => ({ method: 'sso', email, ...(authority ? { authority } : {}) })

test('T35: the sign-in session and challenge inserts refuse single sign-on without the provider\'s authority', async () => {
  const domain = 't35-sso.test'
  const other = 't35-other.test'
  const { orgId } = await orgWithDomain(domain, 'Authority Org')
  await verifyDomain(orgId, other)
  const provider = await seedProvider(orgId, domain, { version: 3 })
  // Off, at the same version: only `enabled` can refuse it.
  const off = await seedProvider(orgId, domain, { name: 'Contractors', enabled: false, version: 3 })
  const person = await seedAccount(`sso.person@${domain}`)
  const elsewhere = await seedAccount(`other.person@${other}`)

  // Positive control: the provider on, at its version, the organization active, the stored address in its domain.
  assert.equal(await trySession(person, sso(person.email, { provider, version: 3 }), orgId), true, 'the session')
  const challenge = await tryChallenge(person, sso(person.email, { provider, version: 3 }), orgId)
  assert.equal(challenge.created, true, 'the challenge')
  assert.deepEqual(challenge.row, { sso_connection_id: provider, sso_connection_version: 3 }, 'the challenge records the provider and version')

  for (const [why, user, signIn] of [
    ['a provider turned off', person, sso(person.email, { provider: off, version: 3 })],
    ['another version', person, sso(person.email, { provider, version: 2 })],
    ['the stored address in another domain', elsewhere, sso(elsewhere.email, { provider, version: 3 })],
    ['an address that isn\'t the stored one', elsewhere, sso(`pretend@${domain}`, { provider, version: 3 })],
    ['no authority', person, sso(person.email)],
    ['a provider that never existed', person, sso(person.email, { provider: randomUUID(), version: 0 })],
  ]) {
    assert.equal(await trySession(user, signIn, orgId), false, `session: ${why}`)
    assert.equal((await tryChallenge(user, signIn, orgId)).created, false, `challenge: ${why}`)
  }

  // Its organization suspended: the same calls that worked a moment before are refused.
  const suspended = await orgWithDomain('t35-suspended.test', 'Suspended Authority Org')
  const theirs = await seedProvider(suspended.orgId, 't35-suspended.test')
  const member = await seedAccount('member@t35-suspended.test')
  const theirSignIn = sso(member.email, { provider: theirs, version: 0 })
  assert.equal(await trySession(member, theirSignIn, suspended.orgId), true, 'session, active')
  assert.equal((await tryChallenge(member, theirSignIn, suspended.orgId)).created, true, 'challenge, active')
  await h.sql("UPDATE orgs SET status = 'suspended' WHERE id = ?1", suspended.orgId)
  assert.equal(await trySession(member, theirSignIn, suspended.orgId), false, 'session, suspended')
  assert.equal((await tryChallenge(member, theirSignIn, suspended.orgId)).created, false, 'challenge, suspended')
})

test('T35: the inserts refuse every other method for an address requirement 4 covers, so turning it on just before grants nothing; the re-issue still works', async () => {
  const domain = 't35-covered.test'
  const other = 't35-uncovered.test'
  const { orgId } = await orgWithDomain(domain, 'Covered Inserts Org')
  await verifyDomain(orgId, other)
  const provider = await seedProvider(orgId, domain)
  await seedProvider(orgId, other, { name: 'Contractors', enabled: false })
  const covered = await seedAccount(`covered@${domain}`)
  const uncovered = await seedAccount(`uncovered@${other}`)

  // Positive control: with the setting off, every method gets both.
  for (const method of METHODS) {
    assert.equal(await trySession(covered, { method, email: covered.email }), true, `session, setting off: ${method}`)
    assert.equal((await tryChallenge(covered, { method, email: covered.email })).created, true, `challenge, setting off: ${method}`)
  }
  // Turned on between the sign-in's last check and its insert.
  await h.sql('UPDATE orgs SET sso_required = 1 WHERE id = ?1', orgId)
  for (const method of METHODS) {
    assert.equal(await trySession(covered, { method, email: covered.email }), false, `session, covered: ${method}`)
    assert.equal((await tryChallenge(covered, { method, email: covered.email })).created, false, `challenge, covered: ${method}`)
    // Its domain has no enabled provider: not covered.
    assert.equal(await trySession(uncovered, { method, email: uncovered.email }), true, `session, uncovered domain: ${method}`)
    assert.equal((await tryChallenge(uncovered, { method, email: uncovered.email })).created, true, `challenge, uncovered domain: ${method}`)
  }
  // The re-issue after a credential change isn't a sign-in: a covered person already signed in keeps working.
  assert.equal(await trySession(covered, null), true, 'the re-issue')
  // And single sign-on is no other method.
  assert.equal(await trySession(covered, sso(covered.email, { provider, version: 0 }), orgId), true, 'single sign-on, covered')
  assert.equal((await tryChallenge(covered, sso(covered.email, { provider, version: 0 }), orgId)).created, true, 'its challenge, covered')
})

test('T35: an address at an internationalized domain, stored as typed, gets both through single sign-on, and neither by another method while covered', async () => {
  const { orgId } = await idnOrg('Bücher Inserts Org')
  const provider = await seedProvider(orgId, IDN_DOMAIN, { version: 1 })
  const anna = await seedAccount(IDN_EMAIL)
  assert.equal(await trySession(anna, sso(IDN_EMAIL, { provider, version: 1 }), orgId), true, 'session, single sign-on')
  const challenge = await tryChallenge(anna, sso(IDN_EMAIL, { provider, version: 1 }), orgId)
  assert.equal(challenge.created, true, 'challenge, single sign-on')
  assert.deepEqual(challenge.row, { sso_connection_id: provider, sso_connection_version: 1 })
  // Setting off: a password sign-in gets both.
  assert.equal(await trySession(anna, { method: 'password', email: IDN_EMAIL }), true, 'session, password, setting off')
  assert.equal((await tryChallenge(anna, { method: 'password', email: IDN_EMAIL })).created, true, 'challenge, password, setting off')
  // Covered: the punycode domain is found from the address as typed.
  await h.sql('UPDATE orgs SET sso_required = 1 WHERE id = ?1', orgId)
  assert.equal(await trySession(anna, { method: 'password', email: IDN_EMAIL }), false, 'session, password, covered')
  assert.equal((await tryChallenge(anna, { method: 'password', email: IDN_EMAIL })).created, false, 'challenge, password, covered')
})

test('T37: joinOrgBySso adds nobody and reports refusal without the provider\'s authority, also for a member; with it, adds with the role passed', async () => {
  const domain = 't37-sso.test'
  const other = 't37-other.test'
  const { orgId } = await orgWithDomain(domain, 'Join Org')
  await verifyDomain(orgId, other)
  const provider = await seedProvider(orgId, domain, { version: 2 })
  const off = await seedProvider(orgId, domain, { name: 'Contractors', enabled: false, version: 2 })
  const newcomer = await seedAccount(`newcomer@${domain}`)
  const member = await seedAccount(`member@${domain}`)
  await addMember(orgId, member.id, 'ADMIN')
  const outsider = await seedAccount(`outsider@${other}`)
  const outsideMember = await seedAccount(`outside.member@${other}`)
  await addMember(orgId, outsideMember.id, 'EDITOR')
  const valid = { provider, version: 2 }
  const join = (user, authority, { role = 'EDITOR', email = user.email } = {}) => joinOrgBySso(h.db, { orgId, userId: user.id, email, role, authority, now: Date.now(), limit: 1000 })
  const refusedFor = async (why, authority) => {
    assert.equal(await join(newcomer, authority), 'refused', `${why}: a newcomer`)
    assert.equal(await roleIn(orgId, newcomer.id), null, `${why}: nobody added`)
    assert.equal(await join(member, authority, { role: 'VIEWER' }), 'refused', `${why}: a member`)
    assert.equal(await roleIn(orgId, member.id), 'ADMIN', `${why}: the member keeps their role`)
  }

  await refusedFor('the provider off', { provider: off, version: 2 })
  await refusedFor('another version', { provider, version: 1 })
  await h.sql("UPDATE orgs SET status = 'suspended' WHERE id = ?1", orgId)
  await refusedFor('the organization suspended', valid)
  await h.sql("UPDATE orgs SET status = 'active' WHERE id = ?1", orgId)
  // The stored address in another verified domain of the same organization.
  assert.equal(await join(outsider, valid), 'refused', 'another domain: a newcomer')
  assert.equal(await roleIn(orgId, outsider.id), null)
  assert.equal(await join(outsider, valid, { email: `pretend@${domain}` }), 'refused', 'an address that isn\'t the stored one')
  assert.equal(await roleIn(orgId, outsider.id), null)
  assert.equal(await join(outsideMember, valid, { role: 'VIEWER' }), 'refused', 'another domain: a member')
  assert.equal(await roleIn(orgId, outsideMember.id), 'EDITOR')

  // Positive controls: added with the role passed, and reported a member; a member keeps their role.
  assert.equal(await join(newcomer, valid, { role: 'EDITOR' }), 'member')
  assert.equal(await roleIn(orgId, newcomer.id), 'EDITOR')
  assert.equal(await join(member, valid, { role: 'VIEWER' }), 'member')
  assert.equal(await roleIn(orgId, member.id), 'ADMIN')
})

test('T37: joinOrgBySso adds a person whose address is at an internationalized domain, stored as typed', async () => {
  const { orgId } = await idnOrg('Bücher Join Org')
  const provider = await seedProvider(orgId, IDN_DOMAIN, { version: 1 })
  const anna = await seedAccount(IDN_EMAIL)
  const joined = await joinOrgBySso(h.db, { orgId, userId: anna.id, email: IDN_EMAIL, role: 'EDITOR', authority: { provider, version: 1 }, now: Date.now(), limit: 1000 })
  assert.equal(joined, 'member')
  assert.equal(await roleIn(orgId, anna.id), 'EDITOR')
})

/**
 * T39's organization: a provider (SAML or OIDC) at version 4 on its domain, used ten minutes ago (so a write shows),
 * and a second verified domain.
 */
async function t39Fixture(protocol, tag) {
  const domain = `t39-${protocol}-${tag}.test`
  const other = `t39-${protocol}-${tag}-other.test`
  const { orgId } = await orgWithDomain(domain, `Account Work Org ${tag}`)
  await verifyDomain(orgId, other)
  const provider = await seedProvider(orgId, domain, { protocol, version: 4 })
  await h.sql('UPDATE sso_connections SET last_used_at = ?2 WHERE id = ?1', provider, Date.now() - 10 * MINUTE)
  return { orgId, domain, other, provider, authority: { provider, version: 4 } }
}

const accountWork = (authority, email, { id = randomUUID(), now = Date.now() } = {}) =>
  accountBySso(h.db, { provider: authority.provider, version: authority.version, email, name: 'Sam Sso', id, now })

// Each way a provider loses its authority after the consume, and the domain of the address the statements act on.
const BROKEN = [
  ['off', 'turned off', async (f) => { await h.sql('UPDATE sso_connections SET enabled = 0 WHERE id = ?1', f.provider) }, false],
  ['again', 'turned off and on again (the old version)', async (f) => { await h.sql('UPDATE sso_connections SET version = version + 2, enabled = 1 WHERE id = ?1', f.provider) }, false],
  ['deleted', 'deleted', async (f) => { await h.sql('DELETE FROM sso_connections WHERE id = ?1', f.provider) }, false],
  ['suspended', 'its organization suspended', async (f) => { await h.sql("UPDATE orgs SET status = 'suspended' WHERE id = ?1", f.orgId) }, false],
  ['elsewhere', 'the address in another verified domain of the organization', async () => {}, true],
]

test('T39: without the provider\'s authority, the account work makes and changes no account, and the link and the use record nothing (SAML, then OIDC)', async () => {
  for (const protocol of ['saml', 'oidc']) {
    for (const [tag, why, breakIt, inOther] of BROKEN) {
      const label = `${protocol}, ${why}`
      const f = await t39Fixture(protocol, tag)
      const domain = inOther ? f.other : f.domain
      const unconfirmed = await seedAccount(`unconfirmed@${domain}`, { confirmed: false })
      const confirmed = await seedAccount(`confirmed@${domain}`)
      const fresh = `new@${domain}`
      const seeded = { unconfirmed: await snapshot(unconfirmed.id), confirmed: await snapshot(confirmed.id), used: await lastUsed(f.provider) }
      await breakIt(f)

      // A new address: no account.
      const made = await accountWork(f.authority, fresh)
      assert.deepEqual([made.user, made.created, made.confirmed], [null, false, false], `${label}: a new address`)
      assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email = ?1', fresh), 0, `${label}: no account`)
      // An unconfirmed account: its password, version, confirmation, session and link as they were.
      const taken = await accountWork(f.authority, unconfirmed.email)
      assert.equal(taken.created, false, label)
      assert.equal(taken.confirmed, false, label)
      assert.equal(taken.user?.email_verified_at ?? null, null, `${label}: still unconfirmed`)
      assert.deepEqual(await snapshot(unconfirmed.id), seeded.unconfirmed, `${label}: the unconfirmed account is unchanged`)
      // A confirmed account isn't touched here either.
      const kept = await accountWork(f.authority, confirmed.email)
      assert.equal(kept.created || kept.confirmed, false, label)
      assert.deepEqual(await snapshot(confirmed.id), seeded.confirmed, `${label}: the confirmed account is unchanged`)
      // The link and the use record nothing.
      assert.equal(await markSsoLinked(h.db, { userId: confirmed.id, email: confirmed.email, authority: f.authority, now: Date.now() }), false, `${label}: markSsoLinked`)
      assert.equal((await snapshot(confirmed.id)).sso_linked_at, null, `${label}: no link recorded`)
      await touchProviderUse(h.db, { authority: f.authority, email: confirmed.email, now: Date.now() })
      assert.equal(await lastUsed(f.provider), tag === 'deleted' ? null : seeded.used, `${label}: last_used_at unchanged`)
    }
  }
})

test('T39: with the authority valid, the account work makes or confirms the account, an already confirmed one is never changed; the link once; the use at most once a minute (SAML, then OIDC)', async () => {
  for (const protocol of ['saml', 'oidc']) {
    const f = await t39Fixture(protocol, 'valid')

    // A new address: an account, confirmed at once, with no password.
    const newId = randomUUID()
    const madeAt = Date.now()
    const made = await accountWork(f.authority, `new@${f.domain}`, { id: newId, now: madeAt })
    assert.equal(made.created, true, `${protocol}: created`)
    assert.equal(made.confirmed, false, `${protocol}: nothing for statement 4 to confirm`)
    assert.equal(made.user.id, newId)
    assert.equal(made.user.email_verified_at, madeAt)
    assert.equal(made.user.password_hash, null)
    assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE id = ?1 AND email = ?2 AND email_verified_at = ?3 AND password_hash IS NULL', newId, `new@${f.domain}`, madeAt), 1)

    // An unconfirmed account with a password (as a sign-up at the same moment leaves one): confirmed, its password
    // gone, its version raised, its session and link ended.
    const unconfirmed = await seedAccount(`unconfirmed@${f.domain}`, { confirmed: false })
    const seeded = await snapshot(unconfirmed.id)
    const confirmedAt = Date.now()
    const taken = await accountWork(f.authority, unconfirmed.email, { now: confirmedAt })
    assert.equal(taken.created, false, protocol)
    assert.equal(taken.confirmed, true, `${protocol}: confirmed`)
    assert.equal(taken.user.id, unconfirmed.id)
    assert.deepEqual(await snapshot(unconfirmed.id), {
      password_hash: null, credential_version: seeded.credential_version + 1, email_verified_at: confirmedAt, sso_linked_at: null, sessions: 0, links: 0,
    }, `${protocol}: the unconfirmed account`)

    // An account already confirmed is returned as it is.
    const confirmed = await seedAccount(`confirmed@${f.domain}`)
    const before = await snapshot(confirmed.id)
    const kept = await accountWork(f.authority, confirmed.email)
    assert.equal(kept.created, false, protocol)
    assert.equal(kept.confirmed, false, protocol)
    assert.equal(kept.user.id, confirmed.id, `${protocol}: returned, so completeSignIn goes on with it`)
    assert.deepEqual(await snapshot(confirmed.id), before, `${protocol}: never changed`)

    // markSsoLinked: once for an account with a password; nothing, without refusing, when already linked or made by
    // single sign-on.
    const linkedAt = Date.now()
    assert.equal(await markSsoLinked(h.db, { userId: confirmed.id, email: confirmed.email, authority: f.authority, now: linkedAt }), true, `${protocol}: linked`)
    assert.equal((await snapshot(confirmed.id)).sso_linked_at, linkedAt)
    assert.equal(await markSsoLinked(h.db, { userId: confirmed.id, email: confirmed.email, authority: f.authority, now: linkedAt + 1000 }), false, `${protocol}: once`)
    assert.equal((await snapshot(confirmed.id)).sso_linked_at, linkedAt)
    assert.equal(await markSsoLinked(h.db, { userId: newId, email: `new@${f.domain}`, authority: f.authority, now: linkedAt }), false, `${protocol}: made by single sign-on`)
    assert.equal((await snapshot(newId)).sso_linked_at, null)

    // touchProviderUse: written when older than a minute or empty, left when newer.
    const t0 = Date.now()
    await touchProviderUse(h.db, { authority: f.authority, email: confirmed.email, now: t0 })
    assert.equal(await lastUsed(f.provider), t0, `${protocol}: older than a minute, written`)
    await touchProviderUse(h.db, { authority: f.authority, email: confirmed.email, now: t0 + 30_000 })
    assert.equal(await lastUsed(f.provider), t0, `${protocol}: newer, left`)
    await touchProviderUse(h.db, { authority: f.authority, email: confirmed.email, now: t0 + 2 * MINUTE })
    assert.equal(await lastUsed(f.provider), t0 + 2 * MINUTE, `${protocol}: a minute later, written`)
    await h.sql('UPDATE sso_connections SET last_used_at = NULL WHERE id = ?1', f.provider)
    await touchProviderUse(h.db, { authority: f.authority, email: confirmed.email, now: t0 + 3 * MINUTE })
    assert.equal(await lastUsed(f.provider), t0 + 3 * MINUTE, `${protocol}: empty, written`)
  }
})

test('T39: an address at an internationalized domain, stored as typed, through a provider on its punycode domain (SAML, then OIDC)', async () => {
  for (const protocol of ['saml', 'oidc']) {
    const { orgId } = await idnOrg(`Bücher Accounts Org ${protocol}`)
    const provider = await seedProvider(orgId, IDN_DOMAIN, { protocol, version: 1 })
    const authority = { provider, version: 1 }
    // A new address: made, as typed.
    const madeAt = Date.now()
    const made = await accountWork(authority, IDN_EMAIL, { now: madeAt })
    assert.equal(made.created, true, `${protocol}: created`)
    assert.equal(made.user.email, IDN_EMAIL)
    assert.equal(made.user.email_verified_at, madeAt)
    assert.equal(made.user.password_hash, null)
    // An unconfirmed one: confirmed.
    const unconfirmed = await seedAccount('ida@bücher.test', { confirmed: false })
    const seeded = await snapshot(unconfirmed.id)
    const taken = await accountWork(authority, unconfirmed.email)
    assert.equal(taken.confirmed, true, `${protocol}: confirmed`)
    const after = await snapshot(unconfirmed.id)
    assert.equal(after.password_hash, null)
    assert.equal(after.credential_version, seeded.credential_version + 1)
    assert.deepEqual([after.sessions, after.links], [0, 0])
    // The link and the use.
    const linked = await seedAccount('bruno@bücher.test')
    assert.equal(await markSsoLinked(h.db, { userId: linked.id, email: linked.email, authority, now: Date.now() }), true, `${protocol}: linked`)
    assert.ok((await snapshot(linked.id)).sso_linked_at > 0)
    const usedAt = Date.now()
    await touchProviderUse(h.db, { authority, email: IDN_EMAIL, now: usedAt })
    assert.equal(await lastUsed(provider), usedAt, `${protocol}: the use`)
  }
})
