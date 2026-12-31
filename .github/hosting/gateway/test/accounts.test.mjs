// E-mail and password accounts (SITE_ENV=test: the capture transport stores mail in D1).
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { PASSWORD, TOKENS, UUID, startGateway, uniqueEmail } from './helpers/harness.mjs'
import { hashPassword } from '../src/crypto.ts'
import { accountBySso } from '../src/db/sso.ts'
import { fillEmailKeys, resetPassword } from '../src/db/users.ts'
import { emailKey } from '../src/owner-domain.ts'

let h
before(async () => { h = await startGateway() })
after(async () => { await h?.close() })

const sha256 = (text) => createHash('sha256').update(text).digest('hex')
const h1 = (page) => page.text.match(/<h1>([\s\S]*?)<\/h1>/)?.[1]
/** The "already has an account" page's way on: a link to sign in and one to reset the password. */
const signInAndResetLinks = (page) => /<a [^>]*href="\/login"[^>]*>Sign in<\/a>/.test(page.text) && /<a [^>]*href="\/forgot-password"[^>]*>Reset its password<\/a>/.test(page.text)
/** The message's link style colours every link in it, so a primary (dark) button there would have dark text. */
const primaryButtonIn = (page) => /<a [^>]*class="[^"]*\bbg-primary\b[^"]*"[^>]*href="\/(?:login|forgot-password)"/.test(page.text)
const sessionCookie = (response) => response.cookies.find((cookie) => cookie.startsWith('insulin_session='))

async function userRow(email) {
  const [row] = await h.sql('SELECT * FROM users WHERE email = ?1', email)
  return row
}

test('sign-up creates an unconfirmed account, emails a confirmation link, and never signs in', async () => {
  const client = h.client()
  const email = uniqueEmail('new')
  const page = await h.signUp(client, { name: 'Ada Example', email: email.toUpperCase() })
  assert.equal(page.status, 200)
  assert.equal(h1(page), 'Check your inbox')
  assert.equal(sessionCookie(page), undefined, 'no session')
  const user = await userRow(email)
  assert.equal(user.name, 'Ada Example')
  assert.equal(user.email_verified_at, null)
  assert.match(user.password_hash, /^pbkdf2_sha256\$100000\$/)
  const [mail] = await h.waitForMail(email)
  assert.match(mail.subject, /Confirm your email/)
  const link = await h.link(email, '/verify-email')
  const token = new URL(link).searchParams.get('token')
  assert.match(token, /^[A-Za-z0-9_-]{43}$/)
  const [stored] = await h.sql('SELECT token_hash, purpose, expires_at - created_at AS ttl FROM email_tokens WHERE user_id = ?1', user.id)
  assert.equal(stored.token_hash, sha256(token), 'only the SHA-256 is stored')
  assert.equal(stored.purpose, 'verify_email')
  assert.equal(stored.ttl, 24 * 60 * 60 * 1000)
  assert.match(mail.html, /Confirm my email/)
})

test('sign-up with an existing address answers the same, emails the owner, and changes nothing', async () => {
  const email = uniqueEmail('taken')
  const first = await h.signUp(h.client(), { email })
  const before = await userRow(email)
  const second = await h.signUp(h.client(), { email, password: 'a different password' })
  assert.equal(second.status, first.status)
  assert.equal(h1(second), h1(first))
  assert.equal(second.text.replaceAll(email, ''), first.text.replaceAll(email, ''), 'identical page')
  assert.equal(sessionCookie(second), undefined)
  const after = await userRow(email)
  assert.equal(after.password_hash, before.password_hash, 'password unchanged')
  const mails = await h.waitForMail(email, 2)
  assert.match(mails[1].subject, /Someone tried to sign up/)
  assert.match(mails[1].text, /\/login/)
  assert.match(mails[1].text, /\/forgot-password/)
  assert.doesNotMatch(mails[1].text, /verify-email/, 'no confirmation link for an account someone else may have created')
})

test('sign-up checks its fields before anything else happens', async () => {
  const email = uniqueEmail('invalid')
  const page = await h.client().post(h.url('auth', '/signup'), { name: ' ', email, password: 'short', 'cf-turnstile-response': TOKENS.signup })
  assert.equal(page.status, 400)
  assert.match(page.text, /role="alert"/)
  assert.match(page.text, /Enter your name/)
  assert.match(page.text, /at least 10 characters/)
  assert.match(page.text, /id="field-password"[^>]*aria-invalid="true"/)
  assert.equal(await userRow(email), undefined)
  const bad = await h.client().post(h.url('auth', '/signup'), { name: 'X', email: 'not-an-email', password: PASSWORD, 'cf-turnstile-response': TOKENS.signup })
  assert.equal(bad.status, 400)
  assert.match(bad.text, /Enter a valid email address/)
})

test('sign-up needs a valid Turnstile token', async () => {
  const email = uniqueEmail('bot')
  const before = h.outbound.to('https://challenges.cloudflare.com').length
  const rejected = await h.signUp(h.client(), { email, turnstile: 'wrong-token' })
  assert.equal(rejected.status, 400)
  assert.match(rejected.text, /security check/)
  assert.equal(await userRow(email), undefined)
  assert.equal(h.outbound.to('https://challenges.cloudflare.com').length, before + 1)
  const missing = await h.client().post(h.url('auth', '/signup'), { name: 'X', email, password: PASSWORD })
  assert.equal(missing.status, 400)
  assert.equal(h.outbound.to('https://challenges.cloudflare.com').length, before + 1, 'no siteverify call without a token')
  const call = h.outbound.to('https://challenges.cloudflare.com').at(-1)
  assert.equal(call.params.get('secret'), 'test-turnstile-secret')
  assert.ok(call.params.get('remoteip'), 'the client IP is sent')
})

test('a confirmation link: GET never consumes it, POST confirms and signs in, a second use fails', async () => {
  const client = h.client()
  const email = uniqueEmail('confirm')
  await h.signUp(client, { email })
  const link = await h.link(email, '/verify-email')
  for (let i = 0; i < 2; i += 1) {
    const page = await client.get(link)
    assert.equal(page.status, 200)
    assert.match(page.text, /Confirm my email/)
    assert.equal(sessionCookie(page), undefined)
  }
  assert.equal((await userRow(email)).email_verified_at, null, 'GET changed nothing')
  const token = new URL(link).searchParams.get('token')
  const confirmed = await client.post(h.url('auth', '/verify-email'), { token })
  assert.equal(confirmed.status, 303)
  assert.equal(confirmed.location, h.url('auth', '/?notice=verified'))
  const cookie = sessionCookie(confirmed)
  assert.match(cookie, /^insulin_session=[A-Za-z0-9_-]{43}; Domain=insulinapps\.localhost; Path=\/; Max-Age=2592000; HttpOnly; SameSite=Lax$/)
  assert.ok((await userRow(email)).email_verified_at > 0)
  const [session] = await h.sql('SELECT id_hash FROM sessions WHERE user_id = ?1', (await userRow(email)).id)
  assert.equal(session.id_hash, sha256(client.jar.get('insulin_session').value), 'only the SHA-256 of the session is stored')

  const again = await h.client().post(h.url('auth', '/verify-email'), { token })
  assert.equal(again.status, 400)
  assert.match(again.text, /expired or was already used/)
  assert.equal((await h.client().get(link)).status, 400)
})

test('an expired confirmation link fails, and a new link replaces the old one', async () => {
  const client = h.client()
  const email = uniqueEmail('expired')
  await h.signUp(client, { email })
  const firstLink = await h.link(email, '/verify-email')
  await h.sql('UPDATE email_tokens SET expires_at = ?1 WHERE email = ?2', Date.now() - 1, email)
  assert.equal((await client.get(firstLink)).status, 400)
  await h.sql('UPDATE email_tokens SET expires_at = ?1 WHERE email = ?2', Date.now() + 60_000, email)
  await client.post(h.url('auth', '/resend-verification'), { email, 'cf-turnstile-response': TOKENS.resend })
  const secondLink = await h.link(email, '/verify-email', 2)
  assert.notEqual(secondLink, firstLink)
  const old = await client.post(h.url('auth', '/verify-email'), { token: new URL(firstLink).searchParams.get('token') })
  assert.equal(old.status, 400, 'the older link stopped working')
  const fresh = await client.post(h.url('auth', '/verify-email'), { token: new URL(secondLink).searchParams.get('token') })
  assert.equal(fresh.status, 303)
})

test('sign-in errors are generic, and an unconfirmed account is told to confirm only with the right password', async () => {
  const { email } = await h.user()
  const wrong = await h.signIn(h.client(), { email, password: 'not the password' })
  const unknown = await h.signIn(h.client(), { email: uniqueEmail('nobody'), password: 'not the password' })
  for (const page of [wrong, unknown]) {
    assert.equal(page.status, 401)
    assert.match(page.text, /Email or password is incorrect/)
    assert.equal(sessionCookie(page), undefined)
  }
  const pending = uniqueEmail('pending')
  await h.signUp(h.client(), { email: pending })
  const unconfirmedWrong = await h.signIn(h.client(), { email: pending, password: 'not the password' })
  assert.equal(unconfirmedWrong.status, 401, 'nothing about the account without its password')
  const unconfirmed = await h.signIn(h.client(), { email: pending })
  assert.equal(unconfirmed.status, 403)
  assert.equal(h1(unconfirmed), 'Confirm your email first')
  assert.match(unconfirmed.text, /action="\/resend-verification"/)
  assert.equal(sessionCookie(unconfirmed), undefined)
})

test('signing in creates a new session and never adopts the one the browser brought', async () => {
  const { email, client: first } = await h.user()
  const client = h.client()
  const planted = 'p'.repeat(43)
  client.jar.store(new URL(h.url('auth')), [`insulin_session=${planted}; Domain=${h.domain}; Path=/`])
  const page = await h.signIn(client, { email, returnTo: h.url('captable', '/companies') })
  assert.equal(page.status, 200, 'a cross-origin destination continues through a page')
  assert.match(page.text, /http-equiv="refresh" content="0; url=http:\/\/captable\.insulinapps\.localhost\/companies"/)
  const value = client.jar.get('insulin_session').value
  assert.notEqual(value, planted)
  assert.equal((await h.sql('SELECT COUNT(*) AS n FROM sessions WHERE id_hash = ?1', sha256(planted)))[0].n, 0)
  assert.equal((await first.get(h.url('auth', '/account'))).status, 200, 'other sessions are unaffected')
  const same = await h.signIn(h.client(), { email, returnTo: h.url('auth', '/account') })
  assert.equal(same.status, 303, 'a same-origin destination is a plain redirect')
  assert.equal(same.location, h.url('auth', '/account'))
})

test('signing out deletes the session and clears the cookie with the same Domain and Path', async () => {
  const { client, id } = await h.user()
  const before = (await h.sql('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1', id))[0].n
  const out = await client.post(h.url('auth', '/logout'), {})
  assert.equal(out.status, 303)
  assert.equal(out.location, '/login?signed_out=1')
  assert.equal(sessionCookie(out), 'insulin_session=; Domain=insulinapps.localhost; Path=/; Max-Age=0; HttpOnly; SameSite=Lax')
  assert.equal((await h.sql('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1', id))[0].n, before - 1)
  const home = await client.get(h.url('auth', '/account'))
  assert.equal(home.status, 302)
  assert.match(home.location, /\/login\?return_to=/)
})

test('resend gives the same answer for every address and only emails accounts that need it', async () => {
  const pending = uniqueEmail('resend-pending')
  await h.signUp(h.client(), { email: pending })
  const { email: confirmed } = await h.user()
  const nobody = uniqueEmail('resend-nobody')
  const pages = []
  for (const email of [pending, confirmed, nobody]) {
    pages.push(await h.client().post(h.url('auth', '/resend-verification'), { email, 'cf-turnstile-response': TOKENS.resend }))
  }
  for (const page of pages) {
    assert.equal(page.status, 200)
    assert.equal(page.text, pages[0].text)
  }
  await h.waitForMail(pending, 2)
  await new Promise((accept) => setTimeout(accept, 200))
  assert.equal((await h.mails(confirmed)).length, 1, 'only the original confirmation')
  assert.equal((await h.mails(nobody)).length, 0)
})

test('forgot password answers the same and resets: confirms the address, signs out everywhere, signs in afresh', async () => {
  const { email, client: elsewhere, id } = await h.user()
  const nobody = uniqueEmail('forgot-nobody')
  const known = await h.client().post(h.url('auth', '/forgot-password'), { email, 'cf-turnstile-response': TOKENS.forgot })
  const unknown = await h.client().post(h.url('auth', '/forgot-password'), { email: nobody, 'cf-turnstile-response': TOKENS.forgot })
  assert.equal(known.status, 200)
  assert.equal(known.text, unknown.text)
  const link = await h.link(email, '/reset-password')
  await new Promise((accept) => setTimeout(accept, 200))
  assert.equal((await h.mails(nobody)).length, 0)
  const [token] = await h.sql("SELECT expires_at - created_at AS ttl FROM email_tokens WHERE user_id = ?1 AND purpose = 'reset_password'", id)
  assert.equal(token.ttl, 60 * 60 * 1000, 'reset links last one hour')

  const client = h.client()
  const form = await client.get(link)
  assert.equal(form.status, 200)
  assert.match(form.text, /Choose a new password/)
  const tokenValue = new URL(link).searchParams.get('token')
  const short = await client.post(h.url('auth', '/reset-password'), { token: tokenValue, password: 'short' })
  assert.equal(short.status, 400)
  assert.match(short.text, /at least 10 characters/)
  const reset = await client.post(h.url('auth', '/reset-password'), { token: tokenValue, password: 'a brand new password' })
  assert.equal(reset.status, 303)
  assert.equal(reset.location, h.url('auth', '/?notice=password-set'))
  assert.ok(sessionCookie(reset))
  const home = await elsewhere.get(h.url('auth', '/account'))
  assert.equal(home.status, 302, 'every older session was revoked')
  assert.equal((await client.get(h.url('auth', '/account'))).status, 200)
  assert.equal((await h.signIn(h.client(), { email })).status, 401, 'the old password stopped working')
  assert.equal((await h.signIn(h.client(), { email, password: 'a brand new password' })).status, 303)
  assert.equal((await h.client().post(h.url('auth', '/reset-password'), { token: tokenValue, password: 'yet another password' })).status, 400, 'single use')
})

test('a reset link expires after its hour, and a reset confirms an unconfirmed address', async () => {
  const email = uniqueEmail('reset-unconfirmed')
  await h.signUp(h.client(), { email })
  await h.client().post(h.url('auth', '/forgot-password'), { email, 'cf-turnstile-response': TOKENS.forgot })
  const expired = new URL(await h.link(email, '/reset-password')).searchParams.get('token')
  await h.sql("UPDATE email_tokens SET expires_at = ?1 WHERE email = ?2 AND purpose = 'reset_password'", Date.now() - 1, email)
  assert.equal((await h.client().post(h.url('auth', '/reset-password'), { token: expired, password: 'a brand new password' })).status, 400)
  await h.client().post(h.url('auth', '/forgot-password'), { email, 'cf-turnstile-response': TOKENS.forgot })
  const fresh = new URL(await h.link(email, '/reset-password', 3)).searchParams.get('token')
  const reset = await h.client().post(h.url('auth', '/reset-password'), { token: fresh, password: 'a brand new password' })
  assert.equal(reset.status, 303)
  assert.ok((await userRow(email)).email_verified_at > 0, 'the inbox is proven')
})

test('a Google-only account can set a first password, by reset or on the account page', async () => {
  const email = uniqueEmail('google-only')
  const now = Date.now()
  await h.sql("INSERT INTO users (id, email, email_key, name, password_hash, email_verified_at, google_sub, created_at, updated_at) VALUES (?1, ?2, ?3, 'Gee', NULL, ?4, 'google-sub-1', ?4, ?4)", randomUUID(), email, emailKey(email), now)
  assert.equal((await h.signIn(h.client(), { email, password: 'whatever password' })).status, 401)
  await h.client().post(h.url('auth', '/forgot-password'), { email, 'cf-turnstile-response': TOKENS.forgot })
  const link = await h.link(email, '/reset-password')
  const client = h.client()
  await client.post(h.url('auth', '/reset-password'), { token: new URL(link).searchParams.get('token'), password: 'first password ever' })
  assert.equal((await h.signIn(h.client(), { email, password: 'first password ever' })).status, 303)
  await h.sql("UPDATE users SET password_hash = NULL WHERE email = ?1", email)
  const account = await client.get(h.url('auth', '/account'))
  assert.match(account.text, /Set a password/)
  assert.doesNotMatch(account.text, /current_password/)
  const set = await client.post(h.url('auth', '/account/password'), { password: 'second first password' })
  assert.equal(set.status, 303)
  assert.equal((await h.signIn(h.client(), { email, password: 'second first password' })).status, 303)
})

test('the account page renames, and changing the password needs the current one and signs out other sessions', async () => {
  const { client, email } = await h.user({ name: 'Old Name' })
  const other = h.client()
  await h.signIn(other, { email })
  const renamed = await client.post(h.url('auth', '/account/name'), { name: '  New\u0007 Name  ' })
  assert.equal(renamed.status, 303)
  assert.equal((await userRow(email)).name, 'New Name')
  const wrong = await client.post(h.url('auth', '/account/password'), { current_password: 'not it at all', password: 'another password' })
  assert.equal(wrong.status, 400)
  assert.match(wrong.text, /current password is incorrect/)
  const changed = await client.post(h.url('auth', '/account/password'), { current_password: PASSWORD, password: 'another password' })
  assert.equal(changed.status, 303)
  assert.equal((await client.get(h.url('auth', '/account'))).status, 200, 'this session stays')
  assert.equal((await other.get(h.url('auth', '/account'))).status, 302, 'the other session ended')
})

test('deleting an account needs the address typed, is blocked for a last owner with members, and takes solo organizations along', async () => {
  const owner = await h.user()
  const member = await h.user()
  const shared = await h.org(owner.client, 'Shared Org')
  const solo = await h.org(owner.client, 'Solo Org')
  await h.join(owner, shared, member, 'EDITOR')

  const mistyped = await owner.client.post(h.url('auth', '/account/delete'), { confirm: 'someone@example.test' })
  assert.equal(mistyped.status, 400)
  const blocked = await owner.client.post(h.url('auth', '/account/delete'), { confirm: owner.email })
  assert.equal(blocked.status, 409)
  assert.match(blocked.text, new RegExp(`only owner of <a href="/settings/users\\?org=${UUID}">Shared Org</a>`))
  assert.ok(await userRow(owner.email))

  await owner.client.post(h.url('auth', `/orgs/${shared}/members/${member.id}/role`), { role: 'OWNER' })
  const deleted = await owner.client.post(h.url('auth', '/account/delete'), { confirm: owner.email.toUpperCase() })
  assert.equal(deleted.status, 200)
  assert.match(deleted.text, /Your account was deleted/)
  assert.ok(sessionCookie(deleted).includes('Max-Age=0'))
  assert.equal(await userRow(owner.email), undefined)
  assert.equal((await h.sql('SELECT COUNT(*) AS n FROM orgs WHERE id = ?1', solo))[0].n, 0, 'the solo organization went too')
  assert.equal((await h.sql('SELECT COUNT(*) AS n FROM orgs WHERE id = ?1', shared))[0].n, 1, 'the shared one stays with its new owner')
  assert.equal((await h.sql('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1', owner.id))[0].n, 0)
})

test('sessions slide: at most one write an hour, and an expired session counts as signed out', async () => {
  const { client, id } = await h.user()
  const [fresh] = await h.sql('SELECT last_seen_at, expires_at FROM sessions WHERE user_id = ?1', id)
  const quiet = await client.get(h.url('auth', '/account'))
  assert.equal(sessionCookie(quiet), undefined, 'no refresh within the hour')
  assert.deepEqual((await h.sql('SELECT last_seen_at, expires_at FROM sessions WHERE user_id = ?1', id))[0], fresh)

  const twoHoursAgo = Date.now() - 2 * 60 * 60 * 1000
  await h.sql('UPDATE sessions SET last_seen_at = ?1, expires_at = ?2 WHERE user_id = ?3', twoHoursAgo, Date.now() + 60_000, id)
  const touched = await client.get(h.url('auth', '/account'))
  assert.match(sessionCookie(touched), /Max-Age=2592000/)
  const [slid] = await h.sql('SELECT last_seen_at, expires_at FROM sessions WHERE user_id = ?1', id)
  assert.ok(slid.last_seen_at > twoHoursAgo)
  assert.ok(slid.expires_at > Date.now() + 29 * 24 * 60 * 60 * 1000)

  await h.sql('UPDATE sessions SET expires_at = ?1 WHERE user_id = ?2', Date.now() - 1, id)
  assert.equal((await client.get(h.url('auth', '/account'))).status, 302)
})

test('review 3: flooding resend requests past the email cap never invalidates the link already delivered', async () => {
  const email = uniqueEmail('flood-verify')
  await h.signUp(h.client(), { email })
  const resend = () => h.client().post(h.url('auth', '/resend-verification'), { email, 'cf-turnstile-response': TOKENS.resend })
  for (let i = 0; i < 4; i += 1) {
    await resend()
    await h.waitForMail(email, i + 2)
  }
  const delivered = new URL(await h.link(email, '/verify-email', 5)).searchParams.get('token')
  // The recipient cap (5 an hour) is reached: these requests get no e-mail, and must not replace the delivered link.
  for (let i = 0; i < 3; i += 1) await resend()
  await new Promise((accept) => setTimeout(accept, 300))
  assert.equal((await h.mails(email)).length, 5)
  const unused = await h.sql("SELECT token_hash FROM email_tokens WHERE email = ?1 AND purpose = 'verify_email' AND used_at IS NULL", email)
  assert.deepEqual(unused.map((row) => row.token_hash), [sha256(delivered)], 'the staged tokens of capped requests were dropped')
  const confirmed = await h.client().post(h.url('auth', '/verify-email'), { token: delivered })
  assert.equal(confirmed.status, 303, 'the delivered link still works')
})

test('review 3: flooding reset requests past the email cap never invalidates the reset link already delivered', async () => {
  const { email } = await h.user()
  const forgot = () => h.client().post(h.url('auth', '/forgot-password'), { email, 'cf-turnstile-response': TOKENS.forgot })
  for (let i = 0; i < 4; i += 1) {
    await forgot()
    await h.waitForMail(email, i + 2)
  }
  const delivered = new URL(await h.link(email, '/reset-password', 5)).searchParams.get('token')
  for (let i = 0; i < 3; i += 1) await forgot()
  await new Promise((accept) => setTimeout(accept, 300))
  assert.equal((await h.mails(email)).length, 5)
  const reset = await h.client().post(h.url('auth', '/reset-password'), { token: delivered, password: 'recovered at last' })
  assert.equal(reset.status, 303, 'the delivered reset link still works')
  assert.equal((await h.signIn(h.client(), { email, password: 'recovered at last' })).status, 303)
})

// SUG-11046: an address reaches its one confirmed account in any spelling of its domain (DESIGN.md §5.1). The Unicode
// form of a domain is written `bücher-<n>.test` (a fresh one, so a fresh key, for every account); emailKey gives its
// punycode spelling.
let serial = 0
const bucher = () => `bücher-${Date.now().toString(36)}${(serial += 1)}.test`
const sleep = (ms) => new Promise((accept) => setTimeout(accept, ms))
const tokenOf = (link) => new URL(link).searchParams.get('token')
const forgot = (email) => h.client().post(h.url('auth', '/forgot-password'), { email, 'cf-turnstile-response': TOKENS.forgot })
const logCount = (event) => (h.logText().match(new RegExp(`"event":"${event}"`, 'g')) ?? []).length
const logged = (event, user) => h.logText().includes(`"event":"${event}","user":"${user}"`)

async function eventually(check, what) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await check()) return
    await sleep(30)
  }
  assert.fail(what)
}

async function userState(id) {
  const [row] = await h.sql('SELECT email, email_key, name, password_hash, email_verified_at, credential_version, updated_at FROM users WHERE id = ?1', id)
  return row
}

const sessionsOf = (userId) => h.sql('SELECT id_hash, credential_version FROM sessions WHERE user_id = ?1 ORDER BY id_hash', userId)

/** True while the link is unused; false once it is used up (used, or already pruned as used by the housekeeping). */
async function unusedLink(token) {
  return (await h.sql('SELECT COUNT(*) AS n FROM email_tokens WHERE token_hash = ?1 AND used_at IS NULL', sha256(token)))[0].n === 1
}

/** A session row for the user, as a sign-in leaves one; returns its id hash. */
async function seedSession(userId, credentialVersion) {
  const idHash = sha256(randomBytes(32).toString('base64url'))
  const now = Date.now()
  await h.sql('INSERT INTO sessions (id_hash, user_id, active_org_id, credential_version, created_at, last_seen_at, expires_at) VALUES (?1, ?2, NULL, ?3, ?4, ?4, ?5)',
    idHash, userId, credentialVersion, now, now + 24 * 60 * 60 * 1000)
  return idHash
}

/** A confirmed account with PASSWORD and its key, as an earlier release could leave the second account of a pair. */
async function seedConfirmed(email, name) {
  const id = randomUUID()
  const now = Date.now()
  await h.sql('INSERT INTO users (id, email, email_key, name, password_hash, email_verified_at, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?6)',
    id, email, emailKey(email), name, await hashPassword(PASSWORD), now)
  return id
}

test('T15: another spelling of a confirmed Unicode-form address signs in, gets signup_exists and the reset, and makes no account', async () => {
  const unicode = `ida@${bucher()}`
  const puny = emailKey(unicode)
  assert.match(puny, /^ida@xn--bcher-[a-z0-9-]+\.test$/)
  const ida = await h.user({ name: 'Ida Example', email: unicode })
  const before = await userState(ida.id)
  assert.equal(before.email, unicode, 'stored as typed')
  assert.equal(before.email_key, puny)
  assert.ok(before.email_verified_at > 0)

  // Password sign-in typed in punycode (or with the domain in NFD) reaches the account, and only with its password.
  assert.equal((await h.signIn(h.client(), { email: puny, password: 'not the password' })).status, 401)
  assert.equal((await h.signIn(h.client(), { email: `bo@${puny.split('@')[1]}` })).status, 401, 'another local part at that domain has no account')
  for (const typed of [puny, unicode.normalize('NFD')]) {
    const client = h.client()
    const signedIn = await h.signIn(client, { email: typed })
    assert.equal(signedIn.status, 303, signedIn.text.slice(0, 300))
    const [session] = await h.sql('SELECT user_id, credential_version FROM sessions WHERE id_hash = ?1', sha256(client.jar.get('insulin_session').value))
    assert.deepEqual(session, { user_id: ida.id, credential_version: before.credential_version })
  }
  await eventually(() => logged('login', ida.id), 'login logged with the account id')
  assert.deepEqual(await userState(ida.id), before, 'signing in changed nothing on the account')
  assert.equal((await sessionsOf(ida.id)).length, 3, 'the confirmation\'s session and the two sign-ins')

  // Sign-up in the punycode spelling: the same answer, the signup_exists mail to the stored address, no new row.
  const signup = await h.signUp(h.client(), { name: 'Someone Else', email: puny, password: 'a different password' })
  assert.equal(signup.status, 200)
  assert.equal(h1(signup), 'Check your inbox')
  assert.equal(sessionCookie(signup), undefined)
  const exists = await h.waitForMail(unicode, 2)
  assert.match(exists[1].subject, /Someone tried to sign up/)
  assert.doesNotMatch(exists[1].text, /verify-email/)
  assert.deepEqual(await h.sql('SELECT id FROM users WHERE email = ?1 OR email_key = ?1', puny), [{ id: ida.id }], 'no row for the other spelling')
  assert.deepEqual(await userState(ida.id), before, 'the password stays')
  // Positive control: the punycode spelling of an address nobody has makes an unconfirmed account.
  const fresh = emailKey(`ida@${bucher()}`)
  assert.equal((await h.signUp(h.client(), { email: fresh })).status, 200)
  const [made] = await h.sql('SELECT email, email_key, email_verified_at FROM users WHERE email = ?1', fresh)
  assert.deepEqual(made, { email: fresh, email_key: fresh, email_verified_at: null })
  assert.match((await h.waitForMail(fresh))[0].subject, /Confirm your email/)

  // Forgot in the punycode spelling mails the reset link to the stored address, for this account.
  assert.equal((await forgot(puny)).status, 200)
  const link = await h.link(unicode, '/reset-password', 3)
  assert.deepEqual(await h.sql('SELECT user_id, email FROM email_tokens WHERE token_hash = ?1', sha256(tokenOf(link))), [{ user_id: ida.id, email: unicode }])
  await sleep(200)
  assert.equal((await h.mails(puny)).length, 0, 'nothing went to the typed spelling')
  const reset = await h.client().post(h.url('auth', '/reset-password'), { token: tokenOf(link), password: 'a brand new password' })
  assert.equal(reset.status, 303)
  const after = await userState(ida.id)
  assert.equal(after.credential_version, before.credential_version + 1)
  assert.notEqual(after.password_hash, before.password_hash)
  assert.deepEqual((await sessionsOf(ida.id)).map((row) => row.credential_version), [after.credential_version], 'the older sessions ended')
  assert.equal((await h.signIn(h.client(), { email: puny, password: 'a brand new password' })).status, 303)
  assert.equal((await h.signIn(h.client(), { email: unicode })).status, 401, 'the old password stopped working')
})

test('T16: a stale confirmation or reset link, once another confirmed account holds the key, is used up and signs nobody in', async () => {
  const unicode = `ida@${bucher()}`
  const puny = emailKey(unicode)
  // An unconfirmed account in the Unicode spelling, with its confirmation link and a reset link it asked for.
  assert.equal((await h.signUp(h.client(), { name: 'Ida Example', email: unicode })).status, 200)
  const verify = tokenOf(await h.link(unicode, '/verify-email'))
  assert.equal((await forgot(unicode)).status, 200)
  const reset = tokenOf(await h.link(unicode, '/reset-password', 2))
  const [{ id }] = await h.sql('SELECT id FROM users WHERE email = ?1', unicode)
  const session = await seedSession(id, (await userState(id)).credential_version)
  // Then the punycode spelling signs up and confirms first: that account now holds the key.
  const holder = await h.user({ name: 'Ida Punycode', email: puny })
  const holderBefore = await userState(holder.id)
  assert.equal(holderBefore.email_key, puny)
  assert.ok(holderBefore.email_verified_at > 0)
  const before = await userState(id)
  assert.equal(before.email_key, puny)
  assert.equal(before.email_verified_at, null)
  const sessionsBefore = await sessionsOf(id)
  assert.deepEqual(sessionsBefore.map((row) => row.id_hash), [session])

  const refusals = { verify: logCount('email_verify_refused'), reset: logCount('password_reset_refused') }
  const confirm = await h.client().post(h.url('auth', '/verify-email'), { token: verify })
  assert.equal(confirm.status, 409)
  assert.equal(h1(confirm), 'This address already has an account')
  assert.match(confirm.text, /This address already has an account\. Sign in to it, or reset its password\./)
  assert.ok(signInAndResetLinks(confirm), 'the page links to sign-in and to a password reset, as it says')
  assert.ok(!primaryButtonIn(confirm), 'both links stay legible')
  assert.equal(sessionCookie(confirm), undefined, 'no session')
  await eventually(() => logCount('email_verify_refused') === refusals.verify + 1, 'email_verify_refused logged')
  assert.deepEqual(await userState(id), before, 'still unconfirmed, with its password')
  assert.deepEqual(await sessionsOf(id), sessionsBefore)
  assert.equal(await unusedLink(verify), false, 'the confirmation link is used up')
  assert.equal(await unusedLink(reset), true, 'and only that link')
  assert.equal((await h.client().post(h.url('auth', '/verify-email'), { token: verify })).status, 400, 'it can\'t be used again')

  const resetPage = await h.client().post(h.url('auth', '/reset-password'), { token: reset, password: 'a password of my own' })
  assert.equal(resetPage.status, 409)
  assert.equal(h1(resetPage), 'This address already has an account')
  assert.ok(signInAndResetLinks(resetPage), 'the page links to sign-in and to a password reset, as it says')
  assert.ok(!primaryButtonIn(resetPage), 'both links stay legible')
  assert.equal(sessionCookie(resetPage), undefined, 'no session')
  await eventually(() => logCount('password_reset_refused') === refusals.reset + 1, 'password_reset_refused logged')
  assert.deepEqual(await userState(id), before, 'the password, the version and the confirmation stay as they were')
  assert.deepEqual(await sessionsOf(id), sessionsBefore, 'its sessions too')
  assert.equal(await unusedLink(reset), false, 'the reset link is used up')
  assert.deepEqual(await userState(holder.id), holderBefore, 'the holder is untouched')
  await sleep(200)
  assert.ok(!logged('email_verified', id) && !logged('password_reset', id), 'neither logged as done')

  // Positive controls: the same links for accounts whose key no other account holds.
  const v = `ida@${bucher()}`
  await h.signUp(h.client(), { name: 'Vera Example', email: v })
  const vToken = tokenOf(await h.link(v, '/verify-email'))
  const [{ id: vId }] = await h.sql('SELECT id FROM users WHERE email = ?1', v)
  const confirmed = await h.client().post(h.url('auth', '/verify-email'), { token: vToken })
  assert.equal(confirmed.status, 303)
  assert.ok(sessionCookie(confirmed))
  assert.ok((await userState(vId)).email_verified_at > 0)
  assert.equal(await unusedLink(vToken), false)
  await eventually(() => logged('email_verified', vId), 'email_verified logged')

  const w = `ida@${bucher()}`
  await h.signUp(h.client(), { name: 'Will Example', email: w })
  await forgot(w)
  const wToken = tokenOf(await h.link(w, '/reset-password', 2))
  const [{ id: wId }] = await h.sql('SELECT id FROM users WHERE email = ?1', w)
  const wBefore = await userState(wId)
  const wSession = await seedSession(wId, wBefore.credential_version)
  const done = await h.client().post(h.url('auth', '/reset-password'), { token: wToken, password: 'a password of my own' })
  assert.equal(done.status, 303)
  assert.ok(sessionCookie(done))
  const wAfter = await userState(wId)
  assert.ok(wAfter.email_verified_at > 0)
  assert.notEqual(wAfter.password_hash, wBefore.password_hash)
  assert.equal(wAfter.credential_version, wBefore.credential_version + 1)
  assert.ok(!(await sessionsOf(wId)).some((row) => row.id_hash === wSession), 'the older session ended')
  await eventually(() => logged('password_reset', wId), 'password_reset logged')
})

test('T25: each account of a confirmed pair resets its password and signs in with its exact spelling', async () => {
  const unicode = `ida@${bucher()}`
  const puny = emailKey(unicode)
  const ida = await h.user({ name: 'Ida Example', email: unicode })
  const twin = await seedConfirmed(puny, 'Ida Twin')
  const pair = [ida.id, twin].sort().join(' ')

  // A third spelling reaches neither: no account is chosen, the pair is logged by id, nobody is mailed.
  const third = unicode.normalize('NFD')
  assert.equal((await h.signIn(h.client(), { email: third })).status, 401)
  await eventually(() => h.logText().includes(`"event":"account_pair","users":"${pair}"`), 'account_pair logged with both ids')
  assert.equal((await forgot(third)).status, 200)
  await sleep(300)
  assert.equal((await h.mails(unicode)).length, 1, 'only the confirmation')
  assert.equal((await h.mails(puny)).length, 0)

  for (const [member, email, other] of [[ida.id, unicode, twin], [twin, puny, ida.id]]) {
    const before = await userState(member)
    const otherBefore = await userState(other)
    const count = (await h.mails(email)).length
    assert.equal((await forgot(email)).status, 200)
    const link = await h.link(email, '/reset-password', count + 1)
    assert.deepEqual(await h.sql('SELECT user_id, email FROM email_tokens WHERE token_hash = ?1', sha256(tokenOf(link))), [{ user_id: member, email }])
    const client = h.client()
    const reset = await client.post(h.url('auth', '/reset-password'), { token: tokenOf(link), password: 'a pair member\'s own password' })
    assert.equal(reset.status, 303, `${member}: ${reset.text.slice(0, 300)}`)
    assert.deepEqual(await h.sql('SELECT user_id FROM sessions WHERE id_hash = ?1', sha256(client.jar.get('insulin_session').value)), [{ user_id: member }])
    await eventually(() => logged('password_reset', member), 'password_reset logged')
    const after = await userState(member)
    assert.equal(after.credential_version, before.credential_version + 1)
    assert.notEqual(after.password_hash, before.password_hash)
    assert.equal(after.email_verified_at, before.email_verified_at, 'still confirmed, as it was')
    assert.deepEqual(await userState(other), otherBefore, 'the other member is untouched')
    assert.equal((await h.signIn(h.client(), { email, password: 'a pair member\'s own password' })).status, 303)
    assert.equal((await h.signIn(h.client(), { email })).status, 401, 'the old password stopped working')
  }
  assert.equal((await h.signIn(h.client(), { email: third, password: 'a pair member\'s own password' })).status, 401, 'the third spelling still reaches neither')
})

test('T27: a confirmation link and a reset link wait while a row without a key shares the local part, and work after the fill', async () => {
  const local = `ida-${Date.now().toString(36)}${(serial += 1)}`
  const email = `${local}@${bucher()}`
  assert.equal((await h.signUp(h.client(), { name: 'Ida Example', email })).status, 200)
  const verify = tokenOf(await h.link(email, '/verify-email'))
  await forgot(email)
  const reset = tokenOf(await h.link(email, '/reset-password', 2))
  const [{ id }] = await h.sql('SELECT id FROM users WHERE email = ?1', email)
  const before = await userState(id)
  await sleep(500) // the fill after the requests above has finished
  // A row the fill hasn't reached yet: its key is NULL on purpose, and it has the same local part.
  const waiting = { id: randomUUID(), email: `${local}@${bucher()}` }
  await h.sql('INSERT INTO users (id, email, email_key, name, created_at, updated_at) VALUES (?1, ?2, NULL, ?3, ?4, ?4)', waiting.id, waiting.email, 'Ida Elsewhere', Date.now())

  const confirm = await h.client().post(h.url('auth', '/verify-email'), { token: verify })
  assert.equal(confirm.status, 503)
  assert.equal(h1(confirm), 'Try again in a minute')
  assert.equal(confirm.headers.get('retry-after'), '60')
  assert.equal(sessionCookie(confirm), undefined)
  assert.equal(await unusedLink(verify), true, 'the link stays unused')
  assert.deepEqual(await userState(id), before)
  assert.deepEqual(await sessionsOf(id), [])

  // That request's own fill keys the row after answering; the row is put back without a key, still waiting.
  await sleep(500)
  await h.sql('UPDATE users SET email_key = NULL WHERE id = ?1', waiting.id)
  const refused = await h.client().post(h.url('auth', '/reset-password'), { token: reset, password: 'a brand new password' })
  assert.equal(refused.status, 503)
  assert.equal(h1(refused), 'Try again in a minute')
  assert.equal(refused.headers.get('retry-after'), '60')
  assert.equal(sessionCookie(refused), undefined)
  assert.equal(await unusedLink(reset), true, 'the link stays unused')
  assert.deepEqual(await userState(id), before)
  assert.deepEqual(await sessionsOf(id), [])
  await sleep(200)
  assert.ok(!logged('email_verified', id) && !logged('password_reset', id))

  // After the fill, the same links work.
  await fillEmailKeys(h.db)
  assert.equal((await userState(waiting.id)).email_key, emailKey(waiting.email))
  const confirmed = await h.client().post(h.url('auth', '/verify-email'), { token: verify })
  assert.equal(confirmed.status, 303)
  assert.ok(sessionCookie(confirmed))
  const verified = await userState(id)
  assert.ok(verified.email_verified_at > 0)
  assert.equal(await unusedLink(verify), false)
  const done = await h.client().post(h.url('auth', '/reset-password'), { token: reset, password: 'a brand new password' })
  assert.equal(done.status, 303)
  const after = await userState(id)
  assert.notEqual(after.password_hash, before.password_hash)
  assert.equal(after.credential_version, before.credential_version + 1)
  assert.equal(await unusedLink(reset), false)
  assert.equal((await h.signIn(h.client(), { email, password: 'a brand new password' })).status, 303)
  assert.equal((await userState(waiting.id)).email_verified_at, null, 'the other row is still unconfirmed')
})

test('T27: a reset whose batch runs after single sign-on confirmed the account changes nothing', async () => {
  const owner = await h.user({ name: 'Olive Owner' })
  const orgId = await h.org(owner.client, 'Acme Robotics')
  const email = `ida@${bucher()}`
  const domain = emailKey(email).split('@')[1]
  const provider = randomUUID()
  const now = Date.now()
  await h.sql('INSERT INTO sso_domains (org_id, domain, token, created_at, verified_at) VALUES (?1, ?2, ?3, ?4, ?4)', orgId, domain, 'synthetic-domain-token', now)
  await h.sql("INSERT INTO sso_connections (id, org_id, domain, name, protocol, enabled, default_role, created_at, updated_at, version) VALUES (?1, ?2, ?3, 'Acme SAML', 'saml', 1, 'VIEWER', ?4, ?4, 0)",
    provider, orgId, domain, now)
  assert.equal((await h.signUp(h.client(), { name: 'Ida Example', email })).status, 200)
  await forgot(email)
  const reset = tokenOf(await h.link(email, '/reset-password', 2))
  const [{ id }] = await h.sql('SELECT id FROM users WHERE email = ?1', email)
  const before = await userState(id)

  // The reset request has read its link when single sign-on confirms the account, which ends its links.
  const work = await accountBySso(h.db, { provider, version: 0, email, name: 'Ida Example', id: randomUUID(), now: Date.now() })
  assert.equal(work.user?.id, id)
  assert.equal(work.confirmed, true)
  assert.equal(work.created, false)
  const confirmed = await userState(id)
  assert.equal(confirmed.password_hash, null)
  assert.equal(confirmed.credential_version, before.credential_version + 1)
  assert.ok(confirmed.email_verified_at > 0)
  assert.deepEqual(await h.sql('SELECT token_hash FROM email_tokens WHERE user_id = ?1', id), [], 'its links ended')
  const ssoSession = await seedSession(id, confirmed.credential_version)

  const late = await resetPassword(h.db, { tokenHash: sha256(reset), userId: id, email, passwordHash: await hashPassword('a delayed new password'), now: Date.now() })
  assert.deepEqual(late, { outcome: 'invalid' })
  assert.deepEqual(await userState(id), confirmed, 'the password stays cleared, the version as single sign-on left it')
  assert.deepEqual((await sessionsOf(id)).map((row) => row.id_hash), [ssoSession], 'the session stays')
  assert.deepEqual(await h.sql('SELECT token_hash FROM email_tokens WHERE user_id = ?1', id), [])
  assert.equal((await h.client().post(h.url('auth', '/reset-password'), { token: reset, password: 'a delayed new password' })).status, 400)

  // Positive control: a link the confirmed account asks for now resets it.
  await forgot(email)
  const fresh = tokenOf(await h.link(email, '/reset-password', 3))
  const done = await h.client().post(h.url('auth', '/reset-password'), { token: fresh, password: 'a password set later' })
  assert.equal(done.status, 303)
  const after = await userState(id)
  assert.equal(after.credential_version, confirmed.credential_version + 1)
  assert.ok(after.password_hash)
  assert.ok(!(await sessionsOf(id)).some((row) => row.id_hash === ssoSession), 'the older session ended')
})

test('T27: two submissions of one reset link at the same moment with freshly salted hashes: exactly one sets the password', async () => {
  const { email, id } = await h.user({ name: 'Ida Example', email: `ida@${bucher()}` })
  await forgot(email)
  const token = tokenOf(await h.link(email, '/reset-password', 2))
  const before = await userState(id)
  const now = Date.now()
  const first = await hashPassword('the first new password')
  const second = await hashPassword('the second new password')
  assert.notEqual(first, second)

  const won = await resetPassword(h.db, { tokenHash: sha256(token), userId: id, email, passwordHash: first, now })
  assert.deepEqual(won, { outcome: 'done', version: before.credential_version + 1 })
  assert.deepEqual(await sessionsOf(id), [], 'the winner ended every session')
  const signedIn = await seedSession(id, won.version) // the session the winning request signs in with
  const set = await userState(id)
  const lost = await resetPassword(h.db, { tokenHash: sha256(token), userId: id, email, passwordHash: second, now })
  assert.deepEqual(lost, { outcome: 'invalid' })
  assert.deepEqual(await userState(id), set, 'the second changed nothing')
  assert.equal(set.password_hash, first)
  assert.deepEqual((await sessionsOf(id)).map((row) => row.id_hash), [signedIn], 'and ended no session')
  assert.deepEqual(await h.sql('SELECT used_at FROM email_tokens WHERE token_hash = ?1', sha256(token)), [{ used_at: now }])
  assert.equal((await h.signIn(h.client(), { email, password: 'the first new password' })).status, 303)
  assert.equal((await h.signIn(h.client(), { email, password: 'the second new password' })).status, 401)

  // The same, sent together: one of the two wins.
  await forgot(email)
  const again = tokenOf(await h.link(email, '/reset-password', 3))
  const current = await userState(id)
  const at = Date.now()
  const hashes = [await hashPassword('a third new password'), await hashPassword('a fourth new password')]
  const outcomes = await Promise.all(hashes.map((passwordHash) => resetPassword(h.db, { tokenHash: sha256(again), userId: id, email, passwordHash, now: at })))
  const winners = outcomes.filter((outcome) => outcome.outcome === 'done')
  assert.equal(winners.length, 1, JSON.stringify(outcomes))
  assert.deepEqual(outcomes.find((outcome) => outcome.outcome !== 'done'), { outcome: 'invalid' })
  const final = await userState(id)
  assert.equal(final.credential_version, current.credential_version + 1)
  assert.equal(final.password_hash, hashes[outcomes.indexOf(winners[0])])
})
