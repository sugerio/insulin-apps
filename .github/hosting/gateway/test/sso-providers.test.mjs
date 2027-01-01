// Identity providers on verified domains (DESIGN.md §7; the design's §3, §4, §9 and §16): the owner-only settings
// page and Add page, Add only on a verified domain of the organization, at most five, never edited, Disable, Enable
// and Delete, ids that are never reused, domains that can't be removed while providers use them, and what goes with a
// domain whose verification is cleared or an organization that is deleted. All data is synthetic.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { UUID_RE, startGateway } from './helpers/harness.mjs'
import { encode, makeIdentityProviderKey, requestIdFrom, samlResponse, signResponse } from './helpers/saml-idp.mjs'
import { connect, form, rpc } from './helpers/oauth.mjs'

let h
before(async () => {
  h = await startGateway()
  // OIDC discovery, should anything ask for it (a sign-in through an OIDC provider does).
  h.outbound.on(`${ISSUER}/.well-known/openid-configuration`, () => ({ issuer: ISSUER, authorization_endpoint: `${ISSUER}/authorize`, token_endpoint: `${ISSUER}/token` }))
})
after(async () => { await h?.close() })

const IDP_KEY = makeIdentityProviderKey('Test IdP')
const NEXT_KEY = makeIdentityProviderKey('Test IdP Next')
const THIRD_KEY = makeIdentityProviderKey('Test IdP Third')
const SAML_ISSUER = 'https://idp.example.test/saml'
const IDP_ORIGIN = 'https://idp.example.test'
const ISSUER = 'https://oidc.example.test'
const SECRET = 'synthetic-client-secret-never-shown'
// A line from the middle of the certificate's base64 (its public key): a page that showed the certificate would have it.
const CERT_LINE = IDP_KEY.certificate.split('\n')[4]
const EVIL_ORIGIN = 'https://evil.example.test'
const SCIM_USER = 'urn:ietf:params:scim:schemas:core:2.0:User'

const VERIFY_FIRST = /Verify a domain first: an identity provider signs in addresses of one verified domain\./
const AT_MOST_FIVE = /At most 5 identity providers\. Delete one to add another\./
const EXPIRED = /This form has expired: start again\./
const CHOOSE_VERIFIED = /Choose one of this organization(?:'|&#x27;)s verified domains\./
const NAME_TAKEN = /Another identity provider on that domain has this name\./
const NOT_ALLOWED = /Not allowed/
const BLOCKED = /Request blocked/
const ADD_LINK = /href="[^"]*\/settings\/sso\/providers\/new/

const settingsUrl = (orgId) => h.url('apex', `/settings/sso?org=${orgId}`)
const noticeUrl = (orgId, notice) => h.url('apex', `/settings/sso?org=${orgId}&notice=${notice}`)
const addPageUrl = (orgId, protocol) => h.url('apex', `/settings/sso/providers/new?org=${orgId}&protocol=${protocol}`)
const providersUrl = (orgId) => h.url('apex', `/orgs/${orgId}/sso/providers`)
const actionUrl = (orgId, id, action) => h.url('apex', `/orgs/${orgId}/sso/providers/${id}/${action}`)
const signInSettingsUrl = (orgId) => h.url('apex', `/orgs/${orgId}/sso/settings`)
const isLogin = (location) => typeof location === 'string' && location.startsWith(h.url('apex', '/login'))
/** A page's text without its markup, quotes unescaped and spaces collapsed. */
const plain = (html) => html.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ')

async function count(query, ...params) {
  return (await h.sql(query, ...params))[0].n
}
const providerCount = (orgId) => count('SELECT COUNT(*) AS n FROM sso_connections WHERE org_id = ?1', orgId)
const providerRow = async (id) => (await h.sql('SELECT * FROM sso_connections WHERE id = ?1', id))[0] ?? null
const isRetired = async (id) => (await count('SELECT COUNT(*) AS n FROM sso_retired_connections WHERE id = ?1', id)) === 1
const pendingCount = (id) => count('SELECT COUNT(*) AS n FROM sso_requests WHERE connection_id = ?1', id)
const challengeCount = (idHash) => count('SELECT COUNT(*) AS n FROM mfa_challenges WHERE id_hash = ?1', idHash)

/** What an organization's single sign-on is in the database: compared before and after requests that must change nothing. */
async function snapshot(orgId) {
  return {
    providers: await h.sql('SELECT * FROM sso_connections WHERE org_id = ?1 ORDER BY id', orgId),
    org: await h.sql('SELECT sso_required, sso_default_role, status FROM orgs WHERE id = ?1', orgId),
    domains: await h.sql('SELECT domain, verified_at FROM sso_domains WHERE org_id = ?1 ORDER BY domain', orgId),
    requests: await h.sql('SELECT r.id_hash, r.connection_id FROM sso_requests r JOIN sso_connections c ON c.id = r.connection_id WHERE c.org_id = ?1 ORDER BY r.id_hash', orgId),
    challenges: await h.sql('SELECT m.id_hash, m.sso_connection_id, m.sso_connection_version FROM mfa_challenges m JOIN sso_connections c ON c.id = m.sso_connection_id WHERE c.org_id = ?1 ORDER BY m.id_hash', orgId),
    retired: await h.sql('SELECT id FROM sso_retired_connections ORDER BY id'),
  }
}

/** A verified domain, inserted directly (DNS has its own test). */
async function verifiedDomain(orgId, domain) {
  await h.sql('INSERT INTO sso_domains (org_id, domain, token, created_at, verified_at) VALUES (?1, ?2, ?3, ?4, ?4)', orgId, domain, 'synthetic-token', Date.now())
}

/** An owner with an organization and, unless `domain` is null, that domain verified. */
async function orgWithDomain(domain, name) {
  const owner = await h.user({ name: 'Olive Owner' })
  const orgId = await h.org(owner.client, name)
  if (domain) await verifiedDomain(orgId, domain)
  return { owner, orgId, name }
}

/** Adds a signed-up user to the organization directly, with a role and app grants ({ app, role, customRoleId }). */
async function member(orgId, role, grants = []) {
  const person = await h.user()
  const now = Date.now()
  await h.sql('INSERT INTO memberships (org_id, user_id, role, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)', orgId, person.id, role, now)
  for (const grant of grants) {
    await h.sql('INSERT INTO app_grants (org_id, user_id, app, role, custom_role_id, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)',
      orgId, person.id, grant.app, grant.role, grant.customRoleId ?? null, now)
  }
  return person
}

/** A protocol's complete fields, as the identity provider gives them. */
function providerFields(protocol) {
  return protocol === 'saml'
    ? { saml_entity_id: SAML_ISSUER, saml_sso_url: `${IDP_ORIGIN}/sso`, saml_certificate: IDP_KEY.certificate }
    : { oidc_issuer: ISSUER, oidc_client_id: 'insulin-client', oidc_client_secret: SECRET }
}

/** The Add page as the owner opens it, and the id it made for the provider. */
async function addPage(owner, orgId, protocol = 'saml') {
  const page = await owner.client.get(addPageUrl(orgId, protocol))
  assert.equal(page.status, 200, page.text.slice(0, 300))
  const id = /name="id" value="([0-9a-f-]{36})"/.exec(page.text)?.[1]
  assert.ok(id, 'the Add page carries the new provider\'s id')
  return { page, id }
}

/** Add through the pages: GET the Add page for its id, then POST Add. */
async function addProvider(owner, orgId, { protocol = 'saml', name = 'Employees', domain, enabled = true, ...fields } = {}) {
  const { id } = await addPage(owner, orgId, protocol)
  const response = await owner.client.post(providersUrl(orgId), {
    id, protocol, name, domain, ...(enabled ? { enabled: 'on' } : {}), ...providerFields(protocol), ...fields,
  })
  return { id, response, acs: h.url('apex', `/sso/saml/${id}/acs`), entityId: h.url('apex', `/sso/saml/${id}`) }
}

/** Add that must work: 303 back to the list with its notice. Returns the provider's id. */
async function added(owner, orgId, options) {
  const { id, response } = await addProvider(owner, orgId, options)
  assert.equal(response.status, 303, response.text.slice(0, 500))
  assert.equal(response.location, noticeUrl(orgId, 'provider-added'))
  return id
}

/** A provider straight in the database, version 0: here, the untied, disabled kind migration 0013 leaves. */
async function insertProvider(orgId, { id = randomUUID(), domain = null, name = 'SAML', enabled = 0 } = {}) {
  const now = Date.now()
  await h.sql(
    `INSERT INTO sso_connections (id, org_id, domain, name, protocol, enabled, require_sso, default_role, saml_entity_id, saml_sso_url, saml_certificates, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, 'saml', ?5, 0, 'VIEWER', ?6, ?7, json_array(?8), ?9, ?9)`,
    id, orgId, domain, name, enabled, SAML_ISSUER, `${IDP_ORIGIN}/sso`, IDP_KEY.certificate, now,
  )
  return id
}

/** A code step waiting after single sign-on came through `providerId`, inserted directly. Returns its id hash. */
async function waitingChallenge(userId, orgId, providerId, version = 0) {
  const idHash = createHash('sha256').update(randomUUID()).digest('hex')
  const now = Date.now()
  await h.sql(
    `INSERT INTO mfa_challenges (id_hash, user_id, credential_version, method, next, active_org_id, attempts, created_at, expires_at, sso_connection_id, sso_connection_version)
     VALUES (?1, ?2, 0, 'sso', ?3, ?4, 0, ?5, ?6, ?7, ?8)`,
    idHash, userId, h.url('apex', '/'), orgId, now, now + 10 * 60_000, providerId, version,
  )
  return idHash
}

/** The sign-in: POST /sso lists, POST /sso/start chooses, the continue page's meta refresh is the IdP address. */
async function startSso(client, email, providerId, returnTo) {
  const list = await client.post(h.url('apex', '/sso'), { email, ...(returnTo ? { return_to: returnTo } : {}) })
  assert.equal(list.status, 200, list.text.slice(0, 300))
  const page = await client.post(h.url('apex', '/sso/start'), { email, provider: providerId, ...(returnTo ? { return_to: returnTo } : {}) })
  assert.equal(page.status, 200, page.text.slice(0, 300))
  const target = /<meta http-equiv="refresh" content="0; url=([^"]+)"/.exec(page.text)[1].replaceAll('&amp;', '&')
  return { list, page, target }
}
const acsPost = (client, acs, xml) => client.post(acs, { SAMLResponse: encode(xml) }, { origin: IDP_ORIGIN })

/** The settings list's row for a provider: the table row holding its Disable, Enable or Delete form. */
function listRow(text, id) {
  const at = text.indexOf(`/sso/providers/${id}/`)
  assert.ok(at >= 0, `the list has a row for ${id}`)
  const start = text.lastIndexOf('<tr', at)
  const end = text.indexOf('</tr>', at)
  assert.ok(start >= 0 && end > at && !text.slice(start, at).includes('</tr>'), 'the provider is a row of the list\'s table')
  return text.slice(start, end)
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'])

/**
 * A page's elements in document order, each with its tag, attributes, parent and where its markup starts and ends. The
 * markup is React's: it leaves no `>` inside a tag and closes every element, so a scan of its tags is enough (as
 * helpers/styles.mjs scans them).
 */
function elementsOf(html) {
  const elements = []
  const open = []
  for (const tag of html.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*)>/g)) {
    const [whole, closing, name, rest] = tag
    const end = tag.index + whole.length
    if (closing) {
      const at = open.findLastIndex((element) => element.name === name)
      if (at >= 0) for (const element of open.splice(at)) element.end = end
      continue
    }
    const attrs = Object.fromEntries([...rest.matchAll(/([^\s=/]+)(?:="([^"]*)")?/g)].map(([, key, value = '']) => [key, value]))
    const element = { name, attrs, parent: open.at(-1) ?? null, start: tag.index, end }
    elements.push(element)
    if (!VOID.has(name)) open.push(element)
  }
  return elements
}
const ancestorsOf = (element) => {
  const chain = []
  for (let at = element.parent; at; at = at.parent) chain.push(at)
  return chain
}
const within = (outer, element) => element !== outer && element.start > outer.start && element.end <= outer.end
/** A piece of markup's text, each tag a space. */
const words = (html) => plain(html.replace(/<[^>]+>/g, ' ')).trim()

/**
 * The settings page's Turn off password and Google sign-in, after checking where it is: its own form posting the
 * setting, in no other form and holding none, in the Identity providers card's footer after the providers list, under
 * its `<h3>`, holding only the checkbox (its hint, which it points to, in its label) and Save. Returns what the owner
 * sees: checked or not, the checkbox and Save disabled or not, the hint's text, and the form's markup.
 */
function ssoRequiredForm(html, orgId) {
  const elements = elementsOf(html)
  const text = (element) => words(html.slice(element.start, element.end))
  const forms = elements.filter((element) => element.name === 'form' && element.attrs.action === `/orgs/${orgId}/sso/settings`)
  assert.equal(forms.length, 1, 'one form posts the setting')
  const [form] = forms
  assert.equal(form.attrs.method, 'post')
  const ancestors = ancestorsOf(form)
  assert.ok(!ancestors.some((element) => element.name === 'form'), 'the form is in no other form')
  assert.ok(!elements.some((element) => element.name === 'form' && within(form, element)), 'and holds none')
  const card = ancestors.find((element) => element.attrs['data-slot'] === 'card')
  assert.ok(card, 'the form is in a card')
  assert.equal(text(elements.find((element) => element.name === 'h2' && within(card, element))), 'Identity providers')
  const footer = ancestors.find((element) => element.attrs['data-slot'] === 'card-footer')
  assert.ok(footer && footer.parent === card, 'in the card\'s footer')
  const list = elements.filter((element) => within(card, element) && (element.name === 'table' || (element.name === 'p' && text(element) === 'No identity providers yet.')))
  assert.equal(list.length, 1, 'the card has the providers list')
  assert.ok(list[0].end <= footer.start, 'the footer comes after the list')
  const headings = elements.filter((element) => element.name === 'h3' && within(footer, element))
  assert.deepEqual(headings.map(text), ['Turn off password and Google sign-in'])
  assert.ok(headings[0].end <= form.start, 'the form is under its heading')
  const fields = elements.filter((element) => within(form, element) && ['input', 'select', 'textarea'].includes(element.name))
  assert.deepEqual(fields.map((field) => field.attrs.name), ['sso_required'], 'the form posts the setting only')
  const [checkbox] = fields
  assert.deepEqual([checkbox.attrs.type, checkbox.attrs.id, checkbox.attrs['aria-describedby']], ['checkbox', 'sso-required', 'sso-required-hint'])
  const hints = elements.filter((element) => element.attrs.id === 'sso-required-hint')
  assert.equal(hints.length, 1, 'one hint')
  const [hint] = hints
  assert.ok(within(form, hint) && hint.parent.name === 'label' && hint.parent.attrs.for === 'sso-required', 'the hint is in the checkbox\'s label')
  const buttons = elements.filter((element) => element.name === 'button' && within(form, element))
  assert.deepEqual(buttons.map(text), ['Save'])
  assert.equal(buttons[0].attrs.type, 'submit')
  return {
    html: html.slice(form.start, form.end),
    checked: 'checked' in checkbox.attrs,
    checkboxDisabled: 'disabled' in checkbox.attrs,
    saveDisabled: 'disabled' in buttons[0].attrs,
    hint: text(hint),
  }
}

/** Follows a settings write's redirect to the list. */
async function followed(owner, response) {
  return owner.client.get(new URL(response.location, h.url('apex')).href)
}

/** An API client of Cap Table made on its API access page, and an access token for it. */
async function apiClientToken(owner, orgId) {
  const created = await owner.client.post(h.url('apex', '/apps/captable/settings/api/clients'), { org_id: orgId, name: 'Nightly sync', role: 'EDITOR' })
  assert.equal(created.status, 200, created.text.slice(0, 300))
  const clientId = /(ia_sa_[A-Za-z0-9_-]{22})/.exec(created.text)[1]
  const secret = /(ia_sk_[A-Za-z0-9_-]{43})/.exec(created.text)[1]
  const token = await form(h.client(), h.url('apex', '/oauth/token'), { grant_type: 'client_credentials', resource: h.url('captable').replace(/\/$/, '') }, {
    Authorization: `Basic ${Buffer.from(`${clientId}:${secret}`).toString('base64')}`,
  })
  assert.equal(token.status, 200, token.text)
  return token.json.access_token
}

test('T1: identity provider settings are for owners only; other members, strangers, signed-out visitors and bearer tokens change nothing', async () => {
  const domain = 't1-owners.test'
  const { owner, orgId } = await orgWithDomain(domain, 'T1 Owners Org')
  const on = await added(owner, orgId, { domain, name: 'T1 On' })
  const off = await added(owner, orgId, { domain, name: 'T1 Off', enabled: false })

  // The owner: the page, its three cards in order (no Sign-in settings: its one setting is in Identity providers), and
  // both Add pages.
  const page = await owner.client.get(settingsUrl(orgId))
  assert.equal(page.status, 200)
  const cards = [...page.text.matchAll(/<h2[^>]*>([^<]+)<\/h2>/g)].map((match) => match[1].trim())
  assert.deepEqual(cards.filter((title) => ['Domains', 'Sign-in settings', 'Identity providers', 'SCIM provisioning'].includes(title)),
    ['Domains', 'Identity providers', 'SCIM provisioning'])
  for (const protocol of ['saml', 'oidc']) assert.equal((await owner.client.get(addPageUrl(orgId, protocol))).status, 200, protocol)

  // Every new write, with fields that would work for an owner (the Add id from the owner's own Add page).
  const { id: freshId } = await addPage(owner, orgId)
  const writes = [
    ['Add', providersUrl(orgId), { id: freshId, protocol: 'saml', name: 'T1 Sneaky', domain, enabled: 'on', ...providerFields('saml') }],
    ['Disable', actionUrl(orgId, on, 'disable'), {}],
    ['Enable', actionUrl(orgId, off, 'enable'), {}],
    ['Delete', actionUrl(orgId, on, 'delete'), {}],
    // What the page's Turn off password and Google sign-in posts: the setting only.
    ['settings', signInSettingsUrl(orgId), { sso_required: 'on' }],
  ]
  // The old role for new members, set in the database to what no page sends now: no write below reads or changes it.
  await h.sql("UPDATE orgs SET sso_default_role = 'EDITOR' WHERE id = ?1", orgId)
  const before = await snapshot(orgId)

  // Every other kind of member: an app role in specific apps, and a custom role, included.
  const roleId = randomUUID()
  await h.sql("INSERT INTO custom_roles (id, org_id, app, name, permissions, created_at, updated_at) VALUES (?1, ?2, 'captable', 'T1 Reviewer', '[\"captable.view\"]', 1, 1)", roleId, orgId)
  const members = {
    admin: await member(orgId, 'ADMIN'),
    editor: await member(orgId, 'EDITOR'),
    viewer: await member(orgId, 'VIEWER'),
    'specific-apps admin': await member(orgId, 'APPS', [{ app: 'captable', role: 'ADMIN' }]),
    'custom role': await member(orgId, 'APPS', [{ app: 'captable', role: 'CUSTOM', customRoleId: roleId }]),
  }
  for (const [who, person] of Object.entries(members)) {
    const refused = await person.client.get(settingsUrl(orgId))
    assert.equal(refused.status, 403, `${who}: the page`)
    assert.match(refused.text, NOT_ALLOWED, who)
    for (const protocol of ['saml', 'oidc']) {
      const addRefused = await person.client.get(addPageUrl(orgId, protocol))
      assert.equal(addRefused.status, 403, `${who}: the ${protocol} Add page`)
      assert.doesNotMatch(addRefused.text, /name="id" value=/, `${who}: no id handed out`)
    }
    for (const [what, url, fields] of writes) {
      const response = await person.client.post(url, fields)
      assert.equal(response.status, 403, `${who}: ${what}`)
      assert.match(response.text, NOT_ALLOWED, `${who}: ${what}`)
    }
  }
  assert.deepEqual(await snapshot(orgId), before, 'no member but an owner changed anything')

  // A member of another organization finds nothing here.
  const stranger = await h.user()
  await h.org(stranger.client, 'T1 Stranger Org')
  assert.equal((await stranger.client.get(settingsUrl(orgId))).status, 404, 'stranger: the page')
  for (const protocol of ['saml', 'oidc']) assert.equal((await stranger.client.get(addPageUrl(orgId, protocol))).status, 404, `stranger: the ${protocol} Add page`)
  for (const [what, url, fields] of writes) assert.equal((await stranger.client.post(url, fields)).status, 404, `stranger: ${what}`)

  // Signed out: GETs go to the sign-in page (302), POSTs too (303).
  const anonymous = h.client()
  for (const url of [settingsUrl(orgId), addPageUrl(orgId, 'saml'), addPageUrl(orgId, 'oidc')]) {
    const response = await anonymous.get(url)
    assert.equal(response.status, 302, `signed out: ${url}`)
    assert.ok(isLogin(response.location), response.location)
  }
  for (const [what, url, fields] of writes) {
    const response = await anonymous.post(url, fields)
    assert.equal(response.status, 303, `signed out: ${what}`)
    assert.ok(isLogin(response.location), `${what}: ${response.location}`)
  }

  // Bearer tokens never reach the gateway's pages: an AI agent's grant and an API client's token, both live.
  const grant = await connect(h, owner, orgId)
  assert.equal((await rpc(h, grant.access_token, 'tools/list')).status, 200, 'the agent\'s token works where it belongs')
  const apiToken = await apiClientToken(owner, orgId)
  assert.equal((await h.client().request(h.url('captable', '/api/echo'), { headers: { Authorization: `Bearer ${apiToken}` } })).status, 200, 'the API client\'s token works where it belongs')
  for (const [kind, token] of [['AI agent grant', grant.access_token], ['API client', apiToken]]) {
    const headers = { Authorization: `Bearer ${token}` }
    for (const url of [settingsUrl(orgId), addPageUrl(orgId, 'saml'), addPageUrl(orgId, 'oidc')]) {
      const response = await h.client().get(url, { headers })
      assert.equal(response.status, 302, `${kind}: ${url}`)
      assert.ok(isLogin(response.location), response.location)
    }
    for (const [what, url, fields] of writes) {
      const response = await h.client().post(url, fields, { headers })
      assert.equal(response.status, 303, `${kind}: ${what}`)
      assert.ok(isLogin(response.location), `${kind}: ${what}`)
    }
  }
  assert.deepEqual(await snapshot(orgId), before, 'strangers, signed-out visitors and bearer tokens changed nothing')

  // The same writes as the owner do change things: the comparison above could see them. The setting goes before the
  // Delete, while a provider is on (it can only be turned on then).
  const byName = Object.fromEntries(writes.map((write) => [write[0], write]))
  for (const [what, url, fields] of ['Add', 'Disable', 'Enable', 'settings', 'Delete'].map((name) => byName[name])) {
    const response = await owner.client.post(url, fields)
    assert.equal(response.status, 303, `owner: ${what}: ${response.text.slice(0, 300)}`)
  }
  assert.equal((await providerRow(freshId)).name, 'T1 Sneaky')
  assert.equal(await providerRow(on), null)
  assert.equal((await providerRow(off)).enabled, 1)
  // The setting saved, and the role column as the database had it: never written.
  assert.deepEqual((await h.sql('SELECT sso_required, sso_default_role FROM orgs WHERE id = ?1', orgId))[0], { sso_required: 1, sso_default_role: 'EDITOR' })
  assert.equal((await providerRow(freshId)).default_role, 'VIEWER', 'nor copied into the provider Add made')
})

test('T2: with no verified domain the page says why, the Add links are off, and Add answers 409 before reading any field', async () => {
  const owner = await h.user({ name: 'Nora Owner' })
  const orgId = await h.org(owner.client, 'T2 No Domain Org')
  const admin = await member(orgId, 'ADMIN')
  const claimed = 't2-claimed.test'

  const refusesEverything = async (when) => {
    const page = await owner.client.get(settingsUrl(orgId))
    assert.equal(page.status, 200, when)
    assert.match(page.text, VERIFY_FIRST, `${when}: the list says why`)
    assert.doesNotMatch(page.text, ADD_LINK, `${when}: the Add buttons are not links`)
    assert.match(page.text, /Add SAML provider/, `${when}: shown, disabled`)
    assert.match(page.text, /Add OpenID Connect provider/, `${when}: shown, disabled`)
    for (const protocol of ['saml', 'oidc']) {
      const addRefused = await owner.client.get(addPageUrl(orgId, protocol))
      assert.equal(addRefused.status, 409, `${when}: the ${protocol} Add page`)
      assert.match(addRefused.text, VERIFY_FIRST, `${when}: the ${protocol} Add page`)
    }
    // Complete, missing and malformed forms all get the same answer: the domain is checked before any field.
    const posts = [
      ['complete SAML', { id: randomUUID(), protocol: 'saml', name: 'Employees', domain: claimed, enabled: 'on', ...providerFields('saml') }],
      ['complete OIDC', { id: randomUUID(), protocol: 'oidc', name: 'Contractors', domain: claimed, enabled: 'on', ...providerFields('oidc') }],
      ['SAML with every field missing', { protocol: 'saml' }],
      ['OIDC with every field missing', { protocol: 'oidc' }],
      ['no fields at all', {}],
      ['malformed SAML', { id: 'not-an-id', protocol: 'saml', name: 'N'.repeat(200), domain: 'not a domain', saml_entity_id: '', saml_sso_url: 'http://idp.example.test/sso', saml_certificate: 'garbage' }],
      ['malformed OIDC', { id: 'not-an-id', protocol: 'oidc', name: '', domain: '@@', oidc_issuer: 'http://oidc.example.test/?tenant=x', oidc_client_id: '', oidc_client_secret: '' }],
    ]
    for (const [what, fields] of posts) {
      const response = await owner.client.post(providersUrl(orgId), fields)
      assert.equal(response.status, 409, `${when}: ${what}: ${response.text.slice(0, 300)}`)
      assert.match(response.text, VERIFY_FIRST, `${when}: ${what}`)
    }
    // Someone who isn't an owner, and a cross-site post, are told something else: the role's and CSRF's own 403.
    const notOwner = await admin.client.post(providersUrl(orgId), posts[0][1])
    assert.equal(notOwner.status, 403, `${when}: an admin`)
    assert.match(notOwner.text, NOT_ALLOWED)
    assert.doesNotMatch(notOwner.text, VERIFY_FIRST)
    const crossSite = await owner.client.post(providersUrl(orgId), posts[0][1], { origin: EVIL_ORIGIN })
    assert.equal(crossSite.status, 403, `${when}: cross-site`)
    assert.match(crossSite.text, BLOCKED)
    assert.doesNotMatch(crossSite.text, VERIFY_FIRST)
    assert.equal(await providerCount(orgId), 0, `${when}: nothing stored`)
  }
  await refusesEverything('no domain')
  // A domain only claimed isn't verified either.
  await h.sql('INSERT INTO sso_domains (org_id, domain, token, created_at) VALUES (?1, ?2, ?3, ?4)', orgId, claimed, 'synthetic-token', Date.now())
  await refusesEverything('a claimed domain')

  // Once it is verified, the page offers both Add pages and they open.
  await h.sql('UPDATE sso_domains SET verified_at = ?3 WHERE org_id = ?1 AND domain = ?2', orgId, claimed, Date.now())
  const page = await owner.client.get(settingsUrl(orgId))
  assert.doesNotMatch(page.text, VERIFY_FIRST)
  assert.match(page.text, /href="[^"]*\/settings\/sso\/providers\/new\?[^"]*protocol=saml[^"]*"/)
  assert.match(page.text, /href="[^"]*\/settings\/sso\/providers\/new\?[^"]*protocol=oidc[^"]*"/)
  for (const protocol of ['saml', 'oidc']) await addPage(owner, orgId, protocol)
})

test('T3: Add refuses a domain only claimed, one another organization verified and one never claimed; it accepts a verified one', async () => {
  const verified = 't3-verified.test'
  const claimed = 't3-claimed.test'
  const elsewhere = 't3-elsewhere.test'
  const { owner, orgId } = await orgWithDomain(verified, 'T3 Org')
  await h.sql('INSERT INTO sso_domains (org_id, domain, token, created_at) VALUES (?1, ?2, ?3, ?4)', orgId, claimed, 'synthetic-token', Date.now())
  const rival = await orgWithDomain(elsewhere, 'T3 Rival Org')

  // The Add page offers this organization's verified domains only.
  const { page } = await addPage(owner, orgId)
  assert.ok(page.text.includes(`value="${verified}"`), 'the verified domain is offered')
  assert.ok(!page.text.includes(`value="${claimed}"`), 'a claimed domain is not')
  assert.ok(!page.text.includes(`value="${elsewhere}"`), 'another organization\'s domain is not')

  for (const domain of [claimed, elsewhere, 't3-never.test']) {
    for (const protocol of ['saml', 'oidc']) {
      const { id, response } = await addProvider(owner, orgId, { protocol, domain, name: `T3 ${protocol}` })
      assert.equal(response.status, 409, `${domain}, ${protocol}: ${response.text.slice(0, 300)}`)
      assert.match(response.text, CHOOSE_VERIFIED, `${domain}, ${protocol}`)
      assert.equal(await providerRow(id), null, `${domain}, ${protocol}: nothing stored`)
    }
  }
  assert.equal(await providerCount(orgId), 0)
  assert.equal(await providerCount(rival.orgId), 0, 'nothing lands in the organization that verified it either')

  const id = await added(owner, orgId, { domain: verified, name: 'T3 Verified' })
  assert.equal((await providerRow(id)).domain, verified)
})

test('T4: Add stores a complete SAML and OIDC provider under the Add page\'s id; the secret is sealed and never shown; every field is checked', async () => {
  const domain = 't4-fields.test'
  const second = 't4-second.test'
  const { owner, orgId } = await orgWithDomain(domain, 'T4 Org')
  await verifiedDomain(orgId, second)

  // The Add page: a new id each time it opens, and what the identity provider needs, computed from that id.
  const samlPage = await addPage(owner, orgId, 'saml')
  const reloaded = await addPage(owner, orgId, 'saml')
  assert.match(samlPage.id, UUID_RE)
  assert.match(reloaded.id, UUID_RE)
  assert.notEqual(samlPage.id, reloaded.id, 'reloading gives a new id')
  assert.ok(samlPage.page.text.includes(h.url('apex', `/sso/saml/${samlPage.id}/acs`)), 'the ACS URL')
  const oidcPage = await addPage(owner, orgId, 'oidc')
  assert.ok(oidcPage.page.text.includes(h.url('apex', `/sso/oidc/${oidcPage.id}/callback`)), 'the redirect URI')
  assert.equal((await owner.client.get(addPageUrl(orgId, 'ldap'))).status, 400, 'an unknown protocol')
  assert.equal(await providerCount(orgId), 0, 'opening the Add page stores nothing')

  // SAML, under the page's id: its metadata URL answers once the provider exists, not before.
  const metadata = () => h.client().get(h.url('apex', `/sso/saml/${samlPage.id}/metadata`))
  assert.equal((await metadata()).status, 404, 'no provider yet')
  const saml = await owner.client.post(providersUrl(orgId), { id: samlPage.id, protocol: 'saml', name: 'Employees', domain, enabled: 'on', ...providerFields('saml') })
  assert.equal(saml.status, 303, saml.text.slice(0, 500))
  assert.equal(saml.location, noticeUrl(orgId, 'provider-added'))
  assert.match((await followed(owner, saml)).text, /Identity provider added/)
  const samlRow = await providerRow(samlPage.id)
  assert.deepEqual({
    org_id: samlRow.org_id, domain: samlRow.domain, name: samlRow.name, protocol: samlRow.protocol, enabled: samlRow.enabled, version: samlRow.version,
    require_sso: samlRow.require_sso, default_role: samlRow.default_role, created_by: samlRow.created_by,
    saml_entity_id: samlRow.saml_entity_id, saml_sso_url: samlRow.saml_sso_url, oidc_issuer: samlRow.oidc_issuer, oidc_client_secret: samlRow.oidc_client_secret,
  }, {
    org_id: orgId, domain, name: 'Employees', protocol: 'saml', enabled: 1, version: 0,
    require_sso: 0, default_role: 'VIEWER', created_by: owner.id,
    saml_entity_id: SAML_ISSUER, saml_sso_url: `${IDP_ORIGIN}/sso`, oidc_issuer: null, oidc_client_secret: null,
  })
  const certificates = JSON.parse(samlRow.saml_certificates)
  assert.ok(Array.isArray(certificates) && certificates.length === 1, samlRow.saml_certificates)
  const body = (pem) => pem.replace(/-----[A-Z ]+-----|\s/g, '')
  assert.equal(body(certificates[0]), body(IDP_KEY.certificate))
  assert.equal((await metadata()).status, 200, 'the metadata answers now')

  // OIDC: the secret sealed with GATEWAY_SECRET_KEY, never stored as typed.
  const oidc = await owner.client.post(providersUrl(orgId), { id: oidcPage.id, protocol: 'oidc', name: 'Contractors', domain, enabled: 'on', ...providerFields('oidc') })
  assert.equal(oidc.status, 303, oidc.text.slice(0, 500))
  const oidcRow = await providerRow(oidcPage.id)
  assert.deepEqual({
    domain: oidcRow.domain, name: oidcRow.name, protocol: oidcRow.protocol, enabled: oidcRow.enabled, version: oidcRow.version,
    oidc_issuer: oidcRow.oidc_issuer, oidc_client_id: oidcRow.oidc_client_id, saml_entity_id: oidcRow.saml_entity_id, saml_certificates: oidcRow.saml_certificates,
  }, {
    domain, name: 'Contractors', protocol: 'oidc', enabled: 1, version: 0,
    oidc_issuer: ISSUER, oidc_client_id: 'insulin-client', saml_entity_id: null, saml_certificates: null,
  })
  assert.match(oidcRow.oidc_client_secret, /^v1\./, 'sealed')
  assert.ok(!oidcRow.oidc_client_secret.includes(SECRET), 'not the plain text')

  // Neither the secret nor the certificate is shown again.
  const settings = await owner.client.get(settingsUrl(orgId))
  assert.equal(settings.status, 200)
  assert.ok(!settings.text.includes(SECRET), 'the settings page never shows the secret')
  assert.ok(!settings.text.includes(CERT_LINE), 'nor the certificate')

  // Every field is checked: 400, the page again without the secret or the certificate, nothing stored.
  const garbagePem = '-----BEGIN CERTIFICATE-----\nbm90IGEgY2VydGlmaWNhdGUgYXQgYWxs\n-----END CERTIFICATE-----'
  const cases = [
    ['a sign-in URL that is not https', 'saml', { saml_sso_url: 'http://idp.example.test/sso' }],
    ['a sign-in URL with credentials', 'saml', { saml_sso_url: 'https://admin:hunter2@idp.example.test/sso' }],
    ['a sign-in URL with a fragment', 'saml', { saml_sso_url: 'https://idp.example.test/sso#top' }],
    ['no entity ID', 'saml', { saml_entity_id: '' }],
    ['no sign-in URL', 'saml', { saml_sso_url: '' }],
    ['no certificate', 'saml', { saml_certificate: '' }],
    ['a PEM block that is not a certificate', 'saml', { saml_certificate: garbagePem }],
    ['text that is not PEM', 'saml', { saml_certificate: 'not a certificate' }],
    ['three certificates', 'saml', { saml_certificate: IDP_KEY.certificate + NEXT_KEY.certificate + THIRD_KEY.certificate }],
    ['an http issuer', 'oidc', { oidc_issuer: 'http://oidc.example.test' }],
    ['an issuer with a query', 'oidc', { oidc_issuer: 'https://oidc.example.test/?tenant=synthetic' }],
    ['no issuer', 'oidc', { oidc_issuer: '' }],
    ['no client ID', 'oidc', { oidc_client_id: '' }],
    ['no client secret', 'oidc', { oidc_client_secret: '' }],
    ['an empty name', 'saml', { name: '' }],
    ['a name of spaces only', 'oidc', { name: '   ' }],
    ['a name of 61 characters', 'saml', { name: 'N'.repeat(61) }],
  ]
  for (const [why, protocol, fields] of cases) {
    const { id, response } = await addProvider(owner, orgId, { protocol, domain, name: `T4 ${protocol}`, ...fields })
    assert.equal(response.status, 400, `${why}: ${response.status} ${response.text.slice(0, 300)}`)
    assert.ok(!response.text.includes(SECRET), `${why}: the secret isn't echoed`)
    assert.ok(!response.text.includes(CERT_LINE), `${why}: the certificate isn't echoed`)
    assert.equal(await providerRow(id), null, `${why}: nothing stored`)
  }
  assert.equal(await providerCount(orgId), 2)
  // The page again keeps what isn't secret.
  const kept = await addProvider(owner, orgId, { protocol: 'oidc', domain, name: 'T4 Kept', oidc_issuer: 'https://oidc.example.test/?tenant=synthetic' })
  assert.equal(kept.response.status, 400)
  assert.match(kept.response.text, /value="insulin-client"/, 'the client id is kept')

  // A name of 60 characters and two certificates are fine; "Turn it on now" unchecked leaves it off.
  const longName = 'L'.repeat(60)
  const twoCertificates = await added(owner, orgId, { domain: second, name: longName, enabled: false, saml_certificate: IDP_KEY.certificate + NEXT_KEY.certificate })
  const twoRow = await providerRow(twoCertificates)
  assert.equal(twoRow.name, longName)
  assert.equal(twoRow.enabled, 0)
  assert.equal(JSON.parse(twoRow.saml_certificates).length, 2)

  // Names are unique on a domain whatever their case, and only on that domain.
  for (const name of ['employees', 'EMPLOYEES']) {
    const { id, response } = await addProvider(owner, orgId, { domain, name })
    assert.equal(response.status, 409, `${name}: ${response.text.slice(0, 300)}`)
    assert.match(response.text, NAME_TAKEN)
    assert.ok(!response.text.includes(CERT_LINE), `${name}: the certificate isn't echoed`)
    assert.equal(await providerRow(id), null, `${name}: nothing stored`)
  }
  const elsewhere = await added(owner, orgId, { domain: second, name: 'employees' })
  assert.equal((await providerRow(elsewhere)).domain, second)
  assert.equal(await providerCount(orgId), 4)

  // Logs carry ids, never a provider's name, a certificate or a secret.
  assert.match(h.logText(), /"event":"sso_provider_added"/)
  assert.ok(!h.logText().includes(SECRET), 'no secret in the logs')
  assert.ok(!h.logText().includes(CERT_LINE), 'no certificate in the logs')
  assert.ok(!h.logText().includes('Contractors'), 'no provider name in the logs')
})

test('T5: no edit: nothing takes a provider\'s fields after Add; today\'s connection form is gone; Add again with the same id is refused', async () => {
  const domain = 't5-no-edit.test'
  const { owner, orgId } = await orgWithDomain(domain, 'T5 Org')
  const id = await added(owner, orgId, { domain, name: 'T5 Employees' })
  const before = await snapshot(orgId)
  const changed = {
    protocol: 'saml', name: 'T5 Changed', domain, default_role: 'EDITOR', enabled: 'on', require_sso: 'on',
    saml_entity_id: 'https://other-idp.example.test/saml', saml_sso_url: 'https://other-idp.example.test/sso', saml_certificate: NEXT_KEY.certificate,
  }
  // Today's one-connection form and its delete: no route any more.
  assert.equal((await owner.client.post(h.url('apex', `/orgs/${orgId}/sso/connection`), changed)).status, 404, 'the connection form')
  assert.equal((await owner.client.post(h.url('apex', `/orgs/${orgId}/sso/connection/delete`), {})).status, 404, 'the connection delete')
  // Nothing under the provider takes fields.
  for (const path of [`/orgs/${orgId}/sso/providers/${id}`, `/orgs/${orgId}/sso/providers/${id}/edit`, `/orgs/${orgId}/sso/providers/${id}/update`]) {
    assert.equal((await owner.client.post(h.url('apex', path), changed)).status, 404, path)
  }
  assert.deepEqual(await snapshot(orgId), before, 'nothing changed')

  // Add with an id that already exists, with other fields, off, or as the other protocol: the form has expired. Each
  // under a name the domain doesn't have, so the id is the only thing in the way.
  const { enabled: _enabled, ...changedOff } = changed
  const variants = [
    ['other fields', changed],
    ['off, the first certificate', { ...changedOff, name: 'T5 Second Try', saml_certificate: IDP_KEY.certificate }],
    ['OIDC', { protocol: 'oidc', name: 'T5 Changed OIDC', domain, enabled: 'on', ...providerFields('oidc') }],
  ]
  for (const [why, fields] of variants) {
    const response = await owner.client.post(providersUrl(orgId), { id, ...fields })
    assert.equal(response.status, 409, `${why}: ${response.text.slice(0, 300)}`)
    assert.match(response.text, EXPIRED, why)
  }
  // A malformed id is the same expired form.
  const malformed = await owner.client.post(providersUrl(orgId), { ...changed, id: 'not-a-uuid' })
  assert.equal(malformed.status, 409)
  assert.match(malformed.text, EXPIRED)
  assert.deepEqual(await snapshot(orgId), before, 'the provider is as it was added')
})

test('T6: a sixth provider is refused (409, nothing stored), disabled and untied ones counted', async () => {
  const domain = 't6-limit.test'
  const { owner, orgId } = await orgWithDomain(domain, 'T6 Org')
  // A connection from before 0013 that couldn't be tied to one domain: untied, off, named as the migration names it.
  await insertProvider(orgId, { domain: null, name: 'SAML', enabled: 0 })
  for (const [n, enabled] of [[1, true], [2, false], [3, true], [4, false]]) await added(owner, orgId, { domain, name: `T6 Provider ${n}`, enabled })
  assert.equal(await providerCount(orgId), 5)
  assert.equal(await count('SELECT COUNT(*) AS n FROM sso_connections WHERE org_id = ?1 AND enabled = 1', orgId), 2, 'only two are on')

  // The list says why and offers no Add page; the Add page itself refuses.
  const page = await owner.client.get(settingsUrl(orgId))
  assert.match(page.text, AT_MOST_FIVE)
  assert.doesNotMatch(page.text, ADD_LINK)
  for (const protocol of ['saml', 'oidc']) {
    const addRefused = await owner.client.get(addPageUrl(orgId, protocol))
    assert.equal(addRefused.status, 409, protocol)
    assert.match(addRefused.text, AT_MOST_FIVE, protocol)
  }
  // A complete Add, under a fresh id, of either protocol: refused.
  for (const protocol of ['saml', 'oidc']) {
    const id = randomUUID()
    const response = await owner.client.post(providersUrl(orgId), { id, protocol, name: `T6 Sixth ${protocol}`, domain, enabled: 'on', ...providerFields(protocol) })
    assert.equal(response.status, 409, `${protocol}: ${response.text.slice(0, 300)}`)
    assert.match(response.text, AT_MOST_FIVE)
    assert.equal(await providerRow(id), null)
  }
  assert.equal(await providerCount(orgId), 5)
})

test('T6 (Q7): replacing a provider at the limit: the sixth Add is refused, and after a Delete the next Add succeeds', async () => {
  const domain = 't6-replace.test'
  const { owner, orgId } = await orgWithDomain(domain, 'T6 Replace Org')
  const ids = []
  for (let n = 1; n <= 5; n += 1) ids.push(await added(owner, orgId, { domain, name: n === 1 ? 'Employees' : `T6 Replace ${n}` }))
  const sixth = randomUUID()
  const refused = await owner.client.post(providersUrl(orgId), { id: sixth, protocol: 'saml', name: 'Employees next', domain, enabled: 'on', ...providerFields('saml'), saml_certificate: NEXT_KEY.certificate })
  assert.equal(refused.status, 409)
  assert.match(refused.text, AT_MOST_FIVE)
  assert.equal(await providerCount(orgId), 5, 'still five')

  // A certificate rotation with no edit: delete the old provider, then add its replacement (same name, new id).
  const deleted = await owner.client.post(actionUrl(orgId, ids[0], 'delete'), {})
  assert.equal(deleted.status, 303, deleted.text.slice(0, 300))
  const replacement = await added(owner, orgId, { domain, name: 'Employees', saml_certificate: NEXT_KEY.certificate })
  assert.notEqual(replacement, ids[0])
  assert.equal(await providerCount(orgId), 5, 'six Adds, five providers')
  assert.equal(await providerRow(ids[0]), null)
  assert.ok(await isRetired(ids[0]))
  const row = await providerRow(replacement)
  assert.equal(row.name, 'Employees')
  assert.equal(JSON.parse(row.saml_certificates).length, 1)
})

test('T8: a deleted provider\'s id can\'t be added again, also after its organization is deleted', async () => {
  const domain = 't8-retired.test'
  const { owner, orgId } = await orgWithDomain(domain, 'T8 Org')
  const id = await added(owner, orgId, { domain, name: 'T8 Deleted' })
  assert.equal(await isRetired(id), false, 'not retired while it exists')
  const deleted = await owner.client.post(actionUrl(orgId, id, 'delete'), {})
  assert.equal(deleted.status, 303)
  assert.equal(await providerRow(id), null)
  assert.ok(await isRetired(id), 'its id is retired')
  for (const protocol of ['saml', 'oidc']) {
    const again = await owner.client.post(providersUrl(orgId), { id, protocol, name: 'T8 Again', domain, enabled: 'on', ...providerFields(protocol) })
    assert.equal(again.status, 409, `${protocol}: ${again.text.slice(0, 300)}`)
    assert.match(again.text, EXPIRED)
  }
  assert.equal(await providerCount(orgId), 0, 'nothing stored')

  // An organization deleted: every one of its providers' ids is retired too.
  const doomedDomain = 't8-doomed.test'
  const doomed = await orgWithDomain(doomedDomain, 'T8 Doomed Org')
  const doomedIds = [
    await added(doomed.owner, doomed.orgId, { domain: doomedDomain, name: 'T8 Doomed SAML' }),
    await added(doomed.owner, doomed.orgId, { protocol: 'oidc', domain: doomedDomain, name: 'T8 Doomed OIDC', enabled: false }),
  ]
  const gone = await doomed.owner.client.post(h.url('apex', `/orgs/${doomed.orgId}/delete`), { confirm: doomed.name })
  assert.equal(gone.status, 303, gone.text.slice(0, 300))
  for (const doomedId of doomedIds) {
    assert.equal(await providerRow(doomedId), null)
    assert.ok(await isRetired(doomedId), 'retired with its organization')
  }
  // Another organization can't add them either.
  const fresh = await orgWithDomain('t8-fresh.test', 'T8 Fresh Org')
  for (const doomedId of doomedIds) {
    const response = await fresh.owner.client.post(providersUrl(fresh.orgId), { id: doomedId, protocol: 'saml', name: 'T8 Revived', domain: 't8-fresh.test', enabled: 'on', ...providerFields('saml') })
    assert.equal(response.status, 409, response.text.slice(0, 300))
    assert.match(response.text, EXPIRED)
  }
  assert.equal(await providerCount(fresh.orgId), 0)
  // The same form under the Add page's own id works.
  await added(fresh.owner, fresh.orgId, { domain: 't8-fresh.test', name: 'T8 Revived' })
})

test('T9: Disable, Enable and Delete change the status, the list and the version; an untied provider can\'t be enabled; another organization\'s id is 404', async () => {
  const domain = 't9-lifecycle.test'
  const { owner, orgId } = await orgWithDomain(domain, 'T9 Org')
  const id = await added(owner, orgId, { domain, name: 'T9 Employees' })
  const state = async () => {
    const row = await providerRow(id)
    return row && { enabled: row.enabled, version: row.version }
  }
  assert.deepEqual(await state(), { enabled: 1, version: 0 })
  assert.match(listRow((await owner.client.get(settingsUrl(orgId))).text, id), />\s*On\s*</)

  // Disable: off, version 1, Off in the list.
  const disabled = await owner.client.post(actionUrl(orgId, id, 'disable'), {})
  assert.equal(disabled.status, 303, disabled.text.slice(0, 300))
  assert.equal(disabled.location, noticeUrl(orgId, 'provider-disabled'))
  assert.deepEqual(await state(), { enabled: 0, version: 1 })
  const offPage = await followed(owner, disabled)
  assert.match(offPage.text, /Identity provider turned off/)
  assert.match(listRow(offPage.text, id), />\s*Off\s*</)
  assert.doesNotMatch(listRow(offPage.text, id), />\s*On\s*</)
  // Already off: no change.
  assert.equal((await owner.client.post(actionUrl(orgId, id, 'disable'), {})).status, 303)
  assert.deepEqual(await state(), { enabled: 0, version: 1 }, 'disabling again changes nothing')

  // Enable: on, version 2, On in the list.
  const enabled = await owner.client.post(actionUrl(orgId, id, 'enable'), {})
  assert.equal(enabled.status, 303, enabled.text.slice(0, 300))
  assert.equal(enabled.location, noticeUrl(orgId, 'provider-enabled'))
  assert.deepEqual(await state(), { enabled: 1, version: 2 })
  const onPage = await followed(owner, enabled)
  assert.match(onPage.text, /Identity provider turned on/)
  assert.match(listRow(onPage.text, id), />\s*On\s*</)
  assert.doesNotMatch(listRow(onPage.text, id), />\s*Off\s*</)

  // The owner of another organization, on their own organization's URL with this provider's id: 404, nothing changes.
  const other = await orgWithDomain('t9-other.test', 'T9 Other Org')
  const before = await providerRow(id)
  for (const action of ['disable', 'enable', 'delete']) {
    assert.equal((await other.owner.client.post(actionUrl(other.orgId, id, action), {})).status, 404, action)
  }
  assert.deepEqual(await providerRow(id), before, 'the other organization\'s owner changed nothing')
  // An id nobody has: 404.
  for (const action of ['disable', 'enable', 'delete']) assert.equal((await owner.client.post(actionUrl(orgId, randomUUID(), action), {})).status, 404, action)

  // A provider not tied to a domain (from before 0013) is listed as such and can't be turned on.
  const untied = await insertProvider(orgId, { domain: null, name: 'SAML', enabled: 0 })
  assert.match(plain((await owner.client.get(settingsUrl(orgId))).text), /Not tied to a domain/)
  const untiedBefore = await providerRow(untied)
  const refused = await owner.client.post(actionUrl(orgId, untied, 'enable'), {})
  assert.equal(refused.status, 409, refused.text.slice(0, 300))
  assert.match(refused.text, /isn(?:'|&#x27;)t tied to a domain/)
  assert.deepEqual(await providerRow(untied), untiedBefore, 'still off, same version')

  // Delete: gone from the table and the list.
  const deleted = await owner.client.post(actionUrl(orgId, id, 'delete'), {})
  assert.equal(deleted.status, 303, deleted.text.slice(0, 300))
  assert.equal(deleted.location, noticeUrl(orgId, 'provider-deleted'))
  assert.equal(await providerRow(id), null)
  const afterPage = await followed(owner, deleted)
  assert.match(afterPage.text, /Identity provider deleted/)
  assert.ok(!afterPage.text.includes(`/sso/providers/${id}/`), 'no row for it')
  assert.ok(!afterPage.text.includes('T9 Employees'), 'its name is gone')
  assert.ok(afterPage.text.includes(`/sso/providers/${untied}/`), 'the other provider is still listed')
})

test('T10: a domain with identity providers can\'t be removed (409); once they are deleted it is removed with its SCIM-provisioned members', async () => {
  const domain = 't10-remove.test'
  const { owner, orgId } = await orgWithDomain(domain, 'T10 Org')
  const on = await added(owner, orgId, { domain, name: 'T10 On' })
  const off = await added(owner, orgId, { domain, name: 'T10 Off', enabled: false })
  // Someone SCIM provisioned on the domain, through a token made on the page.
  const created = await owner.client.post(h.url('apex', `/orgs/${orgId}/sso/scim-tokens`), { name: 'T10 IdP' })
  assert.equal(created.status, 201, created.text.slice(0, 300))
  const token = /<code[^>]*>([A-Za-z0-9_-]{43})<\/code>/.exec(created.text)[1]
  const provisioned = await h.client().request(h.url('apex', '/scim/v2/Users'), {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/scim+json' },
    body: JSON.stringify({ schemas: [SCIM_USER], userName: `provisioned@${domain}`, active: true }),
  })
  assert.equal(provisioned.status, 201, provisioned.text)
  const personId = JSON.parse(provisioned.text).id
  const memberCount = () => count('SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, personId)
  const domainCount = () => count('SELECT COUNT(*) AS n FROM sso_domains WHERE org_id = ?1 AND domain = ?2', orgId, domain)
  const remove = () => owner.client.post(h.url('apex', `/orgs/${orgId}/sso/domains/remove`), { domain })

  // Two providers, one on and one off: both count.
  const refused = await remove()
  assert.equal(refused.status, 409, refused.text.slice(0, 300))
  assert.match(plain(refused.text), /Delete this domain's identity providers first: 2 use it\./)
  assert.equal(await domainCount(), 1, 'the domain stays')
  assert.equal(await memberCount(), 1, 'its SCIM-provisioned member stays')
  assert.equal(await providerCount(orgId), 2)
  // The one that is off still counts.
  assert.equal((await owner.client.post(actionUrl(orgId, on, 'delete'), {})).status, 303)
  const stillRefused = await remove()
  assert.equal(stillRefused.status, 409)
  assert.match(plain(stillRefused.text), /Delete this domain's identity providers first: 1 use it\./)
  assert.equal(await domainCount(), 1)
  assert.equal(await memberCount(), 1)

  // Without providers: removed as today, with the people SCIM provisioned on it and their links.
  assert.equal((await owner.client.post(actionUrl(orgId, off, 'delete'), {})).status, 303)
  const removed = await remove()
  assert.equal(removed.status, 303, removed.text.slice(0, 300))
  assert.equal(await domainCount(), 0)
  assert.equal(await memberCount(), 0, 'the provisioned person left')
  assert.equal(await count('SELECT COUNT(*) AS n FROM scim_users WHERE org_id = ?1 AND user_id = ?2', orgId, personId), 0, 'and their link')
  assert.equal((await h.sql('SELECT role FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, owner.id))[0].role, 'OWNER')
})

test('T28: every new POST without the apex\'s Origin is 403 and changes nothing; the ACS still accepts a cross-site post', async () => {
  const domain = 't28-origin.test'
  const { owner, orgId } = await orgWithDomain(domain, 'T28 Org')
  const on = await added(owner, orgId, { domain, name: 'T28 On' })
  const off = await added(owner, orgId, { domain, name: 'T28 Off', enabled: false })
  const { id: freshId } = await addPage(owner, orgId)
  const email = `t28.person@${domain}`
  const before = await snapshot(orgId)
  const writes = [
    ['Add', owner.client, providersUrl(orgId), { id: freshId, protocol: 'saml', name: 'T28 Forged', domain, enabled: 'on', ...providerFields('saml') }],
    ['Disable', owner.client, actionUrl(orgId, on, 'disable'), {}],
    ['Enable', owner.client, actionUrl(orgId, off, 'enable'), {}],
    ['Delete', owner.client, actionUrl(orgId, on, 'delete'), {}],
    ['settings', owner.client, signInSettingsUrl(orgId), { sso_required: 'on' }],
    ['/sso/start', h.client(), h.url('apex', '/sso/start'), { email, provider: on }],
  ]
  for (const [what, client, url, fields] of writes) {
    for (const origin of [null, EVIL_ORIGIN, h.url('captable').replace(/\/$/, '')]) {
      const response = await client.post(url, fields, { origin })
      assert.equal(response.status, 403, `${what}, Origin ${origin}`)
      assert.match(response.text, BLOCKED, `${what}, Origin ${origin}`)
    }
  }
  assert.deepEqual(await snapshot(orgId), before, 'nothing changed, and no sign-in was started')

  // With the apex's Origin the same requests work: /sso/start stores a pending sign-in, Add a provider.
  const client = h.client()
  const { target } = await startSso(client, email, on)
  assert.equal(await pendingCount(on), 1)
  const add = await owner.client.post(writes[0][2], writes[0][3])
  assert.equal(add.status, 303, add.text.slice(0, 300))
  assert.equal((await providerRow(freshId)).name, 'T28 Forged')

  // The identity provider's answer comes cross-site, and still signs the person in.
  const acs = h.url('apex', `/sso/saml/${on}/acs`)
  const signed = signResponse(samlResponse({ acs, entityId: h.url('apex', `/sso/saml/${on}`), requestId: requestIdFrom(target).id, email }), IDP_KEY)
  const answered = await acsPost(client, acs, signed)
  assert.ok([200, 303].includes(answered.status), `${answered.status} ${answered.text.slice(0, 300)}`)
  assert.ok(answered.cookies.some((cookie) => cookie.startsWith('insulin_session=')), 'a session')
  const [user] = await h.sql('SELECT id FROM users WHERE email = ?1', email)
  assert.equal(await count('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1', user.id), 1)
})

test('T32: a domain whose verification is cleared or changed in place loses its providers, their pending sign-ins and code steps, for good; so does a deleted organization', async () => {
  const domain = 't32-cleared.test'
  const other = 't32-kept.test'
  const { owner, orgId } = await orgWithDomain(domain, 'T32 Org')
  await verifiedDomain(orgId, other)
  const person = await h.user()

  /** A provider on `domain` with a pending sign-in (through the pages) and a waiting code step. */
  async function inUse(who, org, providerDomain, name) {
    const id = await added(who, org, { domain: providerDomain, name })
    await startSso(h.client(), `pending.${randomUUID().slice(0, 8)}@${providerDomain}`, id)
    const challenge = await waitingChallenge(person.id, org, id)
    assert.equal(await pendingCount(id), 1, `${name}: a pending sign-in`)
    assert.equal(await challengeCount(challenge), 1, `${name}: a waiting code step`)
    return { id, challenge, name }
  }
  async function assertGone({ id, challenge, name }) {
    assert.equal(await providerRow(id), null, `${name}: the provider is deleted`)
    assert.equal(await pendingCount(id), 0, `${name}: its pending sign-in is deleted`)
    assert.equal(await challengeCount(challenge), 0, `${name}: its waiting code step is deleted`)
    assert.ok(await isRetired(id), `${name}: its id is retired`)
  }
  async function assertKept({ id, challenge, name }) {
    assert.ok(await providerRow(id), `${name}: still there`)
    assert.equal(await pendingCount(id), 1, `${name}: its pending sign-in too`)
    assert.equal(await challengeCount(challenge), 1, `${name}: and its code step`)
    assert.equal(await isRetired(id), false, name)
  }
  const onDomain = () => count('SELECT COUNT(*) AS n FROM sso_connections WHERE org_id = ?1 AND domain = ?2', orgId, domain)
  const kept = await inUse(owner, orgId, other, 'T32 Kept')

  // Cleared in place.
  const cleared = await inUse(owner, orgId, domain, 'T32 Cleared')
  await h.sql('UPDATE sso_domains SET verified_at = NULL WHERE org_id = ?1 AND domain = ?2', orgId, domain)
  await assertGone(cleared)
  await assertKept(kept)
  // Verified again: it starts with none, and /sso finds nothing there.
  await h.sql('UPDATE sso_domains SET verified_at = ?3 WHERE org_id = ?1 AND domain = ?2', orgId, domain, Date.now())
  assert.equal(await onDomain(), 0)
  assert.equal((await h.client().post(h.url('apex', '/sso'), { email: `someone@${domain}` })).status, 404)

  // Changed from one time to another.
  const changed = await inUse(owner, orgId, domain, 'T32 Changed')
  await h.sql('UPDATE sso_domains SET verified_at = verified_at + 1 WHERE org_id = ?1 AND domain = ?2', orgId, domain)
  await assertGone(changed)
  await assertKept(kept)
  assert.equal(await onDomain(), 0, 'still verified, with no provider')
  // A retired id stays retired.
  const revived = await owner.client.post(providersUrl(orgId), { id: cleared.id, protocol: 'saml', name: 'T32 Revived', domain, enabled: 'on', ...providerFields('saml') })
  assert.equal(revived.status, 409)
  assert.match(revived.text, EXPIRED)

  // An organization deleted: the same for its providers.
  const doomedDomain = 't32-doomed.test'
  const doomed = await orgWithDomain(doomedDomain, 'T32 Doomed Org')
  const third = await inUse(doomed.owner, doomed.orgId, doomedDomain, 'T32 Doomed')
  const gone = await doomed.owner.client.post(h.url('apex', `/orgs/${doomed.orgId}/delete`), { confirm: doomed.name })
  assert.equal(gone.status, 303, gone.text.slice(0, 300))
  await assertGone(third)
  await assertKept(kept)
})

test('T34: Disable with another organization\'s provider id leaves that provider, its pending sign-ins and its waiting code steps alone', async () => {
  const domainA = 't34-a.test'
  const domainB = 't34-b.test'
  const a = await orgWithDomain(domainA, 'T34 A Org')
  const b = await orgWithDomain(domainB, 'T34 B Org')
  const providerA = await added(a.owner, a.orgId, { domain: domainA, name: 'T34 A' })
  const providerB = await added(b.owner, b.orgId, { domain: domainB, name: 'T34 B' })
  await startSso(h.client(), `pending@${domainA}`, providerA)
  const person = await h.user()
  const challenge = await waitingChallenge(person.id, a.orgId, providerA)
  const before = await snapshot(a.orgId)
  assert.equal(before.requests.length, 1)
  assert.equal(before.challenges.length, 1)

  // B's owner, on B's URL, with A's provider id (public in /sso's forms).
  const refused = await b.owner.client.post(actionUrl(b.orgId, providerA, 'disable'), {})
  assert.equal(refused.status, 404, refused.text.slice(0, 300))
  const row = await providerRow(providerA)
  assert.equal(row.enabled, 1, 'still on')
  assert.equal(row.version, 0, 'at the same version')
  assert.equal(await pendingCount(providerA), 1, 'its pending sign-in stays')
  assert.equal(await challengeCount(challenge), 1, 'its waiting code step stays')
  assert.deepEqual(await snapshot(a.orgId), before)

  // B's owner can disable B's own provider, and A's owner A's, which does end A's pending sign-in and code step.
  assert.equal((await b.owner.client.post(actionUrl(b.orgId, providerB, 'disable'), {})).status, 303)
  assert.equal((await providerRow(providerB)).enabled, 0)
  assert.equal((await a.owner.client.post(actionUrl(a.orgId, providerA, 'disable'), {})).status, 303)
  assert.equal((await providerRow(providerA)).version, 1)
  assert.equal(await pendingCount(providerA), 0)
  assert.equal(await challengeCount(challenge), 0)
})

test('E22: on a phone, long names, domains and addresses wrap: the list and its Delete confirmation, the domains\' provider count, Turn off password and Google sign-in and /sso stay inside the page', async () => {
  // No hyphen: a domain breaks only at hyphens, so one like this widened the Identity providers table at 390px.
  const domain = 'subsidiary.engineering.e22corporation.test'
  const { owner, orgId } = await orgWithDomain(domain, 'E22 Robotics')
  // The longest name Add takes, with nowhere to break: at 390px it made /sso and the Identity providers table scroll sideways.
  const name = 'Acmeroboticsemployeesidentityproviderforeveryoneintheworldxx'
  assert.equal(name.length, 60)
  const id = await added(owner, orgId, { domain, name })
  const has = (classes, wanted) => classes.split(' ').includes(wanted)

  const page = await owner.client.get(settingsUrl(orgId))
  assert.equal(page.status, 200)
  const row = listRow(page.text, id)
  // The name and the line under it break anywhere, so the Name column can be narrower than them (a table sizes columns to their longest word).
  const nameClasses = new RegExp(`<div class="([^"]*)">${name}</div>`).exec(row)?.[1]
  assert.ok(nameClasses && has(nameClasses, '[overflow-wrap:anywhere]'), `the name: ${nameClasses}`)
  const lineClasses = new RegExp(`<div class="([^"]*)">${domain.replaceAll('.', '\\.')} · SAML · Added `).exec(row)?.[1]
  assert.ok(lineClasses && has(lineClasses, '[overflow-wrap:anywhere]'), `the domain line: ${lineClasses}`)
  // Delete's confirmation wraps, its button too, rather than widening the Actions column to the name's length.
  const confirmation = /<div class="([^"]*)"><span>Its identity provider can/.exec(row)?.[1]
  assert.ok(confirmation, 'the Delete confirmation')
  for (const wanted of ['whitespace-normal', 'max-w-xs']) assert.ok(has(confirmation, wanted), `the confirmation: ${wanted}`)
  const button = new RegExp(`<button [^>]*class="([^"]*)"[^>]*>Delete ${name}</button>`).exec(row)?.[1]
  assert.ok(button, 'the Delete button names the provider')
  for (const wanted of ['whitespace-normal', '[overflow-wrap:anywhere]', 'h-auto', 'min-h-8', 'max-w-full']) assert.ok(has(button, wanted), `the Delete button: ${wanted}`)
  assert.doesNotMatch(button, /whitespace-nowrap|(?:^| )h-8(?: |$)/)
  // The domains table's "1 identity provider" wraps too: the Status column kept it on one line, past a phone's width.
  const count = /<div class="([^"]*)">1 identity provider<\/div>/.exec(page.text)?.[1]
  assert.ok(count && has(count, 'whitespace-normal'), `the provider count: ${count}`)
  // Turn off password and Google sign-in's coverage line, in the Identity providers card's form, in the checkbox's
  // label (ssoRequiredForm checks where they are): a flex item no narrower than its longest word.
  const setting = ssoRequiredForm(page.text, orgId)
  const covers = new RegExp(`<span class="([^"]*)">Covers ${domain.replaceAll('.', '\\.')}\\.</span>`).exec(setting.html)?.[1]
  assert.ok(covers && has(covers, '[overflow-wrap:anywhere]'), `the coverage line: ${covers}`)

  // /sso: the names may shrink and wrap, so Continue stays inside the card; so does the address it lists them for.
  const email = `ada.lovelace.engineering@${domain}`
  const list = await h.client().post(h.url('apex', '/sso'), { email })
  assert.equal(list.status, 200, list.text.slice(0, 300))
  const names = new RegExp(`<span class="([^"]*)"><span class="font-medium">E22 Robotics</span><span class="[^"]*">${name}</span></span>`).exec(list.text)?.[1]
  assert.ok(names, 'the entry shows the organization and the provider')
  for (const wanted of ['min-w-0', '[overflow-wrap:anywhere]']) assert.ok(has(names, wanted), `/sso's names: ${wanted}`)
  const forAddress = new RegExp(`<span class="([^"]*)">Single sign-on for ${email.replaceAll('.', '\\.')}</span>`).exec(list.text)?.[1]
  assert.ok(forAddress && has(forAddress, '[overflow-wrap:anywhere]'), `/sso's address: ${forAddress}`)
})

test('S20: no Sign-in settings; Turn off password and Google sign-in is its own form in the Identity providers card, disabled with its reason while it is off and no provider is on for a verified domain', async () => {
  const domain = 's20-covered.test'
  const other = 's20-uncovered.test'
  const acme = await orgWithDomain(null, 'S20 Acme Robotics')
  const REASON = 'Turn on an identity provider for a verified domain first.'
  const NONE_NOW = 'Covers no domain now: no identity provider is on for a verified domain.'
  const LOCK_OUT = 'People with these addresses can then sign in only through your identity providers.'
  const OWNERS = "Every owner's address is covered: keep a session open while you check that single sign-on works."
  const required = async ({ orgId }) => (await h.sql('SELECT sso_required FROM orgs WHERE id = ?1', orgId))[0].sso_required
  const save = ({ owner, orgId }, fields) => owner.client.post(signInSettingsUrl(orgId), fields)

  /** The page as the organization's owner sees it, the old card and its role gone, and Turn off password and Google sign-in. */
  async function setting({ owner, orgId }) {
    const page = await owner.client.get(settingsUrl(orgId))
    assert.equal(page.status, 200, page.text.slice(0, 300))
    assert.doesNotMatch(page.text, /<h2[^>]*>\s*Sign-in settings\s*<\/h2>/, 'no Sign-in settings card')
    assert.ok(!elementsOf(page.text).some((element) => element.name === 'select' && element.attrs.name === 'default_role'), 'no select[name="default_role"]')
    assert.doesNotMatch(page.text, /default_role/)
    assert.doesNotMatch(plain(page.text), /Role for new members/)
    return ssoRequiredForm(page.text, orgId)
  }
  /** Off with nothing to cover: unchecked, the checkbox and Save disabled, the reason first. A forged post is refused. */
  async function assertBlocked(org, when) {
    const form = await setting(org)
    assert.deepEqual({ checked: form.checked, checkbox: form.checkboxDisabled, save: form.saveDisabled }, { checked: false, checkbox: true, save: true }, when)
    assert.ok(form.hint.startsWith(REASON), `${when}: ${form.hint}`)
    assert.ok(form.hint.includes(LOCK_OUT), `${when}: the lock-out warning`)
    assert.ok(!form.hint.includes(OWNERS), `${when}: no owner is covered`)
    const forged = await save(org, { sso_required: 'on' })
    assert.equal(forged.status, 409, `${when}: ${forged.text.slice(0, 300)}`)
    assert.match(forged.text, /Turn on an identity provider first\./)
    assert.equal(await required(org), 0, `${when}: still off`)
    return form
  }
  /** The checkbox and Save enabled, with no reason. */
  async function assertOpen(org, when, checked) {
    const form = await setting(org)
    assert.deepEqual({ checked: form.checked, checkbox: form.checkboxDisabled, save: form.saveDisabled }, { checked, checkbox: false, save: false }, when)
    assert.ok(!form.hint.includes(REASON), `${when}: ${form.hint}`)
    assert.ok(form.hint.includes(LOCK_OUT), `${when}: the lock-out warning`)
    return form
  }

  // Disabled: no domain; verified domains without a provider; every provider off (one added off, one from before 0013
  // tied to no domain).
  await assertBlocked(acme, 'no domain')
  await verifiedDomain(acme.orgId, domain)
  await verifiedDomain(acme.orgId, other)
  const noProvider = await assertBlocked(acme, 'verified domains without a provider')
  assert.ok(noProvider.hint.includes(`Doesn't cover ${domain}, ${other}: no identity provider is on there.`), noProvider.hint)
  await added(acme.owner, acme.orgId, { domain, name: 'S20 Off', enabled: false })
  await insertProvider(acme.orgId, { domain: null, name: 'SAML', enabled: 0 })
  await assertBlocked(acme, 'every provider off')

  // A provider on for one domain: enabled, and the hint says what it covers and doesn't. The owner's address is
  // elsewhere, so no warning about owners.
  const on = await added(acme.owner, acme.orgId, { domain, name: 'S20 On' })
  const covering = await assertOpen(acme, 'a provider on', false)
  assert.ok(covering.hint.includes(`Covers ${domain}. Doesn't cover ${other}: no identity provider is on there.`), covering.hint)
  assert.ok(!covering.hint.includes(OWNERS), 'the owner\'s address isn\'t covered')
  // The control: saved on, as the form posts it.
  const saved = await save(acme, { sso_required: 'on' })
  assert.equal(saved.status, 303, saved.text.slice(0, 300))
  assert.equal(saved.location, noticeUrl(acme.orgId, 'sso-required-on'))
  assert.equal(await required(acme), 1)
  assert.ok((await assertOpen(acme, 'on, a provider on', true)).hint.includes(`Covers ${domain}.`))

  // On while no provider is on any more: still enabled, so it can be turned off, and the hint says it covers no domain.
  assert.equal((await acme.owner.client.post(actionUrl(acme.orgId, on, 'disable'), {})).status, 303)
  assert.equal(await required(acme), 1, 'turning the provider off leaves the setting on')
  const coversNothing = await assertOpen(acme, 'on, every provider off', true)
  assert.ok(coversNothing.hint.includes(`${NONE_NOW} Doesn't cover ${domain}, ${other}: no identity provider is on there.`), coversNothing.hint)
  // Unchecked, the form posts nothing: off, and disabled again.
  const off = await save(acme, {})
  assert.equal(off.status, 303, off.text.slice(0, 300))
  assert.equal(off.location, noticeUrl(acme.orgId, 'sso-required-off'))
  assert.equal(await required(acme), 0)
  await assertBlocked(acme, 'off again, every provider off')

  // On with no domain at all (set in the database): enabled, covering no domain now.
  const bare = await orgWithDomain(null, 'S20 Bare Org')
  await h.sql('UPDATE orgs SET sso_required = 1 WHERE id = ?1', bare.orgId)
  assert.ok((await assertOpen(bare, 'on, no domain', true)).hint.includes(NONE_NOW))

  // Every owner's address covered: the warning, once a provider is on for their domain.
  const owners = 's20-owners.test'
  const ida = await h.user({ name: 'Ida Owner', email: `ida@${owners}` })
  const idaOrg = { owner: ida, orgId: await h.org(ida.client, 'S20 Owners Org') }
  await verifiedDomain(idaOrg.orgId, owners)
  await assertBlocked(idaOrg, 'the owner\'s domain without a provider')
  await added(ida, idaOrg.orgId, { domain: owners, name: 'S20 Owners' })
  const warned = await assertOpen(idaOrg, 'every owner covered', false)
  assert.ok(warned.hint.includes(`Covers ${owners}.`), warned.hint)
  assert.ok(warned.hint.includes(OWNERS), warned.hint)
})

test('S21: Add writes VIEWER into the provider\'s old role column whatever the organization\'s old role for new members holds', async () => {
  const domain = 's21-role.test'
  const { owner, orgId } = await orgWithDomain(domain, 'S21 Acme Robotics')
  const orgRole = async () => (await h.sql('SELECT sso_default_role FROM orgs WHERE id = ?1', orgId))[0].sso_default_role
  // The organization's old role, set in the database as the previous release's page could leave it.
  await h.sql("UPDATE orgs SET sso_default_role = 'EDITOR' WHERE id = ?1", orgId)
  assert.equal(await orgRole(), 'EDITOR')
  for (const [protocol, enabled] of [['saml', true], ['oidc', true], ['saml', false]]) {
    const id = await added(owner, orgId, { protocol, domain, name: `S21 ${protocol} ${enabled ? 'on' : 'off'}`, enabled })
    const row = await providerRow(id)
    assert.equal(row.enabled, enabled ? 1 : 0, `${protocol}: added`)
    assert.equal(row.default_role, 'VIEWER', `${protocol}, ${enabled ? 'on' : 'off'}: the constant, not the organization's role`)
  }
  assert.equal(await orgRole(), 'EDITOR', 'and the organization\'s column is left as it was')
})
