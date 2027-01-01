// What stays as it was when personal apps got AI agents (SUG-11936, DESIGN.md §2.4, §2.6, §5.1, §7): an organization
// app's identity headers on browser, mcp, api, public and schedule for each role, and what a sign-in asks Google, a
// SAML identity provider and an OpenID Connect provider for, compared with fixtures recorded from main's code before
// the change (at 6e4085cb). `RECORD=1` rewrites the fixtures; only ever run it on that base. All data is synthetic.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'
import { APPS, startGateway } from './helpers/harness.mjs'
import { connect, form, tool } from './helpers/oauth.mjs'
import { makeIdentityProviderKey } from './helpers/saml-idp.mjs'

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures')
const CATALOG = [
  { key: 'captable.manage', label: 'Record changes', description: 'Record and reverse equity changes.', role: 'EDITOR' },
  { key: 'captable.view', label: 'View the cap table', description: 'See everything, read only.', role: 'EDITOR' },
  { key: 'portfolio.view', label: 'See own holdings', description: 'Their own holdings.', role: 'VIEWER' },
]
const UNDER_TEST = APPS.map((app) => (app.name === 'captable' ? { ...app, permissions: CATALOG, publicPaths: ['/api/public/'], scheduled: '/api/scheduled' } : app))
const IDP_KEY = makeIdentityProviderKey('Recorded IdP')

let h
before(async () => { h = await startGateway({ apps: UNDER_TEST }) })
after(async () => { await h?.close() })

/** Compares `actual` with the fixture `name`, or writes it with RECORD=1. */
async function matchesFixture(name, actual) {
  const file = join(FIXTURES, `${name}.json`)
  if (process.env.RECORD === '1') {
    await mkdir(FIXTURES, { recursive: true })
    await writeFile(file, `${JSON.stringify(actual, null, 2)}\n`)
    return
  }
  assert.deepEqual(actual, JSON.parse(await readFile(file, 'utf8')))
}

/** The headers named by `keep`, sorted, with each test's random ids and addresses replaced by what they stand for. */
function normalized(headers, keep, subs) {
  const out = {}
  for (const name of Object.keys(headers).sort()) {
    if (!keep(name)) continue
    let value = headers[name]
    for (const [from, to] of subs) value = value.split(from).join(to)
    out[name] = value.replace(/^v1\.(<org>)\.(<user>)\.\d+\.[A-Za-z0-9_-]+$/, 'v1.$1.$2.<expiry>.<signature>')
  }
  return out
}

const identity = (name) => name.startsWith('x-suger-') || name === 'cookie' || name === 'authorization'

async function add(orgId, person, role, grant = null) {
  const now = Date.now()
  await h.sql('INSERT INTO memberships (org_id, user_id, role, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)', orgId, person.id, role, now)
  if (grant) {
    await h.sql('INSERT INTO app_grants (org_id, user_id, app, role, custom_role_id, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)',
      orgId, person.id, 'captable', grant.role, grant.customRoleId ?? null, now)
  }
}

test('T-HDR-1: an organization app receives on browser, mcp, api, public and schedule, for each role, exactly what it did on main', async () => {
  const owner = await h.user({ name: 'Olive Owner' })
  const orgId = await h.org(owner.client, 'Recorded Org')
  const body = new URLSearchParams({ app: 'captable', name: 'Board', description: '' })
  body.append('permission', 'captable.view')
  const made = await owner.client.post(h.url('auth', `/orgs/${orgId}/roles`), {}, { body: body.toString() })
  assert.equal(made.status, 303, made.text.slice(0, 300))
  const [{ id: customRoleId }] = await h.sql('SELECT id FROM custom_roles WHERE org_id = ?1', orgId)
  const people = { owner }
  for (const [key, role, grant] of [
    ['admin', 'ADMIN'], ['editor', 'EDITOR'], ['viewer', 'VIEWER'],
    ['apps-editor', 'APPS', { role: 'EDITOR' }], ['apps-custom', 'APPS', { role: 'CUSTOM', customRoleId }],
  ]) {
    people[key] = await h.user({ name: `Recorded ${key}` })
    await add(orgId, people[key], role, grant)
  }

  const recorded = { browser: {}, mcp: {}, whoami: {}, api: {}, public: {}, schedule: null }
  for (const [key, person] of Object.entries(people)) {
    const subs = [[person.id, '<user>'], [orgId, '<org>'], [encodeURIComponent(person.email), '<email>'], [encodeURIComponent(person.name), '<name>'], [customRoleId, '<custom-role>']]
    const browser = await person.client.get(h.url('captable', '/api/echo'))
    assert.equal(browser.status, 200, browser.text.slice(0, 300))
    recorded.browser[key] = normalized(JSON.parse(browser.text).headers, identity, subs)

    const { access_token: token } = await connect(h, person, orgId, { name: `Recorded Agent ${key}` })
    const read = await tool(h, token, 'read', { path: '/api/echo' })
    assert.equal(read.structuredContent.status, 200, JSON.stringify(read).slice(0, 300))
    // The MCP path builds the app's request from nothing: every header it carries is recorded.
    recorded.mcp[key] = normalized(read.structuredContent.body.headers, () => true, subs)
    const whoami = (await tool(h, token, 'whoami')).structuredContent
    recorded.whoami[key] = JSON.parse(JSON.stringify(whoami).split(person.id).join('<user>').split(orgId).join('<org>')
      .split(person.email).join('<email>').split(person.name).join('<name>'))
  }

  for (const role of ['EDITOR', 'VIEWER']) {
    const created = await owner.client.post(h.url('apex', '/apps/captable/settings/api/clients'), { org_id: orgId, name: `Recorded ${role} client`, role })
    assert.equal(created.status, 200, created.text.slice(0, 300))
    const clientId = /(ia_sa_[A-Za-z0-9_-]{22})/.exec(created.text)[1]
    const secret = /(ia_sk_[A-Za-z0-9_-]{43})/.exec(created.text)[1]
    const [{ id }] = await h.sql('SELECT id FROM service_accounts WHERE client_id = ?1', clientId)
    const issued = await form(h.client(), h.url('apex', '/oauth/token'), { grant_type: 'client_credentials', resource: h.url('captable').replace(/\/$/, '') }, {
      Authorization: `Basic ${Buffer.from(`${clientId}:${secret}`).toString('base64')}`,
    })
    assert.equal(issued.status, 200, issued.text)
    const called = await h.client().request(h.url('captable', '/api/echo'), { headers: { Authorization: `Bearer ${issued.json.access_token}` } })
    assert.equal(called.status, 200, called.text.slice(0, 300))
    const subs = [[id, '<service-account>'], [orgId, '<org>'], [encodeURIComponent(`Recorded ${role} client`), '<name>']]
    recorded.api[role] = normalized(JSON.parse(called.text).headers, (name) => identity(name) || ['origin', 'sec-fetch-site', 'user-agent'].includes(name), subs)
  }

  for (const [key, client] of [['signed-in', owner.client], ['signed-out', h.client()]]) {
    const response = await client.get(h.url('captable', '/api/public/echo'))
    assert.equal(response.status, 200, response.text.slice(0, 300))
    recorded.public[key] = normalized(JSON.parse(response.text).headers, identity, [])
  }

  const result = await (await h.mf.getWorker('gateway')).scheduled({ cron: '*/5 * * * *' })
  assert.equal(result.outcome, 'ok')
  let ticks = []
  for (let attempt = 0; attempt < 200 && !ticks.length; attempt += 1) {
    ticks = (await h.ticks()).filter((entry) => entry.path === '/api/scheduled')
    if (!ticks.length) await new Promise((accept) => setTimeout(accept, 25))
  }
  assert.ok(ticks.length, 'the tick reached the app')
  recorded.schedule = { method: ticks[0].method, headers: normalized(ticks[0].headers, identity, []) }

  for (const channel of ['browser', 'mcp', 'api', 'public']) {
    for (const headers of Object.values(recorded[channel])) assert.equal(headers['x-suger-client-id'], undefined, `${channel}: never to an organization's app`)
  }
  await matchesFixture('org-app-headers', recorded)
})

/** A URL's parameters, sorted, with the random ones (and the provider's id) replaced by what they stand for. */
function params(href, random, subs = []) {
  const url = new URL(href)
  const out = { url: `${url.origin}${url.pathname}` }
  for (const name of [...url.searchParams.keys()].sort()) {
    let value = url.searchParams.get(name)
    if (random.includes(name)) value = '<random>'
    for (const [from, to] of subs) value = value.split(from).join(to)
    out[name] = value
  }
  for (const [from, to] of subs) out.url = out.url.split(from).join(to)
  return out
}

async function providerOn(protocol, domain, extra) {
  const owner = await h.user({ name: 'Recorded Owner' })
  const orgId = await h.org(owner.client, `Recorded ${protocol}`)
  await h.sql('INSERT INTO sso_domains (org_id, domain, token, created_at, verified_at) VALUES (?1, ?2, ?3, ?4, ?4)', orgId, domain, 'synthetic-token', Date.now())
  const page = await owner.client.get(h.url('apex', `/settings/sso/providers/new?org=${orgId}&protocol=${protocol}`))
  const id = /name="id" value="([0-9a-f-]{36})"/.exec(page.text)[1]
  const added = await owner.client.post(h.url('apex', `/orgs/${orgId}/sso/providers`), { id, protocol, name: 'Employees', domain, enabled: 'on', ...extra })
  assert.equal(added.status, 303, added.text.slice(0, 300))
  return id
}

async function ssoTarget(email, provider) {
  const client = h.client()
  const page = await client.post(h.url('apex', '/sso/start'), { email, provider })
  assert.equal(page.status, 200, page.text.slice(0, 300))
  return { client, target: /<meta http-equiv="refresh" content="0; url=([^"]+)"/.exec(page.text)[1].replaceAll('&amp;', '&') }
}

test('a sign-in asks Google, a SAML provider and an OpenID Connect provider for exactly what it did on main', async () => {
  const recorded = {}
  const google = h.client()
  const started = await google.get(h.url('apex', '/auth/google/start?return_to=%2Faccount'))
  assert.equal(started.status, 302)
  recorded.google = params(started.location, ['state', 'nonce', 'code_challenge'])
  recorded.google.flowCookieParts = google.jar.get('insulin_oauth').value.split('.').length

  const saml = await providerOn('saml', 'recorded-saml.test', {
    saml_entity_id: 'https://idp.example.test/saml', saml_sso_url: 'https://idp.example.test/sso', saml_certificate: IDP_KEY.certificate,
  })
  const samlStart = await ssoTarget('sam@recorded-saml.test', saml)
  const request = new URL(samlStart.target)
  const xml = inflateRawSync(Buffer.from(request.searchParams.get('SAMLRequest'), 'base64')).toString('utf8')
  recorded.saml = {
    ...params(samlStart.target, ['SAMLRequest']),
    request: xml.split(saml).join('<provider>').replace(/\bID="[^"]+"/, 'ID="<random>"').replace(/\bIssueInstant="[^"]+"/, 'IssueInstant="<now>"'),
  }

  const issuer = 'https://recorded-oidc.example.test'
  h.outbound.on(`${issuer}/.well-known/openid-configuration`, () => ({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token` }))
  const oidc = await providerOn('oidc', 'recorded-oidc.test', { oidc_issuer: issuer, oidc_client_id: 'insulin-client', oidc_client_secret: 'synthetic-client-secret' })
  const oidcStart = await ssoTarget('olga@recorded-oidc.test', oidc)
  recorded.oidc = params(oidcStart.target, ['state', 'nonce', 'code_challenge'], [[oidc, '<provider>']])
  await matchesFixture('sign-in-requests', recorded)
})
