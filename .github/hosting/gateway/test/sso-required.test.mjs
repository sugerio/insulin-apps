// "Turn off password and Google sign-in" (requirement 4, DESIGN.md §7): an organization's setting that refuses every
// other way in for addresses in its verified domains that have an enabled identity provider, at the forms, where
// sign-ins finish and in the session and challenge inserts themselves, keeping where the sign-in was going; who may
// change it, and that the role for new members it once sat beside is neither read nor written; an invitation accepted
// through single sign-on while it is on; and the provider's authority in the statements a single sign-on runs after
// the consume (the account work, the link, the use, the challenge and the session), called directly on the test
// database, where the session's and the challenge's organization is kept only for a member of it (single sign-on adds
// nobody). Design §16, T19 to T23, T35 and T39; SUG-11879's S6, S10, S13, S18, S19, N3 and N5. All data is synthetic.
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
import { accountBySso, markSsoLinked, touchProviderUse } from '../src/db/sso.ts'
import { emailKey } from '../src/owner-domain.ts'
import { assertButtonLink, stylesheet } from './helpers/styles.mjs'

let h
before(async () => {
  h = await startGateway()
  // The OIDC provider's discovery document, for the sign-ins through an OIDC provider (S13).
  h.outbound.on(`${ISSUER}/.well-known/openid-configuration`, () => ({ issuer: ISSUER, authorization_endpoint: `${ISSUER}/authorize`, token_endpoint: `${ISSUER}/token` }))
})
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

const settingsUrl = (orgId) => h.url('apex', `/orgs/${orgId}/sso/settings`)
const noticeUrl = (orgId, notice) => h.url('apex', `/settings/sso?org=${orgId}&notice=${notice}`)
/** The setting's form as the page sends it: only `sso_required`, checked or not. */
const saveSettings = (owner, orgId, on) => owner.client.post(settingsUrl(orgId), on ? { sso_required: 'on' } : {})
const orgSettings = async (orgId) => ({ ...(await h.sql('SELECT sso_required, sso_default_role FROM orgs WHERE id = ?1', orgId))[0] })

/** Turns requirement 4 on as the owner does, under Identity providers. */
async function turnOn(owner, orgId) {
  const saved = await saveSettings(owner, orgId, true)
  assert.equal(saved.status, 303, saved.text.slice(0, 300))
  assert.equal(saved.location, noticeUrl(orgId, 'sso-required-on'))
  assert.equal(await required(orgId), 1)
}

/** Turns it off again, as the owner does. */
async function turnOff(owner, orgId) {
  const saved = await saveSettings(owner, orgId, false)
  assert.equal(saved.status, 303, saved.text.slice(0, 300))
  assert.equal(saved.location, noticeUrl(orgId, 'sso-required-off'))
  assert.equal(await required(orgId), 0)
}

/** The Use single sign-on page, which leads to /sso with the address filled in; and no session. */
function assertUseSso(response, email, why) {
  assert.equal(response.status, 403, `${why}: ${response.text.slice(0, 300)}`)
  assert.match(response.text, /requires its own sign-in/, why)
  assert.ok(response.text.includes(`href="/sso?email=${encodeURIComponent(email)}`), `${why}: the link to single sign-on`)
  assert.equal(sessionCookies(response).length, 0, `${why}: no session`)
}

/** The Use single sign-on page's Sign in with SSO link, as a path with its query (`&amp;` unescaped). */
function ssoLink(response) {
  const href = /href="(\/sso\?[^"]*)"/.exec(response.text)?.[1]
  assert.ok(href, `the link to single sign-on: ${response.text.slice(0, 300)}`)
  return href.replaceAll('&amp;', '&')
}

/** The return_to that link carries, or null. */
const ssoLinkReturnTo = (response) => new URL(ssoLink(response), h.url('apex')).searchParams.get('return_to')

/** The stored session a response's cookie names, or null. */
async function sessionOf(response) {
  const token = response.cookies.map((cookie) => /^insulin_session=([^;]+);/.exec(cookie)?.[1]).find(Boolean)
  if (!token) return null
  const [row] = await h.sql('SELECT user_id, active_org_id FROM sessions WHERE id_hash = ?1', sha256(token))
  return row ? { ...row } : null
}

/** The organization of the session a client holds now. */
async function activeOrgOf(client) {
  const token = /(?:^|; )insulin_session=([^;]+)/.exec(client.jar.header(new URL(h.url('apex', '/'))) ?? '')?.[1]
  assert.ok(token, 'the client holds a session')
  const [row] = await h.sql('SELECT active_org_id FROM sessions WHERE id_hash = ?1', sha256(token))
  assert.ok(row, 'its session is stored')
  return row.active_org_id
}

/** A signed-in person (at example.test, never covered) with `role` in `orgId`, straight in the database, and app grants. */
async function member(orgId, role, grants = []) {
  const person = await h.user()
  await addMember(orgId, person.id, role)
  for (const grant of grants) {
    await h.sql('INSERT INTO app_grants (org_id, user_id, app, role, custom_role_id, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)',
      orgId, person.id, grant.app, grant.role, grant.customRoleId ?? null, Date.now())
  }
  return person
}

/** A custom role for Cap Table, straight in the database. */
async function customRole(orgId, name) {
  const id = randomUUID()
  await h.sql("INSERT INTO custom_roles (id, org_id, app, name, permissions, created_at, updated_at) VALUES (?1, ?2, 'captable', ?3, '[\"captable.view\"]', 1, 1)", id, orgId, name)
  return id
}

const grantsIn = (orgId, userId) => h.sql('SELECT app, role, custom_role_id FROM app_grants WHERE org_id = ?1 AND user_id = ?2 ORDER BY app', orgId, userId)

/** A Google sign-in whose ID token says `sub` and `email`, from a start with `returnTo` if given. */
async function googleSignIn(client, { sub, email, name = 'Google Person', returnTo = null }) {
  const start = await client.get(h.url('auth', `/auth/google/start${returnTo ? `?return_to=${encodeURIComponent(returnTo)}` : ''}`))
  const authorize = new URL(start.location)
  const now = Math.floor(Date.now() / 1000)
  h.outbound.google = () => ({
    id_token: jwt({ iss: 'https://accounts.google.com', aud: GOOGLE_CLIENT_ID, exp: now + 300, iat: now, nonce: authorize.searchParams.get('nonce'), email_verified: true, sub, email, name }),
  })
  return client.get(h.url('auth', `/auth/google/callback?${new URLSearchParams({ state: authorize.searchParams.get('state'), code: 'c' })}`))
}

/**
 * The sign-in: POST /sso lists, POST /sso/start chooses, the continue page's meta refresh is the identity provider.
 * `returnTo`, when given, is the form's return_to at both steps, as the pages carry it.
 */
async function startSso(client, email, providerId, returnTo = null) {
  const back = returnTo ? { return_to: returnTo } : {}
  const list = await client.post(h.url('apex', '/sso'), { email, ...back })
  assert.equal(list.status, 200, list.text.slice(0, 300))
  if (returnTo) assert.ok(list.text.includes(`name="return_to" value="${returnTo}"`), 'the list carries return_to on')
  const page = await client.post(h.url('apex', '/sso/start'), { email, provider: providerId, ...back })
  assert.equal(page.status, 200, page.text.slice(0, 300))
  return /<meta http-equiv="refresh" content="0; url=([^"]+)"/.exec(page.text)[1].replaceAll('&amp;', '&')
}

/** The stand-in SAML identity provider's answer to the request in `target`, posted to the provider's ACS. */
function samlAnswer(client, providerId, target, email) {
  const acs = h.url('apex', `/sso/saml/${providerId}/acs`)
  const entityId = h.url('apex', `/sso/saml/${providerId}`)
  const response = signResponse(samlResponse({ acs, entityId, requestId: requestIdFrom(target).id, email, displayName: 'Sam Saml' }), IDP_KEY)
  return client.post(acs, { SAMLResponse: encode(response) }, { origin: IDP_ORIGIN })
}

/** The stand-in OIDC provider's answer to the authorization request in `target`: the token endpoint, then the callback. */
function oidcAnswer(client, target, email) {
  const authorize = new URL(target)
  const now = Math.floor(Date.now() / 1000)
  h.outbound.on(`${ISSUER}/token`, () => ({
    token_type: 'Bearer',
    access_token: 'synthetic-access-token',
    id_token: jwt({ iss: ISSUER, aud: 'insulin-client', exp: now + 300, iat: now, nonce: authorize.searchParams.get('nonce'), email, email_verified: true, name: 'Olga Oidc' }),
  }))
  return client.get(`${authorize.searchParams.get('redirect_uri')}?${new URLSearchParams({ state: authorize.searchParams.get('state'), code: 'synthetic-code' })}`)
}

/** A complete SAML sign-in through a provider, answered by the stand-in identity provider. */
async function samlSignIn(client, providerId, email, returnTo = null) {
  return samlAnswer(client, providerId, await startSso(client, email, providerId, returnTo), email)
}

/** Turns two-step sign-in on for a user directly: a sealed secret, as Account → Security stores it. */
const MFA_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'
async function withMfa(userId) {
  const sealed = await seal(Buffer.from(SECRET_KEY, 'base64'), 'totp', MFA_SECRET)
  await h.sql('UPDATE users SET totp_secret = ?2, totp_enabled_at = ?3 WHERE id = ?1', userId, sealed, Date.now())
}
const mfaCode = () => hotp(base32Decode(MFA_SECRET), timeStep(Date.now()))
/** A code for a person who may have used this step's code already in the test: their last step moves back instead. */
async function freshMfaCode(userId) {
  await h.sql('UPDATE users SET totp_last_step = 0 WHERE id = ?1', userId)
  return mfaCode()
}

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

  // Single sign-on still signs them in: the person refused above, and the address refused sign-up. Neither is added
  // to the organization (single sign-on adds nobody), so neither session has an organization.
  const signedIn = h.client()
  const viaSso = await samlSignIn(signedIn, provider, existing.email)
  assert.equal(viaSso.status, 303, viaSso.text.slice(0, 300))
  assert.ok(sessionCookies(viaSso).length > 0, 'a session')
  assert.deepEqual(await sessionOf(viaSso), { user_id: existing.id, active_org_id: null }, 'no organization for a non-member')
  assert.equal((await signedIn.get(h.url('auth', '/account'))).status, 200)
  assert.equal(await roleIn(orgId, existing.id), null, 'not added')
  const signedUp = await samlSignIn(h.client(), provider, newcomer)
  assert.equal(signedUp.status, 303, signedUp.text.slice(0, 300))
  const [made] = await h.sql('SELECT id, password_hash, email_verified_at FROM users WHERE email = ?1', newcomer)
  assert.equal(made.password_hash, null)
  assert.ok(made.email_verified_at > 0, 'signed up through single sign-on')
  assert.deepEqual(await sessionOf(signedUp), { user_id: made.id, active_org_id: null })
  assert.equal(await roleIn(orgId, made.id), null, 'signed up, not added')

  // Turned off, everything works again: the refusals were the setting's.
  await turnOff(owner, orgId)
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
  // A role an earlier release saved for new members: no answer here reads or changes it.
  await h.sql("UPDATE orgs SET sso_default_role = 'EDITOR' WHERE id = ?1", orgId)
  const refusedWith = async (why) => {
    const saved = await saveSettings(owner, orgId, true)
    assert.equal(saved.status, 409, `${why}: ${saved.text.slice(0, 300)}`)
    assert.ok(saved.text.includes('Turn on an identity provider first.'), why)
    assert.deepEqual(await orgSettings(orgId), { sso_required: 0, sso_default_role: 'EDITOR' }, `${why}: unchanged`)
  }
  await refusedWith('no provider')
  await seedProvider(orgId, domain, { enabled: false })
  await refusedWith('only a disabled provider')
  // Positive control: with an enabled one it turns on, and the saved role stays as it was.
  await seedProvider(orgId, domain, { name: 'Contractors' })
  await turnOn(owner, orgId)
  assert.deepEqual(await orgSettings(orgId), { sso_required: 1, sso_default_role: 'EDITOR' })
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

test('T22: while requirement 4 is on, the owner can still save it after the last provider is turned off, and the role for new members is neither read nor written', async () => {
  const domain = 't22-role.test'
  const { owner, orgId } = await orgWithDomain(domain, 'Role Change Org')
  const provider = await seedProvider(orgId, domain)
  // A role an earlier release saved: an older page's default_role below must not change it.
  await h.sql("UPDATE orgs SET sso_default_role = 'EDITOR' WHERE id = ?1", orgId)
  await turnOn(owner, orgId)
  const disabled = await owner.client.post(h.url('apex', `/orgs/${orgId}/sso/providers/${provider}/disable`))
  assert.equal(disabled.status, 303, disabled.text.slice(0, 300))
  // Only turning it on needs an enabled provider; it is already on. The page of an earlier release sends a role too.
  const saved = await owner.client.post(settingsUrl(orgId), { default_role: 'VIEWER', sso_required: 'on' })
  assert.equal(saved.status, 303, saved.text.slice(0, 300))
  assert.equal(saved.location, noticeUrl(orgId, 'sso-required-on'))
  assert.deepEqual(await orgSettings(orgId), { sso_required: 1, sso_default_role: 'EDITOR' }, 'the role neither read nor written')
  // Turned off, it can't be turned on again without an enabled provider.
  await turnOff(owner, orgId)
  assert.equal((await saveSettings(owner, orgId, true)).status, 409)
  assert.deepEqual(await orgSettings(orgId), { sso_required: 0, sso_default_role: 'EDITOR' })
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
    idHash, userId: user.id, activeOrgId, credentialVersion: await versionOf(user.id), now, expiresAt: now + DAY, authenticatedAt: null, ...(signIn ? { signIn } : {}),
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

/**
 * insertSession for `user` asked to make `activeOrgId` the session's organization; the organization the stored row
 * holds, or undefined when nothing was stored.
 */
async function storedSessionOrg(user, signIn, activeOrgId) {
  const idHash = freshHash()
  const now = Date.now()
  const created = await insertSession(h.db, {
    idHash, userId: user.id, activeOrgId, credentialVersion: await versionOf(user.id), now, expiresAt: now + DAY, authenticatedAt: null, ...(signIn ? { signIn } : {}),
  })
  const [row] = await h.sql('SELECT active_org_id FROM sessions WHERE id_hash = ?1', idHash)
  assert.equal(created, Boolean(row), 'the answer is what the table holds')
  return row ? row.active_org_id : undefined
}

/** insertChallenge the same way (at `credentialVersion`, the user's own by default); its stored organization, or undefined. */
async function storedChallengeOrg(user, { method, email, authority = null }, activeOrgId, { credentialVersion } = {}) {
  const idHash = freshHash()
  const now = Date.now()
  const created = await insertChallenge(h.db, {
    idHash, userId: user.id, credentialVersion: credentialVersion ?? await versionOf(user.id), method, next: h.url('apex', '/'), activeOrgId, now,
    expiresAt: now + 5 * MINUTE, email, authority,
  })
  const [row] = await h.sql('SELECT active_org_id FROM mfa_challenges WHERE id_hash = ?1', idHash)
  assert.equal(created, Boolean(row), 'the answer is what the table holds')
  return row ? row.active_org_id : undefined
}

test('S10: insertSession and insertChallenge keep the organization only for a member of it now: a member\'s is stored; one they aren\'t a member of, or none, stores NULL; a password sign-in is as before', async () => {
  const domain = 's10-sso.test'
  const { orgId } = await orgWithDomain(domain, 'Acme Robotics')
  const other = await orgWithDomain('s10-other.test', 'Acme Labs')
  const provider = await seedProvider(orgId, domain, { version: 2 })
  const member = await seedAccount(`max@${domain}`, { name: 'Max Member' })
  await addMember(orgId, member.id, 'EDITOR')
  // Ida is a member of another organization only; Bo of none; Rae was a member and has been removed.
  const ida = await seedAccount(`ida@${domain}`, { name: 'Ida Example' })
  await addMember(other.orgId, ida.id, 'ADMIN')
  const bo = await seedAccount(`bo@${domain}`, { name: 'Bo Newcomer' })
  const rae = await seedAccount(`rae@${domain}`, { name: 'Rae Removed' })
  await addMember(orgId, rae.id, 'VIEWER')
  await h.sql('DELETE FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, rae.id)
  const through = (user) => sso(user.email, { provider, version: 2 })

  // Positive control: single sign-on for a member stores its organization, in the session and in the challenge.
  assert.equal(await storedSessionOrg(member, through(member), orgId), orgId, 'a member: the session')
  assert.equal(await storedChallengeOrg(member, through(member), orgId), orgId, 'a member: the challenge')

  for (const [why, user, activeOrgId] of [
    ['a person who is no member', bo, orgId],
    ['a member of another organization only', ida, orgId],
    ['a person removed from it', rae, orgId],
    ['a member, another organization they aren\'t in', member, other.orgId],
    ['a member, no organization', member, null],
  ]) {
    assert.equal(await storedSessionOrg(user, through(user), activeOrgId), null, `session: ${why}`)
    assert.equal(await storedChallengeOrg(user, through(user), activeOrgId), null, `challenge: ${why}`)
  }
  // Nobody was added by any of it.
  assert.deepEqual([await roleIn(orgId, bo.id), await roleIn(orgId, ida.id), await roleIn(orgId, rae.id)], [null, null, null])
  assert.equal(await roleIn(orgId, member.id), 'EDITOR')

  // A password sign-in passes no organization, as before: stored, with none. Given one, the same rule holds.
  for (const user of [member, bo]) {
    const password = { method: 'password', email: user.email }
    assert.equal(await storedSessionOrg(user, password, null), null, `password session: ${user.email}`)
    assert.equal(await storedChallengeOrg(user, password, null), null, `password challenge: ${user.email}`)
  }
  assert.equal(await storedSessionOrg(member, { method: 'password', email: member.email }, orgId), orgId)
  assert.equal(await storedSessionOrg(bo, { method: 'password', email: bo.email }, orgId), null)
  // The re-issue after a credential change keeps a member's organization.
  assert.equal(await storedSessionOrg(member, null, orgId), orgId, 'the re-issue, a member')
  assert.equal(await storedSessionOrg(bo, null, orgId), null, 'the re-issue, no member')
})

test('S10: an address at an internationalized domain, stored as typed: a member\'s organization is kept, a non-member\'s isn\'t', async () => {
  const { orgId } = await idnOrg('Bücher Projection Org')
  const provider = await seedProvider(orgId, IDN_DOMAIN, { version: 1 })
  const anna = await seedAccount(IDN_EMAIL)
  const signIn = sso(IDN_EMAIL, { provider, version: 1 })
  assert.equal(await storedSessionOrg(anna, signIn, orgId), null, 'not a member: the session')
  assert.equal(await storedChallengeOrg(anna, signIn, orgId), null, 'not a member: the challenge')
  assert.equal(await roleIn(orgId, anna.id), null, 'not added')
  await addMember(orgId, anna.id, 'EDITOR')
  assert.equal(await storedSessionOrg(anna, signIn, orgId), orgId, 'a member: the session')
  assert.equal(await storedChallengeOrg(anna, signIn, orgId), orgId, 'a member: the challenge')
})

test('N3: insertChallenge stores nothing at a credential version that is no longer the account\'s, or for an account that isn\'t active', async () => {
  const domain = 'n3-challenge.test'
  const { orgId } = await orgWithDomain(domain, 'Challenge Guard Org')
  const provider = await seedProvider(orgId, domain)
  const person = await seedAccount(`ida@${domain}`, { name: 'Ida Example' })
  await addMember(orgId, person.id, 'EDITOR')
  const ways = [['password', { method: 'password', email: person.email }], ['single sign-on', sso(person.email, { provider, version: 0 })]]
  // Positive control: at the account's version, while it is active.
  for (const [why, signIn] of ways) assert.notEqual(await storedChallengeOrg(person, signIn, orgId), undefined, `stored: ${why}`)
  // The version the first factor verified, after a credential change raised the account's.
  const verified = await versionOf(person.id)
  await h.sql('UPDATE users SET credential_version = credential_version + 1 WHERE id = ?1', person.id)
  for (const [why, signIn] of ways) {
    assert.equal(await storedChallengeOrg(person, signIn, orgId, { credentialVersion: verified }), undefined, `an older version: ${why}`)
    assert.equal(await storedChallengeOrg(person, signIn, orgId, { credentialVersion: verified + 2 }), undefined, `a version the account never had: ${why}`)
    assert.notEqual(await storedChallengeOrg(person, signIn, orgId), undefined, `its version now: ${why}`)
  }
  // Suspended, then disabled (DESIGN.md §11.3); active again, stored again.
  for (const status of ['suspended', 'disabled']) {
    await h.sql('UPDATE users SET status = ?2 WHERE id = ?1', person.id, status)
    for (const [why, signIn] of ways) assert.equal(await storedChallengeOrg(person, signIn, orgId), undefined, `${status}: ${why}`)
  }
  await h.sql("UPDATE users SET status = 'active' WHERE id = ?1", person.id)
  for (const [why, signIn] of ways) assert.notEqual(await storedChallengeOrg(person, signIn, orgId), undefined, `active again: ${why}`)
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

// SUG-11879: the setting on its own, under Identity providers (S18, S19); single sign-on signing in without adding
// anyone, with two-step sign-in (S6) and for an invitation (S13); and the late refusals keeping where the sign-in was
// going (N5).

test('S18: the owner turns password and Google sign-in off and on again, with the notices; the role for new members is neither read nor written, whatever default_role an older page sends', async () => {
  const domain = 's18-owner.test'
  const { owner, orgId } = await orgWithDomain(domain, 'Acme Robotics')
  const provider = await seedProvider(orgId, domain)
  // A role an earlier release saved, set straight in the database: nothing below may read or change it.
  await h.sql("UPDATE orgs SET sso_default_role = 'EDITOR' WHERE id = ?1", orgId)

  // On, with a provider on for the verified domain.
  const on = await saveSettings(owner, orgId, true)
  assert.equal(on.status, 303, on.text.slice(0, 300))
  assert.equal(on.location, noticeUrl(orgId, 'sso-required-on'))
  assert.deepEqual(await orgSettings(orgId), { sso_required: 1, sso_default_role: 'EDITOR' })
  assert.match((await owner.client.get(on.location)).text, /Password and Google sign-in turned off for the covered domains\./)

  // On again while it is on and covers nothing (its only provider off): saved, and nothing changes.
  await h.sql('UPDATE sso_connections SET enabled = 0 WHERE id = ?1', provider)
  const again = await saveSettings(owner, orgId, true)
  assert.equal(again.status, 303, again.text.slice(0, 300))
  assert.equal(again.location, noticeUrl(orgId, 'sso-required-on'))
  assert.deepEqual(await orgSettings(orgId), { sso_required: 1, sso_default_role: 'EDITOR' })

  // Off, with no provider on: always allowed.
  const off = await saveSettings(owner, orgId, false)
  assert.equal(off.status, 303, off.text.slice(0, 300))
  assert.equal(off.location, noticeUrl(orgId, 'sso-required-off'))
  assert.deepEqual(await orgSettings(orgId), { sso_required: 0, sso_default_role: 'EDITOR' })
  assert.match((await owner.client.get(off.location)).text, /Password and Google sign-in turned on again\./)

  // On with no provider on: 409, and nothing changes; nor once the provider is deleted.
  for (const why of ['its provider off', 'its provider deleted']) {
    if (why === 'its provider deleted') await h.sql('DELETE FROM sso_connections WHERE id = ?1', provider)
    const refused = await saveSettings(owner, orgId, true)
    assert.equal(refused.status, 409, `${why}: ${refused.text.slice(0, 300)}`)
    assert.ok(refused.text.includes('Turn on an identity provider first.'), why)
    assert.deepEqual(await orgSettings(orgId), { sso_required: 0, sso_default_role: 'EDITOR' }, `${why}: unchanged`)
  }

  // An older page's default_role, whatever it says, is ignored: never 400, the setting applied, the role column as it was.
  await seedProvider(orgId, domain, { name: 'Contractors' })
  for (const role of ['VIEWER', 'EDITOR', 'OWNER', 'garbage', '']) {
    for (const on of [true, false]) {
      const fields = { default_role: role, ...(on ? { sso_required: 'on' } : {}) }
      const saved = await owner.client.post(settingsUrl(orgId), fields)
      assert.equal(saved.status, 303, `${JSON.stringify(fields)}: ${saved.text.slice(0, 300)}`)
      assert.equal(saved.location, noticeUrl(orgId, on ? 'sso-required-on' : 'sso-required-off'), JSON.stringify(fields))
      assert.deepEqual(await orgSettings(orgId), { sso_required: on ? 1 : 0, sso_default_role: 'EDITOR' }, JSON.stringify(fields))
    }
  }
})

test('S19: only an owner changes the setting: other members get 403, a member of another organization 404, a signed-out visitor the sign-in page, a post without Origin 403, a bearer token nothing', async () => {
  const domain = 's19-roles.test'
  const { owner, orgId } = await orgWithDomain(domain, 'Acme Robotics')
  await seedProvider(orgId, domain)
  const reviewer = await customRole(orgId, 'S19 Reviewer')
  const members = {
    admin: await member(orgId, 'ADMIN'),
    editor: await member(orgId, 'EDITOR'),
    viewer: await member(orgId, 'VIEWER'),
    'specific-apps member with an app role': await member(orgId, 'APPS', [{ app: 'captable', role: 'ADMIN' }]),
    'specific-apps member with a custom role': await member(orgId, 'APPS', [{ app: 'captable', role: 'CUSTOM', customRoleId: reviewer }]),
  }
  const stranger = await h.user({ name: 'Stranger Owner' })
  await h.org(stranger.client, 'Stranger Org')
  const grant = await connect(h, owner, orgId, { name: 'Owner Agent' })

  // Positive control: the owner's same posts change it, both ways.
  await turnOn(owner, orgId)
  await turnOff(owner, orgId)

  // Each refusal, with the setting off (a post turning it on) and on (a post turning it off).
  for (const [setting, fields] of [[0, { sso_required: 'on' }], [1, {}]]) {
    await h.sql('UPDATE orgs SET sso_required = ?2 WHERE id = ?1', orgId, setting)
    const before = await orgSettings(orgId)
    const label = setting ? 'turning it off' : 'turning it on'
    for (const [who, person] of Object.entries(members)) {
      const refused = await person.client.post(settingsUrl(orgId), fields)
      assert.equal(refused.status, 403, `${who}, ${label}: ${refused.text.slice(0, 300)}`)
      assert.match(refused.text, /Not allowed/, `${who}, ${label}`)
    }
    assert.equal((await stranger.client.post(settingsUrl(orgId), fields)).status, 404, `a member of another organization, ${label}`)
    const signedOut = await h.client().post(settingsUrl(orgId), fields)
    assert.equal(signedOut.status, 303, `signed out, ${label}`)
    assert.ok(signedOut.location?.startsWith(h.url('apex', '/login')), `signed out, ${label}: ${signedOut.location}`)
    const noOrigin = await owner.client.post(settingsUrl(orgId), fields, { origin: null })
    assert.equal(noOrigin.status, 403, `the owner's session without Origin, ${label}`)
    assert.match(noOrigin.text, /Request blocked/, label)
    const bearer = await h.client().post(settingsUrl(orgId), fields, { headers: { Authorization: `Bearer ${grant.access_token}` } })
    assert.equal(bearer.status, 303, `the owner's AI agent token, no cookie, ${label}`)
    assert.ok(bearer.location?.startsWith(h.url('apex', '/login')), `a bearer token is no session: ${bearer.location}`)
    assert.deepEqual(await orgSettings(orgId), before, `${label}: nothing changed`)
  }
})

test('S6: two-step sign-in on: the single sign-on challenge keeps the organization only for a member of it, and the session after the code matches', async () => {
  const domain = 's6-two-step.test'
  const { orgId } = await orgWithDomain(domain, 'Acme Robotics')
  const provider = await seedProvider(orgId, domain)
  const max = await seedAccount(`max@${domain}`, { name: 'Max Member' })
  await addMember(orgId, max.id, 'EDITOR')
  const ida = await seedAccount(`ida@${domain}`, { name: 'Ida Example' })
  // The member first: the positive control.
  for (const [who, person, expected] of [['a member', max, orgId], ['a non-member', ida, null]]) {
    await withMfa(person.id)
    const client = h.client()
    const answered = await samlSignIn(client, provider, person.email)
    assert.equal(answered.status, 303, `${who}: ${answered.text.slice(0, 300)}`)
    assert.equal(answered.location, h.url('apex', '/login/mfa'), who)
    assert.equal(await sessionOf(answered), null, `${who}: no session before the code`)
    assert.deepEqual((await h.sql('SELECT method, active_org_id FROM mfa_challenges WHERE user_id = ?1', person.id)).map((row) => ({ ...row })),
      [{ method: 'sso', active_org_id: expected }], `${who}: the challenge`)
    const done = await client.post(h.url('apex', '/login/mfa'), { code: await mfaCode() })
    assert.equal(done.status, 303, `${who}: ${done.text.slice(0, 300)}`)
    assert.deepEqual(await sessionOf(done), { user_id: person.id, active_org_id: expected }, `${who}: the session matches`)
    assert.equal(await roleIn(orgId, person.id), expected ? 'EDITOR' : null, `${who}: the membership as it was`)
  }
})

/**
 * S13: an invitation to an address at a domain whose organization turned off password and Google sign-in. The
 * signed-out invitation page leads to sign-up (no account yet) or sign-in (an existing one), which answers Use single
 * sign-on with the way back; /sso and /sso/start carry it into the pending sign-in; the identity provider's answer (or
 * the code after it) goes to the invitation without adding anyone; accepting gives the invitation's access and makes
 * the organization the session's.
 */
async function invitedThroughSso({ tag, protocol, access, account, mfa = false }) {
  const domain = `s13-${tag}.test`
  const { owner, orgId } = await orgWithDomain(domain, 'Acme Robotics')
  const provider = await seedProvider(orgId, domain, { protocol })
  const email = `ida@${domain}`
  const person = account ? await seedAccount(email, { name: 'Ida Example' }) : null
  if (mfa) await withMfa(person.id)
  await turnOn(owner, orgId)

  // The invitation: Admin, or specific apps with an app role (Ledger: Editor) and a custom role (Cap Table).
  const reviewer = access === 'apps' ? await customRole(orgId, `Board reviewer ${tag}`) : null
  const fields = access === 'apps' ? { email, role: 'APPS', 'app:captable': `custom:${reviewer}`, 'app:ledger': 'EDITOR' } : { email, role: 'ADMIN' }
  const invited = await owner.client.post(h.url('apex', `/orgs/${orgId}/invitations`), fields)
  assert.equal(invited.status, 303, invited.text.slice(0, 300))
  const [invitation] = await h.sql('SELECT id FROM invitations WHERE org_id = ?1 AND email = ?2', orgId, email)
  const link = h.url('apex', `/invitations/${invitation.id}`)
  assert.equal(await h.link(email, '/invitations/'), link, 'the mail links the invitation')

  // Signed out, the invitation leads to sign-up or sign-in, with the way back to it.
  const browser = h.client()
  const invitationPage = await browser.get(link)
  assert.equal(invitationPage.status, 200, invitationPage.text.slice(0, 300))
  const way = account ? '/login' : '/signup'
  const href = new RegExp(`href="(${way}\\?[^"]*)"`).exec(invitationPage.text)?.[1].replaceAll('&amp;', '&')
  assert.ok(href, `the invitation page links ${way}`)
  const returnTo = new URL(href, h.url('apex')).searchParams.get('return_to')
  assert.equal(returnTo, link)

  // The form answers Use single sign-on, its link keeping the way back; sign-up makes no account.
  const refused = account ? await h.signIn(browser, { email, returnTo }) : await h.signUp(browser, { name: 'Ida Example', email, returnTo })
  assertUseSso(refused, email, account ? 'the password, through /login' : 'sign-up')
  assert.equal(ssoLinkReturnTo(refused), link, 'Sign in with SSO keeps return_to')
  if (!account) assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email = ?1', email), 0, 'no account from the sign-up')

  // /sso from the link, then the list and the choice: the pending sign-in stores the way back.
  const ssoPage = await browser.get(h.url('apex', ssoLink(refused)))
  assert.equal(ssoPage.status, 200, ssoPage.text.slice(0, 300))
  assert.ok(ssoPage.text.includes(`name="return_to" value="${link}"`), '/sso carries return_to on')
  const target = await startSso(browser, email, provider, returnTo)
  assert.deepEqual((await h.sql('SELECT return_to FROM sso_requests WHERE connection_id = ?1', provider)).map((row) => row.return_to), [link], 'stored with the pending sign-in')

  // The identity provider's answer (SAML posts, so 303; OIDC's callback is a GET, so 302): to the invitation, or to
  // the code step first, whose challenge keeps it as its next.
  let answered = protocol === 'saml' ? await samlAnswer(browser, provider, target, email) : await oidcAnswer(browser, target, email)
  assert.equal(answered.status, protocol === 'saml' ? 303 : 302, answered.text.slice(0, 300))
  const user = person ?? { ...(await h.sql('SELECT id FROM users WHERE email = ?1', email))[0] }
  if (mfa) {
    assert.equal(answered.location, h.url('apex', '/login/mfa'))
    assert.deepEqual((await h.sql('SELECT method, next, active_org_id FROM mfa_challenges WHERE user_id = ?1', user.id)).map((row) => ({ ...row })),
      [{ method: 'sso', next: link, active_org_id: null }], 'the challenge: the invitation next, no organization')
    answered = await browser.post(h.url('apex', '/login/mfa'), { code: await mfaCode() })
    assert.equal(answered.status, 303, answered.text.slice(0, 300))
  }
  assert.equal(answered.location, link, 'to the invitation')
  // Signed in, and not added: the session has no organization yet.
  assert.equal(await roleIn(orgId, user.id), null, 'single sign-on added nobody')
  assert.equal(await activeOrgOf(browser), null, 'no organization before accepting')

  // Accepting gives the invitation's access, and the organization becomes the session's.
  const open = await browser.get(link)
  assert.equal(open.status, 200)
  assert.match(open.text, /Accept invitation/)
  const accepted = await browser.post(`${link}/accept`, {})
  assert.equal(accepted.status, 303, accepted.text.slice(0, 300))
  assert.equal(await roleIn(orgId, user.id), access === 'apps' ? 'APPS' : 'ADMIN', "the invitation's role")
  assert.deepEqual((await grantsIn(orgId, user.id)).map((row) => ({ ...row })), access === 'apps'
    ? [{ app: 'captable', role: 'CUSTOM', custom_role_id: reviewer }, { app: 'ledger', role: 'EDITOR', custom_role_id: null }]
    : [], "the invitation's grants")
  assert.equal((await h.sql('SELECT status FROM invitations WHERE id = ?1', invitation.id))[0].status, 'accepted')
  assert.equal(await activeOrgOf(browser), orgId, 'the active organization switched')
}

test('S13: an Admin invitation to an address with no account, password and Google sign-in off: sign-up sends to single sign-on with the way back; the SAML answer comes back to the invitation; accepting gives Admin and switches the organization', async () => {
  await invitedThroughSso({ tag: 'admin-saml', protocol: 'saml', access: 'admin', account: false })
})

test('S13: a specific-apps invitation (an app role and a custom role) to an address with no account, through OIDC: the membership has its role and grants', async () => {
  await invitedThroughSso({ tag: 'apps-oidc', protocol: 'oidc', access: 'apps', account: false })
})

test('S13: an existing password account through /login, with two-step sign-in on: the challenge keeps the invitation as its next, and the code leads there', async () => {
  await invitedThroughSso({ tag: 'admin-mfa', protocol: 'saml', access: 'admin', account: true, mfa: true })
})

test('S13: an existing password account through /login, without two-step sign-in, invited to specific apps', async () => {
  await invitedThroughSso({ tag: 'apps-login', protocol: 'oidc', access: 'apps', account: true })
})

/**
 * Turns requirement 4 on for `orgId` as a session of `userId` is inserted, and stores nothing, as the insert's own
 * condition does in that state (T35 holds it): nothing is written between finishSignIn's check (or the code step's)
 * and the insert any more, since the browser's sessions end only once the new one is stored (F1).
 */
const atSessionInsert = (userId, orgId) =>
  h.db.prepare(`CREATE TRIGGER n5_at_session_insert BEFORE INSERT ON sessions WHEN NEW.user_id = '${userId}' BEGIN UPDATE orgs SET sso_required = 1 WHERE id = '${orgId}'; SELECT RAISE(IGNORE); END`).run()
const dropSessionTrigger = () => h.db.prepare('DROP TRIGGER IF EXISTS n5_at_session_insert').run()
const sessionHashesOf = async (userId) => (await h.sql('SELECT id_hash FROM sessions WHERE user_id = ?1 ORDER BY id_hash', userId)).map((row) => row.id_hash)

test('N5: a Google sign-in during which password and Google sign-in are turned off, after the callback\'s early check and before finishSignIn\'s (a trigger at the subject\'s link): Use single sign-on keeps return_to', async () => {
  // POST /login writes nothing between its early check and finishSignIn's (it only checks the password), so no
  // trigger can stand there for a password sign-in; Google's callback links the subject in between, and finishSignIn's
  // check is the same for both.
  const domain = 'n5-google.test'
  const { orgId } = await orgWithDomain(domain, 'Acme Robotics')
  await seedProvider(orgId, domain)
  const control = await seedAccount(`max@${domain}`, { name: 'Max Example' })
  const person = await seedAccount(`ida@${domain}`, { name: 'Ida Example' })
  const returnTo = h.url('apex', '/account?from=n5-google')
  // Positive control: with the setting off, Google links the account and goes on to return_to.
  const signedIn = await googleSignIn(h.client(), { sub: 'sub-n5-control', email: control.email, returnTo })
  assert.equal(signedIn.status, 302, signedIn.text.slice(0, 300))
  assert.equal(signedIn.location, returnTo)

  await h.db.prepare(`CREATE TRIGGER n5_at_google_link AFTER UPDATE OF google_sub ON users WHEN NEW.id = '${person.id}' BEGIN UPDATE orgs SET sso_required = 1 WHERE id = '${orgId}'; END`).run()
  let refused
  try {
    refused = await googleSignIn(h.client(), { sub: 'sub-n5-person', email: person.email, returnTo })
  } finally {
    await h.db.prepare('DROP TRIGGER IF EXISTS n5_at_google_link').run()
  }
  assert.equal(await required(orgId), 1, 'the setting was turned on at the link')
  assert.equal((await h.sql('SELECT google_sub FROM users WHERE id = ?1', person.id))[0].google_sub, 'sub-n5-person', 'past the early check: linked')
  assertUseSso(refused, person.email, "refused by finishSignIn's check")
  assert.equal(ssoLinkReturnTo(refused), returnTo, 'the link keeps return_to')
  assert.equal(await sessionsOf(person.id), 1, 'only the seeded session')
})

test('N5: two-step sign-in on, password and Google sign-in turned off while the code step waits: the right code gets Use single sign-on, its link keeping the challenge\'s return_to', async () => {
  const domain = 'n5-code.test'
  const { owner, orgId } = await orgWithDomain(domain, 'Acme Robotics')
  await seedProvider(orgId, domain)
  const person = await seedAccount(`ida@${domain}`, { name: 'Ida Example' })
  await withMfa(person.id)
  const returnTo = h.url('apex', '/account?from=n5-code')
  const codeStep = async (client) => {
    const signedIn = await h.signIn(client, { email: person.email, returnTo })
    assert.equal(signedIn.location, h.url('apex', '/login/mfa'), signedIn.text.slice(0, 300))
    assert.deepEqual((await h.sql('SELECT next FROM mfa_challenges WHERE user_id = ?1', person.id)).map((row) => row.next), [returnTo], 'the challenge keeps return_to')
  }
  // Positive control: with the setting off, the code goes on to return_to.
  const control = h.client()
  await codeStep(control)
  const done = await control.post(h.url('apex', '/login/mfa'), { code: await freshMfaCode(person.id) })
  assert.equal(done.status, 303, done.text.slice(0, 300))
  assert.equal(done.location, returnTo)

  const waiting = h.client()
  await codeStep(waiting)
  await turnOn(owner, orgId)
  const sessions = await sessionsOf(person.id)
  const answered = await waiting.post(h.url('apex', '/login/mfa'), { code: await freshMfaCode(person.id) })
  assertUseSso(answered, person.email, 'the code after the setting')
  assert.equal(ssoLinkReturnTo(answered), returnTo, "the link keeps the challenge's return_to")
  assert.equal(await sessionsOf(person.id), sessions, 'no session')
})

test('N5: turned off between finishSignIn\'s check and the session insert (a trigger at the insert): the insert refuses, Use single sign-on keeps return_to, and the browser keeps its session', async () => {
  const domain = 'n5-insert.test'
  const { orgId } = await orgWithDomain(domain, 'Acme Robotics')
  await seedProvider(orgId, domain)
  const person = await h.user({ name: 'Ida Example', email: `ida@${domain}` })
  const returnTo = h.url('apex', '/account?from=n5-insert')
  // Positive control: the same browser, holding a session of the account, signs in again (the old session ends).
  const control = await h.signIn(person.client, { email: person.email, returnTo })
  assert.equal(control.status, 303, control.text.slice(0, 300))
  assert.equal(control.location, returnTo)
  const kept = await sessionHashesOf(person.id)
  assert.equal(kept.length, 1)

  await atSessionInsert(person.id, orgId)
  let refused
  try {
    refused = await h.signIn(person.client, { email: person.email, returnTo })
  } finally {
    await dropSessionTrigger()
  }
  assert.equal(await required(orgId), 1, 'the setting was turned on at the moment')
  assertUseSso(refused, person.email, 'refused by the insert')
  assert.equal(ssoLinkReturnTo(refused), returnTo, 'the link keeps return_to')
  assert.equal(await trySession(person, { method: 'password', email: person.email }), false, 'the insert\'s own condition refuses now')
  assert.deepEqual(await sessionHashesOf(person.id), kept, 'the browser keeps the session it had, and no new one was stored')
  assert.equal((await person.client.get(h.url('apex', '/account'))).status, 200, 'still signed in')
})

test('N5: turned off between the code step\'s check and its session insert: the insert refuses, Use single sign-on keeps the challenge\'s return_to, and the browser keeps its session', async () => {
  const domain = 'n5-code-insert.test'
  const { orgId } = await orgWithDomain(domain, 'Acme Robotics')
  await seedProvider(orgId, domain)
  const person = await h.user({ name: 'Ida Example', email: `ida@${domain}` })
  await withMfa(person.id)
  const returnTo = h.url('apex', '/account?from=n5-code-insert')
  // Positive control: the browser holding a session of the account answers a code step; the old session ends.
  assert.equal((await h.signIn(person.client, { email: person.email, returnTo })).location, h.url('apex', '/login/mfa'))
  const done = await person.client.post(h.url('apex', '/login/mfa'), { code: await freshMfaCode(person.id) })
  assert.equal(done.status, 303, done.text.slice(0, 300))
  assert.equal(done.location, returnTo)

  const kept = await sessionHashesOf(person.id)
  assert.equal(kept.length, 1)
  assert.equal((await h.signIn(person.client, { email: person.email, returnTo })).location, h.url('apex', '/login/mfa'))
  await atSessionInsert(person.id, orgId)
  let refused
  try {
    refused = await person.client.post(h.url('apex', '/login/mfa'), { code: await freshMfaCode(person.id) })
  } finally {
    await dropSessionTrigger()
  }
  assert.equal(await required(orgId), 1, 'the setting was turned on at the moment')
  assertUseSso(refused, person.email, 'refused by the insert')
  assert.equal(ssoLinkReturnTo(refused), returnTo, "the link keeps the challenge's return_to")
  assert.equal(await trySession(person, { method: 'password', email: person.email }), false, 'the insert\'s own condition refuses now')
  assert.deepEqual(await sessionHashesOf(person.id), kept, 'the browser keeps the session it had, and no new one was stored')
  assert.equal((await person.client.get(h.url('apex', '/account'))).status, 200, 'still signed in')
})
