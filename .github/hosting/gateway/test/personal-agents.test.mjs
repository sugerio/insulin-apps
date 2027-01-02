// A person's own AI agents in a personal app that opts in (DESIGN.md §2.6, §5.2; SUG-11936): consent as the person with
// a fresh sign-in and the access they choose, a personal grant with its own codes and tokens, MCP as the person with
// that access and x-suger-client-id, refresh, revocation, Disconnect and Disconnect all, Account → AI agents, the
// notice, the cleanup, and every refusal: the flag off, the other kind of credential, another person, a lapsed account.
// `journal` opts in; `diary` doesn't (a connection from while it did is made by inserting its rows). Synthetic data only.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { APPS, PASSWORD, assertLimitersWorked, freshLimitWindow, startGateway, uniqueEmail } from './helpers/harness.mjs'
import { LOOPBACK, authorizeUrl, connect, form, json, pkce, registerClient, rpc, tool } from './helpers/oauth.mjs'
import { issuePersonalTokens } from '../src/db/personal.ts'
import { setUserStatus } from '../src/super/db.ts'

const DIARY = { name: 'diary', title: 'Diary', summary: 'A personal app that keeps AI agents out.', binding: 'APP_DIARY', personal: true }
const JOURNAL = { name: 'journal', title: 'Journal', summary: 'A personal app that lets AI agents in.', binding: 'APP_JOURNAL', personal: true, agentAccess: true }
const NOTEBOOK = { name: 'notebook', title: 'Notebook', summary: 'Another personal app that lets AI agents in.', binding: 'APP_NOTEBOOK', personal: true, agentAccess: true }
const SETUP = { apps: [...APPS, DIARY, JOURNAL, NOTEBOOK], stubBindings: ['APP_DIARY', 'APP_JOURNAL', 'APP_NOTEBOOK'] }
const OPERATOR = { id: 'operator-1', email: 'operator@example.test', name: 'Opal Operator' }
const MINUTE = 60 * 1000
const DAY = 24 * 60 * MINUTE

let h
let limited
before(async () => {
  h = await startGateway(SETUP)
  limited = await startGateway({ ...SETUP, appLimit: 3 })
})
after(async () => { await Promise.all([h?.close(), limited?.close()]) })

const sha256 = (text) => createHash('sha256').update(text).digest('hex')
const count = async (query, ...params) => (await h.sql(query, ...params))[0].n
const secret = (prefix) => `${prefix}${randomBytes(32).toString('base64url')}`
const unescape = (text) => text.replace(/&amp;/g, '&')
const consentToken = (text) => /name="request" value="(ia_rq_[A-Za-z0-9_-]{43})"/.exec(text)?.[1]
const refresh = (text) => /<meta http-equiv="refresh" content="0; url=([^"]+)"/.exec(text)?.[1]
const setFresh = (userId, ago) => h.sql('UPDATE sessions SET authenticated_at = ?2 WHERE user_id = ?1', userId, ago === null ? null : Date.now() - ago)

/** The consent page for `app` as `person` (whose session is fresh, from their confirmation link). */
async function consent(person, { app = 'journal', client, challenge, state = 'state-1', harness = h } = {}) {
  client ??= await registerClient(harness, { name: 'Personal Agent' })
  const pair = challenge ? { challenge } : pkce()
  const url = authorizeUrl(harness, { client, challenge: pair.challenge, state, resource: harness.url(app, '/mcp') })
  const page = await person.client.get(url)
  return { client, page, url, verifier: pair.verifier, token: consentToken(page.text) }
}

async function decide(person, token, fields = { decision: 'allow', access: 'VIEWER' }, harness = h) {
  const response = await person.client.post(harness.url('apex', '/oauth/authorize/decision'), { request: token, ...fields })
  const target = refresh(response.text)
  return { response, target: target ? new URL(unescape(target)) : null }
}

/** The whole flow for `person`: consent, Allow with `access`, the code for tokens. */
async function connectPersonal(person, { access = 'VIEWER', app = 'journal', name = 'Personal Agent', harness = h } = {}) {
  const client = await registerClient(harness, { name })
  const { token, verifier, page } = await consent(person, { app, client, harness })
  assert.ok(token, page.text.slice(0, 400))
  const { target } = await decide(person, token, { decision: 'allow', access }, harness)
  assert.ok(target, 'back to the client')
  const exchanged = await form(harness.client(), harness.url('apex', '/oauth/token'), {
    grant_type: 'authorization_code', code: target.searchParams.get('code'), code_verifier: verifier, client_id: client.client_id, redirect_uri: LOOPBACK,
  })
  assert.equal(exchanged.status, 200, exchanged.text)
  const [grant] = await harness.sql('SELECT id FROM personal_grants WHERE client_id = ?1', client.client_id)
  return { client, grantId: grant.id, code: target.searchParams.get('code'), ...exchanged.json }
}

const mcp = (token, app = 'journal', harness = h) => rpc(harness, token, 'tools/call', { name: 'whoami', arguments: {} }, { app })

/** A grant for `app` with a code, an access and a refresh token, made straight in the database (as if earlier). */
async function insertedGrant(person, { app = 'diary', access = 'VIEWER', harness = h } = {}) {
  const client = await registerClient(harness, { name: 'Earlier Agent' })
  const grantId = randomUUID()
  const [{ credential_version: version }] = await harness.sql('SELECT credential_version FROM users WHERE id = ?1', person.id)
  await harness.sql(`INSERT INTO personal_grants (id, client_id, user_id, app, access, credential_version, created_at, expires_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`, grantId, client.client_id, person.id, app, access, version, Date.now(), Date.now() + 30 * DAY)
  const { verifier, challenge } = pkce()
  const values = { code: secret('ia_pac_'), access: secret('ia_pat_'), refresh: secret('ia_prt_') }
  await harness.sql('INSERT INTO personal_codes (code_hash, grant_id, redirect_uri, code_challenge, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)',
    sha256(values.code), grantId, LOOPBACK, challenge, Date.now(), Date.now() + MINUTE)
  for (const kind of ['access', 'refresh']) {
    await harness.sql('INSERT INTO personal_grant_tokens (token_hash, grant_id, kind, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5)',
      sha256(values[kind]), grantId, kind, Date.now(), Date.now() + (kind === 'access' ? 60 * MINUTE : 30 * DAY))
  }
  return { client, grantId, verifier, ...values }
}

const exchange = (client, code, verifier, extra = {}) => form(h.client(), h.url('apex', '/oauth/token'), {
  grant_type: 'authorization_code', code, code_verifier: verifier, client_id: client.client_id, redirect_uri: LOOPBACK, ...extra,
})
const refreshWith = (client, token, harness = h) => form(harness.client(), harness.url('apex', '/oauth/token'), { grant_type: 'refresh_token', refresh_token: token, client_id: client.client_id })

test('T-CON-1, T-CON-2: an app that doesn\'t opt in answers 403 before any session; one that does signs in, confirms, then asks as the person, Viewer checked', async () => {
  const client = await registerClient(h)
  const { challenge } = pkce()
  const diary = await h.client().get(authorizeUrl(h, { client, challenge, resource: h.url('diary', '/mcp') }))
  assert.equal(diary.status, 403)
  assert.match(diary.text, /AI agents aren(?:'|&#x27;)t turned on for Diary/)
  const signedOut = await h.client().get(authorizeUrl(h, { client, challenge, resource: h.url('journal', '/mcp') }))
  assert.equal(signedOut.status, 302)
  assert.match(signedOut.location, /\/login\?return_to=/)
  const unconfirmed = await h.user()
  await h.sql('UPDATE users SET email_verified_at = NULL WHERE id = ?1', unconfirmed.id)
  const notice = await unconfirmed.client.get(authorizeUrl(h, { client, challenge, resource: h.url('journal', '/mcp') }))
  assert.notEqual(notice.status, 200)
  assert.equal(await count('SELECT COUNT(*) AS n FROM oauth_requests WHERE client_id = ?1', client.client_id), 0)

  const person = await h.user()
  await setFresh(person.id, 20 * MINUTE)
  const stale = await consent(person)
  assert.equal(stale.page.status, 303)
  const confirmUrl = new URL(stale.page.location, h.url('apex'))
  assert.equal(confirmUrl.pathname, '/account/confirm')
  assert.equal(h.url('apex', confirmUrl.searchParams.get('return')), stale.url, 'back to this very authorize URL')
  assert.equal(await count('SELECT COUNT(*) AS n FROM oauth_requests WHERE client_id = ?1', stale.client.client_id), 0, 'nothing stored yet')

  await setFresh(person.id, MINUTE)
  const { page, token } = await consent(person)
  assert.equal(page.status, 200)
  assert.match(page.text, /Allow Personal Agent to use Journal as you\?/)
  assert.doesNotMatch(page.text, /name="org_id"/, 'no organization')
  const radios = [...page.text.matchAll(/<input[^>]*name="access"[^>]*>/g)].map(([input]) => input)
  assert.equal(radios.length, 2)
  assert.match(radios[0], /type="radio"/)
  assert.match(radios[0], /value="VIEWER"/)
  assert.match(radios[0], /checked=""/, 'Viewer checked')
  assert.match(radios[1], /value="EDITOR"/)
  assert.doesNotMatch(radios[1], /checked/)
  assert.ok(token)
})

test("the consent page breaks a client's long name wherever it appears, so a name without spaces can't widen the page", async () => {
  // The client names itself: 100 characters without a space made the title and the loopback warning 1,500px wide.
  const has = (classes, name) => classes.split(' ').includes(name)
  const name = 'A'.repeat(100)
  const person = await h.user()
  const { page } = await consent(person, { client: await registerClient(h, { name }) })
  assert.equal(page.status, 200)
  const title = new RegExp(`<h1><span class="([^"]*)">Allow ${name} to use Journal as you\\?</span></h1>`).exec(page.text)?.[1]
  assert.ok(title, 'the title')
  assert.ok(has(title, '[overflow-wrap:anywhere]'), `the title: ${title}`)
  const warning = new RegExp(`<div data-slot="alert-description" class="([^"]*)">[^<]*connecting ${name} yourself`).exec(page.text)?.[1]
  assert.ok(warning, 'the loopback warning')
  assert.ok(has(warning, '[overflow-wrap:anywhere]'), `the warning: ${warning}`)
  const asking = new RegExp(`<dd class="([^"]*)">${name} <span`).exec(page.text)?.[1]
  assert.ok(asking && has(asking, '[overflow-wrap:anywhere]'), `App asking: ${asking}`)
})

test('T-CON-3, T-CON-4, T-CON-5: Allow as Viewer or Editor makes one grant and one code and ends the request; Deny ends it; a bad access leaves it open', async () => {
  const person = await h.user()
  for (const access of ['VIEWER', 'EDITOR']) {
    const { client, token } = await consent(person)
    const { target } = await decide(person, token, { decision: 'allow', access })
    assert.ok(target?.searchParams.get('code')?.startsWith('ia_pac_'), access)
    assert.equal(target.searchParams.get('state'), 'state-1')
    const grants = await h.sql('SELECT g.id, g.access, g.credential_version, u.credential_version AS version FROM personal_grants g JOIN users u ON u.id = g.user_id WHERE g.client_id = ?1', client.client_id)
    assert.equal(grants.length, 1)
    assert.equal(grants[0].access, access)
    assert.equal(grants[0].credential_version, grants[0].version)
    assert.equal(await count('SELECT COUNT(*) AS n FROM personal_codes WHERE grant_id = ?1', grants[0].id), 1)
    assert.equal(await count('SELECT COUNT(*) AS n FROM oauth_requests WHERE id_hash = ?1', sha256(token)), 0)
    assert.equal(await count('SELECT COUNT(*) AS n FROM oauth_grants WHERE client_id = ?1', client.client_id), 0, 'no organization grant')
  }
  const denied = await consent(person)
  const { target } = await decide(person, denied.token, { decision: 'deny' })
  assert.equal(target.searchParams.get('error'), 'access_denied')
  assert.equal(await count('SELECT COUNT(*) AS n FROM oauth_requests WHERE id_hash = ?1', sha256(denied.token)), 0)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_grants WHERE client_id = ?1', denied.client.client_id), 0)

  const open = await consent(person)
  for (const fields of [{ decision: 'allow' }, { decision: 'allow', access: 'ADMIN' }, { decision: 'allow', access: 'viewer' }]) {
    const { response } = await decide(person, open.token, fields)
    assert.equal(response.status, 400, JSON.stringify(fields))
    assert.equal(await count('SELECT COUNT(*) AS n FROM oauth_requests WHERE id_hash = ?1', sha256(open.token)), 1, 'still open')
  }
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_grants WHERE client_id = ?1', open.client.client_id), 0)
})

test('T-CON-6, T-CON-12: five minutes of freshness left at authorize, ten at Allow; a stale Allow goes through Confirm it\'s you to a new request, the old one left open', async () => {
  const person = await h.user()
  await setFresh(person.id, 5 * MINUTE + 1000)
  assert.equal((await consent(person)).page.status, 303, 'at 5 minutes 1 second: Confirm it\'s you first')
  await setFresh(person.id, 4 * MINUTE + 59_000)
  const { client, token, url } = await consent(person)
  assert.ok(token, 'at 4 minutes 59 seconds: the consent page')

  await setFresh(person.id, 10 * MINUTE + 1000)
  const stale = await decide(person, token)
  assert.equal(stale.response.status, 303)
  const back = new URL(stale.response.location, h.url('apex'))
  assert.equal(back.pathname, '/account/confirm')
  const rebuilt = new URL(back.searchParams.get('return'), h.url('apex'))
  const original = new URL(url)
  for (const name of ['client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'state', 'resource', 'response_type']) {
    assert.equal(rebuilt.searchParams.get(name), original.searchParams.get(name), name)
  }
  assert.equal(await count('SELECT COUNT(*) AS n FROM oauth_requests WHERE id_hash = ?1', sha256(token)), 1, 'the request stays open')
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_grants WHERE client_id = ?1', client.client_id), 0)

  // The whole sequence (T-CON-12): Confirm it's you shows its page (no redirect back), the password, then authorize
  // gives a new request, and Allow succeeds once.
  const confirmPage = await person.client.get(back.href)
  assert.equal(confirmPage.status, 200)
  const confirmed = await person.client.post(h.url('apex', '/account/confirm'), { return: back.searchParams.get('return'), password: PASSWORD })
  assert.equal(confirmed.status, 303)
  const again = await person.client.get(h.url('apex', confirmed.location))
  assert.equal(again.status, 200, again.text.slice(0, 200))
  const fresh = consentToken(again.text)
  assert.notEqual(fresh, token)
  assert.ok((await decide(person, fresh)).target)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_grants WHERE client_id = ?1', client.client_id), 1)

  // At 9 minutes 59 seconds, Allow still succeeds.
  const late = await consent(person)
  await setFresh(person.id, 9 * MINUTE + 59_000)
  assert.ok((await decide(person, late.token)).target)
})

test('T-CON-7, T-CON-11: an expired request, or one from another session of the person or another person\'s, is no longer open; both untouched', async () => {
  const person = await h.user()
  const { client, token } = await consent(person)
  const elsewhere = h.client()
  assert.equal((await h.signIn(elsewhere, { email: person.email })).status, 303)
  const stranger = await h.user()
  for (const other of [{ client: elsewhere }, stranger]) {
    const { response } = await decide(other, token)
    assert.equal(response.status, 400)
    assert.match(response.text, /no longer open/)
  }
  assert.equal(await count('SELECT COUNT(*) AS n FROM oauth_requests WHERE id_hash = ?1', sha256(token)), 1, 'untouched')
  await h.sql('UPDATE oauth_requests SET expires_at = ?2 WHERE id_hash = ?1', sha256(token), Date.now() - 1)
  assert.equal((await decide(person, token)).response.status, 400)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_grants WHERE client_id = ?1', client.client_id), 0)
})

test('T-CON-8, T-CON-9: two Allows at once, or Allow and Deny, have one outcome; the twenty-first agent is refused and its request left open', async () => {
  const person = await h.user()
  const { client, token } = await consent(person)
  const both = await Promise.all([decide(person, token), decide(person, token)])
  assert.equal(both.filter(({ target }) => target?.searchParams.get('code')).length, 1)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_grants WHERE client_id = ?1', client.client_id), 1)
  const mixed = await consent(person)
  const outcomes = await Promise.all([decide(person, mixed.token), decide(person, mixed.token, { decision: 'deny' })])
  assert.equal(outcomes.filter(({ target }) => target).length, 1, 'one of them, not both')
  assert.ok(await count('SELECT COUNT(*) AS n FROM personal_grants WHERE client_id = ?1', mixed.client.client_id) <= 1)

  const capped = await h.user()
  for (let n = 0; n < 18; n += 1) await insertedGrant(capped, { app: 'journal' })
  // Two Allows at once at 18: both fit; then at 20, the next is refused.
  const [a, b] = [await consent(capped), await consent(capped)]
  const racing = await Promise.all([decide(capped, a.token), decide(capped, b.token)])
  assert.equal(racing.filter(({ target }) => target).length, 2)
  const over = await consent(capped)
  const refused = await decide(capped, over.token)
  assert.equal(refused.response.status, 409)
  assert.match(refused.response.text, /You have 20 AI agents connected to Journal/)
  assert.equal(await count('SELECT COUNT(*) AS n FROM oauth_requests WHERE id_hash = ?1', sha256(over.token)), 1, 'still open')
  assert.equal(await count("SELECT COUNT(*) AS n FROM personal_grants WHERE user_id = ?1 AND app = 'journal'", capped.id), 20)
})

test('T-TOK-1, T-TOK-2: the code gives ia_pat_ and ia_prt_ (stored hashed) once, for its client, redirect URI, verifier and resource; refresh rotates; a reuse ends the grant', async () => {
  const person = await h.user()
  const client = await registerClient(h)
  const other = await registerClient(h)
  /** A fresh code and its verifier, and the grant it belongs to. */
  const newCode = async () => {
    const { token, verifier } = await consent(person, { client })
    const code = (await decide(person, token)).target.searchParams.get('code')
    const [{ grant_id: grantId }] = await h.sql('SELECT grant_id FROM personal_codes WHERE code_hash = ?1', sha256(code))
    return { code, verifier, grantId }
  }
  const first = await newCode()
  assert.equal((await exchange(client, first.code, first.verifier, { client_id: other.client_id })).json.error, 'invalid_grant', 'another client\'s')
  assert.deepEqual(await h.sql('SELECT used_at FROM personal_codes WHERE code_hash = ?1', sha256(first.code)), [{ used_at: null }], 'and left unused')
  for (const [extra, error] of [[{ redirect_uri: 'http://127.0.0.1:1/other' }, 'invalid_grant'], [{ code_verifier: 'x'.repeat(43) }, 'invalid_grant'], [{ resource: h.url('captable', '/mcp') }, 'invalid_target']]) {
    const spent = await newCode()
    assert.equal((await exchange(client, spent.code, spent.verifier, extra)).json.error, error, JSON.stringify(extra))
  }
  const issued = await exchange(client, first.code, first.verifier, { resource: h.url('journal', '/mcp') })
  assert.equal(issued.status, 200, issued.text)
  assert.match(issued.json.access_token, /^ia_pat_[A-Za-z0-9_-]{43}$/)
  assert.match(issued.json.refresh_token, /^ia_prt_[A-Za-z0-9_-]{43}$/)
  assert.equal(issued.json.expires_in, 3600)
  const stored = await h.sql('SELECT token_hash, kind FROM personal_grant_tokens WHERE grant_id = ?1 ORDER BY kind', first.grantId)
  assert.deepEqual(stored, [{ token_hash: sha256(issued.json.access_token), kind: 'access' }, { token_hash: sha256(issued.json.refresh_token), kind: 'refresh' }])
  assert.equal((await mcp(issued.json.access_token)).status, 200)

  const rotated = await refreshWith(client, issued.json.refresh_token)
  assert.equal(rotated.status, 200, rotated.text)
  assert.notEqual(rotated.json.refresh_token, issued.json.refresh_token)
  assert.equal((await refreshWith(other, rotated.json.refresh_token)).json.error, 'invalid_grant', 'another client\'s')
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_grants WHERE id = ?1', first.grantId), 1, 'another client changes nothing')
  assert.equal((await refreshWith(client, issued.json.refresh_token)).json.error, 'invalid_grant', 'reuse')
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_grants WHERE id = ?1', first.grantId), 0, 'the reuse ended the grant')
  assert.equal((await mcp(rotated.json.access_token)).status, 401)

  // A code used twice ends its grant.
  const replay = await newCode()
  assert.equal((await exchange(client, replay.code, replay.verifier)).status, 200)
  assert.equal((await exchange(client, replay.code, replay.verifier)).json.error, 'invalid_grant')
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_grants WHERE id = ?1', replay.grantId), 0)
})

test('T-MCP-1, T-HDR-4: as Viewer it reads and can\'t change; as Editor it changes; the app gets exactly the person, Viewer or Editor, mcp and the client id', async () => {
  const person = await h.user({ name: 'Vera Viewer' })
  const viewer = await connectPersonal(person)
  const whoami = (await tool(h, viewer.access_token, 'whoami', {}, { app: 'journal' })).structuredContent
  assert.deepEqual(whoami, {
    user: { id: person.id, name: 'Vera Viewer', email: person.email }, organization: null, personal: true, app: { name: 'journal', title: 'Journal' },
    role: 'VIEWER', roleLabel: 'Viewer', permissions: [], client: 'Personal Agent',
  })
  const init = await rpc(h, viewer.access_token, 'initialize', { protocolVersion: '2025-06-18' }, { app: 'journal' })
  assert.match(init.json.result.instructions, /as Vera Viewer, with the access they chose \(Viewer\)/)
  assert.equal((await tool(h, viewer.access_token, 'endpoints', {}, { app: 'journal' })).structuredContent.status, 200)
  const read = await json(h.client(), h.url('journal', '/mcp'), { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read', arguments: { path: '/api/echo' } } }, {
    Authorization: `Bearer ${viewer.access_token}`, 'x-suger-user-id': 'forged', 'x-suger-app-role': 'ADMIN', 'x-suger-client-id': 'mcp_forged',
  })
  const echoed = read.json.result.structuredContent
  assert.equal(echoed.status, 200)
  assert.deepEqual(Object.keys(echoed.body.headers).sort(), [
    'accept', 'origin', 'sec-fetch-site', 'user-agent', 'x-suger-access-via', 'x-suger-app-id', 'x-suger-app-role', 'x-suger-client-id',
    'x-suger-organization-id', 'x-suger-user-email', 'x-suger-user-id', 'x-suger-user-name',
  ])
  assert.deepEqual({ ...echoed.body.headers, accept: undefined, origin: undefined, 'sec-fetch-site': undefined }, {
    accept: undefined, origin: undefined, 'sec-fetch-site': undefined,
    'user-agent': 'Insulin Apps MCP: Personal Agent', 'x-suger-access-via': 'mcp', 'x-suger-app-id': 'insulin-apps-journal', 'x-suger-app-role': 'VIEWER',
    'x-suger-client-id': viewer.client.client_id, 'x-suger-organization-id': person.id, 'x-suger-user-email': encodeURIComponent(person.email),
    'x-suger-user-id': person.id, 'x-suger-user-name': encodeURIComponent('Vera Viewer'),
  })
  const change = (token) => tool(h, token, 'change', { method: 'POST', path: '/api/echo-body', body: { note: 'synthetic' } }, { app: 'journal' })
  assert.equal((await change(viewer.access_token)).structuredContent.status, 403, 'the app refuses a Viewer\'s change')
  const editor = await connectPersonal(person, { access: 'EDITOR' })
  assert.equal((await change(editor.access_token)).structuredContent.status, 200)
  assert.equal((await tool(h, editor.access_token, 'whoami', {}, { app: 'journal' })).structuredContent.role, 'EDITOR')
})

test('T-TOK-4, T-TOK-5: no kind confusion: a personal token works only at its personal app\'s /mcp, an organization\'s never reaches one, and a token is its grant\'s person\'s', async () => {
  const person = await h.user()
  const orgId = await h.org(person.client, 'Kind Org')
  const personal = await connectPersonal(person)
  const organization = await connect(h, person, orgId)
  assert.equal((await mcp(personal.access_token, 'captable')).status, 401, 'a personal token at an organization\'s app')
  assert.equal((await mcp(personal.access_token, 'notebook')).status, 401, 'at another personal app')
  assert.equal((await mcp(personal.access_token, 'diary')).json.error, 'agent_access_off', 'at a personal app that keeps agents out: refused first')
  assert.equal((await h.client().request(h.url('journal', '/api/echo'), { headers: { Authorization: `Bearer ${personal.access_token}` } })).status, 401, 'on /api/*')
  assert.equal((await mcp(organization.access_token, 'journal')).status, 401, 'an organization\'s token for another app')
  assert.equal((await mcp(personal.access_token)).status, 200)
  // A prefix swapped onto the other kind's value: nobody issued it.
  const swapped = `ia_at_${personal.access_token.slice('ia_pat_'.length)}`
  assert.equal((await mcp(swapped)).status, 401)
  assert.equal((await mcp(`ia_pat_${organization.access_token.slice('ia_at_'.length)}`, 'captable')).status, 401)
  assert.equal((await refreshWith(personal.client, `ia_rt_${personal.refresh_token.slice('ia_prt_'.length)}`)).json.error, 'invalid_grant')

  // An organization's grant, code, refresh token and API client for an app that is personal now: refused.
  const grantId = randomUUID()
  await h.sql('INSERT INTO oauth_grants (id, client_id, user_id, org_id, app, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)',
    grantId, personal.client.client_id, person.id, orgId, 'journal', Date.now(), Date.now() + DAY)
  const { verifier, challenge } = pkce()
  const orgCode = secret('ia_ac_')
  const orgAccess = secret('ia_at_')
  const orgRefresh = secret('ia_rt_')
  await h.sql('INSERT INTO oauth_codes (code_hash, grant_id, redirect_uri, code_challenge, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)', sha256(orgCode), grantId, LOOPBACK, challenge, Date.now(), Date.now() + MINUTE)
  for (const [value, kind] of [[orgAccess, 'access'], [orgRefresh, 'refresh']]) {
    await h.sql('INSERT INTO oauth_tokens (token_hash, kind, grant_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5)', sha256(value), kind, grantId, Date.now(), Date.now() + DAY)
  }
  assert.equal((await exchange(personal.client, orgCode, verifier)).json.error, 'invalid_grant')
  assert.equal((await refreshWith(personal.client, orgRefresh)).json.error, 'invalid_grant')
  const onPersonal = await mcp(orgAccess)
  assert.equal(onPersonal.status, 403)
  assert.equal(onPersonal.json.error, 'no_app_access')
  const accountId = randomUUID()
  const clientSecret = secret('ia_sk_')
  await h.sql(`INSERT INTO service_accounts (id, org_id, app, name, role, client_id, secret_hash, created_by, created_at, updated_at)
    VALUES (?1, ?2, 'journal', 'Old client', 'EDITOR', ?3, ?4, ?5, ?6, ?6)`, accountId, orgId, `ia_sa_${randomBytes(16).toString('base64url')}`, sha256(clientSecret), person.id, Date.now())
  const [{ client_id: saClientId }] = await h.sql('SELECT client_id FROM service_accounts WHERE id = ?1', accountId)
  const credentials = await form(h.client(), h.url('apex', '/oauth/token'), { grant_type: 'client_credentials' }, { Authorization: `Basic ${Buffer.from(`${saClientId}:${clientSecret}`).toString('base64')}` })
  assert.equal(credentials.status, 401)
  assert.equal(credentials.json.error, 'invalid_client')
  assert.equal(await count('SELECT COUNT(*) AS n FROM oauth_tokens WHERE service_account_id = ?1', accountId), 0, 'issued nothing')
  // One it was issued before the app became personal: refused at use, on /api/* and at /mcp alike, before anything is noted.
  const earlier = secret('ia_at_')
  await h.sql("INSERT INTO oauth_tokens (token_hash, kind, service_account_id, created_at, expires_at) VALUES (?1, 'access', ?2, ?3, ?4)", sha256(earlier), accountId, Date.now(), Date.now() + DAY)
  const api = await h.client().request(h.url('journal', '/api/echo'), { headers: { Authorization: `Bearer ${earlier}` } })
  assert.equal(api.status, 403)
  assert.equal(JSON.parse(api.text).error, 'no_app_access')
  assert.equal((await mcp(earlier)).json.error, 'no_app_access')
  assert.deepEqual(await h.sql('SELECT last_used_at FROM service_accounts WHERE id = ?1', accountId), [{ last_used_at: null }])

  // A token row pointing at another person's grant acts for that grant's person, never a column of its own.
  const other = await h.user({ name: 'Otto Other' })
  const theirs = await connectPersonal(other)
  const moved = secret('ia_pat_')
  await h.sql("INSERT INTO personal_grant_tokens (token_hash, grant_id, kind, created_at, expires_at) VALUES (?1, ?2, 'access', ?3, ?4)", sha256(moved), theirs.grantId, Date.now(), Date.now() + MINUTE * 60)
  assert.equal((await tool(h, moved, 'whoami', {}, { app: 'journal' })).structuredContent.user.id, other.id)
  assert.equal((await tool(h, personal.access_token, 'whoami', {}, { app: 'journal' })).structuredContent.user.id, person.id)
})

test('T-TOK-3, T-MCP-2, T-REV-1, T-CON-10: with the flag off nothing is used or consumed and every step refuses; revoke and Account still work', async () => {
  const person = await h.user()
  const earlier = await insertedGrant(person)
  const off = await mcp(earlier.access, 'diary')
  assert.equal(off.status, 403)
  assert.equal(off.json.error, 'agent_access_off')
  assert.match((await exchange(earlier.client, earlier.code, earlier.verifier)).json.error_description, /Diary no longer accepts AI agents/)
  assert.equal((await refreshWith(earlier.client, earlier.refresh)).json.error, 'invalid_grant')
  assert.deepEqual(await h.sql('SELECT used_at FROM personal_codes WHERE grant_id = ?1', earlier.grantId), [{ used_at: null }], 'the code is left unused')
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_grant_tokens WHERE grant_id = ?1 AND used_at IS NULL', earlier.grantId), 2, 'the refresh token too')
  // A pending consent for an app that turned agents off: Allow refused, the request left open.
  const client = await registerClient(h)
  const [session] = await h.sql('SELECT id_hash FROM sessions WHERE user_id = ?1', person.id)
  const request = secret('ia_rq_')
  await h.sql(`INSERT INTO oauth_requests (id_hash, session_hash, client_id, app, redirect_uri, code_challenge, state, created_at, expires_at)
    VALUES (?1, ?2, ?3, 'diary', ?4, ?5, NULL, ?6, ?7)`, sha256(request), session.id_hash, client.client_id, LOOPBACK, pkce().challenge, Date.now(), Date.now() + 10 * MINUTE)
  const refused = await decide(person, request)
  assert.equal(refused.response.status, 403)
  assert.equal(await count('SELECT COUNT(*) AS n FROM oauth_requests WHERE id_hash = ?1', sha256(request)), 1)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_grants WHERE client_id = ?1', client.client_id), 0)

  // Revoke works either way, and answers 200 whatever: another client's changes nothing; an access token ends itself; a refresh token its grant.
  const revoke = (token, clientId) => form(h.client(), h.url('apex', '/oauth/revoke'), { token, client_id: clientId })
  assert.equal((await revoke(earlier.access, client.client_id)).status, 200)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_grant_tokens WHERE token_hash = ?1', sha256(earlier.access)), 1, 'another client\'s revoke')
  assert.equal((await revoke(earlier.access, earlier.client.client_id)).status, 200)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_grant_tokens WHERE token_hash = ?1', sha256(earlier.access)), 0)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_grants WHERE id = ?1', earlier.grantId), 1, 'the grant stays')
  assert.equal((await revoke(earlier.refresh, earlier.client.client_id)).status, 200)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_grants WHERE id = ?1', earlier.grantId), 0)
  assert.equal((await revoke(secret('ia_pat_'), earlier.client.client_id)).status, 200, 'unknown: 200 too')

  // On an app that opts in, the same kind of rows (left unused while it was off) work.
  const resumed = await insertedGrant(person, { app: 'journal' })
  assert.equal((await mcp(resumed.access)).status, 200)
  assert.equal((await exchange(resumed.client, resumed.code, resumed.verifier)).status, 200)
})

test('T-MCP-2, N2: refused (401) after Disconnect, Disconnect all, Account\'s disconnect, a password change, two-step sign-in, a suspension (until reinstated), a Disable, deletion and expiry', async () => {
  const person = await h.user()
  const page = () => person.client.get(h.url('apex', '/apps/journal/settings/connect-ai'))
  const one = await connectPersonal(person)
  const listed = await page()
  assert.equal(listed.status, 200)
  assert.match(listed.text, /Your agents/)
  assert.match(listed.text, /Disconnect all/)
  assert.doesNotMatch(listed.text, /Everyone(?:'|&#x27;)s agents/)
  const disconnected = await person.client.post(h.url('apex', `/apps/journal/settings/connect-ai/agents/${one.grantId}/disconnect`), {})
  assert.equal(disconnected.status, 303)
  assert.equal(disconnected.location, '/apps/journal/settings/connect-ai?notice=disconnected')
  assert.equal((await mcp(one.access_token)).status, 401)
  assert.equal((await refreshWith(one.client, one.refresh_token)).json.error, 'invalid_grant')

  const [a, b] = [await connectPersonal(person), await connectPersonal(person)]
  const other = await h.user()
  const bystander = await connectPersonal(other)
  assert.equal((await person.client.post(h.url('apex', '/apps/journal/settings/connect-ai/agents/disconnect-all'), {})).location, '/apps/journal/settings/connect-ai?notice=disconnected-all')
  for (const agent of [a, b]) assert.equal((await mcp(agent.access_token)).status, 401)
  assert.equal((await mcp(bystander.access_token)).status, 200, 'only theirs')
  assert.equal((await person.client.post(h.url('apex', `/apps/journal/settings/connect-ai/agents/${bystander.grantId}/disconnect`), {})).status, 404, 'another person\'s grant')
  assert.equal((await mcp(bystander.access_token)).status, 200)

  const viaAccount = await connectPersonal(person)
  assert.equal((await person.client.post(h.url('apex', `/account/agents/personal/${viaAccount.grantId}/disconnect`), {})).location, '/account/agents?notice=disconnected')
  assert.equal((await mcp(viaAccount.access_token)).status, 401)

  const beforePassword = await connectPersonal(person)
  assert.equal((await person.client.post(h.url('apex', '/account/password'), { current_password: PASSWORD, password: 'another synthetic password' })).status, 303)
  assert.equal((await mcp(beforePassword.access_token)).status, 401, 'a password change')
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_grants WHERE user_id = ?1', person.id), 0)

  // A suspension refuses, and reinstating gives it back; a Disable ends it for good.
  const held = await connectPersonal(other)
  await setUserStatus(h.db, { userId: other.id, status: 'suspended', reason: 'Synthetic check', operator: OPERATOR, label: other.email, now: Date.now() })
  assert.equal((await mcp(held.access_token)).status, 401, 'suspended')
  assert.equal((await refreshWith(held.client, held.refresh_token)).json.error, 'invalid_grant')
  await setUserStatus(h.db, { userId: other.id, status: 'active', reason: 'Synthetic check', operator: OPERATOR, label: other.email, now: Date.now() })
  assert.equal((await mcp(held.access_token)).status, 200, 'reinstated: it works again')
  await setUserStatus(h.db, { userId: other.id, status: 'disabled', reason: 'Synthetic check', operator: OPERATOR, label: other.email, now: Date.now() })
  await setUserStatus(h.db, { userId: other.id, status: 'active', reason: 'Synthetic check', operator: OPERATOR, label: other.email, now: Date.now() })
  assert.equal((await mcp(held.access_token)).status, 401, 'disabled, then reinstated: still refused')
  assert.equal((await mcp(bystander.access_token)).status, 401)

  // Unconfirmed, expired, deleted.
  const third = await h.user()
  const lapsed = await connectPersonal(third)
  await h.sql('UPDATE users SET email_verified_at = NULL WHERE id = ?1', third.id)
  assert.equal((await mcp(lapsed.access_token)).status, 401, 'unconfirmed')
  await h.sql('UPDATE users SET email_verified_at = ?2 WHERE id = ?1', third.id, Date.now())
  assert.equal((await mcp(lapsed.access_token)).status, 200)
  await h.sql('UPDATE personal_grants SET expires_at = ?2 WHERE id = ?1', lapsed.grantId, Date.now() - 1)
  assert.equal((await mcp(lapsed.access_token)).status, 401, 'expired')
  const gone = await connectPersonal(third)
  await h.sql('DELETE FROM users WHERE id = ?1', third.id)
  assert.equal((await mcp(gone.access_token)).status, 401, 'deleted')
})

test('T-MCP-2: turning two-step sign-in on or off ends the person\'s agents too (a credential change)', async () => {
  const person = await h.user()
  const agent = await connectPersonal(person)
  assert.equal((await person.client.post(h.url('auth', '/account/security/setup'), { password: PASSWORD })).status, 303)
  const page = await person.client.get(h.url('auth', '/account/security'))
  const key = /<code[^>]*>([A-Z2-7 ]+)<\/code>/.exec(page.text)[1].replaceAll(' ', '')
  const { base32Decode, hotp, timeStep } = await import('../src/auth/totp.ts')
  assert.equal((await person.client.post(h.url('auth', '/account/security/enable'), { code: await hotp(base32Decode(key), timeStep(Date.now()) - 1), password: PASSWORD })).status, 200)
  assert.equal((await mcp(agent.access_token)).status, 401)
})

test('T-MCP-3: no app_orgs row for the person, and the agents\' rate is per person and app, apart from their browser and other apps', async () => {
  const person = await limited.user()
  const agent = await connectPersonal(person, { harness: limited })
  await freshLimitWindow()
  const statuses = []
  for (let n = 0; n < 4; n += 1) statuses.push((await mcp(agent.access_token, 'journal', limited)).status)
  assertLimitersWorked(limited)
  assert.deepEqual(statuses, [200, 200, 200, 429])
  assert.equal((await person.client.get(limited.url('journal', '/api/echo'))).status, 200, 'the person\'s browser is unaffected')
  assert.equal((await limited.sql("SELECT COUNT(*) AS n FROM app_orgs WHERE org_id = ?1", person.id))[0].n, 0)
  assert.equal((await h.sql("SELECT COUNT(*) AS n FROM app_orgs WHERE app = 'journal'"))[0].n, 0)
})

test('T-NAV-8..10, T-ACC-1: the Connect AI page lists only the person\'s own live agents for that app; Account lists personal and organization agents, and disconnects with the flag off', async () => {
  const person = await h.user()
  const orgId = await h.org(person.client, 'Agents Org')
  const none = await person.client.get(h.url('apex', '/account/agents'))
  assert.doesNotMatch(none.text, /Personal apps/, 'with none, as today')
  const mine = await connectPersonal(person, { name: 'Mine Agent' })
  const other = await h.user()
  await connectPersonal(other, { name: 'Theirs Agent' })
  const expired = await connectPersonal(person, { name: 'Expired Agent' })
  await h.sql('UPDATE personal_grants SET expires_at = ?2 WHERE id = ?1', expired.grantId, Date.now() - 1)
  const page = await person.client.get(h.url('apex', '/apps/journal/settings/connect-ai'))
  assert.match(page.text, /Mine Agent/)
  assert.doesNotMatch(page.text, /Theirs Agent|Expired Agent/)
  assert.match(page.text, /data-slot="app-menu"/)
  assert.doesNotMatch(page.text, /data-slot="org-switcher"/)

  await connect(h, person, orgId, { name: 'Org Agent' })
  const off = await insertedGrant(person)
  const account = await person.client.get(h.url('apex', '/account/agents'))
  assert.match(account.text, /Personal apps/)
  assert.match(account.text, /Mine Agent/)
  assert.match(account.text, /Org Agent/)
  assert.match(account.text, /Off: Diary has AI agents turned off/)
  assert.equal((await person.client.post(h.url('apex', `/account/agents/personal/${off.grantId}/disconnect`), {})).status, 303)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_grants WHERE id = ?1', off.grantId), 0)
  assert.equal((await person.client.post(h.url('apex', `/account/agents/personal/${randomUUID()}/disconnect`), {})).status, 404)
  // An organization's owner sees none of them under OAuth clients, and can't end one.
  const clients = await person.client.get(h.url('apex', `/settings/oauth-clients?org=${orgId}`))
  assert.doesNotMatch(clients.text, /Mine Agent/)
  assert.equal(mine.grantId.length, 36)
})

test('T-MAIL-1: one e-mail per agent connected, none for a losing Allow; a capped send leaves the grant, logging no address', async () => {
  const person = await h.user({ name: 'Mia Mail' })
  const before = (await h.mails(person.email)).length
  const { token } = await consent(person)
  await Promise.all([decide(person, token), decide(person, token)])
  const mails = await h.waitForMail(person.email, before + 1)
  await new Promise((accept) => setTimeout(accept, 200))
  assert.equal((await h.mails(person.email)).length, before + 1)
  const mail = mails.at(-1)
  assert.equal(mail.subject, 'An AI agent can now use Journal as you')
  assert.match(mail.text, /Personal Agent \(the name the agent gave itself\) was connected to Journal as you on .+ UTC, with Viewer access/)
  assert.match(mail.text, /\/apps\/journal\/settings\/connect-ai/)
  // No plain-text address runs into punctuation: a mail client that links it would take a comma in (a 404).
  const addresses = mail.text.match(/https?:\/\/\S+/g) ?? []
  assert.ok(addresses.includes(h.url('apex', '/apps/journal/settings/connect-ai')), mail.text)
  for (const address of addresses) assert.doesNotMatch(address, /[,.;:!?)]$/, address)
  // The recipient's cap reached: the grant stands.
  for (let n = 0; n < 60; n += 1) await h.sql("INSERT INTO mail_log (recipient_hash, kind, org_id, created_at) VALUES (?1, 'verify_email', NULL, ?2)", sha256(person.email), Date.now())
  const capped = await consent(person)
  assert.ok((await decide(person, capped.token)).target)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_grants WHERE client_id = ?1', capped.client.client_id), 1)
  assert.match(h.logText(), /"event":"mail_capped","kind":"agent_connected"/)
  assert.ok(!h.logText().includes(person.email), 'no address in the log')
})

test('T-HK-1..5: the cleanup keeps a client that has a grant of either kind or a request, deletes an idle one, and deletes expired personal rows', async () => {
  const person = await h.user()
  const orgId = await h.org(person.client, 'Cleanup Org')
  const personal = await connectPersonal(person)
  const organization = await connect(h, person, orgId)
  const both = await registerClient(h)
  const idle = await registerClient(h)
  const pending = await consent(person)
  const bothGrant = randomUUID()
  await h.sql('INSERT INTO oauth_grants (id, client_id, user_id, org_id, app, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)', bothGrant, both.client_id, person.id, orgId, 'captable', Date.now(), Date.now() + DAY)
  const [{ credential_version: version }] = await h.sql('SELECT credential_version FROM users WHERE id = ?1', person.id)
  await h.sql(`INSERT INTO personal_grants (id, client_id, user_id, app, access, credential_version, created_at, expires_at) VALUES (?1, ?2, ?3, 'journal', 'VIEWER', ?4, ?5, ?6)`,
    randomUUID(), both.client_id, person.id, version, Date.now(), Date.now() + DAY)
  const expired = await insertedGrant(person, { app: 'journal' })
  await h.sql('UPDATE personal_grants SET expires_at = ?2 WHERE id = ?1', expired.grantId, Date.now() - 1)
  await h.sql('UPDATE personal_codes SET expires_at = ?2 WHERE grant_id = ?1', personal.grantId, Date.now() - 1)
  await h.sql(`INSERT INTO session_confirmations (session_hash, user_id, credential_version, method, request_hash, return_to, created_at, expires_at)
    SELECT id_hash, user_id, credential_version, 'google', ?2, '/account', ?3, ?3 FROM sessions WHERE user_id = ?1 LIMIT 1`, person.id, sha256(randomUUID()), Date.now() - 1)
  // Every client is two days old.
  await h.sql('UPDATE oauth_clients SET created_at = ?1', Date.now() - 2 * DAY)
  const result = await (await h.mf.getWorker('gateway')).scheduled({ cron: '17 3 * * *' })
  assert.equal(result.outcome, 'ok')
  const kept = async (id) => count('SELECT COUNT(*) AS n FROM oauth_clients WHERE id = ?1', id)
  assert.equal(await kept(personal.client.client_id), 1, 'a personal grant keeps its client')
  assert.equal(await kept(organization.client.client_id), 1)
  assert.equal(await kept(both.client_id), 1)
  assert.equal(await kept(pending.client.client_id), 1, 'a pending request keeps its client')
  assert.equal(await kept(idle.client_id), 0, 'an idle one goes')
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_grants WHERE id = ?1', expired.grantId), 0)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_codes WHERE grant_id = ?1', personal.grantId), 0)
  assert.equal(await count('SELECT COUNT(*) AS n FROM session_confirmations WHERE user_id = ?1', person.id), 0)
  assert.equal((await mcp(personal.access_token)).status, 200, 'a live agent keeps working')
})

test('T-TOK-6, T-TOK-7: an unconfirmed, suspended or disabled account gets no tokens; a grant ended between redemption and issue gets none; two refreshes at once end it', async () => {
  for (const status of ['unconfirmed', 'suspended', 'disabled']) {
    const person = await h.user()
    const agent = await insertedGrant(person, { app: 'journal' })
    if (status === 'unconfirmed') await h.sql('UPDATE users SET email_verified_at = NULL WHERE id = ?1', person.id)
    else await h.sql('UPDATE users SET status = ?2 WHERE id = ?1', person.id, status)
    assert.equal((await exchange(agent.client, agent.code, agent.verifier)).json.error, 'invalid_grant', status)
    assert.equal((await refreshWith(agent.client, agent.refresh)).json.error, 'invalid_grant', status)
    assert.equal((await mcp(agent.access)).status, 401, status)
  }
  const person = await h.user()
  const agent = await insertedGrant(person, { app: 'journal' })
  await h.sql('DELETE FROM personal_grants WHERE id = ?1', agent.grantId)
  assert.equal(await issuePersonalTokens(h.db, { accessHash: sha256('a'), refreshHash: sha256('b'), grantId: agent.grantId, now: Date.now(), accessExpiresAt: Date.now() + MINUTE }), null)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_grant_tokens WHERE token_hash IN (?1, ?2)', sha256('a'), sha256('b')), 0)
  const racing = await insertedGrant(person, { app: 'journal' })
  const both = await Promise.all([refreshWith(racing.client, racing.refresh), refreshWith(racing.client, racing.refresh)])
  assert.equal(both.filter((response) => response.status === 200).length, 1)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_grants WHERE id = ?1', racing.grantId), 0, 'the second is a reuse, which ends the grant')
})
