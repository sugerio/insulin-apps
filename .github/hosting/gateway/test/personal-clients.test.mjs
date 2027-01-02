// A person's own API clients in a personal app that opts in (DESIGN.md §2.6, §5.3.2; SUG-12303): the API access page as
// the person with a fresh sign-in for every new secret, client credentials with prefixes of their own, the app's API as
// the person with the access they chose and x-suger-client-id, rotation, revocation, New secret after a credential
// change, the cap of five, the notice, the cleanup, and every refusal: the flag off, the other kind of credential,
// another person, a lapsed account, a secret that ended. Each refusal starts from the same client, secret or token
// working. `journal` and `notebook` opt in; `diary` doesn't (a client from while it did is made by inserting its row).
// Synthetic data only.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { APPS, assertLimitersWorked, startGateway } from './helpers/harness.mjs'
import { form, registerClient } from './helpers/oauth.mjs'
import { setUserStatus } from '../src/super/db.ts'
import { housekeeping } from '../src/housekeeping.ts'

const DIARY = { name: 'diary', title: 'Diary', summary: 'A personal app that keeps API clients out.', binding: 'APP_DIARY', personal: true }
const JOURNAL = { name: 'journal', title: 'Journal', summary: 'A personal app that lets API clients in.', binding: 'APP_JOURNAL', personal: true, agentAccess: true }
const NOTEBOOK = { name: 'notebook', title: 'Notebook', summary: 'Another personal app that lets API clients in.', binding: 'APP_NOTEBOOK', personal: true, agentAccess: true }
const SETUP = { apps: [...APPS, DIARY, JOURNAL, NOTEBOOK], stubBindings: ['APP_DIARY', 'APP_JOURNAL', 'APP_NOTEBOOK'] }
const OPERATOR = { id: 'operator-1', email: 'operator@example.test', name: 'Opal Operator' }
const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

let h
before(async () => { h = await startGateway(SETUP) })
after(async () => { await h?.close() })

const sha256 = (text) => createHash('sha256').update(text).digest('hex')
const count = async (query, ...params) => (await h.sql(query, ...params))[0].n
const secret = (prefix) => `${prefix}${randomBytes(32).toString('base64url')}`
const clientIdOf = () => `ia_psa_${randomBytes(16).toString('base64url')}`
const setFresh = (userId, ago, harness = h) => harness.sql('UPDATE sessions SET authenticated_at = ?2 WHERE user_id = ?1', userId, ago === null ? null : Date.now() - ago)
const apiPage = (app = 'journal', harness = h) => harness.url('apex', `/apps/${app}/settings/api`)
const unescape = (text) => text.replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/&quot;/g, '"')

/** The client id and secret on a secret card (the response to the POST that made them). */
function secretCard(text) {
  const clientId = /<dt[^>]*>Client id<\/dt><dd><code[^>]*>(ia_psa_[A-Za-z0-9_-]{22})<\/code>/.exec(text)?.[1]
  const value = /<dt[^>]*>Client secret<\/dt><dd><code[^>]*>(ia_psk_[A-Za-z0-9_-]{43})<\/code>/.exec(text)?.[1]
  return { clientId, secret: value }
}

/** Create on the API access page as `person` (fresh from their confirmation link, unless a test says otherwise). */
async function create(person, { app = 'journal', name = 'Example Program', access = 'VIEWER', harness = h } = {}) {
  const page = await person.client.post(harness.url('apex', `/apps/${app}/settings/api/clients`), { name, access })
  const card = secretCard(page.text)
  const [row] = card.clientId ? await harness.sql('SELECT id FROM personal_clients WHERE client_id = ?1', card.clientId) : []
  return { page, id: row?.id, ...card }
}

/** A client made as `person` and asserted, with its id, client id and secret. */
async function created(person, options = {}) {
  const made = await create(person, options)
  assert.equal(made.page.status, 200, made.page.text.slice(0, 400))
  assert.ok(made.clientId && made.secret && made.id, 'the secret card')
  return made
}

const post = (person, id, action, fields = {}, app = 'journal') =>
  person.client.post(h.url('apex', `/apps/${app}/settings/api/clients/${id}${action ? `/${action}` : ''}`), fields)

/** The token endpoint with a client's credentials: HTTP Basic, or in the body. */
function tokenFor(clientId, clientSecret, { resource, body = false, harness = h } = {}) {
  const fields = { grant_type: 'client_credentials', ...(resource ? { resource } : {}) }
  if (body) return form(harness.client(), harness.url('apex', '/oauth/token'), { ...fields, client_id: clientId, client_secret: clientSecret })
  return form(harness.client(), harness.url('apex', '/oauth/token'), fields, { Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}` })
}

async function accessToken(made, options = {}) {
  const response = await tokenFor(made.clientId, made.secret, options)
  assert.equal(response.status, 200, response.text)
  return response.json.access_token
}

/** A call to an app's API with a bearer token; the stub echoes what it received. */
async function call(token, { app = 'journal', path = '/api/echo', method = 'GET', headers = {}, harness = h } = {}) {
  const response = await harness.client().request(harness.url(app, path), { method, headers: { Authorization: `Bearer ${token}`, ...headers } })
  return { ...response, json: response.headers.get('content-type')?.includes('json') ? JSON.parse(response.text) : null }
}

/** A client for `app` made straight in the database (as if earlier, or while the app opted in), with its secret. */
async function inserted(person, { app = 'diary', access = 'VIEWER', harness = h } = {}) {
  const [{ credential_version: version }] = await harness.sql('SELECT credential_version FROM users WHERE id = ?1', person.id)
  const made = { id: randomUUID(), clientId: clientIdOf(), secret: secret('ia_psk_') }
  await harness.sql(`INSERT INTO personal_clients (id, user_id, app, name, access, client_id, secret_hash, credential_version, created_at)
    VALUES (?1, ?2, ?3, 'Earlier Program', ?4, ?5, ?6, ?7, ?8)`, made.id, person.id, app, access, made.clientId, sha256(made.secret), version, Date.now())
  return made
}

test('T-PAGE-2, T-CC-1: Create shows the secret once, Viewer by default; the secret issues a one-hour token with no refresh token, Basic or in the body; only hashes are stored', async () => {
  const person = await h.user({ name: 'Cleo Creator' })
  const made = await created(person)
  assert.equal(made.page.headers.get('cache-control'), 'no-store')
  assert.match(made.page.text, /Example Program is ready: copy the secret now/)
  const [row] = await h.sql('SELECT * FROM personal_clients WHERE id = ?1', made.id)
  const [{ credential_version: version }] = await h.sql('SELECT credential_version FROM users WHERE id = ?1', person.id)
  assert.equal(row.user_id, person.id)
  assert.equal(row.app, 'journal')
  assert.equal(row.access, 'VIEWER')
  assert.equal(row.secret_hash, sha256(made.secret))
  assert.equal(row.needs_secret, 0)
  assert.equal(row.credential_version, version)
  assert.equal(row.previous_secret_hash, null)
  assert.ok(!JSON.stringify(row).includes(made.secret), 'no secret stored')
  assert.equal(await count('SELECT COUNT(*) AS n FROM service_accounts WHERE client_id = ?1', made.clientId), 0, 'no service account')
  const reloaded = await person.client.get(apiPage())
  assert.equal(reloaded.status, 200)
  assert.ok(reloaded.text.includes(made.clientId), 'the client id is listed')
  assert.ok(!reloaded.text.includes(made.secret), 'the secret is never shown again')

  for (const body of [false, true]) {
    const issued = await tokenFor(made.clientId, made.secret, { body })
    assert.equal(issued.status, 200, issued.text)
    assert.match(issued.json.access_token, /^ia_pct_[A-Za-z0-9_-]{43}$/)
    assert.equal(issued.json.token_type, 'Bearer')
    assert.equal(issued.json.expires_in, 3600)
    assert.equal(issued.json.refresh_token, undefined)
    assert.equal(issued.json.scope, undefined)
    const [token] = await h.sql('SELECT * FROM personal_client_tokens WHERE token_hash = ?1', sha256(issued.json.access_token))
    assert.equal(token.personal_client_id, made.id)
    assert.equal(token.kind, 'access')
    assert.equal(token.client_secret_hash, sha256(made.secret))
    assert.ok(Math.abs(token.expires_at - token.created_at - HOUR) < 1000)
  }
  assert.match(h.logText(), new RegExp(`"event":"oauth_personal_client_token".*"client":"${made.id}"`))
})

test('T-USE-1, T-USE-6: the app receives the person, VIEWER, the client id and its name, the caller\'s own headers, and nothing forged or of an organization', async () => {
  const person = await h.user({ name: 'Uma User' })
  const made = await created(person, { name: 'Zoë’s Tax Script' })
  const token = await accessToken(made)
  const echoed = await call(token, {
    headers: {
      'X-Example': 'kept', 'x-suger-app-role': 'ADMIN', 'x-suger-client-id': 'forged', 'x-suger-org-role': 'OWNER', Cookie: 'insulin_session=stolen',
      Origin: 'https://evil.example.test', Referer: 'https://evil.example.test/', 'Sec-Fetch-Site': 'cross-site', 'User-Agent': 'Forged Agent',
    },
  })
  assert.equal(echoed.status, 200, echoed.text)
  const headers = echoed.json.headers
  assert.equal(headers['x-suger-user-id'], person.id)
  assert.equal(headers['x-suger-organization-id'], person.id, 'the person is the tenant')
  assert.equal(headers['x-suger-app-id'], 'insulin-apps-journal')
  assert.equal(headers['x-suger-app-role'], 'VIEWER')
  assert.equal(headers['x-suger-access-via'], 'api')
  assert.equal(headers['x-suger-client-id'], made.clientId)
  assert.equal(decodeURIComponent(headers['x-suger-user-email']), person.email)
  assert.equal(decodeURIComponent(headers['x-suger-user-name']), 'Uma User')
  assert.equal(headers['user-agent'], 'Insulin Apps API: Zo??s Tax Script', 'the client\'s name, never the person\'s; non-ASCII as ?')
  assert.equal(headers['x-example'], 'kept')
  assert.equal(headers.origin, h.url('journal', '/').replace(/\/$/, ''))
  assert.equal(headers['sec-fetch-site'], 'same-origin')
  for (const name of ['x-suger-app-permissions', 'x-suger-org-role', 'x-suger-member-lookup', 'x-suger-tenant-proof', 'authorization', 'cookie', 'referer']) {
    assert.equal(headers[name], undefined, name)
  }
  assert.doesNotMatch(JSON.stringify(headers), /service-accounts\.invalid/)

  // Outside /api/, and the platform's /api/__suger/: refused before anything; the app's Set-Cookie never reaches a machine.
  for (const path of ['/settings', '/api/__suger/health', '/']) {
    const refused = await call(token, { path })
    assert.equal(refused.status, 401, path)
    assert.equal(refused.json.error, 'invalid_request')
  }
  const cookies = await call(token, { path: '/api/../set-cookies' })
  assert.equal(cookies.status, 401)
  assert.equal(await count('SELECT COUNT(*) AS n FROM app_orgs WHERE org_id = ?1', person.id), 0, 'no organization notes the use')
})

test('T-USE-2: the same headers for a person in no organization and for every organization role', async () => {
  const owner = await h.user()
  const orgId = await h.org(owner.client, 'Roles Org')
  const people = [{ role: 'NONE', person: await h.user() }, { role: 'OWNER', person: owner }]
  for (const role of ['ADMIN', 'EDITOR', 'VIEWER']) {
    const person = await h.user()
    await h.join(owner, orgId, person, role)
    people.push({ role, person })
  }
  for (const { role, person } of people) {
    await setFresh(person.id, MINUTE)
    const made = await created(person, { access: 'EDITOR' })
    const echoed = await call(await accessToken(made))
    assert.equal(echoed.status, 200, role)
    const headers = echoed.json.headers
    assert.equal(headers['x-suger-organization-id'], person.id, role)
    assert.equal(headers['x-suger-app-role'], 'EDITOR', role)
    assert.equal(headers['x-suger-org-role'], undefined, role)
    assert.equal(headers['x-suger-client-id'], made.clientId, role)
  }
})

test('T-USE-3, T-PAGE-7: a Viewer\'s change is refused by the app; raised to Editor (fresh) the same token changes; lowered (not fresh) the next change is refused', async () => {
  const person = await h.user()
  const made = await created(person, { name: 'Writer' })
  const token = await accessToken(made)
  assert.equal((await call(token)).status, 200, 'a Viewer reads')
  assert.equal((await call(token, { method: 'POST', path: '/api/echo' })).status, 403, 'a Viewer doesn\'t change')

  // Raising needs a fresh sign-in: without one, Confirm it's you, nothing changed.
  await setFresh(person.id, 20 * MINUTE)
  const stale = await post(person, made.id, '', { name: 'Writer', access: 'EDITOR' })
  assert.equal(stale.status, 303)
  assert.equal(new URL(stale.location, h.url('apex')).pathname, '/account/confirm')
  assert.equal((await h.sql('SELECT access FROM personal_clients WHERE id = ?1', made.id))[0].access, 'VIEWER')
  // Renaming doesn't.
  const renamed = await post(person, made.id, '', { name: 'Writer Renamed', access: 'VIEWER' })
  assert.equal(renamed.status, 303)
  assert.match(renamed.location, /notice=client-saved/)
  assert.equal((await h.sql('SELECT name FROM personal_clients WHERE id = ?1', made.id))[0].name, 'Writer Renamed')

  await setFresh(person.id, MINUTE)
  const raised = await post(person, made.id, '', { name: 'Writer Renamed', access: 'EDITOR' })
  assert.equal(raised.status, 303)
  assert.equal((await h.sql('SELECT access FROM personal_clients WHERE id = ?1', made.id))[0].access, 'EDITOR')
  assert.equal((await call(token, { method: 'POST', path: '/api/echo' })).status, 200, 'the same token, at the new access')
  assert.equal((await call(token)).json.headers['x-suger-app-role'], 'EDITOR')
  // Saving an Editor unchanged is a rename, with no fresh sign-in needed.
  await setFresh(person.id, 20 * MINUTE)
  assert.equal((await post(person, made.id, '', { name: 'Writer Renamed', access: 'EDITOR' })).status, 303)
  const lowered = await post(person, made.id, '', { name: 'Writer Renamed', access: 'VIEWER' })
  assert.equal(lowered.status, 303)
  assert.equal((await call(token, { method: 'POST', path: '/api/echo' })).status, 403, 'lowered: the next change is refused')
  // A name or access that doesn't validate: 400, nothing stored.
  assert.equal((await post(person, made.id, '', { name: '', access: 'VIEWER' })).status, 400)
  assert.equal((await post(person, made.id, '', { name: 'Admin', access: 'ADMIN' })).status, 400)
  assert.equal((await h.sql('SELECT name, access FROM personal_clients WHERE id = ?1', made.id))[0].access, 'VIEWER')
})

test('T-CC-2, T-PAGE-6, T-USE-4: Rotate keeps the previous secret for 24 hours; a second rotation or Revoke previous secret now ends it and its tokens at once; a current token survives', async () => {
  const person = await h.user()
  const first = await created(person, { name: 'Rotator' })
  const firstToken = await accessToken(first)
  const rotated = await post(person, first.id, 'rotate')
  assert.equal(rotated.status, 200)
  assert.equal(rotated.headers.get('cache-control'), 'no-store')
  assert.match(unescape(rotated.text), /Rotator has a new secret/)
  assert.match(rotated.text, /The previous secret keeps working until \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC/)
  const second = { ...first, ...secretCard(rotated.text) }
  assert.equal(second.clientId, first.clientId, 'the client id stays')
  assert.notEqual(second.secret, first.secret)
  // Both secrets issue; the first secret's token still works, and so does a new one from it.
  const secondToken = await accessToken(second)
  const previousToken = await accessToken(first)
  assert.equal((await call(firstToken)).status, 200)
  assert.equal((await call(previousToken)).status, 200)
  assert.match((await person.client.get(apiPage())).text, /The previous secret works until/)

  // A second rotation pushes the first secret out: it and its tokens stop at once.
  const again = await post(person, first.id, 'rotate')
  assert.match(again.text, /The secret before it stopped working now/)
  const third = { ...first, ...secretCard(again.text) }
  assert.equal((await tokenFor(first.clientId, first.secret)).status, 401)
  assert.equal((await call(firstToken)).status, 401)
  assert.equal((await call(previousToken)).status, 401)
  assert.equal((await call(secondToken)).status, 200, 'the second secret is the previous one now')
  assert.equal((await call(await accessToken(third))).status, 200)

  // Revoke previous secret now: the second secret and its token stop; the current one's token survives.
  const thirdToken = await accessToken(third)
  const revoked = await post(person, first.id, 'revoke-previous')
  assert.equal(revoked.status, 303)
  assert.match(revoked.location, /notice=previous-revoked/)
  assert.equal((await tokenFor(second.clientId, second.secret)).status, 401)
  assert.equal((await call(secondToken)).status, 401)
  assert.equal((await call(thirdToken)).status, 200)
  assert.deepEqual(await h.sql('SELECT previous_secret_hash, previous_secret_expires_at FROM personal_clients WHERE id = ?1', first.id), [{ previous_secret_hash: null, previous_secret_expires_at: null }])
  const none = await post(person, first.id, 'revoke-previous')
  assert.equal(none.status, 303)
  assert.match(none.location, /notice=no-previous/)

  // The previous secret's 24 hours: within them it issues, after them neither it nor its tokens work.
  const fourth = { ...first, ...secretCard((await post(person, first.id, 'rotate')).text) }
  const lastToken = await accessToken(third)
  assert.equal((await call(await accessToken(fourth))).status, 200)
  await h.sql('UPDATE personal_clients SET previous_secret_expires_at = ?2 WHERE id = ?1', first.id, Date.now() - 1)
  assert.equal((await tokenFor(third.clientId, third.secret)).status, 401)
  assert.equal((await call(lastToken)).status, 401)
})

test('T-CC-3: the other kind of id or secret, a malformed or unknown id, a wrong secret: 401 invalid_client, with no fallback to service accounts', async () => {
  const person = await h.user()
  const made = await created(person)
  assert.equal((await tokenFor(made.clientId, made.secret)).status, 200, 'the client works')
  const owner = await h.user()
  const orgId = await h.org(owner.client, 'Fallback Org')
  const org = await owner.client.post(h.url('apex', '/apps/captable/settings/api/clients'), { org_id: orgId, name: 'Org Client', role: 'VIEWER' })
  const orgId_ = /(ia_sa_[A-Za-z0-9_-]{22})/.exec(org.text)[1]
  const orgSecret = /(ia_sk_[A-Za-z0-9_-]{43})/.exec(org.text)[1]
  assert.equal((await tokenFor(orgId_, orgSecret)).status, 200, 'the service account works')
  for (const [id, value, label] of [
    [made.clientId, orgSecret, 'ia_psa_ with an ia_sk_'],
    [made.clientId, `ia_sk_${made.secret.slice(7)}`, 'ia_psa_ with its own secret as ia_sk_'],
    [orgId_, made.secret, 'ia_sa_ with an ia_psk_'],
    [orgId_, `ia_psk_${orgSecret.slice(6)}`, 'ia_sa_ with its own secret as ia_psk_'],
    [`${made.clientId}x`, made.secret, 'a malformed ia_psa_'],
    [made.clientId.slice(0, -1), made.secret, 'a short ia_psa_'],
    [clientIdOf(), made.secret, 'an unknown ia_psa_'],
    [made.clientId, secret('ia_psk_'), 'a wrong secret'],
  ]) {
    const refused = await tokenFor(id, value)
    assert.equal(refused.status, 401, label)
    assert.equal(refused.json.error, 'invalid_client', label)
  }
  assert.doesNotMatch(h.logText(), /oauth_personal_client_token.*ia_ps/, 'no client id in a log line')
})

test('T-CC-5, T-USE-4, T-MIG3-3 (live): a password change leaves every client needing a new secret; New secret keeps its id and works', async () => {
  const person = await h.user()
  const made = await created(person, { name: 'Recoverer' })
  const other = await created(person, { app: 'notebook', name: 'Elsewhere' })
  const token = await accessToken(made)
  assert.equal((await call(token)).status, 200)
  const changed = await person.client.post(h.url('apex', '/account/password'), { current_password: 'correct horse battery staple', password: 'another long synthetic passphrase' })
  assert.equal(changed.status, 303, changed.text.slice(0, 300))
  for (const id of [made.id, other.id]) {
    assert.deepEqual(await h.sql('SELECT needs_secret, secret_hash, previous_secret_hash FROM personal_clients WHERE id = ?1', id), [{ needs_secret: 1, secret_hash: null, previous_secret_hash: null }])
  }
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_client_tokens WHERE personal_client_id = ?1', made.id), 0)
  assert.equal((await tokenFor(made.clientId, made.secret)).status, 401)
  assert.equal((await call(token)).status, 401)
  const listed = await person.client.get(apiPage())
  assert.match(listed.text, /Needs a new secret/)
  assert.match(listed.text, /its client id stays the same/)
  // Rotate is refused on a client that needs a new secret; New secret makes one, under the new credential version.
  await setFresh(person.id, MINUTE)
  assert.equal((await post(person, made.id, 'rotate')).status, 409)
  const renewed = await post(person, made.id, 'new-secret')
  assert.equal(renewed.status, 200, renewed.text.slice(0, 300))
  const card = secretCard(renewed.text)
  assert.equal(card.clientId, made.clientId, 'the client id stays')
  assert.equal((await call(await accessToken({ ...made, ...card }))).status, 200)
  const [{ credential_version: version }] = await h.sql('SELECT credential_version FROM users WHERE id = ?1', person.id)
  assert.equal((await h.sql('SELECT credential_version FROM personal_clients WHERE id = ?1', made.id))[0].credential_version, version)
  assert.equal((await post(person, made.id, 'new-secret')).status, 409, 'New secret only for a client that needs one')
})

test('T-CC-6: resource is the app\'s origin, with or without a slash; its MCP server or another app is invalid_target', async () => {
  const person = await h.user()
  const made = await created(person)
  for (const resource of [h.url('journal', '/'), h.url('journal', '/').replace(/\/$/, '')]) {
    assert.equal((await tokenFor(made.clientId, made.secret, { resource })).status, 200, resource)
  }
  for (const resource of [h.url('journal', '/mcp'), h.url('notebook', '/'), h.url('captable', '/')]) {
    const refused = await tokenFor(made.clientId, made.secret, { resource })
    assert.equal(refused.status, 400, resource)
    assert.equal(refused.json.error, 'invalid_target', resource)
  }
})

test('T-CC-7, T-USE-7: suspended (until reinstated), disabled, unconfirmed, deleted, or made under an older credential version: no token, and its tokens refused', async () => {
  const person = await h.user()
  const made = await created(person)
  const token = await accessToken(made)
  await setUserStatus(h.db, { userId: person.id, status: 'suspended', reason: 'Synthetic check', operator: OPERATOR, label: person.email, now: Date.now() })
  assert.equal((await tokenFor(made.clientId, made.secret)).status, 401)
  assert.equal((await call(token)).status, 401)
  await setUserStatus(h.db, { userId: person.id, status: 'active', reason: 'Synthetic check', operator: OPERATOR, label: person.email, now: Date.now() })
  assert.equal((await call(token)).status, 200, 'reinstated: the same unexpired token works again')
  assert.equal((await tokenFor(made.clientId, made.secret)).status, 200)

  await h.sql('UPDATE users SET email_verified_at = NULL WHERE id = ?1', person.id)
  assert.equal((await tokenFor(made.clientId, made.secret)).status, 401)
  assert.equal((await call(token)).status, 401)
  await h.sql('UPDATE users SET email_verified_at = ?2 WHERE id = ?1', person.id, Date.now())
  assert.equal((await call(token)).status, 200)

  // A client older than the account's credential version, with the trigger out of the way: the comparison alone refuses.
  await h.sql('DROP TRIGGER users_credential_change_drops_personal_client_secrets')
  try {
    await h.sql('UPDATE users SET credential_version = credential_version + 1 WHERE id = ?1', person.id)
    assert.equal((await h.sql('SELECT secret_hash FROM personal_clients WHERE id = ?1', made.id))[0].secret_hash, sha256(made.secret), 'the secret is still there')
    assert.equal(await count('SELECT COUNT(*) AS n FROM personal_client_tokens WHERE personal_client_id = ?1', made.id), 2)
    assert.equal((await tokenFor(made.clientId, made.secret)).status, 401)
    assert.equal((await call(token)).status, 401)
  } finally {
    await h.sql("CREATE TRIGGER users_credential_change_drops_personal_client_secrets AFTER UPDATE OF credential_version ON users WHEN NEW.credential_version <> OLD.credential_version BEGIN DELETE FROM personal_client_tokens WHERE personal_client_id IN (SELECT id FROM personal_clients WHERE user_id = NEW.id); UPDATE personal_clients SET secret_hash = NULL, previous_secret_hash = NULL, previous_secret_expires_at = NULL, needs_secret = 1 WHERE user_id = NEW.id; END")
  }

  const disabled = await h.user()
  const gone = await created(disabled)
  const goneToken = await accessToken(gone)
  await setUserStatus(h.db, { userId: disabled.id, status: 'disabled', reason: 'Synthetic check', operator: OPERATOR, label: disabled.email, now: Date.now() })
  assert.equal((await tokenFor(gone.clientId, gone.secret)).status, 401)
  assert.equal((await call(goneToken)).status, 401)

  const deleted = await h.user()
  const lost = await created(deleted)
  const lostToken = await accessToken(lost)
  await h.sql('DELETE FROM users WHERE id = ?1', deleted.id)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_clients WHERE user_id = ?1', deleted.id), 0)
  assert.equal((await tokenFor(lost.clientId, lost.secret)).status, 401)
  assert.equal((await call(lostToken)).status, 401)
})

test('T-USE-7: last used, and the person\'s last activity, are written at most hourly', async () => {
  const person = await h.user()
  const made = await created(person)
  const token = await accessToken(made)
  assert.equal((await call(token)).status, 200)
  let row
  for (let attempt = 0; attempt < 50 && !row?.last_used_at; attempt += 1) {
    [row] = await h.sql('SELECT last_used_at FROM personal_clients WHERE id = ?1', made.id)
    if (!row.last_used_at) await new Promise((accept) => setTimeout(accept, 20))
  }
  assert.ok(row.last_used_at, 'touched')
  await h.sql('UPDATE personal_clients SET last_used_at = ?2 WHERE id = ?1', made.id, Date.now() - 10 * MINUTE)
  const before = (await h.sql('SELECT last_used_at FROM personal_clients WHERE id = ?1', made.id))[0].last_used_at
  assert.equal((await call(token)).status, 200)
  await new Promise((accept) => setTimeout(accept, 100))
  assert.equal((await h.sql('SELECT last_used_at FROM personal_clients WHERE id = ?1', made.id))[0].last_used_at, before, 'not again within the hour')
})

test('T-CC-8, T-USE-5: kind confusion at use: a personal token on an organization\'s app, /mcp, an app that keeps clients out, another personal app; a service token on a personal app; an agent\'s token on /api', async () => {
  const person = await h.user()
  const made = await created(person)
  const token = await accessToken(made)
  assert.equal((await call(token)).status, 200, 'it works on journal')
  await h.sql('UPDATE personal_clients SET last_used_at = ?2 WHERE id = ?1', made.id, Date.now() - 2 * HOUR)

  const org = await call(token, { app: 'captable' })
  assert.equal(org.status, 401)
  assert.equal(org.json.error, 'invalid_token')
  assert.match(org.headers.get('www-authenticate'), /resource_metadata=/)
  const mcp = await h.client().request(h.url('journal', '/mcp'), {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  })
  assert.equal(mcp.status, 401, 'the MCP server never takes a personal client\'s token')
  const diary = await call(token, { app: 'diary' })
  assert.equal(diary.status, 403)
  assert.equal(diary.json.error, 'agent_access_off')
  assert.equal((await call(token, { app: 'notebook' })).status, 401, 'another personal app that opts in')
  await new Promise((accept) => setTimeout(accept, 100))
  assert.ok((await h.sql('SELECT last_used_at FROM personal_clients WHERE id = ?1', made.id))[0].last_used_at < Date.now() - HOUR, 'nothing touched by the refusals')

  // A service account row naming journal, put in the test database: refused at issuance, and its token at use.
  const owner = await h.user()
  const orgId = await h.org(owner.client, 'Confused Org')
  const saSecret = secret('ia_sk_')
  const saClient = `ia_sa_${randomBytes(16).toString('base64url')}`
  const saId = randomUUID()
  await h.sql(`INSERT INTO service_accounts (id, org_id, app, name, role, client_id, secret_hash, created_by, created_at, updated_at)
    VALUES (?1, ?2, 'journal', 'Stray Account', 'VIEWER', ?3, ?4, ?5, ?6, ?6)`, saId, orgId, saClient, sha256(saSecret), owner.id, Date.now())
  assert.equal((await tokenFor(saClient, saSecret)).status, 401)
  const saToken = secret('ia_at_')
  await h.sql(`INSERT INTO oauth_tokens (token_hash, kind, grant_id, service_account_id, client_secret_hash, created_at, expires_at)
    VALUES (?1, 'access', NULL, ?2, ?3, ?4, ?5)`, sha256(saToken), saId, sha256(saSecret), Date.now(), Date.now() + HOUR)
  const sa = await call(saToken)
  assert.equal(sa.status, 403)
  assert.equal(sa.json.error, 'no_app_access')
  // An agent's token on the API, and a personal client's token as a refresh token.
  assert.equal((await call(secret('ia_pat_'))).status, 401)
  const asRefresh = await form(h.client(), h.url('apex', '/oauth/token'), { grant_type: 'refresh_token', refresh_token: token, client_id: made.clientId })
  assert.equal(asRefresh.json.error, 'invalid_grant')
})

test('T-CC-4: while an app keeps API clients out, the token endpoint compares no secret and counts no failure; on an app that lets them in, the same client works', async () => {
  const limited = await startGateway({ ...SETUP, authLimit: 3 })
  try {
    const person = await limited.user()
    const off = await inserted(person, { harness: limited })
    // Each request from its own IP, so only the per-client failure count can refuse.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const refused = await tokenFor(off.clientId, secret('ia_psk_'), { harness: limited })
      assert.equal(refused.status, 401, `attempt ${attempt}`)
      assert.equal(refused.json.error, 'invalid_client')
      assert.match(refused.json.error_description, /API access for Diary is turned off/)
    }
    const right = await tokenFor(off.clientId, off.secret, { harness: limited })
    assert.equal(right.status, 401)
    assert.match(right.json.error_description, /turned off/)
    assert.doesNotMatch(limited.logText(), /oauth_personal_client_token/)

    // The control: on an app that lets clients in, the same wrong secrets reach the failure count at that request.
    const on = await inserted(person, { app: 'journal', harness: limited })
    const answers = []
    for (let attempt = 0; attempt < 4; attempt += 1) answers.push((await tokenFor(on.clientId, secret('ia_psk_'), { harness: limited })).json.error)
    assert.deepEqual(answers, ['invalid_client', 'invalid_client', 'invalid_client', 'slow_down'])
    // A mixed pair counts too.
    const mixed = []
    for (let attempt = 0; attempt < 4; attempt += 1) mixed.push((await tokenFor(on.clientId, secret('ia_sk_'), { harness: limited })).json.error)
    assert.equal(mixed.at(-1), 'slow_down')

    // On again (the flag is read at every step): the client that was refused issues, with its secret.
    await limited.sql("UPDATE personal_clients SET app = 'journal' WHERE id = ?1", off.id)
    const issued = await tokenFor(off.clientId, off.secret, { harness: limited })
    assert.equal(issued.status, 200, issued.text)
    assertLimitersWorked(limited)
  } finally {
    await limited.close()
  }
})

test('T-USE-5 (flag): a token of an app that stops letting clients in is refused 403, and works again when it does', async () => {
  const person = await h.user()
  const made = await inserted(person, { app: 'journal' })
  const token = await accessToken(made)
  assert.equal((await call(token)).status, 200)
  await h.sql("UPDATE personal_clients SET app = 'diary' WHERE id = ?1", made.id)
  const refused = await call(token, { app: 'diary' })
  assert.equal(refused.status, 403)
  assert.equal(refused.json.error, 'agent_access_off')
  await h.sql("UPDATE personal_clients SET app = 'journal' WHERE id = ?1", made.id)
  assert.equal((await call(token)).status, 200)
})

test('T-REV2-1..3: /oauth/revoke ends a token with its own client\'s current or previous secret, nothing otherwise, 200 {} every time, whether or not the app lets clients in', async () => {
  const person = await h.user()
  const made = await created(person)
  const revoke = (token, fields, headers = {}) => form(h.client(), h.url('apex', '/oauth/revoke'), { token, ...fields }, headers)
  const basic = (id, value) => ({ Authorization: `Basic ${Buffer.from(`${id}:${value}`).toString('base64')}` })
  const other = await created(await h.user())
  const mine = await accessToken(made)
  for (const [fields, headers, label] of [
    [{ client_id: other.clientId, client_secret: other.secret }, {}, 'another client\'s credentials'],
    [{ client_id: made.clientId }, {}, 'only a client id'],
    [{ client_id: made.clientId, client_secret: secret('ia_psk_') }, {}, 'a wrong secret'],
    [{}, basic(made.clientId, `ia_sk_${made.secret.slice(7)}`), 'its secret as the other kind'],
  ]) {
    const answer = await revoke(mine, fields, headers)
    assert.equal(answer.status, 200, label)
    assert.equal(answer.text, '{}', label)
    assert.equal((await call(mine)).status, 200, `${label}: nothing gone`)
  }
  const done = await revoke(mine, {}, basic(made.clientId, made.secret))
  assert.equal(done.text, '{}')
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_client_tokens WHERE token_hash = ?1', sha256(mine)), 0)
  assert.equal((await call(mine)).status, 401)
  assert.match(h.logText(), new RegExp(`"event":"oauth_revoked".*"kind":"personal_client".*"client":"${made.id}"`))
  // With the previous secret, within its 24 hours.
  const rotated = { ...made, ...secretCard((await post(person, made.id, 'rotate')).text) }
  const next = await accessToken(rotated)
  assert.equal((await revoke(next, { client_id: made.clientId, client_secret: made.secret })).text, '{}')
  assert.equal((await call(next)).status, 401)
  // An app that keeps clients out: revocation still works. An unknown token: 200 too.
  const off = await inserted(person, { app: 'journal' })
  const offToken = await accessToken(off)
  await h.sql("UPDATE personal_clients SET app = 'diary' WHERE id = ?1", off.id)
  assert.equal((await revoke(offToken, { client_id: off.clientId, client_secret: off.secret })).text, '{}')
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_client_tokens WHERE token_hash = ?1', sha256(offToken)), 0)
  assert.equal((await revoke(secret('ia_pct_'), { client_id: made.clientId, client_secret: rotated.secret })).text, '{}')
})

test('T-PAGE-1: the same page for a person in no organization and for each organization role: their own clients for this app only, the app menu, no switcher', async () => {
  const owner = await h.user()
  const orgId = await h.org(owner.client, 'Page Org')
  const people = [await h.user(), owner]
  for (const role of ['ADMIN', 'EDITOR', 'VIEWER']) {
    const person = await h.user()
    await h.join(owner, orgId, person, role)
    people.push(person)
  }
  const stranger = await created(await h.user(), { name: 'Stranger Program' })
  for (const person of people) {
    await setFresh(person.id, MINUTE)
    const mine = await created(person, { name: 'Mine Program' })
    const elsewhere = await created(person, { app: 'notebook', name: 'Notebook Program' })
    const page = await person.client.get(apiPage())
    assert.equal(page.status, 200)
    assert.match(page.text, /<title>API access · Journal/)
    assert.doesNotMatch(page.text, /data-slot="org-switcher"/)
    assert.equal((page.text.match(/data-slot="app-menu"/g) ?? []).length, 2, 'the app menu, wide and narrow')
    assert.ok(page.text.includes(mine.clientId))
    assert.ok(!page.text.includes(elsewhere.clientId), 'another app\'s client isn\'t listed')
    assert.ok(!page.text.includes(stranger.clientId), 'nobody else\'s')
    assert.doesNotMatch(page.text, /name="org_id"/, 'no organization in any form')
    assert.match(page.text, /At most 5 API clients for Journal; you have 1\./)
    assert.match(page.text, /keep the secret in a secret store/)
  }
})

test('T-PAGE-3: Create, Rotate, New secret and a raise need a sign-in in the last ten minutes, checked to the second', async () => {
  const person = await h.user()
  const made = await created(person)
  const needy = await created(person, { name: 'Needy' })
  await h.sql('UPDATE personal_clients SET secret_hash = NULL, needs_secret = 1 WHERE id = ?1', needy.id)
  const writes = {
    create: () => person.client.post(h.url('apex', '/apps/journal/settings/api/clients'), { name: 'Later', access: 'VIEWER' }),
    rotate: () => post(person, made.id, 'rotate'),
    'new-secret': () => post(person, needy.id, 'new-secret'),
    raise: () => post(person, made.id, '', { name: 'Example Program', access: 'EDITOR' }),
  }
  const state = async () => JSON.stringify(await h.sql('SELECT id, access, secret_hash, needs_secret FROM personal_clients WHERE user_id = ?1 ORDER BY id', person.id))
  for (const [ago, label] of [[null, 'never'], [10 * MINUTE, 'exactly ten minutes'], [10 * MINUTE + 1000, 'ten minutes and a second'], [-MINUTE, 'in the future']]) {
    await setFresh(person.id, ago)
    for (const [name, write] of Object.entries(writes)) {
      const before = await state()
      const refused = await write()
      assert.equal(refused.status, 303, `${name}, ${label}`)
      assert.equal(new URL(refused.location, h.url('apex')).pathname, '/account/confirm', `${name}, ${label}`)
      assert.equal(new URL(refused.location, h.url('apex')).searchParams.get('return'), '/apps/journal/settings/api')
      assert.equal(await state(), before, `${name}, ${label}: nothing changed`)
    }
  }
  for (const [name, write] of Object.entries(writes)) {
    await setFresh(person.id, 9 * MINUTE + 59 * 1000)
    const done = await write()
    assert.ok(done.status === 200 || (done.status === 303 && !done.location.includes('/account/confirm')), `${name}: ${done.status} ${done.location}`)
  }
  assert.equal((await h.sql('SELECT access FROM personal_clients WHERE id = ?1', made.id))[0].access, 'EDITOR')
  // Freshness is told before the client's state: Rotate on a client that needs a new secret, and New secret on one
  // that doesn't, both go to Confirm it's you first when the session isn't fresh.
  await setFresh(person.id, 20 * MINUTE)
  assert.equal(new URL((await post(person, needy.id, 'rotate')).location, h.url('apex')).pathname, '/account/confirm')
  assert.equal(new URL((await post(person, made.id, 'new-secret')).location, h.url('apex')).pathname, '/account/confirm')
  // The page offers the writes only with at least five minutes left, and Confirm it's you otherwise.
  await setFresh(person.id, 6 * MINUTE)
  const page = await person.client.get(apiPage())
  assert.match(page.text, /Confirm it(&#x27;|')s you to create or replace a secret/)
  assert.doesNotMatch(page.text, />Rotate secret</)
  await setFresh(person.id, MINUTE)
  assert.match((await person.client.get(apiPage())).text, />Rotate secret</)
})

test("T-PAGE-3 (narrow): without a fresh sign-in, Confirm it's you wraps, so the page fits a 320px window", async () => {
  // Kept on one line by the button's whitespace-nowrap, the link was 380px wide and the page scrolled sideways at 320px.
  const has = (classes, name) => classes.split(' ').includes(name)
  const person = await h.user()
  await setFresh(person.id, 20 * MINUTE)
  const page = await person.client.get(apiPage())
  assert.equal(page.status, 200)
  const link = /<a class="([^"]*)" href="\/account\/confirm\?return=[^"]*">Confirm it(?:&#x27;|')s you to create or replace a secret<\/a>/.exec(page.text)?.[1]
  assert.ok(link, "the Confirm it's you link")
  for (const wanted of ['whitespace-normal', 'max-w-full', 'h-auto', 'min-h-8']) assert.ok(has(link, wanted), `${wanted}: ${link}`)
  assert.doesNotMatch(link, /whitespace-nowrap|(?:^| )h-8(?: |$)/, link)
})

test('T-PAGE-4: at most five clients per person and app; the sixth is refused with the page', async () => {
  const person = await h.user()
  for (let n = 1; n <= 5; n += 1) await created(person, { name: `Program ${n}` })
  const sixth = await create(person, { name: 'Program 6' })
  assert.equal(sixth.page.status, 409)
  assert.match(sixth.page.text, /You have 5 API clients for Journal\. Delete one, then try again\./)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_clients WHERE user_id = ?1 AND app = ?2', person.id, 'journal'), 5)
  assert.doesNotMatch((await person.client.get(apiPage())).text, />Create</, 'no form at five')
  await created(person, { app: 'notebook' })
})

test('T-PAGE-8, T-PAGE-9: another person\'s client id, and the person\'s own client of another app, are 404 on every POST; signed out, nothing changes', async () => {
  const owner = await h.user()
  const mine = await created(owner)
  const elsewhere = await created(owner, { app: 'notebook' })
  const intruder = await h.user()
  const before = JSON.stringify(await h.sql('SELECT * FROM personal_clients WHERE user_id = ?1 ORDER BY id', owner.id))
  for (const [action, fields] of [['', { name: 'Taken', access: 'EDITOR' }], ['rotate', {}], ['new-secret', {}], ['revoke-previous', {}], ['delete', {}]]) {
    assert.equal((await post(intruder, mine.id, action, fields)).status, 404, `another person's: ${action}`)
    assert.equal((await post(owner, elsewhere.id, action, fields)).status, 404, `another app's: ${action}`)
    const signedOut = await h.client().post(h.url('apex', `/apps/journal/settings/api/clients/${mine.id}${action ? `/${action}` : ''}`), fields)
    assert.equal(signedOut.status, 303, `signed out: ${action}`)
    assert.match(signedOut.location, /\/login/)
    const crossSite = await h.client().post(h.url('apex', `/apps/journal/settings/api/clients/${mine.id}${action ? `/${action}` : ''}`), fields, { origin: 'https://evil.example.test' })
    assert.equal(crossSite.status, 403, `the Origin check first: ${action}`)
  }
  // Without a fresh sign-in, another person's id is still the same 404, never Confirm it's you.
  await setFresh(intruder.id, 20 * MINUTE)
  for (const action of ['rotate', 'new-secret']) assert.equal((await post(intruder, mine.id, action)).status, 404, `stale, another person's: ${action}`)
  assert.equal((await post(intruder, randomUUID(), 'rotate')).status, 404, 'stale, unknown')
  assert.equal(JSON.stringify(await h.sql('SELECT * FROM personal_clients WHERE user_id = ?1 ORDER BY id', owner.id)), before)
  const signedOut = await h.client().get(apiPage())
  assert.equal(signedOut.status, 302)
  assert.match(signedOut.location, /\/login\?return_to=/)
  assert.equal((await h.client().post(h.url('apex', '/apps/journal/settings/api/clients'), { name: 'Nobody', access: 'VIEWER' })).status, 303)
  // Unconfirmed: the verify notice, not the page.
  const unconfirmed = await h.user()
  await h.sql('UPDATE users SET email_verified_at = NULL WHERE id = ?1', unconfirmed.id)
  assert.notEqual((await unconfirmed.client.get(apiPage())).status, 200)
})

test('T-PAGE-9: a session that ends between loading the request and its write changes nothing, and Sign in again comes back to the page', async () => {
  const person = await h.user()
  const made = await created(person)
  const [{ id_hash: session }] = await h.sql('SELECT id_hash FROM sessions WHERE user_id = ?1', person.id)
  // The request loads the session, touching it (last seen over an hour ago), and then it ends before the write, as a
  // sign-out in another tab would: a trigger on that touch, for this session only.
  await h.sql('UPDATE sessions SET last_seen_at = ?2 WHERE id_hash = ?1', session, Date.now() - 2 * HOUR)
  await h.sql(`CREATE TRIGGER test_session_ends_mid_request AFTER UPDATE OF last_seen_at ON sessions WHEN NEW.id_hash = '${session}' BEGIN UPDATE sessions SET expires_at = 1 WHERE id_hash = NEW.id_hash; END`)
  try {
    const before = JSON.stringify(await h.sql('SELECT * FROM personal_clients WHERE id = ?1', made.id))
    const ended = await post(person, made.id, 'delete')
    assert.equal(ended.status, 409, ended.text.slice(0, 400))
    assert.match(ended.text, /Your session ended or your sign-in details changed: sign in again/)
    assert.equal(JSON.stringify(await h.sql('SELECT * FROM personal_clients WHERE id = ?1', made.id)), before, 'nothing changed')
    const href = unescape(/href="([^"]*\/login\?return_to=[^"]*)"/.exec(ended.text)?.[1] ?? '')
    const back = apiPage()
    assert.equal(new URL(href, h.url('apex', '/')).searchParams.get('return_to'), back)
    const login = await h.client().get(new URL(href, h.url('apex', '/')).href)
    assert.ok(unescape(login.text).includes(`name="return_to" value="${back}"`), 'the sign-in comes back to the API access page')
  } finally {
    await h.sql('DROP TRIGGER test_session_ends_mid_request')
  }
})

test('T-PAGE-10: an organization app\'s page is as before, and New secret is a 404 there', async () => {
  const owner = await h.user()
  const orgId = await h.org(owner.client, 'Org Page Org')
  const page = await owner.client.get(apiPage('captable'))
  assert.equal(page.status, 200)
  assert.match(page.text, /OAuth clients/)
  assert.match(page.text, /data-slot="org-switcher"/)
  const created = await owner.client.post(h.url('apex', '/apps/captable/settings/api/clients'), { org_id: orgId, name: 'Org Program', role: 'VIEWER' })
  assert.equal(created.status, 200)
  const [account] = await h.sql('SELECT id FROM service_accounts WHERE org_id = ?1', orgId)
  assert.equal((await owner.client.post(h.url('apex', `/apps/captable/settings/api/clients/${account.id}/new-secret`), { org_id: orgId })).status, 404)
})

test('T-USE-4, Delete: a client and its tokens go at once', async () => {
  const person = await h.user()
  const made = await created(person)
  const token = await accessToken(made)
  const deleted = await post(person, made.id, 'delete')
  assert.equal(deleted.status, 303)
  assert.match(deleted.location, /notice=client-deleted/)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_clients WHERE id = ?1', made.id), 0)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_client_tokens WHERE personal_client_id = ?1', made.id), 0)
  assert.equal((await tokenFor(made.clientId, made.secret)).status, 401)
  assert.equal((await call(token)).status, 401)
  assert.equal((await post(person, made.id, 'delete')).status, 404)
})

/** An AI agent of `person` for journal (G2), with an access token, made straight in the database. */
async function agentToken(person, harness) {
  const client = await registerClient(harness, { name: 'Rate Agent' })
  const grant = randomUUID()
  const [{ credential_version: version }] = await harness.sql('SELECT credential_version FROM users WHERE id = ?1', person.id)
  await harness.sql(`INSERT INTO personal_grants (id, client_id, user_id, app, access, credential_version, created_at, expires_at)
    VALUES (?1, ?2, ?3, 'journal', 'VIEWER', ?4, ?5, ?6)`, grant, client.client_id, person.id, version, Date.now(), Date.now() + DAY)
  const token = secret('ia_pat_')
  await harness.sql("INSERT INTO personal_grant_tokens (token_hash, grant_id, kind, created_at, expires_at) VALUES (?1, ?2, 'access', ?3, ?4)", sha256(token), grant, Date.now(), Date.now() + HOUR)
  return token
}

const mcpList = (token, harness) => harness.client().request(harness.url('journal', '/mcp'), {
  method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
})

test('T-RATE-1: a person\'s API clients and their agents share one rate per app, apart from their browser and other apps', async () => {
  const limited = await startGateway({ ...SETUP, appLimit: 3 })
  try {
    const person = await limited.user()
    const one = await created(person, { harness: limited })
    const two = await created(person, { name: 'Second Program', harness: limited })
    const agent = await agentToken(person, limited)
    const oneToken = await accessToken(one, { harness: limited })
    const twoToken = await accessToken(two, { harness: limited })
    // Two API clients and an agent, three requests in all: the third, on mcp, is the last the rate allows.
    assert.equal((await call(oneToken, { harness: limited })).status, 200)
    assert.equal((await call(twoToken, { harness: limited })).status, 200)
    assert.equal((await mcpList(agent, limited)).status, 200)
    const limitedCall = await call(oneToken, { harness: limited })
    assert.equal(limitedCall.status, 429, 'the API after the agent\'s request')
    assert.equal(limitedCall.headers.get('retry-after'), '60')
    assert.equal(limitedCall.json.error, 'rate_limited')
    assert.equal((await mcpList(agent, limited)).status, 429, 'and the agent after the API\'s')
    const elsewhere = await created(person, { app: 'notebook', harness: limited })
    assert.equal((await call(await accessToken(elsewhere, { harness: limited }), { app: 'notebook', harness: limited })).status, 200, 'another app')
    assert.equal((await person.client.get(limited.url('journal', '/api/echo'))).status, 200, 'the person\'s browser')
    assertLimitersWorked(limited)
  } finally {
    await limited.close()
  }
})

test("T-RATE-2: the app limiter failing lets a personal client's request through; the token endpoint's and revocation's limiter fails closed", async () => {
  // The two functions apiCall's personal path and the token and revocation endpoints call, with a limiter that errors.
  const { allowOAuth, allowPersonalAgent } = await import('../src/ratelimit.ts')
  const failing = { limit: async () => { throw new Error('synthetic limiter outage') } }
  const ctx = { config: { rlApp: failing, rlAuth: failing }, clientIp: '2001:db8::1' }
  assert.equal(await allowPersonalAgent(ctx, 'journal', 'person-1'), true, 'fails open')
  assert.equal(await allowOAuth(ctx, 'token:ip:2001:db8::1'), false, 'fails closed')
  assert.equal(await allowOAuth(ctx, 'revoke:ip:2001:db8::1'), false, 'fails closed')
})

test('T-MAIL-2: one notice per create, rotate, new secret and raise to Editor; none for a refused write, a rename or a lowering; no secret or client id in it', async () => {
  const person = await h.user({ name: 'Nia Notified' })
  const mails = async () => (await h.mails(person.email)).filter((mail) => /API client/.test(mail.subject))
  const made = await created(person, { name: 'Mailer' })
  let sent = await mails()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].subject, 'An API client was created in Journal')
  assert.match(sent[0].text, /An API client named "Mailer" was created for Journal on .* UTC, with Viewer access\./)
  assert.match(sent[0].text, /If this wasn't you, delete it now, then change your password/)
  assert.ok(sent[0].text.includes(apiPage()))
  for (const mail of sent) for (const value of [made.secret, made.clientId, sha256(made.secret)]) assert.ok(!mail.text.includes(value) && !mail.html.includes(value))

  assert.equal((await post(person, made.id, '', { name: 'Mailer Renamed', access: 'VIEWER' })).status, 303)
  const rotated = await post(person, made.id, 'rotate')
  assert.equal(rotated.status, 200)
  sent = await mails()
  assert.equal(sent.length, 2, 'a rename sends nothing; a rotation one')
  assert.equal(sent[1].subject, 'An API client got a new secret in Journal')
  assert.ok(!sent[1].text.includes(secretCard(rotated.text).secret))

  assert.equal((await post(person, made.id, '', { name: 'Mailer Renamed', access: 'EDITOR' })).status, 303)
  sent = await mails()
  assert.equal(sent.length, 3)
  assert.equal(sent[2].subject, 'An API client can now change things in Journal')
  assert.match(sent[2].text, /was given Editor access/)
  assert.equal((await post(person, made.id, '', { name: 'Mailer Renamed', access: 'EDITOR' })).status, 303, 'saved unchanged: a rename')
  assert.equal((await post(person, made.id, '', { name: 'Mailer Renamed', access: 'VIEWER' })).status, 303, 'lowered')
  await setFresh(person.id, 20 * MINUTE)
  assert.equal((await post(person, made.id, 'rotate')).status, 303, 'refused: confirm first')
  assert.equal((await mails()).length, 3, 'nothing for a rename, a lowering or a refused write')

  await setFresh(person.id, MINUTE)
  await h.sql('UPDATE personal_clients SET secret_hash = NULL, previous_secret_hash = NULL, previous_secret_expires_at = NULL, needs_secret = 1 WHERE id = ?1', made.id)
  assert.equal((await post(person, made.id, 'new-secret')).status, 200)
  sent = await mails()
  assert.equal(sent.length, 4)
  assert.equal(sent[3].subject, 'An API client got a new secret in Journal')
  // The name is text: markup in it is escaped in the HTML part.
  const marked = await created(person, { name: '<b>Bold</b> Program' })
  assert.ok(marked.id)
  const last = (await mails()).at(-1)
  assert.ok(!last.html.includes('<b>Bold</b>'))
})

test('T-MAIL-2 (capped): a capped notice leaves the client made, and logs no address', async () => {
  const person = await h.user()
  const recipientHash = sha256(person.email)
  for (let n = 0; n < 30; n += 1) await h.sql("INSERT INTO mail_log (recipient_hash, kind, org_id, created_at) VALUES (?1, 'verify_email', NULL, ?2)", recipientHash, Date.now())
  const made = await created(person)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_clients WHERE id = ?1', made.id), 1)
  assert.match(h.logText(), /"event":"mail_capped".*"kind":"api_client_changed"/)
  assert.ok(!h.logText().includes(person.email))
})

test('T-PAGE-11: a secret, a token, a hash, a client id and a name never reach a log line, a redirect or /__insulin/me', async () => {
  const person = await h.user()
  const name = `Sentinel ${randomBytes(6).toString('hex')}`
  const made = await created(person, { name })
  const token = await accessToken(made)
  assert.equal((await call(token)).status, 200)
  const rotated = await post(person, made.id, 'rotate')
  const newer = secretCard(rotated.text).secret
  const revoked = await post(person, made.id, 'revoke-previous')
  const me = await person.client.get(h.url('journal', '/__insulin/me'))
  const logs = h.logText()
  for (const value of [made.secret, newer, token, sha256(made.secret), sha256(token), made.clientId, name]) {
    assert.ok(!logs.includes(value), `not in a log line: ${value.slice(0, 12)}`)
    assert.ok(!(revoked.location ?? '').includes(value), 'not in a redirect')
    assert.ok(!me.text.includes(value), 'not in /__insulin/me')
  }
  assert.ok(!(await person.client.get(apiPage())).text.includes(newer), 'not on a later page')
})

test('T-HK-6: the cleanup deletes expired personal client tokens and clears expired previous secrets, and nothing live', async () => {
  const person = await h.user()
  const made = await created(person)
  const live = await accessToken(made)
  const old = await accessToken(made)
  await h.sql('UPDATE personal_client_tokens SET expires_at = ?2 WHERE token_hash = ?1', sha256(old), Date.now() - 1)
  const rotated = { ...made, ...secretCard((await post(person, made.id, 'rotate')).text) }
  const kept = await created(person, { name: 'Kept' })
  await post(person, kept.id, 'rotate')
  await h.sql('UPDATE personal_clients SET previous_secret_expires_at = ?2 WHERE id = ?1', made.id, Date.now() - 1)
  await housekeeping(h.db, Date.now())
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_client_tokens WHERE token_hash = ?1', sha256(old)), 0)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_client_tokens WHERE token_hash = ?1', sha256(live)), 1)
  assert.deepEqual(await h.sql('SELECT previous_secret_hash, previous_secret_expires_at FROM personal_clients WHERE id = ?1', made.id), [{ previous_secret_hash: null, previous_secret_expires_at: null }])
  assert.notEqual((await h.sql('SELECT previous_secret_hash FROM personal_clients WHERE id = ?1', kept.id))[0].previous_secret_hash, null, 'a live previous secret stays')
  assert.equal((await call(await accessToken(rotated))).status, 200)
})

test('T-NAV-11, T-NAV-13: a personal app that opts in lists API access then Connect AI; one that doesn\'t answers every API access route with the personal 404 page', async () => {
  const person = await h.user()
  const page = await person.client.get(apiPage())
  const section = /<nav aria-label="Section"[\s\S]*?<\/nav>/.exec(page.text)?.[0] ?? ''
  const order = [...section.matchAll(/href="([^"]+)"/g)].map(([, href]) => href).filter((href) => href.includes('/settings/'))
  assert.deepEqual(order, [h.url('apex', '/apps/journal/settings/api'), h.url('apex', '/apps/journal/settings/connect-ai')])
  const diaryClient = await inserted(person)
  for (const [path, fields] of [['', null], ['/clients', { name: 'Nope', access: 'VIEWER' }], [`/clients/${diaryClient.id}`, { name: 'Nope', access: 'EDITOR' }],
    [`/clients/${diaryClient.id}/rotate`, {}], [`/clients/${diaryClient.id}/new-secret`, {}], [`/clients/${diaryClient.id}/revoke-previous`, {}], [`/clients/${diaryClient.id}/delete`, {}]]) {
    const url = h.url('apex', `/apps/diary/settings/api${path}`)
    const response = fields ? await person.client.post(url, fields) : await person.client.get(url)
    assert.equal(response.status, 404, path || 'GET')
    assert.match(response.text, /Diary is a personal app/)
  }
  assert.equal(await count("SELECT COUNT(*) AS n FROM personal_clients WHERE user_id = ?1 AND app = 'diary'", person.id), 1, 'nothing posted changed anything')
  assert.equal(await count("SELECT COUNT(*) AS n FROM personal_clients WHERE user_id = ?1 AND name = 'Nope'", person.id), 0)
})

test('T-ORG-7: the organization\'s OAuth clients page never lists a person\'s API client', async () => {
  const owner = await h.user()
  const orgId = await h.org(owner.client, 'Listing Org')
  const made = await created(owner, { name: 'Private Program' })
  const page = await owner.client.get(h.url('apex', `/settings/oauth-clients?org=${orgId}`))
  assert.equal(page.status, 200)
  assert.ok(!page.text.includes(made.clientId))
  assert.ok(!page.text.includes('Private Program'))
})

