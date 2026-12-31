// Upgrading to the address key (migration 0014, DESIGN.md §5.1 and §9), from a database the release before migrated to
// 0013 and used: the migration keys every row whose domain is written in ASCII; rows at an internationalized domain, and
// rows the previous release writes while this one deploys, wait for the fill (fillEmailKeys). Until the fill reaches a
// row, a write that would create or confirm an account beside it waits (503), and reads count only the exact spelling;
// accounts that already shared an address stay two rows with one key, which nothing chooses between. All data is
// synthetic.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { GOOGLE_CLIENT_ID, PASSWORD, startGateway } from './helpers/harness.mjs'
import { hashPassword } from '../src/crypto.ts'
import { acceptInvitation, declineInvitation } from '../src/db/invitations.ts'
import { fillEmailKeys } from '../src/db/users.ts'
import { emailKey } from '../src/owner-domain.ts'

const DAY = 24 * 60 * 60 * 1000
const USER = 'urn:ietf:params:scim:schemas:core:2.0:User'
// The texts the code fixes (HTML escapes ' as &#x27;).
const TRY_AGAIN = /We(?:'|&#x27;)re finishing an update to how we match email addresses\. Try again in a minute\./
const INCORRECT = /Email or password is incorrect\./

/** A domain in punycode, as emailKey writes it. */
const punycode = (domain) => emailKey(`x@${domain}`).slice(2)
/** The same domain with its letters decomposed (NFD): a third spelling, with the same key. */
const decomposed = (domain) => domain.normalize('NFD')

/** The previous release's insertUser (before 0014): it names its columns, so it writes no key, on either schema. */
const PREVIOUS_INSERT = `INSERT INTO users (id, email, name, password_hash, email_verified_at, google_sub, created_at, updated_at)
  VALUES (?1, ?2, ?3, ?4, ?5, NULL, ?6, ?6) ON CONFLICT DO NOTHING`

const FILLED = 'bücher-19.test'
const WAITING = 'bücher-19w.test'
const PAIR = 'bücher-19p.test'
const T31 = 'bücher-31.test'

const person = (email, name, { confirmed = true } = {}) => ({ id: randomUUID(), email, name, confirmed })
/** The people of the 0013 database, each with the password PASSWORD; a different local part for each scenario. */
const PEOPLE = {
  // Domains written in ASCII: keyed by the migration, each as itself (a non-ASCII local part, and punycode, included).
  ascii: person('ola.ascii@example.test', 'Ola Example'),
  asciiDomain: person('zoë.ascii@acme-19.test', 'Zoë Example', { confirmed: false }),
  punycodeDomain: person(`ida.ascii@${punycode(FILLED)}`, 'Ida Ascii'),
  // Internationalized domains: no key until the fill.
  unicode: person(`ida.fill@${FILLED}`, 'Ida Example'),
  unicodeUnconfirmed: person(`uma.fill@${FILLED}`, 'Uma Example', { confirmed: false }),
  circled: person('ida.fill@ⓐcme-19.test', 'Ida Circled'),
  notHostname: person('ida.odd@bü%cher-19.test', 'Ida Odd', { confirmed: false }),
  // T19: a confirmed Unicode account the fill hasn't reached yet.
  waiting: person(`ida.wait@${WAITING}`, 'Ida Waiting'),
  // T19: a pair the release before made (single sign-on in one spelling, SCIM in the other), both confirmed.
  pairUnicode: person(`ida.pair@${PAIR}`, 'Ida Pair'),
  pairPunycode: person(`ida.pair@${punycode(PAIR)}`, 'Ida Pair Two'),
  // T31: a pair not yet fully keyed, and beside it a sole holder with no unkeyed row of its local part.
  t31Unicode: person(`ida.t31@${T31}`, 'Ida Unicode'),
  t31Punycode: person(`ida.t31@${punycode(T31)}`, 'Ida Punycode'),
  t31Solo: person(`ida.solo@${punycode(T31)}`, 'Sol Example'),
}

let passwordHash
const seededAt = Date.now() - DAY

/** What a database of the release before 0014 held, in 0013's schema: no email_key column yet. */
async function seed(db) {
  passwordHash = await hashPassword(PASSWORD)
  for (const p of Object.values(PEOPLE)) {
    await db.prepare(PREVIOUS_INSERT).bind(p.id, p.email, p.name, passwordHash, p.confirmed ? seededAt : null, seededAt).run()
  }
}

let h
before(async () => {
  h = await startGateway({ upgrade: { before: '0014_email_key.sql', seed } })
  // Before any request: every POST runs the fill afterwards, and these two rows must wait for it until their tests let it.
  await hold('hold_waiting', PEOPLE.waiting.id)
  await hold('hold_t31', PEOPLE.t31Unicode.id)
})
after(async () => { await h?.close() })

/**
 * Keeps the fill from reaching a row, as a backlog longer than one run would: a trigger makes its UPDATE skip that row
 * (RAISE(IGNORE) skips the row, not the statement), so the rest of each run goes on.
 */
async function hold(name, id) {
  await h.db.prepare(`CREATE TRIGGER ${name} BEFORE UPDATE OF email_key ON users WHEN OLD.id = '${id}' BEGIN SELECT RAISE(IGNORE); END`).run()
}

async function release(name) {
  await h.db.prepare(`DROP TRIGGER IF EXISTS ${name}`).run()
}

/** Runs the fill here, as the Worker runs it: how many rows it keyed, and the lines it logged (parsed). */
async function fill() {
  const lines = []
  const { log, error } = console
  console.log = console.error = (line) => lines.push(JSON.parse(line))
  try {
    return { keyed: await fillEmailKeys(h.db), lines }
  } finally {
    Object.assign(console, { log, error })
  }
}

const count = async (query, ...params) => (await h.sql(query, ...params))[0].n
const keyOf = async (id) => (await h.sql('SELECT email_key FROM users WHERE id = ?1', id))[0].email_key
const sessionCookie = (response) => response.cookies.find((line) => line.startsWith('insulin_session='))
const sessionsOf = (id) => count('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1', id)
const account = async (id) => (await h.sql('SELECT email, email_key, password_hash, email_verified_at, credential_version, google_sub FROM users WHERE id = ?1', id))[0]
const sortedIds = (...people) => people.map((p) => p.id).sort().join(' ')

/** The gateway's structured log lines named `event`, oldest first. */
function events(event) {
  return h.logs.map((entry) => { try { return JSON.parse(entry.message) } catch { return null } }).filter((line) => line?.event === event)
}

async function waitFor(check, what) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const value = await check()
    if (value) return value
    await new Promise((accept) => setTimeout(accept, 25))
  }
  assert.fail(`timed out waiting for ${what}`)
}

/** An owner, an organization with `domain` verified, and a SCIM token created on the settings page (scim.test.mjs). */
async function provisioned(domain) {
  const owner = await h.user({ name: 'Olga Owner' })
  const orgId = await h.org(owner.client, 'Upgrade SCIM Org')
  await h.sql('INSERT INTO sso_domains (org_id, domain, token, created_at, verified_at) VALUES (?1, ?2, ?3, ?4, ?4)', orgId, domain, 'synthetic-token', Date.now())
  const created = await owner.client.post(h.url('auth', `/orgs/${orgId}/sso/scim-tokens`), { name: 'Test IdP' })
  assert.equal(created.status, 201, created.text.slice(0, 300))
  const token = /<code[^>]*>([A-Za-z0-9_-]{43})<\/code>/.exec(created.text)[1]
  return { owner, orgId, token }
}

function scim(token, method, path, body) {
  return h.client().request(h.url('apex', `/scim/v2${path}`), {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/scim+json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
}
const json = (response) => JSON.parse(response.text)
const filter = async (token, email) => json(await scim(token, 'GET', `/Users?filter=${encodeURIComponent(`userName eq "${email}"`)}`))
const shown = (list) => list.Resources.map((resource) => [resource.id, resource.userName, resource.emails[0].value])

const b64url = (value) => Buffer.from(value).toString('base64url')
const idToken = (claims) => `${b64url(JSON.stringify({ alg: 'RS256', kid: 'test' }))}.${b64url(JSON.stringify(claims))}.c2lnbmF0dXJl`

/** Google's sign-in from start to callback, its token endpoint answering for `email` (as google.test.mjs runs it). */
async function google(client, { sub, email }) {
  const start = await client.get(h.url('auth', '/auth/google/start'))
  assert.equal(start.status, 302)
  const authorize = new URL(start.location)
  const now = Math.floor(Date.now() / 1000)
  h.outbound.google = () => ({
    access_token: 'test-access-token',
    token_type: 'Bearer',
    id_token: idToken({ iss: 'https://accounts.google.com', aud: GOOGLE_CLIENT_ID, exp: now + 300, iat: now, nonce: authorize.searchParams.get('nonce'), email_verified: true, sub, email, name: 'Ida Google' }),
  })
  const params = new URLSearchParams({ state: authorize.searchParams.get('state'), code: 'test-authorization-code', scope: 'openid email profile' })
  return client.get(h.url('auth', `/auth/google/callback?${params}`))
}

test('T19: the migration keys every row whose domain is in ASCII and leaves the rest to the fill, which keys them and the rows the previous release writes after it', async () => {
  const keys = Object.fromEntries((await h.sql('SELECT id, email_key FROM users')).map((row) => [row.id, row.email_key]))
  for (const p of [PEOPLE.ascii, PEOPLE.asciiDomain, PEOPLE.punycodeDomain, PEOPLE.pairPunycode, PEOPLE.t31Punycode, PEOPLE.t31Solo]) {
    assert.equal(keys[p.id], p.email, `${p.name}: its own address, keyed by the migration`)
  }
  for (const p of [PEOPLE.unicode, PEOPLE.unicodeUnconfirmed, PEOPLE.circled, PEOPLE.notHostname, PEOPLE.waiting, PEOPLE.pairUnicode, PEOPLE.t31Unicode]) {
    assert.equal(keys[p.id], null, `${p.name}: SQL can't write punycode, so no key yet`)
  }
  const [index] = await h.sql("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'users_by_email_key'")
  assert.equal(index.sql, 'CREATE INDEX users_by_email_key ON users (email_key)', 'not unique: a pair may already hold one key')

  // The previous release, still serving while this one deploys, writes accounts as it always did: without a key.
  const written = [person('pia.prev@example.test', 'Pia Previous'), person(`pia.prev@${FILLED}`, 'Pia Previous', { confirmed: false })]
  for (const p of written) await h.db.prepare(PREVIOUS_INSERT).bind(p.id, p.email, p.name, passwordHash, p.confirmed ? Date.now() : null, Date.now()).run()
  for (const p of written) assert.equal(await keyOf(p.id), null)

  assert.deepEqual(await fill(), { keyed: 7, lines: [{ event: 'email_keys_filled', keyed: 7, remaining: 2 }] },
    "the four Unicode rows, the pair's Unicode member and the previous release's two; counts only")
  const expected = [
    [PEOPLE.unicode, `ida.fill@${punycode(FILLED)}`],
    [PEOPLE.unicodeUnconfirmed, `uma.fill@${punycode(FILLED)}`],
    [PEOPLE.circled, 'ida.fill@acme-19.test'],
    [PEOPLE.notHostname, PEOPLE.notHostname.email],
    [PEOPLE.pairUnicode, PEOPLE.pairPunycode.email],
    [written[0], written[0].email],
    [written[1], `pia.prev@${punycode(FILLED)}`],
  ]
  for (const [p, key] of expected) assert.equal(await keyOf(p.id), key, p.email)
  assert.equal(await keyOf(PEOPLE.waiting.id), null, 'the rows the fill has not reached yet keep no key')
  assert.equal(await keyOf(PEOPLE.t31Unicode.id), null)
  // Only the key changed: every address stays as stored, with its password and confirmation.
  for (const p of [...Object.values(PEOPLE), ...written]) {
    const row = await account(p.id)
    assert.deepEqual([row.email, row.password_hash, row.email_verified_at === null, row.credential_version], [p.email, passwordHash, !p.confirmed, 0], p.email)
  }
})

test('T19: until the fill reaches a Unicode account, SCIM and a sign-up in its other spelling wait (503) while its own spelling signs in; after the fill both go ahead', async () => {
  const waiting = PEOPLE.waiting
  const other = `ida.wait@${punycode(WAITING)}`
  const { orgId, token } = await provisioned(punycode(WAITING))
  assert.equal(await keyOf(waiting.id), null, 'the fill has not reached it')
  const users = await count('SELECT COUNT(*) AS n FROM users')
  const seeded = await account(waiting.id)

  const scimWaits = await scim(token, 'POST', '/Users', { schemas: [USER], userName: other, active: true })
  assert.equal(scimWaits.status, 503, scimWaits.text)
  assert.equal(scimWaits.headers.get('retry-after'), '60')
  assert.match(json(scimWaits).detail, /^Try again in a minute/)
  const signupWaits = await h.signUp(h.client(), { name: 'Ida Other', email: other })
  assert.equal(signupWaits.status, 503)
  assert.equal(signupWaits.headers.get('retry-after'), '60')
  assert.match(signupWaits.text, TRY_AGAIN)
  // Nothing changed: no account, membership, link or mail.
  assert.equal(await count('SELECT COUNT(*) AS n FROM users'), users)
  assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email = ?1', other), 0)
  assert.deepEqual(await account(waiting.id), seeded)
  assert.equal(await count('SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, waiting.id), 0)
  assert.equal(await count('SELECT COUNT(*) AS n FROM scim_users WHERE org_id = ?1', orgId), 0)
  assert.equal(await count('SELECT COUNT(*) AS n FROM email_tokens WHERE user_id = ?1 OR email = ?2', waiting.id, other), 0)
  assert.deepEqual([(await h.mails(other)).length, (await h.mails(waiting.email)).length], [0, 0])
  // Positive control: a lookup by its exact spelling still finds it, so it signs in with its password.
  const own = await h.signIn(h.client(), { email: waiting.email })
  assert.equal(own.status, 303, own.text.slice(0, 300))
  assert.ok(sessionCookie(own))
  assert.equal(await sessionsOf(waiting.id), 1)

  // The fill reaches it.
  await release('hold_waiting')
  await fill()
  assert.equal(await keyOf(waiting.id), other)

  const created = await scim(token, 'POST', '/Users', { schemas: [USER], userName: other, active: true })
  assert.equal(created.status, 201, created.text)
  assert.equal(json(created).id, waiting.id, 'the Unicode account, not a new one')
  assert.equal(json(created).userName, other, 'shown under its key')
  assert.deepEqual(await h.sql('SELECT role FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, waiting.id), [{ role: 'VIEWER' }])
  assert.equal(await count('SELECT COUNT(*) AS n FROM scim_users WHERE org_id = ?1 AND user_id = ?2', orgId, waiting.id), 1)
  assert.deepEqual(await account(waiting.id), { ...seeded, email_key: other }, 'already confirmed: its password and version stay')
  assert.equal(await sessionsOf(waiting.id), 1, 'and its session')

  const signup = await h.signUp(h.client(), { name: 'Ida Other', email: other })
  assert.equal(signup.status, 200, signup.text.slice(0, 300))
  assert.match(signup.text, /Check your inbox/)
  const mails = await h.waitForMail(waiting.email)
  assert.deepEqual(mails.map((mail) => mail.subject), ['Someone tried to sign up for Insulin Apps with your email'], 'signup_exists, at the stored address')
  assert.equal((await h.mails(other)).length, 0)
  assert.equal(await count('SELECT COUNT(*) AS n FROM users'), users, 'no new account')
})

test('T19: a pair from before the release stays two confirmed rows with one key; a third spelling reaches neither and is logged as account_pair, and each exact spelling signs in', async () => {
  await fill()
  const [a, b] = [PEOPLE.pairUnicode, PEOPLE.pairPunycode]
  const rows = async () => (await h.sql('SELECT id, email, email_key, password_hash, email_verified_at, credential_version FROM users WHERE email_key = ?1 ORDER BY id', b.email)).map((row) => ({ ...row }))
  const pair = await rows()
  assert.deepEqual(pair, [a, b].sort((x, y) => (x.id < y.id ? -1 : 1)).map((p) => ({
    id: p.id, email: p.email, email_key: b.email, password_hash: passwordHash, email_verified_at: seededAt, credential_version: 0,
  })), 'two rows, one key, both confirmed: nothing merged')

  const logged = events('account_pair').length
  const third = await h.signIn(h.client(), { email: `ida.pair@${decomposed(PAIR)}` })
  assert.equal(third.status, 401)
  assert.match(third.text, INCORRECT)
  assert.equal(sessionCookie(third), undefined)
  const lines = await waitFor(() => events('account_pair').length > logged && events('account_pair').slice(logged), 'account_pair')
  assert.deepEqual(lines, [{ event: 'account_pair', users: sortedIds(a, b) }], 'the ids only')
  assert.deepEqual([await sessionsOf(a.id), await sessionsOf(b.id)], [0, 0])

  // Positive control: each member's own spelling reaches it.
  for (const p of [a, b]) {
    const own = await h.signIn(h.client(), { email: p.email })
    assert.equal(own.status, 303, p.email)
    assert.ok(sessionCookie(own))
    assert.equal(await sessionsOf(p.id), 1)
  }
  assert.deepEqual(await rows(), pair)
})

test('T31: a pair not yet fully keyed: until the fill a third spelling reaches neither account at sign-in, at Google, at the SCIM filter or by an invitation; after the fill they are a pair; with no unkeyed row of its local part the third spelling reaches the sole holder', async () => {
  const { t31Unicode: unicode, t31Punycode: puny, t31Solo: solo } = PEOPLE
  const third = `ida.t31@${decomposed(T31)}`
  const soloThird = `ida.solo@${decomposed(T31)}`
  assert.equal(emailKey(third), puny.email, 'the third spelling has the pair\'s key')
  assert.equal(await keyOf(unicode.id), null, 'the Unicode account: the fill has not reached it')
  assert.equal(await keyOf(puny.id), puny.email, 'the punycode account: keyed by the migration')
  assert.equal(await keyOf(solo.id), solo.email)

  // An organization with the punycode domain verified, where all three are members; another one that invites.
  const { owner, orgId, token } = await provisioned(punycode(T31))
  for (const p of [unicode, puny, solo]) {
    await h.sql("INSERT INTO memberships (org_id, user_id, role, created_at, updated_at) VALUES (?1, ?2, 'VIEWER', ?3, ?3)", orgId, p.id, Date.now())
  }
  const inviting = await h.org(owner.client, 'Upgrade Inviting Org')
  const invitations = {}
  for (const email of [third, soloThird]) {
    const sent = await owner.client.post(h.url('auth', `/orgs/${inviting}/invitations`), { email, role: 'EDITOR' })
    assert.equal(sent.status, 303, sent.text.slice(0, 300))
    const [{ id }] = await h.sql('SELECT id FROM invitations WHERE org_id = ?1 AND email = ?2', inviting, email)
    invitations[email] = { id, link: await h.link(email, '/invitations/') }
  }
  const invitationState = async () => ({
    status: (await h.sql('SELECT status FROM invitations WHERE id = ?1', invitations[third].id))[0].status,
    members: await count('SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?1 AND user_id IN (?2, ?3)', inviting, unicode.id, puny.id),
  })
  const pairsBefore = events('account_pair').length

  // Until the fill. Sign-in: the third spelling reaches neither; each exact spelling signs in.
  const refused = await h.signIn(h.client(), { email: third })
  assert.equal(refused.status, 401)
  assert.match(refused.text, INCORRECT)
  assert.equal(sessionCookie(refused), undefined)
  const clients = {}
  for (const p of [unicode, puny]) {
    clients[p.id] = h.client()
    const own = await h.signIn(clients[p.id], { email: p.email })
    assert.equal(own.status, 303, p.email)
    assert.equal(await sessionsOf(p.id), 1, 'only its own sign-in')
  }
  const soloClient = h.client()
  const soloIn = await h.signIn(soloClient, { email: soloThird })
  assert.equal(soloIn.status, 303, 'positive control: the third spelling reaches the sole holder')
  assert.equal(await sessionsOf(solo.id), 1)

  // Google: the third spelling waits (it would make an account beside a row without its key); neither account is linked.
  const googleWaits = await google(h.client(), { sub: 'sub-t31-third', email: third })
  assert.equal(googleWaits.status, 503)
  assert.equal(googleWaits.headers.get('retry-after'), '60')
  assert.match(googleWaits.text, /Try again in a minute/)
  assert.equal(sessionCookie(googleWaits), undefined)
  assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email = ?1 OR google_sub = ?2', third, 'sub-t31-third'), 0)
  assert.deepEqual([(await account(unicode.id)).google_sub, (await account(puny.id)).google_sub], [null, null])
  const soloGoogle = await google(h.client(), { sub: 'sub-t31-solo', email: soloThird })
  assert.equal(soloGoogle.status, 302, 'positive control: Google in the third spelling links the sole holder')
  assert.ok(sessionCookie(soloGoogle))
  assert.equal((await account(solo.id)).google_sub, 'sub-t31-solo')

  // SCIM: the filter in the third spelling finds nobody; the punycode account shows under its stored address, and the
  // Unicode one isn't SCIM's yet (its key's domain is unknown until the fill).
  assert.equal((await filter(token, third)).totalResults, 0)
  assert.deepEqual(shown(await filter(token, puny.email)), [[puny.id, puny.email, puny.email]])
  assert.equal((await filter(token, unicode.email)).totalResults, 0)
  assert.deepEqual(shown(await filter(token, soloThird)), [[solo.id, solo.email, solo.email]], 'positive control: the sole holder, under its key')
  assert.deepEqual(shown(json(await scim(token, 'GET', '/Users'))).sort(), [[puny.id, puny.email, puny.email], [solo.id, solo.email, solo.email]].sort())

  // The invitation in the third spelling: neither can accept or decline it, by the page or by the statements.
  for (const p of [unicode, puny]) {
    assert.equal((await clients[p.id].get(invitations[third].link)).status, 403, p.email)
    assert.equal((await clients[p.id].post(`${invitations[third].link}/accept`, {})).status, 403, p.email)
    assert.equal(await acceptInvitation(h.db, { id: invitations[third].id, userId: p.id, invitedEmail: third, now: Date.now(), memberLimit: 100 }), false)
    assert.equal(await declineInvitation(h.db, { id: invitations[third].id, userId: p.id, invitedEmail: third, now: Date.now() }), false)
  }
  assert.deepEqual(await invitationState(), { status: 'pending', members: 0 })
  assert.equal((await soloClient.get(invitations[soloThird].link)).status, 200)
  const soloAccepts = await soloClient.post(`${invitations[soloThird].link}/accept`, {})
  assert.equal(soloAccepts.status, 303, 'positive control: the sole holder accepts its invitation in the third spelling')
  assert.deepEqual(await h.sql('SELECT role FROM memberships WHERE org_id = ?1 AND user_id = ?2', inviting, solo.id), [{ role: 'EDITOR' }])
  assert.deepEqual(await h.sql('SELECT status FROM invitations WHERE id = ?1', invitations[soloThird].id), [{ status: 'accepted' }])
  assert.equal(events('account_pair').length, pairsBefore, 'not a pair yet: only exact spellings counted')

  // The fill reaches the Unicode account: two confirmed accounts with one key, a pair (T8).
  assert.equal(await keyOf(unicode.id), null, 'until now')
  await release('hold_t31')
  await fill()
  assert.deepEqual((await h.sql('SELECT id, email_key FROM users WHERE email_key = ?1 AND email_verified_at IS NOT NULL ORDER BY id', puny.email)).map((row) => ({ ...row })),
    [unicode, puny].sort((x, y) => (x.id < y.id ? -1 : 1)).map((p) => ({ id: p.id, email_key: puny.email })))

  const pairs = events('account_pair').length
  const stillRefused = await h.signIn(h.client(), { email: third })
  assert.equal(stillRefused.status, 401)
  assert.equal(sessionCookie(stillRefused), undefined)
  assert.deepEqual(await waitFor(() => events('account_pair').length > pairs && events('account_pair').slice(pairs), 'account_pair'),
    [{ event: 'account_pair', users: sortedIds(unicode, puny) }])
  for (const p of [unicode, puny]) assert.equal((await h.signIn(h.client(), { email: p.email })).status, 303, `${p.email} still signs in`)

  const googlePairs = events('google_account_pair').length
  const googlePair = await google(h.client(), { sub: 'sub-t31-pair', email: third })
  assert.equal(googlePair.status, 409)
  assert.match(googlePair.text, /Two accounts use this email address in different forms/)
  assert.equal(sessionCookie(googlePair), undefined)
  assert.deepEqual(await waitFor(() => events('google_account_pair').length > googlePairs && events('google_account_pair').slice(googlePairs), 'google_account_pair'),
    [{ event: 'google_account_pair', users: sortedIds(unicode, puny) }])
  assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email = ?1 OR google_sub = ?2', third, 'sub-t31-pair'), 0)
  assert.deepEqual([(await account(unicode.id)).google_sub, (await account(puny.id)).google_sub], [null, null])

  assert.equal((await filter(token, third)).totalResults, 0, 'a pair answers no third spelling')
  assert.deepEqual(shown(await filter(token, unicode.email)), [[unicode.id, unicode.email, unicode.email]], 'under its stored address, not the key')
  assert.deepEqual(shown(await filter(token, puny.email)), [[puny.id, puny.email, puny.email]])
  assert.deepEqual(shown(json(await scim(token, 'GET', '/Users'))).sort(),
    [[unicode.id, unicode.email, unicode.email], [puny.id, puny.email, puny.email], [solo.id, solo.email, solo.email]].sort(), 'distinct userNames')

  for (const p of [unicode, puny]) {
    assert.equal((await clients[p.id].post(`${invitations[third].link}/accept`, {})).status, 403, p.email)
    assert.equal(await acceptInvitation(h.db, { id: invitations[third].id, userId: p.id, invitedEmail: third, now: Date.now(), memberLimit: 100 }), false)
  }
  assert.deepEqual(await invitationState(), { status: 'pending', members: 0 })
})

test("T19: the fill's second run changes nothing, and a failed run is logged without an address and retried by the next one", async () => {
  await release('hold_waiting')
  await release('hold_t31')
  await fill()
  const snapshot = async () => (await h.sql('SELECT id, email, email_key FROM users ORDER BY id')).map((row) => ({ ...row }))
  const keyed = await snapshot()
  assert.equal(keyed.filter((row) => row.email_key === null).length, 0, 'every row has its key')
  assert.equal((await fill()).keyed, 0)
  assert.deepEqual(await snapshot(), keyed, 'the second run changes nothing')

  // The previous release writes one more row; the fill's batch fails while this trigger exists.
  await h.db.prepare("CREATE TRIGGER fail_email_keys BEFORE UPDATE OF email_key ON users BEGIN SELECT RAISE(ABORT, 'synthetic'); END").run()
  const late = person(`rae.late@${FILLED}`, 'Rae Late', { confirmed: false })
  await h.db.prepare(PREVIOUS_INSERT).bind(late.id, late.email, late.name, passwordHash, null, Date.now()).run()
  const failures = events('email_keys_fill_failed').length
  // A request that changes something runs the fill after its response.
  assert.equal((await h.signIn(h.client(), { email: 'nobody.t19@example.test', password: 'not a real account' })).status, 401)
  const [failed] = await waitFor(() => events('email_keys_fill_failed').length > failures && events('email_keys_fill_failed').slice(failures), 'email_keys_fill_failed')
  assert.deepEqual(Object.keys(failed).filter((name) => !['event', 'error', 'kind', 'code'].includes(name)), [], 'its class only')
  assert.doesNotMatch(JSON.stringify(failed), /synthetic|rae\.late|cher-19/, 'no message, no address')
  assert.equal(await keyOf(late.id), null)
  assert.deepEqual((await snapshot()).filter((row) => row.id !== late.id), keyed, 'the failed batch changed nothing')

  await h.db.prepare('DROP TRIGGER fail_email_keys').run()
  assert.deepEqual(await fill(), { keyed: 1, lines: [{ event: 'email_keys_filled', keyed: 1, remaining: 0 }] }, 'the next run keys it')
  assert.equal(await keyOf(late.id), `rae.late@${punycode(FILLED)}`)
  assert.equal((await fill()).keyed, 0)
})
