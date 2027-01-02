// Confirm it's you (DESIGN.md §5.1): it makes the existing session fresh with a way the account can sign in now (the
// password and the code; Google or single sign-on asked to sign the person in again, then the code), for the session's
// own identity only, never replacing the session, never creating, linking or joining anything, and a confirmation's
// callback never becomes a sign-in. All data is synthetic.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { inflateRawSync } from 'node:zlib'
import { GOOGLE_CLIENT_ID, PASSWORD, SECRET_KEY, startGateway, uniqueEmail } from './helpers/harness.mjs'
import { encode, makeIdentityProviderKey, requestIdFrom, samlResponse, signResponse } from './helpers/saml-idp.mjs'
import { seal } from '../src/crypto.ts'
import { base32Decode, hotp, timeStep } from '../src/auth/totp.ts'

let h
let limited
before(async () => {
  h = await startGateway()
  limited = await startGateway({ authLimit: 3 })
})
after(async () => { await Promise.all([h?.close(), limited?.close()]) })

const MINUTE = 60 * 1000
const sha256 = (text) => createHash('sha256').update(text).digest('hex')
const b64url = (value) => Buffer.from(value).toString('base64url')
const jwt = (claims) => `${b64url(JSON.stringify({ alg: 'RS256' }))}.${b64url(JSON.stringify(claims))}.c2lnbmF0dXJl`
const IDP_KEY = makeIdentityProviderKey('Confirm IdP')
const IDP_ORIGIN = 'https://idp.example.test'
const RETURN = '/account/agents'
const count = async (harness, query, ...params) => (await harness.sql(query, ...params))[0].n
// The texts the contract fixes (HTML escapes ' as &#x27;).
const q = (text) => new RegExp(text.replaceAll("'", "(?:'|&#x27;)"))

async function sessionOf(client, harness = h) {
  const cookie = client.jar.get('insulin_session')
  if (!cookie?.value) return null
  return (await harness.sql('SELECT id_hash, authenticated_at FROM sessions WHERE id_hash = ?1', sha256(cookie.value)))[0] ?? null
}
const stale = (harness, userId) => harness.sql('UPDATE sessions SET authenticated_at = ?2 WHERE user_id = ?1', userId, Date.now() - 20 * MINUTE)
const confirmPage = (client, returnTo = RETURN, harness = h) => client.get(harness.url('apex', `/account/confirm?return=${encodeURIComponent(returnTo)}`))
/** The continue page's destination (a meta refresh). */
const continueTarget = (response) => /<meta http-equiv="refresh" content="0; url=([^"]+)"/.exec(response.text)?.[1].replaceAll('&amp;', '&') ?? null

/** A confirmed person with a password and a stale session (proved nothing in twenty minutes). */
async function stalePerson(harness = h, options) {
  const person = await harness.user(options)
  await stale(harness, person.id)
  return person
}

const MFA_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'
async function withMfa(userId, harness = h) {
  const sealed = await seal(Buffer.from(SECRET_KEY, 'base64'), 'totp', MFA_SECRET)
  await harness.sql('UPDATE users SET totp_secret = ?2, totp_enabled_at = ?3 WHERE id = ?1', userId, sealed, Date.now())
  await harness.sql("INSERT INTO mfa_recovery_codes (user_id, code_hash, created_at) VALUES (?1, ?2, ?3)", userId, sha256('abcdefghijklmnop'), Date.now())
}
async function mfaCode(userId, harness = h) {
  // The next step the gateway accepts: after the last one used.
  const now = timeStep(Date.now())
  const [{ totp_last_step: last }] = await harness.sql('SELECT totp_last_step FROM users WHERE id = ?1', userId)
  if (last >= now - 1) await harness.sql('UPDATE users SET totp_last_step = ?2 WHERE id = ?1', userId, now - 2)
  return hotp(base32Decode(MFA_SECRET), now)
}

test('T-CF-1: by password, the session is fresh from now, the same session; fresh enough, straight back; signed out, sign in first', async () => {
  const person = await stalePerson()
  const before = await sessionOf(person.client)
  const page = await confirmPage(person.client)
  assert.equal(page.status, 200)
  assert.match(page.text, q("Confirm it's you"))
  assert.match(page.text, /action="\/account\/confirm"/)
  assert.doesNotMatch(page.text, /name="code"/, 'no code field without two-step sign-in')
  assert.doesNotMatch(page.text, /name="email"/, 'the address is the session\'s, never a field')
  const from = Date.now()
  const confirmed = await person.client.post(h.url('apex', '/account/confirm'), { return: RETURN, password: PASSWORD })
  assert.equal(confirmed.status, 303, confirmed.text.slice(0, 300))
  assert.equal(confirmed.location, RETURN)
  const after = await sessionOf(person.client)
  assert.equal(after.id_hash, before.id_hash, 'not replaced')
  assert.ok(after.authenticated_at >= from && after.authenticated_at <= Date.now())
  assert.ok(!confirmed.cookies.some((cookie) => cookie.startsWith('insulin_session=')), 'no new session cookie')

  // Fresh with five minutes or more left: straight back. With less: the page, so authorize and here never loop.
  assert.equal((await confirmPage(person.client)).location, RETURN)
  await h.sql('UPDATE sessions SET authenticated_at = ?2 WHERE id_hash = ?1', after.id_hash, Date.now() - 5 * MINUTE - 1000)
  assert.equal((await confirmPage(person.client)).status, 200)
  await h.sql('UPDATE sessions SET authenticated_at = ?2 WHERE id_hash = ?1', after.id_hash, Date.now() - 4 * MINUTE - 59_000)
  assert.equal((await confirmPage(person.client)).status, 303)

  const stranger = h.client()
  const signedOut = await confirmPage(stranger)
  assert.equal(signedOut.status, 302)
  assert.match(signedOut.location, /\/login\?return_to=/)
  for (const path of ['/account/confirm', '/account/confirm/google', '/account/confirm/sso', '/account/confirm/code']) {
    const posted = await stranger.post(h.url('apex', path), { return: RETURN, password: PASSWORD })
    assert.equal(posted.status, 303, path)
    assert.match(posted.location, /\/login\?return_to=/, path)
    assert.equal((await stranger.post(h.url('apex', path), { return: RETURN }, { origin: 'https://evil.example.test' })).status, 403, `${path}: the Origin check first`)
  }
  assert.equal((await stranger.get(h.url('apex', '/account/confirm/code'))).status, 302)
})

test('T-CF-2, T-CF-3: with two-step sign-in, the password and an app code or a recovery code (used up); a wrong password or code changes nothing and counts', async () => {
  const person = await stalePerson()
  await withMfa(person.id)
  const page = await confirmPage(person.client)
  assert.match(page.text, /name="code"/)
  const before = await sessionOf(person.client)
  const wrongPassword = await person.client.post(h.url('apex', '/account/confirm'), { return: RETURN, password: 'not the password', code: await mfaCode(person.id) })
  assert.equal(wrongPassword.status, 400)
  assert.match(wrongPassword.text, q("That password isn't right"))
  const wrongCode = await person.client.post(h.url('apex', '/account/confirm'), { return: RETURN, password: PASSWORD, code: '000000' })
  assert.equal(wrongCode.status, 400)
  assert.equal((await h.sql('SELECT totp_failures FROM users WHERE id = ?1', person.id))[0].totp_failures, 1, 'a wrong code counts toward the lock')
  assert.equal((await person.client.post(h.url('apex', '/account/confirm'), { return: RETURN, password: PASSWORD })).status, 400, 'the code is required')
  assert.equal((await sessionOf(person.client)).authenticated_at, before.authenticated_at, 'nothing changed')

  const byApp = await person.client.post(h.url('apex', '/account/confirm'), { return: RETURN, password: PASSWORD, code: await mfaCode(person.id) })
  assert.equal(byApp.status, 303, byApp.text.slice(0, 300))
  assert.ok((await sessionOf(person.client)).authenticated_at > before.authenticated_at)

  await stale(h, person.id)
  const byRecovery = await person.client.post(h.url('apex', '/account/confirm'), { return: RETURN, password: PASSWORD, code: 'abcd-efgh-ijkl-mnop' })
  assert.equal(byRecovery.status, 303)
  assert.equal(await count(h, 'SELECT COUNT(*) AS n FROM mfa_recovery_codes WHERE user_id = ?1 AND used_at IS NULL', person.id), 0, 'used up')

  // The limit: RL_AUTH's confirm key per user (and per IP), failing closed.
  const capped = await stalePerson(limited)
  for (let attempt = 0; attempt < 3; attempt += 1) {
    assert.equal((await capped.client.post(limited.url('apex', '/account/confirm'), { return: RETURN, password: 'wrong password' })).status, 400)
  }
  const blocked = await capped.client.post(limited.url('apex', '/account/confirm'), { return: RETURN, password: PASSWORD })
  assert.equal(blocked.status, 429)
  assert.ok((await sessionOf(capped.client, limited)).authenticated_at < Date.now() - 10 * MINUTE, 'nothing changed')
})

// --- Google ---------------------------------------------------------------------------------------------------------

/** A person who signs in with Google only (no password), with a stale session. */
async function googlePerson(harness = h) {
  const email = uniqueEmail('google-confirm')
  const sub = `sub-${randomBytes(6).toString('hex')}`
  const client = harness.client()
  const start = await client.get(harness.url('auth', '/auth/google/start'))
  const authorize = new URL(start.location)
  harness.outbound.google = () => ({ id_token: jwt({ iss: 'https://accounts.google.com', aud: GOOGLE_CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 300, nonce: authorize.searchParams.get('nonce'), email_verified: true, sub, email, name: 'Gia Google' }) })
  const callback = await client.get(harness.url('auth', `/auth/google/callback?${new URLSearchParams({ state: authorize.searchParams.get('state'), code: 'c' })}`))
  assert.equal(callback.status, 302, callback.text.slice(0, 300))
  const [{ id }] = await harness.sql('SELECT id FROM users WHERE email = ?1', email)
  await stale(harness, id)
  return { client, email, sub, id }
}

/** Confirm it's you with Google as `person`: the start, then Google answering with `claims` (the nonce from the request). */
async function googleConfirm(person, claims = {}, { harness = h, returnTo = RETURN } = {}) {
  const started = await person.client.post(harness.url('apex', '/account/confirm/google'), { return: returnTo })
  assert.equal(started.status, 200, started.text.slice(0, 300))
  const authorize = new URL(continueTarget(started))
  const now = Math.floor(Date.now() / 1000)
  harness.outbound.google = () => ({
    id_token: jwt({ iss: 'https://accounts.google.com', aud: GOOGLE_CLIENT_ID, exp: now + 300, nonce: authorize.searchParams.get('nonce'), email_verified: true, sub: person.sub, email: person.email, name: 'Gia Google', auth_time: now - 60, ...claims }),
  })
  const callback = await person.client.get(harness.url('auth', `/auth/google/callback?${new URLSearchParams({ state: authorize.searchParams.get('state'), code: 'c' })}`))
  return { started, authorize, callback }
}

test('T-CF-4: Google: the account\'s own Google identity with a sign-in in the last five minutes; another, none, stale or future refused, nothing linked', async () => {
  const person = await googlePerson()
  const page = await confirmPage(person.client)
  assert.match(page.text, /action="\/account\/confirm\/google"/)
  assert.match(page.text, /Continue with Google/)
  assert.doesNotMatch(page.text, /action="\/account\/confirm"/, 'no password to type')

  const before = await sessionOf(person.client)
  const { started, authorize, callback } = await googleConfirm(person)
  // (a) A page, never a redirect from the form: the CSP's form-action is 'self'.
  assert.equal(started.location, null)
  assert.match(started.text, /Continue to Google/)
  assert.doesNotMatch(started.text, q("your organization's sign-in"))
  assert.equal(`${authorize.origin}${authorize.pathname}`, 'https://accounts.google.com/o/oauth2/v2/auth')
  assert.equal(authorize.searchParams.get('prompt'), 'select_account')
  assert.equal(authorize.searchParams.get('login_hint'), person.email)
  assert.equal(authorize.searchParams.get('redirect_uri'), h.url('apex', '/auth/google/callback'))
  assert.deepEqual(JSON.parse(authorize.searchParams.get('claims')), { id_token: { auth_time: { essential: true } } })
  assert.equal(callback.status, 303, callback.text.slice(0, 300))
  assert.equal(callback.location, RETURN)
  const after = await sessionOf(person.client)
  assert.equal(after.id_hash, before.id_hash)
  assert.ok(after.authenticated_at <= Date.now() - 55_000 && after.authenticated_at >= Date.now() - 65_000, 'Google\'s instant, as is')

  const users = await count(h, 'SELECT COUNT(*) AS n FROM users')
  for (const [why, claims, text] of [
    ['another Google account', { sub: 'sub-somebody-else', email: uniqueEmail('elsewhere') }, "You signed in as another account"],
    ['no auth_time', { auth_time: undefined }, "Google didn't report a recent sign-in"],
    ['a stale one', { auth_time: Math.floor(Date.now() / 1000) - 6 * 60 }, "Google didn't report a recent sign-in"],
    ['one in the future', { auth_time: Math.floor(Date.now() / 1000) + 5 * 60 }, "Google didn't report a recent sign-in"],
  ]) {
    await stale(h, person.id)
    const { callback: refused } = await googleConfirm(person, claims)
    assert.equal(refused.status, 403, why)
    assert.match(refused.text, q(text), why)
    assert.match(refused.text, /href="\/account\/confirm\?return=%2Faccount%2Fagents"/, `${why}: back to Confirm it's you`)
    assert.ok((await sessionOf(person.client)).authenticated_at < Date.now() - 10 * MINUTE, `${why}: nothing changed`)
  }
  assert.equal(await count(h, 'SELECT COUNT(*) AS n FROM users'), users, 'no account created')
  assert.equal((await h.sql('SELECT google_sub FROM users WHERE id = ?1', person.id))[0].google_sub, person.sub, 'nothing linked')

  // With two-step sign-in on, the code proves it: Google isn't asked for auth_time, and the code step follows.
  await withMfa(person.id)
  await stale(h, person.id)
  const { authorize: withCode, callback: toCode } = await googleConfirm(person, { auth_time: undefined })
  assert.equal(withCode.searchParams.get('claims'), null)
  assert.equal(toCode.status, 303)
  assert.equal(toCode.location, '/account/confirm/code')
  assert.ok((await sessionOf(person.client)).authenticated_at < Date.now() - 10 * MINUTE, 'not yet')
  assert.equal((await person.client.get(h.url('apex', '/account/confirm/code'))).status, 200)
  assert.equal((await person.client.post(h.url('apex', '/account/confirm/code'), { code: '000000' })).status, 400)
  const coded = await person.client.post(h.url('apex', '/account/confirm/code'), { code: await mfaCode(person.id) })
  assert.equal(coded.status, 303)
  assert.equal(coded.location, RETURN)
  assert.ok((await sessionOf(person.client)).authenticated_at > Date.now() - MINUTE)
  assert.equal((await person.client.get(h.url('apex', '/account/confirm/code'))).status, 410, 'used once')
})

test('T-CF-11: a five-part Google cookie other than a confirmation, or one whose confirmation is gone, is refused; a sign-in meanwhile is a sign-in', async () => {
  const person = await googlePerson()
  // A confirmation pending in this browser, and a Google sign-in in another browser meanwhile: a sign-in, as always.
  const started = await person.client.post(h.url('apex', '/account/confirm/google'), { return: RETURN })
  const authorize = new URL(continueTarget(started))
  const elsewhere = h.client()
  const start = await elsewhere.get(h.url('auth', '/auth/google/start'))
  const signIn = new URL(start.location)
  h.outbound.google = () => ({ id_token: jwt({ iss: 'https://accounts.google.com', aud: GOOGLE_CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 300, nonce: signIn.searchParams.get('nonce'), email_verified: true, sub: person.sub, email: person.email, name: 'Gia Google' }) })
  const signedIn = await elsewhere.get(h.url('auth', `/auth/google/callback?${new URLSearchParams({ state: signIn.searchParams.get('state'), code: 'c' })}`))
  assert.equal(signedIn.status, 302)
  assert.equal((await sessionOf(elsewhere)).authenticated_at, null, 'a sign-in, not fresh')

  // The pending confirmation gone (a credential change ends it): its callback is refused, and never signs anyone in.
  await h.sql('DELETE FROM session_confirmations WHERE user_id = ?1', person.id)
  h.outbound.google = () => ({ id_token: jwt({ iss: 'https://accounts.google.com', aud: GOOGLE_CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 300, nonce: authorize.searchParams.get('nonce'), email_verified: true, sub: person.sub, email: person.email, auth_time: Math.floor(Date.now() / 1000) }) })
  const fresh = h.client()
  fresh.jar.cookies = person.client.jar.cookies.filter((cookie) => cookie.name === 'insulin_oauth')
  const orphan = await fresh.get(h.url('auth', `/auth/google/callback?${new URLSearchParams({ state: authorize.searchParams.get('state'), code: 'c' })}`))
  assert.equal(orphan.status, 410)
  assert.match(orphan.text, q('This confirmation expired'))
  assert.equal(await sessionOf(fresh), null, 'no sign-in')

  // A fifth part that isn't `confirm`: no flow at all.
  const forged = h.client()
  const begun = await forged.get(h.url('auth', '/auth/google/start'))
  const cookie = forged.jar.get('insulin_oauth')
  cookie.value = `${cookie.value}.signin`
  const refused = await forged.get(h.url('auth', `/auth/google/callback?${new URLSearchParams({ state: new URL(begun.location).searchParams.get('state'), code: 'c' })}`))
  assert.equal(refused.status, 400)
  assert.equal(await sessionOf(forged), null)
})

test('a Google confirmation keeps its return server-side: the longest return still fits a browser\'s cookie, and a failure before the check leads back to it', async () => {
  const person = await googlePerson()
  const longReturn = `/account/agents?next=${'a'.repeat(4000)}`
  const started = await person.client.post(h.url('apex', '/account/confirm/google'), { return: longReturn })
  assert.equal(started.status, 200, started.text.slice(0, 300))
  // Browsers drop a cookie whose name and value pass 4,096 bytes, and the callback would then find no flow.
  const flow = started.cookies.map((cookie) => cookie.split(';')[0]).find((pair) => pair.startsWith('insulin_oauth='))
  assert.ok(flow && Buffer.byteLength(flow) <= 4096, `the flow cookie is ${Buffer.byteLength(flow ?? '')} bytes`)
  const authorize = new URL(continueTarget(started))
  const cancelled = await person.client.get(h.url('auth', `/auth/google/callback?${new URLSearchParams({ state: authorize.searchParams.get('state'), error: 'access_denied' })}`))
  assert.equal(cancelled.status, 400)
  assert.match(cancelled.text, /Google sign-in was cancelled/)
  assert.ok(cancelled.text.includes(`href="/account/confirm?return=${encodeURIComponent(longReturn)}"`), 'Try again: Confirm it\'s you for the same page')

  const { callback } = await googleConfirm(person, {}, { returnTo: longReturn })
  assert.equal(callback.status, 303, callback.text.slice(0, 300))
  assert.equal(callback.location, longReturn)
})

// --- Single sign-on --------------------------------------------------------------------------------------------------

/** An owner's verified domain with an enabled identity provider, added through the pages. */
async function provider(domain, protocol = 'saml', harness = h) {
  const owner = await harness.user({ name: 'Olive Owner' })
  const orgId = await harness.org(owner.client, `Confirm ${protocol} Org`)
  await harness.sql('INSERT INTO sso_domains (org_id, domain, token, created_at, verified_at) VALUES (?1, ?2, ?3, ?4, ?4)', orgId, domain, 'synthetic-token', Date.now())
  const issuer = `https://oidc-${domain}`
  if (protocol === 'oidc') harness.outbound.on(`${issuer}/.well-known/openid-configuration`, () => ({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token` }))
  const page = await owner.client.get(harness.url('apex', `/settings/sso/providers/new?org=${orgId}&protocol=${protocol}`))
  const id = /name="id" value="([0-9a-f-]{36})"/.exec(page.text)[1]
  const fields = protocol === 'saml'
    ? { saml_entity_id: 'https://idp.example.test/saml', saml_sso_url: `${IDP_ORIGIN}/sso`, saml_certificate: IDP_KEY.certificate }
    : { oidc_issuer: issuer, oidc_client_id: 'insulin-client', oidc_client_secret: 'synthetic-client-secret' }
  const added = await owner.client.post(harness.url('apex', `/orgs/${orgId}/sso/providers`), { id, protocol, name: 'Employees', domain, enabled: 'on', ...fields })
  assert.equal(added.status, 303, added.text.slice(0, 300))
  return { id, orgId, owner, issuer, acs: harness.url('apex', `/sso/saml/${id}/acs`), entityId: harness.url('apex', `/sso/saml/${id}`) }
}

/** A person at `domain` with a password and a stale session. */
async function memberOf(domain) {
  const person = await h.user({ email: `pat.${randomBytes(4).toString('hex')}@${domain}` })
  await stale(h, person.id)
  return person
}

async function startSso(client, sp) {
  const started = await client.post(h.url('apex', '/account/confirm/sso'), { return: RETURN, provider: sp.id })
  assert.equal(started.status, 200, started.text.slice(0, 300))
  return { started, target: continueTarget(started) }
}

/** The identity provider's answer to a confirmation's AuthnRequest, with each AuthnInstant set to `instants`. */
function samlAnswer(sp, requestId, email, instants = [Date.now() - 30_000]) {
  const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z')
  let xml = samlResponse({ acs: sp.acs, entityId: sp.entityId, requestId, email })
  const statement = /<saml:AuthnStatement [^>]*>[\s\S]*?<\/saml:AuthnStatement>/.exec(xml)[0]
  xml = xml.replace(statement, instants.map((ms) => statement.replace(/AuthnInstant="[^"]*"/, ms === null ? '' : `AuthnInstant="${iso(ms)}"`)).join(''))
  return encode(signResponse(xml, IDP_KEY))
}

/** The browser posting the identity provider's answer: only the flow's binding cookie goes (a cross-site POST). */
async function acs(client, sp, samlResponseValue) {
  const posting = h.client()
  posting.jar.cookies = client.jar.cookies.filter((cookie) => cookie.name === 'insulin_sso')
  return posting.post(sp.acs, { SAMLResponse: samlResponseValue }, { origin: IDP_ORIGIN })
}

test('T-CF-5, T-CF-7: SAML: ForceAuthn, the account\'s own address under the provider\'s authority and recent AuthnInstants; the session named by the confirmation, without its cookie', async () => {
  const domain = 'confirm-saml.test'
  const sp = await provider(domain)
  const person = await memberOf(domain)
  const page = await confirmPage(person.client)
  assert.match(page.text, /action="\/account\/confirm\/sso"/)
  assert.match(page.text, /Confirm saml Org/)
  assert.match(page.text, /min-w-0 flex-col \[overflow-wrap:anywhere\]/, 'long names wrap')
  assert.doesNotMatch(page.text, /name="email"/)
  // A consent waiting for this session: confirming doesn't replace the session, so it stays usable.
  const before = await sessionOf(person.client)
  await h.sql(`INSERT INTO oauth_clients (id, name, redirect_uris, created_at) VALUES ('mcp_confirmKeepsConsent00', 'Agent', '[]', ?1)`, Date.now())
  await h.sql(`INSERT INTO oauth_requests (id_hash, session_hash, client_id, app, redirect_uri, code_challenge, state, created_at, expires_at)
    VALUES (?1, ?2, 'mcp_confirmKeepsConsent00', 'captable', 'http://127.0.0.1:33418/callback', ?3, NULL, ?4, ?5)`, sha256('pending consent'), before.id_hash, 'c'.repeat(43), Date.now(), Date.now() + 10 * MINUTE)

  const { started, target } = await startSso(person.client, sp)
  assert.equal(started.location, null, '(a) a page, not a redirect')
  const { id: requestId, xml } = requestIdFrom(target)
  assert.match(xml, /ForceAuthn="true"/)
  assert.equal((await h.sql('SELECT purpose FROM sso_requests WHERE id_hash = ?1', sha256(requestId)))[0].purpose, 'confirm')
  const answered = await acs(person.client, sp, samlAnswer(sp, requestId, person.email))
  assert.equal(answered.status, 303, answered.text.slice(0, 400))
  assert.equal(answered.location, RETURN)
  const after = await sessionOf(person.client)
  assert.equal(after.id_hash, before.id_hash)
  assert.ok(after.authenticated_at >= Date.now() - 40_000 && after.authenticated_at <= Date.now() - 20_000, 'the provider\'s instant')
  assert.equal(await count(h, 'SELECT COUNT(*) AS n FROM oauth_requests WHERE id_hash = ?1', sha256('pending consent')), 1, 'the pending consent survives')

  for (const [why, email, instants] of [
    ['another address', `someone.else@${domain}`, undefined],
    ['a stale AuthnInstant', person.email, [Date.now() - 6 * MINUTE]],
    ['one in the future', person.email, [Date.now() + 5 * MINUTE]],
    ['two statements, one stale', person.email, [Date.now() - 30_000, Date.now() - 7 * MINUTE]],
    ['none', person.email, [null]],
  ]) {
    await stale(h, person.id)
    const { target: again } = await startSso(person.client, sp)
    const refused = await acs(person.client, sp, samlAnswer(sp, requestIdFrom(again).id, email, instants))
    assert.equal(refused.status, 403, why)
    assert.match(refused.text, why === 'another address' ? q('You signed in as another account') : q("Your identity provider didn't ask you to sign in again"), why)
    assert.match(refused.text, /href="\/account\/confirm\?return=/, `${why}: back to Confirm it's you`)
    assert.ok((await sessionOf(person.client)).authenticated_at < Date.now() - 10 * MINUTE, `${why}: nothing changed`)
  }

  // The provider turned off, or off and on again (a new version), while the browser was there: refused.
  for (const action of ['disable', 'cycle']) {
    await stale(h, person.id)
    const { target: pending } = await startSso(person.client, sp)
    await sp.owner.client.post(h.url('apex', `/orgs/${sp.orgId}/sso/providers/${sp.id}/disable`))
    if (action === 'cycle') await sp.owner.client.post(h.url('apex', `/orgs/${sp.orgId}/sso/providers/${sp.id}/enable`))
    const refused = await acs(person.client, sp, samlAnswer(sp, requestIdFrom(pending).id, person.email))
    assert.ok([400, 404].includes(refused.status), `${action}: ${refused.status}`)
    assert.ok((await sessionOf(person.client)).authenticated_at < Date.now() - 10 * MINUTE, `${action}: nothing changed`)
    if (action === 'disable') await sp.owner.client.post(h.url('apex', `/orgs/${sp.orgId}/sso/providers/${sp.id}/enable`))
  }
})

test('T-CF-12: a confirmation through single sign-on creates, links, joins and e-mails nothing, and a confirmation never becomes a sign-in', async () => {
  const domain = 'confirm-nothing.test'
  const sp = await provider(domain)
  const person = await memberOf(domain)
  const before = {
    users: await count(h, 'SELECT COUNT(*) AS n FROM users'),
    memberships: await count(h, 'SELECT COUNT(*) AS n FROM memberships WHERE user_id = ?1', person.id),
    mails: (await h.mails(person.email)).length,
    linked: (await h.sql('SELECT sso_linked_at FROM users WHERE id = ?1', person.id))[0].sso_linked_at,
    used: (await h.sql('SELECT last_used_at FROM sso_connections WHERE id = ?1', sp.id))[0].last_used_at,
  }
  const { target } = await startSso(person.client, sp)
  assert.equal((await acs(person.client, sp, samlAnswer(sp, requestIdFrom(target).id, person.email))).status, 303)
  await new Promise((accept) => setTimeout(accept, 200))
  assert.equal(await count(h, 'SELECT COUNT(*) AS n FROM users'), before.users)
  assert.equal(await count(h, 'SELECT COUNT(*) AS n FROM memberships WHERE user_id = ?1', person.id), before.memberships, 'added to no organization')
  assert.equal((await h.mails(person.email)).length, before.mails, 'no sso_linked mail')
  assert.equal((await h.sql('SELECT sso_linked_at FROM users WHERE id = ?1', person.id))[0].sso_linked_at, before.linked)
  assert.equal((await h.sql('SELECT last_used_at FROM sso_connections WHERE id = ?1', sp.id))[0].last_used_at, before.used)
  assert.equal((await h.sql('SELECT active_org_id FROM sessions WHERE user_id = ?1', person.id))[0].active_org_id, null, 'no active organization')

  // A confirmation's request whose confirmation is gone: refused, never a sign-in (no account for a new address either).
  const newcomer = `new.${randomBytes(4).toString('hex')}@${domain}`
  const { target: orphan } = await startSso(person.client, sp)
  await h.sql('DELETE FROM session_confirmations WHERE user_id = ?1', person.id)
  const refused = await acs(person.client, sp, samlAnswer(sp, requestIdFrom(orphan).id, newcomer))
  assert.equal(refused.status, 410)
  assert.equal(await count(h, 'SELECT COUNT(*) AS n FROM users WHERE email = ?1', newcomer), 0)
})

test('T-CF-6: OpenID Connect: prompt=login, max_age=600 and the auth_time claim; auth_time missing, stale or in the future, or another address, refused', async () => {
  const domain = 'confirm-oidc.test'
  const sp = await provider(domain, 'oidc')
  const person = await memberOf(domain)
  const confirm = async (claims = {}) => {
    const { started, target } = await startSso(person.client, sp)
    const authorize = new URL(target)
    const now = Math.floor(Date.now() / 1000)
    h.outbound.on(`${sp.issuer}/token`, () => ({
      token_type: 'Bearer', access_token: 'synthetic',
      id_token: jwt({ iss: sp.issuer, aud: 'insulin-client', exp: now + 300, iat: now, nonce: authorize.searchParams.get('nonce'), email: person.email, email_verified: true, auth_time: now - 30, ...claims }),
    }))
    const callback = await person.client.get(`${authorize.searchParams.get('redirect_uri')}?${new URLSearchParams({ state: authorize.searchParams.get('state'), code: 'synthetic-code' })}`)
    return { started, authorize, callback }
  }
  const { started, authorize, callback } = await confirm()
  assert.match(started.text, q("your organization's sign-in"))
  assert.equal(authorize.searchParams.get('prompt'), 'login')
  assert.equal(authorize.searchParams.get('max_age'), '600')
  assert.deepEqual(JSON.parse(authorize.searchParams.get('claims')), { id_token: { auth_time: { essential: true } } })
  assert.equal(callback.status, 303, callback.text.slice(0, 300))
  assert.ok((await sessionOf(person.client)).authenticated_at >= Date.now() - 40_000)
  for (const [why, claims] of [
    ['no auth_time', { auth_time: undefined }], ['a stale one', { auth_time: Math.floor(Date.now() / 1000) - 6 * 60 }],
    ['one in the future', { auth_time: Math.floor(Date.now() / 1000) + 5 * 60 }], ['another address', { email: `other@${domain}` }],
  ]) {
    await stale(h, person.id)
    const { callback: refused } = await confirm(claims)
    assert.equal(refused.status, 403, why)
    assert.ok((await sessionOf(person.client)).authenticated_at < Date.now() - 10 * MINUTE, `${why}: nothing changed`)
  }
})

test('T-CF-9: return is a path on the apex only', async () => {
  const person = await stalePerson()
  for (const bad of ['https://evil.example.test/', '//evil.example.test/x', '/\\evil.example.test', `${h.url('captable', '/x')}`, 'account', `/${'a'.repeat(4096)}`]) {
    const response = await confirmPage(person.client, bad)
    assert.equal(response.status, 400, bad.slice(0, 40))
    assert.equal((await person.client.post(h.url('apex', '/account/confirm'), { return: bad, password: PASSWORD })).status, 400, bad.slice(0, 40))
  }
  assert.equal((await sessionOf(person.client)).authenticated_at < Date.now() - 10 * MINUTE, true)
  // A long authorize URL (up to 4,096 characters) is a path like any other.
  const long = `/oauth/authorize?${'x'.repeat(3000)}`
  assert.equal((await confirmPage(person.client, long)).status, 200)
})

test('a return is measured as the page\'s form sends it back, percent-encoded: one that only fits as typed is refused, not shown with a form that can\'t post', async () => {
  const person = await stalePerson()
  // "é" is one character typed and six percent-encoded: 1,000 of them fit as typed, and pass 4,096 once encoded.
  const encoded = (count) => `/account/agents?q=${'%C3%A9'.repeat(count)}`
  for (const typed of [`/account/agents?q=${'é'.repeat(1000)}`, `/${'é'.repeat(4095)}`]) {
    assert.equal((await confirmPage(person.client, typed)).status, 400, `${typed.length} characters typed`)
  }
  for (const posted of [`/account/agents?q=${'é'.repeat(1000)}`, encoded(1000)]) {
    assert.equal((await person.client.post(h.url('apex', '/account/confirm'), { return: posted, password: PASSWORD })).status, 400, `${posted.length} characters posted`)
  }
  assert.ok((await sessionOf(person.client)).authenticated_at < Date.now() - 10 * MINUTE, 'nothing changed')
  // One that fits encoded goes round: the page's own field posts back, and the person lands on it.
  const page = await confirmPage(person.client, `/account/agents?q=${'é'.repeat(100)}`)
  assert.equal(page.status, 200)
  const field = /name="return" value="([^"]+)"/.exec(page.text)?.[1]
  assert.equal(field, encoded(100))
  const confirmed = await person.client.post(h.url('apex', '/account/confirm'), { return: field, password: PASSWORD })
  assert.equal(confirmed.status, 303, confirmed.text.slice(0, 300))
  assert.equal(confirmed.location, field)
})

test('T-CF-10: only the ways the account can sign in now: an organization that turns off password and Google sign-in leaves single sign-on, and a direct POST for another is refused', async () => {
  const domain = 'confirm-required.test'
  const sp = await provider(domain)
  const person = await memberOf(domain)
  await h.sql('UPDATE users SET google_sub = ?2 WHERE id = ?1', person.id, 'sub-required-one')
  const open = await confirmPage(person.client)
  assert.match(open.text, /action="\/account\/confirm"/)
  assert.match(open.text, /action="\/account\/confirm\/google"/)
  assert.match(open.text, /action="\/account\/confirm\/sso"/)
  await h.sql('UPDATE orgs SET sso_required = 1 WHERE id = ?1', sp.orgId)
  const page = await confirmPage(person.client)
  assert.doesNotMatch(page.text, /action="\/account\/confirm"[ >]/)
  assert.doesNotMatch(page.text, /action="\/account\/confirm\/google"/)
  assert.match(page.text, /action="\/account\/confirm\/sso"/)
  for (const path of ['/account/confirm', '/account/confirm/google']) {
    const refused = await person.client.post(h.url('apex', path), { return: RETURN, password: PASSWORD })
    assert.equal(refused.status, 403, path)
    assert.ok((await sessionOf(person.client)).authenticated_at < Date.now() - 10 * MINUTE, path)
  }
  assert.equal(await count(h, 'SELECT COUNT(*) AS n FROM session_confirmations WHERE user_id = ?1', person.id), 0)

  // Turned on between the start and the callback: the Google confirmation's own write refuses it.
  await h.sql('UPDATE orgs SET sso_required = 0 WHERE id = ?1', sp.orgId)
  const started = await person.client.post(h.url('apex', '/account/confirm/google'), { return: RETURN })
  assert.equal(started.status, 200, started.text.slice(0, 300))
  const authorize = new URL(continueTarget(started))
  await h.sql('UPDATE orgs SET sso_required = 1 WHERE id = ?1', sp.orgId)
  const now = Math.floor(Date.now() / 1000)
  h.outbound.google = () => ({ id_token: jwt({ iss: 'https://accounts.google.com', aud: GOOGLE_CLIENT_ID, exp: now + 300, nonce: authorize.searchParams.get('nonce'), email_verified: true, sub: 'sub-required-one', email: person.email, auth_time: now - 30 }) })
  const callback = await person.client.get(h.url('auth', `/auth/google/callback?${new URLSearchParams({ state: authorize.searchParams.get('state'), code: 'c' })}`))
  assert.equal(callback.status, 409, callback.text.slice(0, 300))
  assert.ok((await sessionOf(person.client)).authenticated_at < Date.now() - 10 * MINUTE, 'Google: nothing changed')
  await h.sql('UPDATE orgs SET sso_required = 0 WHERE id = ?1', sp.orgId)

  // With two-step sign-in on, the code step checks the provider's authority at the version the confirmation started
  // under: a provider turned off and on again (a new version) after the provider step grants nothing.
  await withMfa(person.id)
  for (const cycled of [true, false]) {
    await stale(h, person.id)
    const { target } = await startSso(person.client, sp)
    const answered = await acs(person.client, sp, samlAnswer(sp, requestIdFrom(target).id, person.email))
    assert.equal(answered.status, 303, answered.text.slice(0, 300))
    assert.equal(answered.location, '/account/confirm/code')
    if (cycled) {
      await sp.owner.client.post(h.url('apex', `/orgs/${sp.orgId}/sso/providers/${sp.id}/disable`))
      await sp.owner.client.post(h.url('apex', `/orgs/${sp.orgId}/sso/providers/${sp.id}/enable`))
    }
    const coded = await person.client.post(h.url('apex', '/account/confirm/code'), { code: await mfaCode(person.id) })
    assert.equal(coded.status, cycled ? 409 : 303, coded.text.slice(0, 300))
    assert.equal((await sessionOf(person.client)).authenticated_at > Date.now() - MINUTE, !cycled, cycled ? 'a new version: nothing changed' : 'fresh')
  }
})

test('(b) a suspended or disabled organization\'s provider is listed; choosing it says so; an unknown provider is "not available"', async () => {
  const domain = 'confirm-suspended.test'
  const sp = await provider(domain)
  const person = await memberOf(domain)
  await h.sql("UPDATE orgs SET status = 'suspended' WHERE id = ?1", sp.orgId)
  assert.match((await confirmPage(person.client)).text, /action="\/account\/confirm\/sso"/)
  const chosen = await person.client.post(h.url('apex', '/account/confirm/sso'), { return: RETURN, provider: sp.id })
  assert.equal(chosen.status, 403)
  assert.equal(await count(h, 'SELECT COUNT(*) AS n FROM session_confirmations WHERE user_id = ?1', person.id), 0)
  await h.sql("UPDATE orgs SET status = 'active' WHERE id = ?1", sp.orgId)
  assert.equal((await person.client.post(h.url('apex', '/account/confirm/sso'), { return: RETURN, provider: '00000000-0000-4000-8000-000000000000' })).status, 404)
  // Another domain's provider, posted directly: not for this address.
  const other = await provider('confirm-other.test')
  assert.equal((await person.client.post(h.url('apex', '/account/confirm/sso'), { return: RETURN, provider: other.id })).status, 404)
})

test("a single sign-on row wraps its button below the names when they don't fit beside it, and the button's label wraps when the row is narrower still", async () => {
  // Beside the unwrapping button, at 390px, the names got a 33px column and broke inside words; at 320px the button
  // alone is wider than the row.
  const has = (classes, name) => classes.split(' ').includes(name)
  const sp = await provider('confirm-narrow.test')
  const person = await memberOf('confirm-narrow.test')
  const page = await confirmPage(person.client)
  const row = /<form class="([^"]*)" action="\/account\/confirm\/sso"/.exec(page.text)?.[1]
  assert.ok(row, 'the provider row')
  assert.ok(has(row, 'flex') && has(row, 'flex-wrap'), `the row wraps: ${row}`)
  const names = /<span class="([^"]*)"><span class="font-medium">Confirm saml Org<\/span>/.exec(page.text)?.[1]
  assert.ok(names, 'the names')
  assert.ok(has(names, 'min-w-0') && has(names, '[overflow-wrap:anywhere]'), `a name longer than the row still breaks: ${names}`)
  const button = /<button [^>]*class="([^"]*)" type="submit">Continue with single sign-on<span class="sr-only">/.exec(page.text)?.[1]
  assert.ok(button, 'the button')
  assert.ok(has(button, 'whitespace-normal') && has(button, 'max-w-full') && has(button, 'h-auto'), `the button's label wraps: ${button}`)
  assert.ok(!has(button, 'whitespace-nowrap') && !has(button, 'h-8'), button)
  assert.match(page.text, new RegExp(`name="provider" value="${sp.id}"`))
})

test('T-CF-13: a callback after its confirmation was replaced, expired, ended by a credential change or with its session is refused and changes nothing', async () => {
  const domain = 'confirm-gone.test'
  const sp = await provider(domain)
  for (const how of ['replaced', 'expired', 'credentials', 'session']) {
    const person = await memberOf(domain)
    const { target: first } = await startSso(person.client, sp)
    const binding = person.client.jar.get('insulin_sso').value
    if (how === 'replaced') await startSso(person.client, sp)
    // The first flow's browser answers, with its own binding cookie.
    person.client.jar.get('insulin_sso').value = binding
    if (how === 'expired') await h.sql('UPDATE session_confirmations SET expires_at = ?2 WHERE user_id = ?1', person.id, Date.now() - 1)
    if (how === 'credentials') await h.sql('UPDATE users SET credential_version = credential_version + 1 WHERE id = ?1', person.id)
    if (how === 'session') await h.sql('DELETE FROM sessions WHERE user_id = ?1', person.id)
    const users = await count(h, 'SELECT COUNT(*) AS n FROM users')
    const sessions = await count(h, 'SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1', person.id)
    const refused = await acs(person.client, sp, samlAnswer(sp, requestIdFrom(first).id, person.email))
    assert.equal(refused.status, 410, how)
    assert.equal(await count(h, 'SELECT COUNT(*) AS n FROM users'), users, how)
    assert.equal(await count(h, 'SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1', person.id), sessions, `${how}: no session made`)
    assert.equal(await count(h, 'SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1 AND authenticated_at > ?2', person.id, Date.now() - 10 * MINUTE), 0, how)
  }
})

test('(f) a confirmation\'s callback counts against Confirm it\'s you\'s limit for its person, before any write', async () => {
  const person = await googlePerson(limited)
  const started = await person.client.post(limited.url('apex', '/account/confirm/google'), { return: RETURN })
  assert.equal(started.status, 200)
  const authorize = new URL(continueTarget(started))
  // The person's allowance used up meanwhile, from other addresses (a start counts before the provider is looked at).
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const other = limited.client()
    other.jar.cookies = person.client.jar.cookies.filter((cookie) => cookie.name === 'insulin_session')
    assert.equal((await other.post(limited.url('apex', '/account/confirm/sso'), { return: RETURN, provider: '00000000-0000-4000-8000-000000000000' })).status, 404)
  }
  assert.equal((await limited.sql('SELECT COUNT(*) AS n FROM session_confirmations WHERE user_id = ?1', person.id))[0].n, 1, 'the confirmation still waits')
  const now = Math.floor(Date.now() / 1000)
  limited.outbound.google = () => ({ id_token: jwt({ iss: 'https://accounts.google.com', aud: GOOGLE_CLIENT_ID, exp: now + 300, nonce: authorize.searchParams.get('nonce'), email_verified: true, sub: person.sub, email: person.email, auth_time: now }) })
  const callback = await person.client.get(limited.url('auth', `/auth/google/callback?${new URLSearchParams({ state: authorize.searchParams.get('state'), code: 'c' })}`))
  assert.equal(callback.status, 429, callback.text.slice(0, 200))
  assert.ok((await sessionOf(person.client, limited)).authenticated_at < Date.now() - 10 * MINUTE, 'nothing changed')
})
