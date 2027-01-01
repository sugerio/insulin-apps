// When a session is fresh (DESIGN.md §5.1): sessions.authenticated_at records when its holder last proved a credential
// a stolen cookie doesn't give. A password, a link from the mailbox and the two-step code set it; Google and single
// sign-on alone leave it empty; turning two-step sign-in on or off, a password change, using the session and switching
// organization keep it; it never leaves the gateway. An account without a password needs a fresh session to turn
// two-step sign-in on (Q1 = B) and to set a first password (Q2 = A). All data is synthetic.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { GOOGLE_CLIENT_ID, PASSWORD, SECRET_KEY, TOKENS, startGateway, uniqueEmail } from './helpers/harness.mjs'
import { encode, makeIdentityProviderKey, requestIdFrom, samlResponse, signResponse } from './helpers/saml-idp.mjs'
import { hashPassword, seal } from '../src/crypto.ts'
import { base32Decode, hotp, timeStep } from '../src/auth/totp.ts'
import { changePassword } from '../src/db/users.ts'

let h
before(async () => { h = await startGateway() })
after(async () => { await h?.close() })

const MINUTE = 60 * 1000
const sha256 = (text) => createHash('sha256').update(text).digest('hex')
const b64url = (value) => Buffer.from(value).toString('base64url')
const idToken = (claims) => `${b64url(JSON.stringify({ alg: 'RS256', kid: 'test' }))}.${b64url(JSON.stringify(claims))}.c2lnbmF0dXJl`
const IDP_KEY = makeIdentityProviderKey('Fresh IdP')
const IDP_ORIGIN = 'https://idp.example.test'

/** The browser's session row, or null. */
async function sessionOf(client) {
  const cookie = client.jar.get('insulin_session')
  if (!cookie?.value) return null
  return (await h.sql('SELECT id_hash, created_at, authenticated_at, credential_version FROM sessions WHERE id_hash = ?1', sha256(cookie.value)))[0] ?? null
}

/** Asserts the browser's session was proved between `from` and now. */
async function assertFresh(client, from, why) {
  const session = await sessionOf(client)
  assert.ok(session, `${why}: a session`)
  assert.ok(session.authenticated_at >= from && session.authenticated_at <= Date.now(), `${why}: authenticated_at ${session.authenticated_at}`)
}

const setAuthenticatedAt = (userId, value) => h.sql('UPDATE sessions SET authenticated_at = ?2 WHERE user_id = ?1', userId, value)

/** Start → (Google) → callback for Google account `sub` with `email`. */
async function googleSignIn(client, sub, email) {
  const start = await client.get(h.url('auth', '/auth/google/start'))
  const authorize = new URL(start.location)
  h.outbound.google = () => ({
    access_token: 'test-access-token', token_type: 'Bearer',
    id_token: idToken({
      iss: 'https://accounts.google.com', aud: GOOGLE_CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 300, iat: Math.floor(Date.now() / 1000),
      nonce: authorize.searchParams.get('nonce'), email_verified: true, sub, email, name: 'Grace Google',
    }),
  })
  return client.get(h.url('auth', `/auth/google/callback?${new URLSearchParams({ state: authorize.searchParams.get('state'), code: 'test-code' })}`))
}

const MFA_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'
async function withMfa(userId) {
  const sealed = await seal(Buffer.from(SECRET_KEY, 'base64'), 'totp', MFA_SECRET)
  await h.sql('UPDATE users SET totp_secret = ?2, totp_enabled_at = ?3 WHERE id = ?1', userId, sealed, Date.now())
}
const mfaCode = () => hotp(base32Decode(MFA_SECRET), timeStep(Date.now()))

/** An owner's verified domain with an enabled SAML provider, added through the pages. */
async function samlProvider(domain) {
  const owner = await h.user({ name: 'Olive Owner' })
  const orgId = await h.org(owner.client, 'Fresh SSO Org')
  await h.sql('INSERT INTO sso_domains (org_id, domain, token, created_at, verified_at) VALUES (?1, ?2, ?3, ?4, ?4)', orgId, domain, 'synthetic-token', Date.now())
  const page = await owner.client.get(h.url('apex', `/settings/sso/providers/new?org=${orgId}&protocol=saml`))
  const id = /name="id" value="([0-9a-f-]{36})"/.exec(page.text)[1]
  const added = await owner.client.post(h.url('apex', `/orgs/${orgId}/sso/providers`), {
    id, protocol: 'saml', name: 'Employees', domain, enabled: 'on',
    saml_entity_id: 'https://idp.example.test/saml', saml_sso_url: `${IDP_ORIGIN}/sso`, saml_certificate: IDP_KEY.certificate,
  })
  assert.equal(added.status, 303, added.text.slice(0, 300))
  return { id, acs: h.url('apex', `/sso/saml/${id}/acs`), entityId: h.url('apex', `/sso/saml/${id}`) }
}

async function samlSignIn(client, sp, email) {
  const page = await client.post(h.url('apex', '/sso/start'), { email, provider: sp.id })
  assert.equal(page.status, 200, page.text.slice(0, 300))
  const target = /<meta http-equiv="refresh" content="0; url=([^"]+)"/.exec(page.text)[1].replaceAll('&amp;', '&')
  const xml = signResponse(samlResponse({ acs: sp.acs, entityId: sp.entityId, requestId: requestIdFrom(target).id, email }), IDP_KEY)
  return client.post(sp.acs, { SAMLResponse: encode(xml) }, { origin: IDP_ORIGIN })
}

async function codeStep(client) {
  const answered = await client.post(h.url('auth', '/login/mfa'), { code: await mfaCode() })
  assert.equal(answered.status, 303, answered.text.slice(0, 300))
}

test('T-AT-1..3: a password typed, a reset link and a confirmation link make the session fresh', async () => {
  const from = Date.now()
  const person = await h.user()
  await assertFresh(person.client, from, 'the confirmation link')

  const signedIn = h.client()
  const before = Date.now()
  assert.equal((await h.signIn(signedIn, { email: person.email })).status, 303)
  await assertFresh(signedIn, before, 'a password')

  await h.client().post(h.url('auth', '/forgot-password'), { email: person.email, 'cf-turnstile-response': TOKENS.forgot })
  const link = await h.link(person.email, '/reset-password')
  const reset = h.client()
  const resetAt = Date.now()
  assert.equal((await reset.post(h.url('auth', '/reset-password'), { token: new URL(link).searchParams.get('token'), password: 'a brand new password' })).status, 303)
  await assertFresh(reset, resetAt, 'a reset link')
})

test('T-AT-4, T-AT-5: Google and single sign-on alone leave the session not fresh; the two-step code after any first factor makes it fresh', async () => {
  // Google, without and then with two-step sign-in.
  const googleEmail = uniqueEmail('google-fresh')
  const google = h.client()
  assert.equal((await googleSignIn(google, 'sub-fresh-1', googleEmail)).status, 302)
  const googleSession = await sessionOf(google)
  assert.equal(googleSession.authenticated_at, null, 'a Google sign-in alone')
  const [{ id: googleUser }] = await h.sql('SELECT id FROM users WHERE email = ?1', googleEmail)
  await withMfa(googleUser)
  const googleCode = h.client()
  assert.equal((await googleSignIn(googleCode, 'sub-fresh-1', googleEmail)).status, 302)
  assert.equal(await sessionOf(googleCode), null, 'no session before the code')
  const googleCodeAt = Date.now()
  await codeStep(googleCode)
  await assertFresh(googleCode, googleCodeAt, 'Google, then the code')

  // Single sign-on, without and then with two-step sign-in.
  const sp = await samlProvider('fresh-sso.test')
  const ssoEmail = 'sam.fresh@fresh-sso.test'
  const sso = h.client()
  assert.equal((await samlSignIn(sso, sp, ssoEmail)).status, 303)
  assert.equal((await sessionOf(sso)).authenticated_at, null, 'a single sign-on alone')
  const [{ id: ssoUser }] = await h.sql('SELECT id FROM users WHERE email = ?1', ssoEmail)
  await withMfa(ssoUser)
  const ssoCode = h.client()
  assert.equal((await samlSignIn(ssoCode, sp, ssoEmail)).status, 303)
  const ssoCodeAt = Date.now()
  await codeStep(ssoCode)
  await assertFresh(ssoCode, ssoCodeAt, 'single sign-on, then the code')

  // A password, then the code.
  const person = await h.user()
  await withMfa(person.id)
  const passwordCode = h.client()
  assert.equal((await h.signIn(passwordCode, { email: person.email })).status, 303)
  const passwordCodeAt = Date.now()
  await codeStep(passwordCode)
  await assertFresh(passwordCode, passwordCodeAt, 'a password, then the code')
})

const RECOVERY = /<li>([a-z2-7]{4}-[a-z2-7]{4}-[a-z2-7]{4}-[a-z2-7]{4})<\/li>/g

/** Turns two-step sign-in on through Account → Security (the password proves the owner); returns the key and codes. */
async function enable(person, fields = { password: PASSWORD }) {
  assert.equal((await person.client.post(h.url('auth', '/account/security/setup'), fields)).status, 303)
  const page = await person.client.get(h.url('auth', '/account/security'))
  const secret = /<code[^>]*>([A-Z2-7 ]+)<\/code>/.exec(page.text)[1].replaceAll(' ', '')
  const enabled = await person.client.post(h.url('auth', '/account/security/enable'), { code: await hotp(base32Decode(secret), timeStep(Date.now()) - 1), ...fields })
  assert.equal(enabled.status, 200, enabled.text.slice(0, 300))
  return { secret, codes: [...enabled.text.matchAll(RECOVERY)].map((match) => match[1]) }
}

test('T-AT-6, T-AT-7: turning two-step sign-in on, and off with an app code or a recovery code, keeps the session as fresh as it was', async () => {
  for (const [label, value] of [['stale', Date.now() - 20 * MINUTE], ['fresh', Date.now() - MINUTE], ['never', null]]) {
    const person = await h.user({ name: `Kept ${label}` })
    await setAuthenticatedAt(person.id, value)
    const before = await sessionOf(person.client)
    const { secret, codes } = await enable(person)
    const on = await sessionOf(person.client)
    assert.notEqual(on.id_hash, before.id_hash, `${label}: a new session after turning it on`)
    assert.equal(on.authenticated_at, value, `${label}: kept by turning it on`)

    // Off with a recovery code, on again, off with an app code: each keeps it.
    assert.equal((await person.client.post(h.url('auth', '/account/security/disable'), { code: codes[0] })).status, 303)
    assert.equal((await sessionOf(person.client)).authenticated_at, value, `${label}: kept by a recovery code`)
    const again = await enable(person)
    await h.sql('UPDATE users SET totp_last_step = ?2 WHERE id = ?1', person.id, timeStep(Date.now()) - 2)
    assert.notEqual(again.secret, secret)
    assert.equal((await person.client.post(h.url('auth', '/account/security/disable'), { code: await hotp(base32Decode(again.secret), timeStep(Date.now())) })).status, 303)
    assert.equal((await sessionOf(person.client)).authenticated_at, value, `${label}: kept by an app code`)
  }
})

test('T-AT-8: a password change keeps it; using the session an hour later and switching organization never touch it', async () => {
  const person = await h.user()
  const value = Date.now() - 3 * MINUTE
  await setAuthenticatedAt(person.id, value)
  const changed = await person.client.post(h.url('auth', '/account/password'), { current_password: PASSWORD, password: 'another synthetic password' })
  assert.equal(changed.status, 303, changed.text.slice(0, 300))
  assert.equal((await sessionOf(person.client)).authenticated_at, value, 'a password change isn\'t a sign-in')

  const first = await h.org(person.client, 'First Org')
  const second = await h.org(person.client, 'Second Org')
  await h.sql('UPDATE sessions SET last_seen_at = ?2 WHERE user_id = ?1', person.id, Date.now() - 61 * MINUTE)
  assert.equal((await person.client.get(h.url('auth', '/account'))).status, 200)
  const touched = await sessionOf(person.client)
  assert.ok(touched.authenticated_at === value, 'the sliding expiry leaves it')
  for (const orgId of [first, second]) {
    const switched = await person.client.post(h.url('captable', '/__insulin/switch-org'), { org_id: orgId })
    assert.equal(switched.status, 303)
  }
  assert.equal((await sessionOf(person.client)).authenticated_at, value, 'switching organization leaves it')
})

test('T-AT-9: authenticated_at never leaves the gateway: no log line, /__insulin/me, page or app request carries it', async () => {
  const person = await h.user()
  await h.org(person.client, 'Quiet Org')
  const value = Date.now() - 123_457
  await setAuthenticatedAt(person.id, value)
  const seen = []
  for (const [site, path] of [['apex', '/account'], ['apex', '/account/security'], ['apex', '/account/agents'], ['apex', '/'], ['captable', '/__insulin/me'], ['captable', '/api/echo'], ['captable', '/']]) {
    const response = await person.client.get(h.url(site, path))
    assert.ok([200, 302].includes(response.status), `${path}: ${response.status}`)
    seen.push(response.text, JSON.stringify(Object.fromEntries(response.headers)))
  }
  for (const text of [...seen, h.logText()]) {
    assert.ok(!text.includes(String(value)), 'the value')
    assert.ok(!/authenticated.?at/i.test(text), 'the name')
  }
})

test('T-AT-10: an account without a password, signed in with Google a minute ago, turns two-step sign-in on only once its session is fresh', async () => {
  const email = uniqueEmail('google-mfa')
  const client = h.client()
  assert.equal((await googleSignIn(client, 'sub-fresh-10', email)).status, 302)
  const [{ id }] = await h.sql('SELECT id FROM users WHERE email = ?1', email)
  const person = { id, email, client }
  assert.equal((await sessionOf(client)).authenticated_at, null)
  const refused = await client.post(h.url('auth', '/account/security/setup'), {})
  assert.equal(refused.status, 403, 'a session made a minute ago by Google alone sets nothing up')
  assert.match(refused.text, /confirm it(?:'|&#x27;)s you first/)
  assert.equal((await h.sql('SELECT totp_pending FROM users WHERE id = ?1', id))[0].totp_pending, null)

  // Fresh (as Confirm it's you leaves it): it starts; if it stops being fresh before the code, it doesn't finish.
  await setAuthenticatedAt(id, Date.now())
  assert.equal((await client.post(h.url('auth', '/account/security/setup'), {})).status, 303)
  const page = await client.get(h.url('auth', '/account/security'))
  const secret = /<code[^>]*>([A-Z2-7 ]+)<\/code>/.exec(page.text)[1].replaceAll(' ', '')
  await setAuthenticatedAt(id, Date.now() - 11 * MINUTE)
  const late = await client.post(h.url('auth', '/account/security/enable'), { code: await hotp(base32Decode(secret), timeStep(Date.now()) - 1) })
  assert.equal(late.status, 403)
  assert.equal((await h.sql('SELECT totp_secret FROM users WHERE id = ?1', id))[0].totp_secret, null)
  await setAuthenticatedAt(id, Date.now())
  const enabled = await client.post(h.url('auth', '/account/security/enable'), { code: await hotp(base32Decode(secret), timeStep(Date.now())) })
  assert.equal(enabled.status, 200, enabled.text.slice(0, 300))
  assert.ok((await h.sql('SELECT totp_secret FROM users WHERE id = ?1', person.id))[0].totp_secret)
})

test('T-PW-1, T-PW-2: a first password needs a fresh session, else Confirm it\'s you first; changing an existing one needs it as today', async () => {
  const email = uniqueEmail('google-password')
  const client = h.client()
  assert.equal((await googleSignIn(client, 'sub-fresh-pw', email)).status, 302)
  const [{ id }] = await h.sql('SELECT id FROM users WHERE email = ?1', email)
  const account = await client.get(h.url('auth', '/account'))
  assert.match(account.text, /you confirm it(?:'|&#x27;)s you first/)
  const refused = await client.post(h.url('auth', '/account/password'), { password: 'a first synthetic password' })
  assert.equal(refused.status, 303)
  assert.equal(refused.location, '/account/confirm?return=%2Faccount')
  assert.equal((await h.sql('SELECT password_hash FROM users WHERE id = ?1', id))[0].password_hash, null, 'nothing set')
  await setAuthenticatedAt(id, Date.now() - 11 * MINUTE)
  assert.equal((await client.post(h.url('auth', '/account/password'), { password: 'a first synthetic password' })).location, '/account/confirm?return=%2Faccount')

  await setAuthenticatedAt(id, Date.now() - MINUTE)
  const set = await client.post(h.url('auth', '/account/password'), { password: 'a first synthetic password' })
  assert.equal(set.status, 303)
  assert.equal(set.location, '/account?notice=password')
  assert.ok((await h.sql('SELECT password_hash FROM users WHERE id = ?1', id))[0].password_hash)

  // With a password, a change needs the current one, fresh or not.
  await setAuthenticatedAt(id, null)
  assert.equal((await client.post(h.url('auth', '/account/password'), { current_password: 'wrong', password: 'a second synthetic password' })).status, 400)
  const changed = await client.post(h.url('auth', '/account/password'), { current_password: 'a first synthetic password', password: 'a second synthetic password' })
  assert.equal(changed.location, '/account?notice=password')
})

test('T-PW-3: the session stopping being fresh, ending or changing version between the check and a first password\'s write sets nothing', async () => {
  const person = await h.user()
  await h.sql('UPDATE users SET password_hash = NULL WHERE id = ?1', person.id)
  const session = await sessionOf(person.client)
  const write = (version) => changePassword(h.db, { userId: person.id, passwordHash: 'v1$synthetic', verifiedVersion: version, sessionHash: session.id_hash, now: Date.now() })
  await setAuthenticatedAt(person.id, Date.now() - 11 * MINUTE)
  assert.equal(await write(session.credential_version), false, 'no longer fresh')
  await setAuthenticatedAt(person.id, Date.now() + MINUTE)
  assert.equal(await write(session.credential_version), false, 'a value in the future isn\'t fresh')
  await setAuthenticatedAt(person.id, Date.now())
  await h.sql('UPDATE sessions SET expires_at = ?2 WHERE id_hash = ?1', session.id_hash, Date.now() - 1)
  assert.equal(await write(session.credential_version), false, 'the session ended')
  await h.sql('UPDATE sessions SET expires_at = ?2 WHERE id_hash = ?1', session.id_hash, Date.now() + 60 * MINUTE)
  await h.sql('UPDATE users SET credential_version = credential_version + 1 WHERE id = ?1', person.id)
  assert.equal(await write(session.credential_version), false, 'the credentials changed')
  assert.equal((await h.sql('SELECT password_hash FROM users WHERE id = ?1', person.id))[0].password_hash, null, 'nothing was set')
  // An existing password changes without the condition (the request checked the current one).
  await h.sql("UPDATE users SET password_hash = ?2 WHERE id = ?1", person.id, await hashPassword(PASSWORD))
  await setAuthenticatedAt(person.id, null)
  const [{ credential_version: version }] = await h.sql('SELECT credential_version FROM users WHERE id = ?1', person.id)
  await h.sql('UPDATE sessions SET credential_version = ?2 WHERE id_hash = ?1', session.id_hash, version)
  assert.equal(await write(version), true)
})

test('T-AT-10: the two-step setup\'s writes need the session itself still live and at the account\'s version, not only its proof recent (second opinion)', async () => {
  const { setPendingSecret, enableMfa } = await import('../src/db/mfa.ts')
  const person = await h.user()
  await h.sql('UPDATE users SET password_hash = NULL WHERE id = ?1', person.id)
  const session = await sessionOf(person.client)
  await setAuthenticatedAt(person.id, Date.now() - MINUTE)
  const setup = (version) => setPendingSecret(h.db, { userId: person.id, sealed: 'v1.synthetic-sealed', verifiedVersion: version, sessionHash: session.id_hash, now: Date.now() })
  await h.sql('UPDATE sessions SET expires_at = ?2 WHERE id_hash = ?1', session.id_hash, Date.now() - 1)
  assert.equal(await setup(session.credential_version), false, 'an expired session, however fresh its proof')
  await h.sql('UPDATE sessions SET expires_at = ?2 WHERE id_hash = ?1', session.id_hash, Date.now() + 60 * MINUTE)
  await h.sql('UPDATE sessions SET credential_version = credential_version - 1 WHERE id_hash = ?1', session.id_hash)
  assert.equal(await setup(session.credential_version), false, 'a session of an older credential version')
  await h.sql('UPDATE sessions SET credential_version = credential_version + 1 WHERE id_hash = ?1', session.id_hash)
  assert.equal(await setup(session.credential_version), true)
  await h.sql('UPDATE sessions SET expires_at = ?2 WHERE id_hash = ?1', session.id_hash, Date.now() - 1)
  const enabled = await enableMfa(h.db, {
    userId: person.id, pending: 'v1.synthetic-sealed', secret: 'v1.synthetic-secret', verifiedVersion: session.credential_version, sessionHash: session.id_hash,
    step: timeStep(Date.now()), codeHashes: [], now: Date.now(),
  })
  assert.equal(enabled, null, 'nor turns it on')
})
