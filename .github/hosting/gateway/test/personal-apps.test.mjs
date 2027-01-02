// Personal apps (DESIGN.md §2.6): every signed-in person uses one on their own, whatever their organizations, as its
// admin; the person is the tenant; no organization's people, roles, integrations, API clients or AI agents apply.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { APPS, NAVIGATE, SECRET_KEY, startGateway, uniqueEmail } from './helpers/harness.mjs'
import { authorizeUrl, pkce, registerClient } from './helpers/oauth.mjs'
import { appToken } from '../../../scripts/deploy-apps.mjs'
import { readConfig } from '../src/config.ts'
import { readFile } from 'node:fs/promises'
import { assertButtonLink, stylesheet } from './helpers/styles.mjs'

const DIARY = { name: 'diary', title: 'Diary', summary: 'A personal app for these tests.', binding: 'APP_DIARY', personal: true }
// A personal app that lets people connect their own AI agents (agentAccess), and so has a Connect AI page.
const JOURNAL = { name: 'journal', title: 'Journal', summary: 'A personal app that lets AI agents in.', binding: 'APP_JOURNAL', personal: true, agentAccess: true }

let h
before(async () => { h = await startGateway({ apps: [...APPS, DIARY, JOURNAL], stubBindings: ['APP_DIARY', 'APP_JOURNAL'] }) })
after(async () => { await h?.close() })

const echo = async (client, path = '/api/echo') => {
  const response = await client.get(h.url('diary', path))
  assert.equal(response.status, 200, response.text.slice(0, 300))
  return JSON.parse(response.text).headers
}

test('anyone signed in uses a personal app as its admin, on their own, with or without an organization', async () => {
  const loner = await h.user({ name: 'Ada Example' })
  const headers = await echo(loner.client)
  assert.equal(headers['x-suger-user-id'], loner.id)
  assert.equal(headers['x-suger-organization-id'], loner.id, 'the person is the tenant')
  assert.equal(headers['x-suger-app-id'], 'insulin-apps-diary')
  assert.equal(headers['x-suger-app-role'], 'ADMIN')
  assert.equal(headers['x-suger-access-via'], 'browser')
  assert.equal(headers['x-suger-user-email'], encodeURIComponent(loner.email))
  for (const name of ['x-suger-org-role', 'x-suger-member-lookup', 'x-suger-app-permissions', 'x-suger-client-id', 'x-suger-tenant-proof']) assert.equal(headers[name], undefined, name)

  // An organization's owner gets the same: the organization has no say in it.
  const owner = await h.user()
  const orgId = await h.org(owner.client, 'Personal Apps Org')
  const own = await echo(owner.client)
  assert.equal(own['x-suger-organization-id'], owner.id)
  assert.equal(own['x-suger-org-role'], undefined)

  // Someone with access to specific apps, none of them this one, uses it too.
  const member = await h.user()
  const invited = await owner.client.post(h.url('auth', `/orgs/${orgId}/invitations`), { email: member.email, role: 'APPS', 'app:ledger': 'VIEWER' })
  assert.equal(invited.status, 303, invited.text.slice(0, 300))
  const accepted = await member.client.post(`${await h.link(member.email, '/invitations/')}/accept`, {})
  assert.ok([200, 303].includes(accepted.status))
  assert.equal((await member.client.get(h.url('captable', '/api/echo'))).status, 403, 'no grant for Cap Table')
  assert.equal((await echo(member.client))['x-suger-organization-id'], member.id)

  // Signed out, a navigation goes to sign in and an API call gets 401.
  const stranger = h.client()
  const page = await stranger.raw(h.url('diary', '/'), { headers: NAVIGATE })
  assert.equal(page.status, 302)
  assert.match(page.location, /\/login\?return_to=/)
  assert.equal((await stranger.get(h.url('diary', '/api/echo'))).status, 401)
})

test("a personal app's settings page leads on with Open <app>, a primary button: the message's link colour and underline don't reach it", async () => {
  const person = await h.user()
  const css = await stylesheet(h)
  for (const page of ['users', 'connect-ai']) {
    const response = await person.client.get(h.url('apex', `/apps/diary/settings/${page}`))
    assert.equal(response.status, 404, page)
    assertButtonLink(response, css, 'Open Diary')
  }
})

test("a personal app's settings pages are nobody's, and no organization gives access to it", async () => {
  const owner = await h.user()
  const orgId = await h.org(owner.client, 'Settings Org')
  for (const page of ['users', 'integrations', 'api', 'connect-ai']) {
    const response = await owner.client.get(h.url('apex', `/apps/diary/settings/${page}?org=${orgId}`))
    assert.equal(response.status, 404, page)
    assert.match(response.text, /Diary is a personal app/, page)
  }
  const posted = await owner.client.post(h.url('apex', '/apps/diary/settings/users/invite'), { email: uniqueEmail(), role: 'EDITOR' })
  assert.equal(posted.status, 404, 'nothing posted there changes anything')
  assert.equal((await h.sql("SELECT COUNT(*) AS n FROM invitations WHERE org_id = ?1", orgId))[0].n, 0)

  // The organization's people page offers no role in it, and a form naming it gives none.
  const people = await owner.client.get(h.url('apex', `/settings/users?org=${orgId}`))
  assert.equal(people.status, 200)
  assert.ok(people.text.includes('name="app:captable"'))
  assert.ok(!people.text.includes('name="app:diary"'))
  const invitee = uniqueEmail()
  const invited = await owner.client.post(h.url('apex', `/orgs/${orgId}/invitations`), { email: invitee, role: 'APPS', 'app:captable': 'VIEWER', 'app:diary': 'ADMIN' })
  assert.equal(invited.status, 303, invited.text.slice(0, 300))
  const grants = await h.sql('SELECT g.app FROM invitation_grants g JOIN invitations i ON i.id = g.invitation_id WHERE i.email = ?1', invitee)
  assert.deepEqual(grants.map((row) => row.app), ['captable'])

  // In the app, the account bar's data links none of them: an organization gives a personal app no settings page.
  const me = JSON.parse((await owner.client.get(h.url('diary', '/__insulin/me'))).text)
  assert.deepEqual(me.settings, { users: null, integrations: null, api: null, connectAi: null })
  assert.equal(me.links.integrations, null)
  assert.equal(me.links.connectAi, null)
})

test("/__insulin/me gives a personal app's settings from the person alone, and an organization app's as before", async () => {
  const none = { users: null, integrations: null, api: null, connectAi: null }
  // Someone in no organization: the person is all a personal app's settings need. No People (it has none), and none of
  // Integrations, API access and Connect AI serves a personal app yet.
  const loner = await h.user({ name: 'Lee Loner' })
  const alone = await loner.client.get(h.url('diary', '/__insulin/me'))
  assert.equal(alone.status, 200)
  const lonerMe = JSON.parse(alone.text)
  assert.deepEqual(lonerMe.settings, none)
  assert.equal(lonerMe.organization, null)
  assert.equal(lonerMe.apex, h.url('apex', '/').replace(/\/$/, ''))
  assert.deepEqual(lonerMe.user, { name: 'Lee Loner', email: loner.email })
  assert.equal(lonerMe.links.integrations, null)
  assert.equal(lonerMe.links.connectAi, null)

  // With an organization active, the same: the organization has no say in it.
  const owner = await h.user({ name: 'Ola Owner' })
  const orgId = await h.org(owner.client, 'Me Org')
  const ownerMe = JSON.parse((await owner.client.get(h.url('diary', '/__insulin/me'))).text)
  assert.equal(ownerMe.organization.id, orgId)
  assert.deepEqual(ownerMe.settings, none)
  assert.equal(ownerMe.links.integrations, null)
  assert.equal(ownerMe.links.connectAi, null)

  // An organization app: its four pages for someone who can use it there, and none for someone who can't.
  const captable = JSON.parse((await owner.client.get(h.url('captable', '/__insulin/me'))).text)
  assert.deepEqual(captable.settings, {
    users: h.url('apex', '/apps/captable/settings/users'),
    integrations: h.url('apex', '/apps/captable/settings/integrations'),
    api: h.url('apex', '/apps/captable/settings/api'),
    connectAi: h.url('apex', '/apps/captable/settings/connect-ai'),
  })
  assert.equal(captable.links.members, h.url('apex', '/apps/captable/settings/users'))
  assert.equal(captable.links.integrations, h.url('apex', '/apps/captable/settings/integrations'))
  assert.equal(captable.links.connectAi, h.url('apex', '/apps/captable/settings/connect-ai'))
  const outsider = JSON.parse((await loner.client.get(h.url('captable', '/__insulin/me'))).text)
  assert.equal(outsider.settings, null, 'no organization, no Cap Table')
  assert.equal(outsider.links.integrations, null)
  // On the apex, no app: none.
  assert.equal(JSON.parse((await owner.client.get(h.url('apex', '/__insulin/me'))).text).settings, null)
  // Signed out: nobody.
  assert.equal((await h.client().get(h.url('diary', '/__insulin/me'))).status, 401)
})

test('the home page lists personal apps apart, for someone in no organization too', async () => {
  const loner = await h.user()
  const home = await loner.client.get(h.url('apex', '/'))
  assert.equal(home.status, 200)
  assert.match(home.text, /Personal apps/)
  assert.ok(home.text.includes(h.url('diary', '/')), 'with a link to open it')
  assert.ok(!home.text.includes(h.url('captable', '/')), 'an organization app needs an organization')
})

test("AI agents can't connect to a personal app that doesn't opt in, signed in or not (before any session is looked at)", async () => {
  const person = await h.user()
  const client = await registerClient(h)
  const { challenge } = pkce()
  for (const browser of [person.client, h.client()]) {
    const response = await browser.get(authorizeUrl(h, { client, challenge, resource: h.url('diary', '/mcp') }))
    assert.equal(response.status, 403)
    assert.match(response.text, /AI agents aren(&#x27;|')t turned on for Diary/)
  }
  assert.equal((await h.sql('SELECT COUNT(*) AS n FROM oauth_requests WHERE client_id = ?1', client.client_id))[0].n, 0)
})

/** What /__insulin/me gives on an app's host. */
async function me(client, app) {
  const response = await client.get(h.url(app, '/__insulin/me'))
  assert.equal(response.status, 200, response.text.slice(0, 200))
  return JSON.parse(response.text)
}

test('T-NAV-1, T-NAV-6, T-NAV-7, T-NAV-13: a personal app that keeps agents out has no settings page and no links to one; one that lets them in has API access and Connect AI, and only those', async () => {
  const person = await h.user()
  const diary = await me(person.client, 'diary')
  assert.deepEqual(diary.settings, { users: null, integrations: null, api: null, connectAi: null })
  assert.equal(diary.links.connectAi, null)
  assert.equal(diary.links.integrations, null)
  assert.equal((await person.client.get(h.url('apex', '/apps/diary/settings/connect-ai'))).status, 404)
  for (const path of ['/agents/disconnect-all', `/agents/${'00000000-0000-4000-8000-000000000000'}/disconnect`]) {
    const posted = await person.client.post(h.url('apex', `/apps/diary/settings/connect-ai${path}`), {})
    assert.equal(posted.status, 404, path)
    assert.match(posted.text, /Diary is a personal app/)
  }

  const journal = await me(person.client, 'journal')
  const connectAi = h.url('apex', '/apps/journal/settings/connect-ai')
  assert.deepEqual(journal.settings, { users: null, integrations: null, api: h.url('apex', '/apps/journal/settings/api'), connectAi })
  assert.equal(journal.links.connectAi, connectAi)
  assert.equal(journal.links.integrations, null)
  for (const page of ['users', 'integrations']) {
    assert.equal((await person.client.get(h.url('apex', `/apps/journal/settings/${page}`))).status, 404, page)
  }
  assert.equal((await person.client.get(h.url('apex', '/apps/journal/settings/api'))).status, 200)
  assert.equal((await person.client.get(h.url('apex', '/apps/diary/settings/api'))).status, 404)
  assert.equal((await person.client.post(h.url('apex', '/apps/journal/settings/users/invite'), { email: uniqueEmail(), role: 'EDITOR' })).status, 404)
  // An organization's app: unchanged, and no Disconnect all there.
  const owner = await h.user()
  const orgId = await h.org(owner.client, 'Links Org')
  const captable = await me(owner.client, 'captable')
  assert.deepEqual(captable.settings, {
    users: h.url('apex', '/apps/captable/settings/users'), integrations: h.url('apex', '/apps/captable/settings/integrations'),
    api: h.url('apex', '/apps/captable/settings/api'), connectAi: h.url('apex', '/apps/captable/settings/connect-ai'),
  })
  assert.equal(captable.links.connectAi, h.url('apex', '/apps/captable/settings/connect-ai'))
  assert.equal((await owner.client.post(h.url('apex', '/apps/captable/settings/connect-ai/agents/disconnect-all'), { org_id: orgId })).status, 404)
})

test('T-NAV-3, T-NAV-4, T-NAV-12: every link the shell and /__insulin/me give a personal app loads its page; its settings pages have the app\'s menu, not the organization switcher', async () => {
  const loner = await h.user({ name: 'Lone Person' })
  const member = await h.user({ name: 'Two Orgs' })
  await h.org(member.client, 'First Org')
  await h.org(member.client, 'Second Org')
  for (const [person, tab] of [[loner, 'connect-ai'], [member, 'connect-ai'], [loner, 'api'], [member, 'api']]) {
    const page = await person.client.get(h.url('apex', `/apps/journal/settings/${tab}`))
    assert.equal(page.status, 200, page.text.slice(0, 200))
    assert.doesNotMatch(page.text, /data-slot="org-switcher"/, 'no organization switcher, wide or narrow')
    assert.equal((page.text.match(/data-slot="app-menu"/g) ?? []).length, 2, 'the app menu, wide and in the narrow top bar')
    assert.match(page.text, /Personal app/)
    assert.match(page.text, /href="http:\/\/journal\.insulinapps\.localhost\/"[^>]*>(?:<svg[\s\S]*?<\/svg>)?Open Journal/)
    assert.match(page.text, /data-slot="person"/)
    assert.match(page.text, />Sign out</)
    const links = new Set()
    const section = /<nav aria-label="Section"[\s\S]*?<\/nav>/.exec(page.text)?.[0] ?? ''
    for (const [, href] of section.matchAll(/href="([^"]+)"/g)) if (!href.includes('/__insulin/nav')) links.add(href.replaceAll('&amp;', '&'))
    const data = await me(person.client, 'journal')
    for (const value of [...Object.values(data.settings), data.links.connectAi, data.links.integrations]) if (value) links.add(value)
    assert.ok(links.has(h.url('apex', '/apps/journal/settings/api')), 'API access is linked')
    for (const href of links) {
      const loaded = await person.client.get(href)
      assert.equal(loaded.status, 200, `${href}: ${loaded.status}`)
      assert.match(loaded.text, /<title>(?:API access|Connect AI) · Journal/, href)
    }
  }
  const guide = await readFile(new URL('../../docs/getting-started.md', import.meta.url), 'utf8')
  assert.match(guide, /A personal app has\s+no organization menu/)
})

function relay({ app = 'diary', tenant, to = uniqueEmail('friend') } = {}) {
  return h.client().request(h.url('apex', '/__insulin/mail'), {
    method: 'POST',
    headers: { Authorization: `Bearer ${appToken(SECRET_KEY, app)}`, 'x-suger-organization-id': tenant, 'Content-Type': 'application/json' },
    body: JSON.stringify({ to, subject: 'Shared with you', text: 'Someone shared their diary with you.' }),
  })
}

test("a personal app reaches no organization's stored credentials, even one stored for it before it was personal", async () => {
  const owner = await h.user()
  const orgId = await h.org(owner.client, 'Credentials Org')
  const saved = await owner.client.post(h.url('apex', '/apps/captable/settings/integrations/credentials'), {
    org_id: orgId, key: 'upstream', name: 'Upstream', base_url: 'https://api.example.test/v1', auth_scheme: 'bearer', secret: 'bearer-synthetic',
  })
  assert.ok([200, 303].includes(saved.status), saved.text.slice(0, 300))
  // As an organization's credential for an app that has since become personal.
  await h.sql("UPDATE integrations SET app = 'diary' WHERE org_id = ?1 AND key = 'upstream'", orgId)
  let upstream = 0
  h.outbound.on('https://api.example.test/', async () => { upstream += 1; return new Response('{}', { status: 200 }) })
  for (const tenant of [orgId, owner.id]) {
    const response = await h.client().get(h.url('apex', '/__insulin/integrations/upstream/proxy/_/items'), {
      headers: { Authorization: `Bearer ${appToken(SECRET_KEY, 'diary')}`, 'x-suger-organization-id': tenant },
    })
    assert.equal(response.status, 404, response.text)
  }
  assert.equal(upstream, 0, 'nothing left the gateway')
})

test("a personal app's mail is sent for the person it serves, under a cap of its own", async () => {
  const person = await h.user()
  const to = uniqueEmail('friend')
  const sent = await relay({ tenant: person.id, to })
  assert.equal(sent.status, 202, sent.text)
  assert.equal((await h.mails(to)).length, 1)
  const [logged] = await h.sql("SELECT org_id, user_id FROM mail_log WHERE kind = 'app:diary' ORDER BY id DESC LIMIT 1")
  assert.deepEqual({ ...logged }, { org_id: null, user_id: person.id })

  // An organization's id isn't a person.
  const owner = await h.user()
  const orgId = await h.org(owner.client, 'Mail Org')
  const refused = await relay({ tenant: orgId })
  assert.equal(refused.status, 404)
  assert.equal(JSON.parse(refused.text).error, 'unknown_person')
  // And an organization app can't write for a person.
  assert.equal(JSON.parse((await relay({ app: 'captable', tenant: person.id })).text).error, 'unknown_organization')

  // Someone the operators suspended gets nothing sent.
  await h.sql("UPDATE users SET status = 'suspended' WHERE id = ?1", person.id)
  const suspended = await relay({ tenant: person.id })
  assert.equal(suspended.status, 403)
  assert.equal(JSON.parse(suspended.text).error, 'person_unavailable')
})

test('a personal app declares no custom roles or API clients, and says personal with a boolean', () => {
  const binding = { prepare() {}, limit() {}, send() {}, fetch() {} }
  const env = {
    DB: binding, RL_AUTH: binding, RL_APP: binding, RL_PUBLIC: binding, EMAIL: binding, APP_DIARY: binding,
    SITE_DOMAIN: 'example.test', TURNSTILE_SITE_KEY: 'k', TURNSTILE_SECRET_KEY: 's', EMAIL_FROM: 'no-reply@example.test',
  }
  const ok = readConfig({ ...env, SITE_APP_DIARY: { name: 'diary', title: 'Diary', personal: true } })
  assert.equal(ok.ok, true)
  assert.equal(ok.config.apps[0].personal, true)
  assert.equal(readConfig({ ...env, SITE_APP_DIARY: { name: 'diary' } }).config.apps[0].personal, false)
  const permission = { key: 'diary.read', label: 'Read', role: 'VIEWER' }
  for (const [entry, problem] of [
    [{ personal: 'yes' }, /personal \(expected true or false\)/],
    [{ personal: true, permissions: [permission] }, /permissions \(a personal app has no custom roles\)/],
    [{ personal: true, clientSettings: '/clients' }, /clientSettings \(a personal app's API clients are the person's own and have no app settings page\)/],
  ]) {
    const result = readConfig({ ...env, SITE_APP_DIARY: { name: 'diary', ...entry } })
    assert.equal(result.ok, false)
    assert.match(result.problems.join('\n'), problem)
  }
})

test('T-CFG-1, T-CFG-4: agentAccess is read as the validators read it, and a malformed one fails the configuration closed', async () => {
  const { AGENT_ACCESS_CASES } = await import('../../../scripts/fixtures/agent-access.mjs')
  const { readAgentAccess } = await import('../../../scripts/list-apps.mjs')
  const { siteAppEntry } = await import('../../../scripts/deploy-apps.mjs')
  const binding = { prepare() {}, limit() {}, send() {}, fetch() {} }
  const env = {
    DB: binding, RL_AUTH: binding, RL_APP: binding, RL_PUBLIC: binding, EMAIL: binding, APP_DIARY: binding,
    SITE_DOMAIN: 'example.test', TURNSTILE_SITE_KEY: 'k', TURNSTILE_SECRET_KEY: 's', EMAIL_FROM: 'no-reply@example.test',
  }
  // The same table the scripts' validators run: each agrees with the gateway on what is on, off or refused.
  for (const { case: name, insulin, agentAccess, refused } of AGENT_ACCESS_CASES) {
    const result = readConfig({ ...env, SITE_APP_DIARY: { name: 'diary', title: 'Diary', ...insulin } })
    let script
    try {
      script = readAgentAccess('diary', insulin.agentAccess, { personal: insulin.personal === true })
    } catch {
      script = 'refused'
    }
    if (refused) {
      assert.equal(result.ok, false, name)
      assert.match(result.problems.join('\n'), /SITE_APP_DIARY\.agentAccess \((?:expected true or false|only a personal app declares it)\)/, name)
      assert.equal(script, 'refused', name)
    } else {
      assert.equal(result.ok, true, `${name}: ${result.problems?.join(', ')}`)
      assert.equal(result.config.apps[0].agentAccess, agentAccess, name)
      assert.equal(script, agentAccess, name)
      // What the deploy writes into the variable reads back the same.
      const entry = siteAppEntry({ name: 'diary', title: 'Diary', ...insulin })
      assert.equal(readConfig({ ...env, SITE_APP_DIARY: entry }).config.apps[0].agentAccess, agentAccess, `${name}: deployed`)
    }
  }
})
