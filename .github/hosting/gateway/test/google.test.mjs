// Google sign-in: authorization code + PKCE (S256) + state + nonce, with the token endpoint answered by the outbound
// fetch hook.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, PASSWORD, startGateway, uniqueEmail } from './helpers/harness.mjs'
import { hashPassword } from '../src/crypto.ts'
import { emailKey } from '../src/owner-domain.ts'
import { linkGoogle, resolveAddress } from '../src/db/users.ts'
import { accountByScim, joinOrgByScim, linkScimUser } from '../src/db/sso.ts'

let h
let production
let noGoogle
before(async () => {
  ;[h, production, noGoogle] = await Promise.all([
    startGateway(),
    startGateway({ mode: 'production' }),
    startGateway({ vars: { GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: undefined } }),
  ])
})
after(async () => { await Promise.all([h?.close(), production?.close(), noGoogle?.close()]) })

const b64url = (value) => Buffer.from(value).toString('base64url')
const idToken = (claims) => `${b64url(JSON.stringify({ alg: 'RS256', kid: 'test' }))}.${b64url(JSON.stringify(claims))}.c2lnbmF0dXJl`
const sessionCookie = (response) => response.cookies.find((cookie) => cookie.startsWith('insulin_session='))

/** Runs start → (Google) → callback, with the ID token's claims built from the request's nonce. */
async function googleFlow(harness, client, claims = {}, { returnTo, tamper } = {}) {
  const start = await client.get(harness.url('auth', `/auth/google/start${returnTo ? `?return_to=${encodeURIComponent(returnTo)}` : ''}`))
  assert.equal(start.status, 302)
  const authorize = new URL(start.location)
  const nonce = authorize.searchParams.get('nonce')
  harness.outbound.google = () => ({
    access_token: 'test-access-token',
    token_type: 'Bearer',
    id_token: idToken({
      iss: 'https://accounts.google.com', aud: GOOGLE_CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 300, iat: Math.floor(Date.now() / 1000),
      nonce, email_verified: true, sub: 'sub-default', email: uniqueEmail('google'), name: 'Grace Google', ...claims,
    }),
  })
  const params = new URLSearchParams({ state: authorize.searchParams.get('state'), code: 'test-authorization-code', scope: 'openid email profile' })
  tamper?.(params)
  const callback = await client.get(harness.url('auth', `/auth/google/callback?${params}`))
  return { start, authorize, callback }
}

test('start sets a short-lived flow cookie and sends the browser to Google with PKCE, state and nonce', async () => {
  const client = h.client()
  const start = await client.get(h.url('auth', `/auth/google/start?return_to=${encodeURIComponent(h.url('captable', '/x'))}`))
  assert.equal(start.status, 302)
  const url = new URL(start.location)
  assert.equal(`${url.origin}${url.pathname}`, 'https://accounts.google.com/o/oauth2/v2/auth')
  assert.equal(url.searchParams.get('client_id'), GOOGLE_CLIENT_ID)
  assert.equal(url.searchParams.get('redirect_uri'), 'http://insulinapps.localhost/auth/google/callback')
  assert.equal(url.searchParams.get('response_type'), 'code')
  assert.equal(url.searchParams.get('scope'), 'openid email profile')
  assert.equal(url.searchParams.get('prompt'), 'select_account')
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
  const cookie = start.cookies.find((line) => line.startsWith('insulin_oauth='))
  assert.match(cookie, /; Path=\/; Max-Age=600; HttpOnly; SameSite=Lax$/, 'SITE_ENV=test on http://*.localhost: no Secure, no __Host-')
  const [state, verifier, nonce] = cookie.split(';')[0].split('=')[1].split('.')
  assert.equal(url.searchParams.get('state'), state)
  assert.equal(url.searchParams.get('nonce'), nonce)
  assert.equal(url.searchParams.get('code_challenge'), createHash('sha256').update(verifier).digest('base64url'))
})

test('in production the flow cookie is __Host- and Secure, and the redirect URI is the registered https one', async () => {
  const start = await production.client().get(production.url('auth', '/auth/google/start'))
  const cookie = start.cookies.find((line) => line.startsWith('__Host-insulin_oauth='))
  assert.match(cookie, /^__Host-insulin_oauth=[^;]+; Path=\/; Max-Age=600; Secure; HttpOnly; SameSite=Lax$/)
  assert.doesNotMatch(cookie, /Domain=/)
  assert.equal(new URL(start.location).searchParams.get('redirect_uri'), 'https://example.test/auth/google/callback')
})

test('a first Google sign-in creates a confirmed account, signs in and returns where it started', async () => {
  const client = h.client()
  const email = uniqueEmail('first-google')
  const { callback, start } = await googleFlow(h, client, { sub: 'sub-first', email: email.toUpperCase(), name: 'Grace ‮Google' }, { returnTo: h.url('captable', '/companies') })
  assert.equal(callback.status, 302)
  assert.equal(callback.location, h.url('captable', '/companies'))
  assert.ok(sessionCookie(callback))
  assert.ok(callback.cookies.some((line) => /^insulin_oauth=; .*Max-Age=0/.test(line)), 'the flow cookie is cleared')
  const [user] = await h.sql('SELECT * FROM users WHERE email = ?1', email)
  assert.equal(user.google_sub, 'sub-first')
  assert.equal(user.password_hash, null)
  assert.ok(user.email_verified_at > 0)
  assert.equal(user.name, 'Grace Google')
  const exchange = h.outbound.to('https://oauth2.googleapis.com/token').at(-1)
  assert.equal(exchange.method, 'POST')
  assert.equal(exchange.params.get('code'), 'test-authorization-code')
  assert.equal(exchange.params.get('client_id'), GOOGLE_CLIENT_ID)
  assert.equal(exchange.params.get('client_secret'), GOOGLE_CLIENT_SECRET)
  assert.equal(exchange.params.get('redirect_uri'), 'http://insulinapps.localhost/auth/google/callback')
  assert.equal(exchange.params.get('grant_type'), 'authorization_code')
  const verifier = start.cookies.find((line) => line.startsWith('insulin_oauth=')).split(';')[0].split('=')[1].split('.')[1]
  assert.equal(exchange.params.get('code_verifier'), verifier)
  assert.equal((await client.get(h.url('auth', '/'))).status, 200)
})

test('a callback whose state does not match the cookie is refused before talking to Google', async () => {
  const client = h.client()
  const calls = h.outbound.to('https://oauth2.googleapis.com/token').length
  const { callback } = await googleFlow(h, client, { sub: 'sub-state' }, { tamper: (params) => params.set('state', 'x'.repeat(43)) })
  assert.equal(callback.status, 400)
  assert.equal(sessionCookie(callback), undefined)
  assert.equal(callback.cookies.length, 0, 'a mismatched state does not even clear the flow')
  assert.equal(h.outbound.to('https://oauth2.googleapis.com/token').length, calls)
  const noCookie = await h.client().get(h.url('auth', `/auth/google/callback?state=${'s'.repeat(43)}&code=c`))
  assert.equal(noCookie.status, 400)
})

test('a flow cookie works once: replaying the callback fails', async () => {
  const client = h.client()
  const { callback, authorize } = await googleFlow(h, client, { sub: 'sub-replay' })
  assert.equal(callback.status, 302)
  const replay = await client.get(h.url('auth', `/auth/google/callback?state=${authorize.searchParams.get('state')}&code=again`))
  assert.equal(replay.status, 400)
})

test('cancelling at Google, with this flow\'s state, shows a message, clears the flow and signs nobody in', async () => {
  const client = h.client()
  const start = await client.get(h.url('auth', '/auth/google/start'))
  const state = new URL(start.location).searchParams.get('state')
  const cancelled = await client.get(h.url('auth', `/auth/google/callback?error=access_denied&state=${state}`))
  assert.equal(cancelled.status, 400)
  assert.match(cancelled.text, /cancelled/)
  assert.equal(sessionCookie(cancelled), undefined)
  assert.ok(cancelled.cookies.some((line) => /^insulin_oauth=; .*Max-Age=0/.test(line)), 'the flow is over')
})

test('an error callback without this flow\'s state changes nothing: the pending flow still completes', async () => {
  const client = h.client()
  const start = await client.get(h.url('auth', '/auth/google/start'))
  const authorize = new URL(start.location)
  for (const query of ['error=access_denied', `error=access_denied&state=${'x'.repeat(43)}`]) {
    const forged = await client.get(h.url('auth', `/auth/google/callback?${query}`))
    assert.equal(forged.status, 400)
    assert.equal(forged.cookies.length, 0, 'the flow cookie is left alone')
  }
  h.outbound.google = () => ({
    id_token: idToken({ iss: 'https://accounts.google.com', aud: GOOGLE_CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 300, nonce: authorize.searchParams.get('nonce'), email_verified: true, sub: 'sub-after-forged-error', email: uniqueEmail('after-error'), name: 'After Error' }),
  })
  const callback = await client.get(h.url('auth', `/auth/google/callback?state=${authorize.searchParams.get('state')}&code=c`))
  assert.equal(callback.status, 302)
  assert.ok(sessionCookie(callback))
})

test('an ID token with email_verified false, a wrong nonce or audience, or a failed exchange signs nobody in', async () => {
  const email = uniqueEmail('rejected')
  for (const claims of [{ email_verified: false }, { nonce: 'n'.repeat(43) }, { aud: 'someone-else' }, { iss: 'https://evil.example' }, { exp: 1 }]) {
    const { callback } = await googleFlow(h, h.client(), { sub: 'sub-rejected', email, ...claims })
    assert.equal(callback.status, 400, JSON.stringify(claims))
    assert.equal(sessionCookie(callback), undefined)
  }
  assert.equal((await h.sql('SELECT COUNT(*) AS n FROM users WHERE email = ?1', email))[0].n, 0)
  const client = h.client()
  const start = await client.get(h.url('auth', '/auth/google/start'))
  h.outbound.google = () => new Response('{"error":"invalid_grant"}', { status: 400 })
  const failed = await client.get(h.url('auth', `/auth/google/callback?state=${new URL(start.location).searchParams.get('state')}&code=bad`))
  assert.equal(failed.status, 400)
  assert.equal(sessionCookie(failed), undefined)
})

test('pre-hijacking: Google sign-in confirms an unconfirmed account and throws away the password someone else chose', async () => {
  const victim = uniqueEmail('victim')
  await h.signUp(h.client(), { email: victim, password: 'attacker chosen password' })
  const attackerLink = await h.link(victim, '/verify-email')
  const { callback } = await googleFlow(h, h.client(), { sub: 'sub-victim', email: victim })
  assert.equal(callback.status, 302)
  const [user] = await h.sql('SELECT * FROM users WHERE email = ?1', victim)
  assert.equal(user.google_sub, 'sub-victim')
  assert.equal(user.password_hash, null)
  assert.ok(user.email_verified_at > 0)
  assert.equal((await h.signIn(h.client(), { email: victim, password: 'attacker chosen password' })).status, 401)
  const token = new URL(attackerLink).searchParams.get('token')
  assert.equal((await h.client().post(h.url('auth', '/verify-email'), { token })).status, 400, 'outstanding links died too')
})

test('Google links to a confirmed password account and keeps its password; later sign-ins find it by subject', async () => {
  const { email, id } = await h.user()
  const linked = await googleFlow(h, h.client(), { sub: 'sub-linked', email })
  assert.equal(linked.callback.status, 302)
  const [user] = await h.sql('SELECT google_sub, password_hash FROM users WHERE id = ?1', id)
  assert.equal(user.google_sub, 'sub-linked')
  assert.ok(user.password_hash, 'a confirmed account keeps its password')
  assert.equal((await h.signIn(h.client(), { email })).status, 303)
  const again = await googleFlow(h, h.client(), { sub: 'sub-linked', email: uniqueEmail('renamed-at-google') })
  assert.equal(again.callback.status, 302)
  assert.equal((await h.sql('SELECT COUNT(*) AS n FROM users WHERE google_sub = ?1', 'sub-linked'))[0].n, 1, 'same account, no duplicate')
})

test('an address linked to a different Google account is refused', async () => {
  const email = uniqueEmail('linked-elsewhere')
  await googleFlow(h, h.client(), { sub: 'sub-original', email })
  const other = await googleFlow(h, h.client(), { sub: 'sub-impostor', email })
  assert.equal(other.callback.status, 409)
  assert.equal(sessionCookie(other.callback), undefined)
})

test('a return_to on another host is ignored', async () => {
  const { callback } = await googleFlow(h, h.client(), { sub: 'sub-return' }, { returnTo: 'https://evil.example/' })
  assert.equal(callback.location, h.url('auth', '/'))
})

test('without GOOGLE_CLIENT_ID, Google sign-in is hidden and its endpoints are 404', async () => {
  const login = await noGoogle.client().get(noGoogle.url('auth', '/login'))
  assert.equal(login.status, 200)
  assert.doesNotMatch(login.text, /Continue with Google/)
  assert.doesNotMatch((await noGoogle.client().get(noGoogle.url('auth', '/signup'))).text, /Continue with Google/)
  assert.match((await h.client().get(h.url('auth', '/login'))).text, /Continue with Google/)
  assert.equal((await noGoogle.client().get(noGoogle.url('auth', '/auth/google/start'))).status, 404)
  assert.equal((await noGoogle.client().get(noGoogle.url('auth', '/auth/google/callback?state=x&code=y'))).status, 404)
})

// SUG-11046: an address reaches its one confirmed account in any spelling of its domain (DESIGN.md §5.1). The domains
// are written with escapes, so the source says which form each is in: `b\u00fccher` is NFC, `bu\u0308cher` NFD.
const sha256 = (text) => createHash('sha256').update(text).digest('hex')
const DAY = 24 * 60 * 60 * 1000
/** A Unicode domain's punycode form, as the WHATWG host parser writes it (the form domains are stored in). */
const ascii = (domain) => new URL(`http://${domain}`).hostname
const count = async (query, ...params) => (await h.sql(query, ...params))[0].n
const userById = async (id) => (await h.sql('SELECT * FROM users WHERE id = ?1', id))[0] ?? null
const credentials = ({ email, email_key, name, password_hash, email_verified_at, google_sub, credential_version }) =>
  ({ email, email_key, name, password_hash, email_verified_at, google_sub, credential_version })
const logLines = (event) => h.logText().split('\n').filter((line) => line.includes(`"event":"${event}"`))

/**
 * An account at `email` straight in the database with its key, a password, a credential version of 7, a session and an
 * unused confirmation link (plus a used one), and no organization.
 */
async function seedAccount(email, { confirmed, name = 'Ida Example' }) {
  const id = randomUUID()
  const now = Date.now()
  const passwordHash = await hashPassword(PASSWORD)
  const verifiedAt = confirmed ? now - DAY : null
  const sessionHash = sha256(randomBytes(32).toString('base64url'))
  const linkHash = sha256(randomBytes(32).toString('base64url'))
  const usedLinkHash = sha256(randomBytes(32).toString('base64url'))
  await h.sql(`INSERT INTO users (id, email, email_key, name, password_hash, email_verified_at, credential_version, created_at, updated_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, 7, ?7, ?7)`, id, email, emailKey(email), name, passwordHash, verifiedAt, now - DAY)
  await h.sql('INSERT INTO sessions (id_hash, user_id, active_org_id, credential_version, created_at, last_seen_at, expires_at) VALUES (?1, ?2, NULL, 7, ?3, ?3, ?4)',
    sessionHash, id, now, now + DAY)
  await h.sql("INSERT INTO email_tokens (token_hash, user_id, purpose, email, created_at, expires_at) VALUES (?1, ?2, 'verify_email', ?3, ?4, ?5)",
    linkHash, id, email, now, now + DAY)
  await h.sql("INSERT INTO email_tokens (token_hash, user_id, purpose, email, created_at, expires_at, used_at) VALUES (?1, ?2, 'verify_email', ?3, ?4, ?5, ?4)",
    usedLinkHash, id, email, now - 1000, now + DAY)
  return { id, email, passwordHash, verifiedAt, sessionHash, linkHash, usedLinkHash }
}
const sessionAlive = async (account) => count('SELECT COUNT(*) AS n FROM sessions WHERE id_hash = ?1', account.sessionHash)
const linkAlive = async (account) => count('SELECT COUNT(*) AS n FROM email_tokens WHERE token_hash = ?1 AND used_at IS NULL', account.linkHash)
const usedLinkKept = async (account) => count('SELECT COUNT(*) AS n FROM email_tokens WHERE token_hash = ?1 AND used_at IS NOT NULL', account.usedLinkHash)

test('T17: Google asserting the other spelling links the confirmed account, which keeps its password, name and version', async () => {
  for (const [tag, stored, asserted] of [
    ['unicode-stored', 'ida@b\u00fccher-t17a.test', `ida@${ascii('b\u00fccher-t17a.test')}`],
    ['punycode-stored', `ivy@${ascii('b\u00fccher-t17b.test')}`, 'ivy@b\u00fccher-t17b.test'],
  ]) {
    const account = await h.user({ email: stored, name: 'Ida Example' })
    const before = await userById(account.id)
    assert.equal(before.email_key, emailKey(asserted), tag)
    const sessions = await count('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1', account.id)
    const sub = `sub-t17-${tag}`
    const { callback } = await googleFlow(h, h.client(), { sub, email: asserted, name: 'Grace Google' })
    assert.equal(callback.status, 302, `${tag}: ${callback.text.slice(0, 300)}`)
    assert.ok(sessionCookie(callback), tag)
    assert.deepEqual(credentials(await userById(account.id)), { ...credentials(before), google_sub: sub }, `${tag}: linked, nothing else changed`)
    assert.ok(before.password_hash, `${tag}: a confirmed account keeps its password`)
    assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email = ?1', asserted), 0, `${tag}: no account in the asserted spelling`)
    assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email_key = ?1', before.email_key), 1, tag)
    assert.equal(await count('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1', account.id), sessions + 1, `${tag}: signed in to that account`)
    assert.equal(logLines('google_linked').filter((line) => line.includes(account.id)).length, 1, tag)
    // Later sign-ins find it by its subject.
    assert.equal((await googleFlow(h, h.client(), { sub, email: asserted })).callback.status, 302, tag)
    assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email_key = ?1', before.email_key), 1, tag)
  }
})

test('T17: Google asserting the other spelling of an unconfirmed account makes a new account and leaves the old one inert', async () => {
  const unicode = 'b\u00fccher-t17c.test'
  const stored = `ida@${unicode}`
  const asserted = `ida@${ascii(unicode)}`
  assert.equal((await h.signUp(h.client(), { email: stored, name: 'Ida Example' })).status, 200)
  const link = await h.link(stored, '/verify-email')
  const [old] = await h.sql('SELECT * FROM users WHERE email = ?1', stored)
  assert.equal(old.email_verified_at, null)
  assert.equal(old.email_key, asserted)

  const { callback } = await googleFlow(h, h.client(), { sub: 'sub-t17-unconfirmed', email: asserted, name: 'Ida Google' })
  assert.equal(callback.status, 302, callback.text.slice(0, 300))
  assert.ok(sessionCookie(callback))
  const [made] = await h.sql('SELECT * FROM users WHERE email = ?1', asserted)
  assert.notEqual(made.id, old.id, 'a new account')
  assert.equal(made.email_key, asserted)
  assert.equal(made.google_sub, 'sub-t17-unconfirmed')
  assert.equal(made.password_hash, null)
  assert.ok(made.email_verified_at > 0)
  assert.equal(await count('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1', made.id), 1)
  // The old account is as it was: unconfirmed, its password and link kept, linked to nothing, signed in nowhere.
  assert.deepEqual(credentials(await userById(old.id)), credentials(old))
  assert.equal(await count('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1', old.id), 0)
  assert.equal(await count('SELECT COUNT(*) AS n FROM email_tokens WHERE user_id = ?1 AND used_at IS NULL', old.id), 1)
  assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email_key = ?1', asserted), 2)

  // Inert: its confirmation link no longer confirms it, now that a confirmed account holds its key (used up, nothing else).
  const confirming = await h.client().post(h.url('auth', '/verify-email'), { token: new URL(link).searchParams.get('token') })
  assert.equal(confirming.status, 409)
  assert.match(confirming.text, /This address already has an account\. Sign in to it, or reset its password\./)
  assert.equal(sessionCookie(confirming), undefined)
  assert.deepEqual(credentials(await userById(old.id)), credentials(old))
  assert.equal(await count('SELECT COUNT(*) AS n FROM email_tokens WHERE user_id = ?1 AND used_at IS NULL', old.id), 0, 'the link is used up')
  assert.deepEqual(credentials(await userById(made.id)), credentials(made), 'the new account is untouched')
})

test('T17: for a pair, Google with an exact spelling links that member, and a third spelling is refused', async () => {
  const unicode = 'b\u00fccher-t17d.test'
  const key = `ida@${ascii(unicode)}`
  // Two confirmed accounts holding one key, as the previous release could leave them.
  const first = await seedAccount(`ida@${unicode}`, { confirmed: true, name: 'Ida Example' })
  const second = await seedAccount(key, { confirmed: true, name: 'Ida Sample' })
  const third = `ida@bu\u0308cher-t17d.test`
  assert.notEqual(third, first.email)
  assert.equal(emailKey(third), key)
  const pair = async () => (await h.sql('SELECT * FROM users WHERE email_key = ?1 ORDER BY id', key)).map(credentials)
  const seeded = await pair()
  assert.equal(seeded.length, 2)

  const refused = await googleFlow(h, h.client(), { sub: 'sub-t17-third', email: third })
  assert.equal(refused.callback.status, 409)
  assert.match(refused.callback.text, /Two accounts use this email address in different forms/)
  assert.equal(sessionCookie(refused.callback), undefined)
  const logged = logLines('google_account_pair')
  assert.equal(logged.length, 1)
  assert.ok(logged[0].includes(first.id) && logged[0].includes(second.id), 'the ids')
  assert.doesNotMatch(logged[0], /@/, 'no address')
  assert.deepEqual(await pair(), seeded, 'nothing linked or changed')
  assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE google_sub = ?1', 'sub-t17-third'), 0)
  for (const account of [first, second]) assert.equal(await count('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1', account.id), 1)

  // Positive controls: each exact spelling links its own member, and only it.
  for (const [account, sub] of [[first, 'sub-t17-first'], [second, 'sub-t17-second']]) {
    const linked = await googleFlow(h, h.client(), { sub, email: account.email })
    assert.equal(linked.callback.status, 302, linked.callback.text.slice(0, 300))
    assert.ok(sessionCookie(linked.callback))
    assert.equal((await userById(account.id)).google_sub, sub)
    assert.equal(await count('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1', account.id), 2)
  }
  const after = await pair()
  assert.deepEqual(after, seeded.map((row) => ({ ...row, google_sub: row.email === first.email ? 'sub-t17-first' : 'sub-t17-second' })))
})

test('T17: the cleanup and the link are one batch on one condition: a refused or failed link ends nothing; a link that confirms ends the sessions and unused links', async () => {
  const unicode = 'b\u00fccher-t17e.test'
  const key = `ida@${ascii(unicode)}`
  const unconfirmed = await seedAccount(`ida@${unicode}`, { confirmed: false })
  const holder = await seedAccount(key, { confirmed: true, name: 'Ida Sample' })
  const before = credentials(await userById(unconfirmed.id))
  const untouched = async () => {
    assert.deepEqual(credentials(await userById(unconfirmed.id)), before)
    assert.equal(await sessionAlive(unconfirmed), 1, 'its session stays')
    assert.equal(await linkAlive(unconfirmed), 1, 'its unused link stays')
    assert.equal(await usedLinkKept(unconfirmed), 1)
  }

  // Refused: a confirmed account holds the key, so the confirmation is refused, and so is the cleanup before it.
  assert.equal(await linkGoogle(h.db, unconfirmed, 'sub-t17-refused', Date.now()), false)
  await untouched()
  assert.equal(await sessionAlive(holder), 1)
  assert.equal((await userById(holder.id)).google_sub, null)

  // Failed: with the holder gone, a link to a Google subject another account already has fails on UNIQUE(google_sub),
  // and the whole batch with it: the cleanup before it doesn't stay behind.
  await h.sql('DELETE FROM users WHERE id = ?1', holder.id)
  const other = await seedAccount(`ida@${ascii('b\u00fccher-t17f.test')}`, { confirmed: true, name: 'Ida Other' })
  await h.sql("UPDATE users SET google_sub = 'sub-t17-taken' WHERE id = ?1", other.id)
  await assert.rejects(linkGoogle(h.db, unconfirmed, 'sub-t17-taken', Date.now()))
  await untouched()

  // Positive control, through Google sign-in: the exact spelling's unconfirmed account, with no holder, is linked and
  // confirmed, and its password, session and unused link go in that batch (the used link stays).
  const { callback } = await googleFlow(h, h.client(), { sub: 'sub-t17-confirms', email: unconfirmed.email })
  assert.equal(callback.status, 302, callback.text.slice(0, 300))
  assert.ok(sessionCookie(callback))
  const after = await userById(unconfirmed.id)
  assert.deepEqual(credentials(after), { ...before, google_sub: 'sub-t17-confirms', password_hash: null, credential_version: 8, email_verified_at: after.email_verified_at })
  assert.ok(after.email_verified_at > 0)
  assert.equal(await sessionAlive(unconfirmed), 0, 'the old session ended')
  assert.equal(await count('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1 AND credential_version = 8', unconfirmed.id), 1, 'the new one')
  assert.equal(await linkAlive(unconfirmed), 0, 'the unused link ended')
  assert.equal(await usedLinkKept(unconfirmed), 1)
  assert.equal(logLines('google_linked_unconfirmed_account').filter((line) => line.includes(unconfirmed.id)).length, 1)
})

test("T26: Google confirms an unconfirmed account between SCIM's read and its batch: SCIM joins that holder and confirms nothing again", async () => {
  const unicode = 'b\u00fccher-t26.test'
  const domain = ascii(unicode)
  const owner = await h.user({ name: 'Olive Owner' })
  const orgId = await h.org(owner.client, 'Acme Robotics')
  await h.sql('INSERT INTO sso_domains (org_id, domain, token, created_at, verified_at) VALUES (?1, ?2, ?3, ?4, ?4)', orgId, domain, 'synthetic-token', Date.now())
  const tokenHash = sha256(`synthetic scim token ${randomUUID()}`)
  await h.sql("INSERT INTO scim_tokens (id, org_id, name, token_hash, created_at) VALUES (?1, ?2, 'Test IdP', ?3, ?4)", randomUUID(), orgId, tokenHash, Date.now())
  const roleIn = async (userId) => (await h.sql('SELECT role FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, userId))[0]?.role ?? null
  const scimLinked = (userId) => count('SELECT COUNT(*) AS n FROM scim_users WHERE org_id = ?1 AND user_id = ?2', orgId, userId)
  /** createUser after its read (src/sso/scim.ts): the account batch, then the join and the link, each under SCIM's authority. */
  async function provision(email) {
    const work = await accountByScim(h.db, { orgId, tokenHash, email, name: 'Ida Example', id: randomUUID(), now: Date.now() })
    assert.ok(work.authorized && work.ready && work.user, email)
    const joined = await joinOrgByScim(h.db, { orgId, userId: work.user.id, tokenHash, role: 'VIEWER', now: Date.now(), limit: 100 })
    const linked = await linkScimUser(h.db, { orgId, userId: work.user.id, tokenHash, externalId: null, now: Date.now() })
    return { ...work, joined, linked }
  }
  /** Google's link, and then the session its sign-in makes at the account's new version. */
  async function googleBetween(user, sub) {
    const googleAt = Date.now()
    assert.equal(await linkGoogle(h.db, user, sub, googleAt), true)
    const sessionHash = sha256(`google sign-in ${randomUUID()}`)
    const now = Date.now()
    await h.sql(`INSERT INTO sessions (id_hash, user_id, active_org_id, credential_version, created_at, last_seen_at, expires_at)
      SELECT ?1, id, NULL, credential_version, ?2, ?2, ?3 FROM users WHERE id = ?4`, sessionHash, now, now + DAY, user.id)
    return { googleAt, sessionHash }
  }

  // The same spelling: SCIM reads an unconfirmed account, then Google confirms it, then SCIM's batch runs.
  const same = await seedAccount(`ida@${domain}`, { confirmed: false })
  const read = await resolveAddress(h.db, same.email)
  assert.equal(read.user.id, same.id)
  assert.equal(read.user.email_verified_at, null)
  assert.equal(read.pair, null)
  const google = await googleBetween(read.user, 'sub-t26-same')
  // Google's cleanup ran in its own batch, before SCIM's.
  const confirmed = await userById(same.id)
  assert.deepEqual(credentials(confirmed), {
    email: same.email, email_key: same.email, name: 'Ida Example', password_hash: null, email_verified_at: google.googleAt, google_sub: 'sub-t26-same', credential_version: 8,
  })
  assert.equal(await sessionAlive(same), 0)
  assert.equal(await linkAlive(same), 0)
  const work = await provision(same.email)
  assert.equal(work.user.id, same.id, 'the confirmed holder')
  assert.deepEqual([work.created, work.confirmed, work.holders, work.joined, work.linked], [false, false, 1, true, true])
  assert.deepEqual(credentials(await userById(same.id)), credentials(confirmed), 'confirmed nothing again: no second version raise, Google\'s confirmation time kept')
  assert.equal(await count('SELECT COUNT(*) AS n FROM sessions WHERE id_hash = ?1', google.sessionHash), 1, "SCIM's cleanup didn't run: Google's session stays")
  assert.equal(await roleIn(same.id), 'VIEWER')
  assert.equal(await scimLinked(same.id), 1)
  assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email_key = ?1', same.email), 1)

  // Positive control: with no Google sign-in in between, SCIM's batch confirms that account itself, ending its session and link.
  const alone = await seedAccount(`ivy@${domain}`, { confirmed: false })
  assert.equal((await resolveAddress(h.db, alone.email)).user.id, alone.id)
  const confirming = await provision(alone.email)
  assert.equal(confirming.user.id, alone.id)
  assert.deepEqual([confirming.created, confirming.confirmed, confirming.joined, confirming.linked], [false, true, true, true])
  const aloneAfter = await userById(alone.id)
  assert.equal(aloneAfter.password_hash, null)
  assert.equal(aloneAfter.credential_version, 8)
  assert.ok(aloneAfter.email_verified_at > 0)
  assert.equal(await sessionAlive(alone), 0)
  assert.equal(await linkAlive(alone), 0)
  assert.equal(await roleIn(alone.id), 'VIEWER')

  // Another spelling: SCIM reads nothing for the punycode spelling, Google confirms the Unicode-form account, and SCIM's
  // batch then finds it as the key's one confirmed holder: joined and linked, no new account, confirmed only once.
  const other = await seedAccount(`ina@${unicode}`, { confirmed: false })
  const sent = `ina@${domain}`
  const nothing = await resolveAddress(h.db, sent)
  assert.deepEqual([nothing.user, nothing.pair], [null, null])
  const otherGoogle = await googleBetween(other, 'sub-t26-other')
  const otherConfirmed = await userById(other.id)
  assert.equal(otherConfirmed.credential_version, 8)
  assert.equal(otherConfirmed.email_verified_at, otherGoogle.googleAt)
  assert.equal(await sessionAlive(other), 0)
  assert.equal(await linkAlive(other), 0)
  const reached = await provision(sent)
  assert.equal(reached.user.id, other.id)
  assert.deepEqual([reached.created, reached.confirmed, reached.holders, reached.joined, reached.linked], [false, false, 1, true, true])
  assert.deepEqual(credentials(await userById(other.id)), credentials(otherConfirmed))
  assert.equal(await count('SELECT COUNT(*) AS n FROM sessions WHERE id_hash = ?1', otherGoogle.sessionHash), 1)
  assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email = ?1', sent), 0, 'no account in the spelling SCIM sent')
  assert.equal(await roleIn(other.id), 'VIEWER')
  assert.equal(await scimLinked(other.id), 1)

  // Positive control: with no Google sign-in in between, the Unicode-form account stays unconfirmed and inert, and SCIM
  // makes, joins and links its own account in the spelling it sent.
  const inert = await seedAccount(`iris@${unicode}`, { confirmed: false })
  const inertBefore = credentials(await userById(inert.id))
  const made = await provision(`iris@${domain}`)
  assert.notEqual(made.user.id, inert.id)
  assert.equal(made.user.email, `iris@${domain}`)
  assert.deepEqual([made.created, made.confirmed, made.joined, made.linked], [true, false, true, true])
  assert.deepEqual(credentials(await userById(inert.id)), inertBefore)
  assert.equal(await sessionAlive(inert), 1)
  assert.equal(await linkAlive(inert), 1)
  assert.equal(await roleIn(inert.id), null)
  assert.equal(await scimLinked(inert.id), 0)
  assert.equal(await roleIn(made.user.id), 'VIEWER')
})
