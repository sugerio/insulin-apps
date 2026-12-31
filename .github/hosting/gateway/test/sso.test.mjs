// Enterprise single sign-on (DESIGN.md §7): owners' settings, domain verification over DNS-over-HTTPS, identity
// providers added on a verified domain through the Add page, the /sso list and /sso/start, SAML responses signed by a
// stand-in identity provider (and every way of getting one wrong), OpenID Connect against stubbed endpoints, what a
// pending sign-in and a waiting code step are bound to, and joining the organization with its role. "Turn off password
// and Google sign-in" has its own file (sso-required.test.mjs). All data is synthetic.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { SECRET_KEY, startGateway, uniqueEmail } from './helpers/harness.mjs'
import { encode, makeIdentityProviderKey, requestIdFrom, samlResponse, signResponse } from './helpers/saml-idp.mjs'
import { seal } from '../src/crypto.ts'
import { base32Decode, hotp, timeStep } from '../src/auth/totp.ts'
import { emailKey } from '../src/owner-domain.ts'
import { joinOrgBySso } from '../src/db/sso.ts'
import { insertSession } from '../src/db/sessions.ts'
import { assertButtonLink, stylesheet } from './helpers/styles.mjs'

let h
before(async () => { h = await startGateway() })
after(async () => { await h?.close() })

const IDP_KEY = makeIdentityProviderKey('Test IdP')
const OTHER_KEY = makeIdentityProviderKey('Somebody Else')
const SAML_ISSUER = 'https://idp.example.test/saml'
const IDP_ORIGIN = 'https://idp.example.test'
const b64url = (value) => Buffer.from(value).toString('base64url')
const jwt = (claims) => `${b64url(JSON.stringify({ alg: 'RS256' }))}.${b64url(JSON.stringify(claims))}.c2lnbmF0dXJl`

const post = (person, path, fields = {}) => person.client.post(h.url('auth', path), fields)
const count = async (query, ...params) => (await h.sql(query, ...params))[0].n
const sessionCookies = (response) => response.cookies.filter((cookie) => cookie.startsWith('insulin_session='))
const roleIn = async (orgId, userId) => (await h.sql('SELECT role FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, userId))[0]?.role ?? null
const userByEmail = async (email) => (await h.sql('SELECT * FROM users WHERE email = ?1', email))[0] ?? null
const ssoMails = async (email) => (await h.mails(email)).filter((mail) => /single sign-on/.test(mail.subject))

// The texts the contract fixes (HTML escapes ' as &#x27;).
const NO_SSO = /There(?:'|&#x27;)s no single sign-on for that address\. Sign in with your password or Google instead\./
const NOT_AVAILABLE = /That sign-in option isn(?:'|&#x27;)t available for this address any more/
const OUTSIDE_DOMAIN = /isn(?:'|&#x27;)t in this identity provider(?:'|&#x27;)s domain/

/** A verified domain, inserted directly (DNS has its own test). */
async function verifyDomain(orgId, domain) {
  await h.sql('INSERT INTO sso_domains (org_id, domain, token, created_at, verified_at) VALUES (?1, ?2, ?3, ?4, ?4)', orgId, domain, 'synthetic-token', Date.now())
}

/** An owner with an organization and a verified domain. */
async function orgWithDomain(domain, name = 'SSO Org') {
  const owner = await h.user({ name: 'Olive Owner' })
  const orgId = await h.org(owner.client, name)
  await verifyDomain(orgId, domain)
  return { owner, orgId }
}

/**
 * Adds an identity provider through the pages, as an owner does: the Add page for its id, then Add. SAML gets the
 * stand-in identity provider's details; OIDC needs `oidc_issuer`.
 */
async function addProvider(owner, orgId, { protocol = 'saml', name = 'Employees', domain, enabled = true, ...fields } = {}) {
  const page = await owner.client.get(h.url('apex', `/settings/sso/providers/new?org=${orgId}&protocol=${protocol}`))
  assert.equal(page.status, 200, page.text.slice(0, 300))
  const id = /name="id" value="([0-9a-f-]{36})"/.exec(page.text)[1]
  const base = protocol === 'saml'
    ? { saml_entity_id: SAML_ISSUER, saml_sso_url: `${IDP_ORIGIN}/sso`, saml_certificate: IDP_KEY.certificate }
    : { oidc_client_id: 'insulin-client', oidc_client_secret: 'synthetic-client-secret' }
  const added = await owner.client.post(h.url('apex', `/orgs/${orgId}/sso/providers`), {
    id, protocol, name, domain, ...(enabled ? { enabled: 'on' } : {}), ...base, ...fields,
  })
  assert.equal(added.status, 303, added.text.slice(0, 500))
  assert.match(added.location, /notice=provider-added/)
  return {
    id,
    acs: h.url('apex', `/sso/saml/${id}/acs`),
    entityId: h.url('apex', `/sso/saml/${id}`),
    redirectUri: h.url('apex', `/sso/oidc/${id}/callback`),
  }
}

/** Disable, Enable or Delete on the Identity providers list. */
async function providerAction(owner, orgId, providerId, action) {
  const done = await post(owner, `/orgs/${orgId}/sso/providers/${providerId}/${action}`)
  assert.equal(done.status, 303, done.text.slice(0, 300))
  assert.match(done.location, new RegExp(`notice=provider-${action}d`))
}

/** The Sign-in settings card's Save. */
async function saveSettings(owner, orgId, fields) {
  const saved = await post(owner, `/orgs/${orgId}/sso/settings`, fields)
  assert.equal(saved.status, 303, saved.text.slice(0, 300))
  assert.match(saved.location, /notice=settings-saved/)
}

const versionOf = async (providerId) => (await h.sql('SELECT version FROM sso_connections WHERE id = ?1', providerId))[0].version

/** The /sso list's entries: each a form to /sso/start, with its hidden fields and the text shown with it. */
function listed(html) {
  const entries = []
  let shownFrom = 0
  for (const form of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/g)) {
    const end = form.index + form[0].length
    if (/\baction="(?:https?:\/\/[^"/]+)?\/sso\/start"/.test(form[1])) {
      const fields = {}
      for (const input of form[2].matchAll(/<input\b([^>]*)>/g)) {
        const attributes = Object.fromEntries([...input[1].matchAll(/([a-z-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value]))
        if (attributes.name) fields[attributes.name] = (attributes.value ?? '').replaceAll('&amp;', '&')
      }
      // What the entry shows: its own form, and anything between the previous form and it (a label above it).
      const text = html.slice(shownFrom, end).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
      entries.push({ method: (/\bmethod="([^"]*)"/.exec(form[1])?.[1] ?? '').toLowerCase(), fields, text })
    }
    shownFrom = end
  }
  return entries
}

/**
 * "Sign in with SSO" for `email`: the list (which must offer the provider), the choice, and the identity provider's
 * address the continue page leads to.
 */
async function startSso(client, email, providerId, returnTo) {
  const list = await client.post(h.url('apex', '/sso'), { email, ...(returnTo ? { return_to: returnTo } : {}) })
  assert.equal(list.status, 200, list.text.slice(0, 500))
  assert.ok(listed(list.text).some((entry) => entry.fields.provider === providerId), 'the list offers the provider')
  const page = await client.post(h.url('apex', '/sso/start'), { email, provider: providerId, ...(returnTo ? { return_to: returnTo } : {}) })
  assert.equal(page.status, 200, page.text.slice(0, 500))
  const target = /<meta http-equiv="refresh" content="0; url=([^"]+)"/.exec(page.text)[1].replaceAll('&amp;', '&')
  return { list, page, target }
}

const acsPost = (client, acs, xml, origin = IDP_ORIGIN) => client.post(acs, { SAMLResponse: encode(xml) }, { origin })
const samlAnswer = (sp, requestId, email, extra = {}) => signResponse(samlResponse({ acs: sp.acs, entityId: sp.entityId, requestId, email, ...extra }), IDP_KEY)

/** A SAML sign-in started in a browser, not yet answered. */
async function beginSaml(sp, email, client = h.client()) {
  const { target } = await startSso(client, email, sp.id)
  return { client, sp, email, requestId: requestIdFrom(target).id }
}
/** The identity provider's signed answer for a started sign-in (by default, for the address it was started with). */
const finishSaml = ({ client, sp, email, requestId }, asserted = email) => acsPost(client, sp.acs, samlAnswer(sp, requestId, asserted))
/** A whole SAML sign-in in a new browser. */
const samlSignIn = async (sp, email) => finishSaml(await beginSaml(sp, email))

/** Turns two-step sign-in on for a user directly: a sealed secret, as Account → Security stores it. */
const MFA_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'
async function withMfa(userId) {
  const sealed = await seal(Buffer.from(SECRET_KEY, 'base64'), 'totp', MFA_SECRET)
  await h.sql('UPDATE users SET totp_secret = ?2, totp_enabled_at = ?3 WHERE id = ?1', userId, sealed, Date.now())
}
const mfaCode = () => hotp(base32Decode(MFA_SECRET), timeStep(Date.now()))

test('single sign-on settings are for owners only', async () => {
  const { owner, orgId } = await orgWithDomain('owners-only.test')
  const admin = await h.user()
  const viewer = await h.user()
  await h.join(owner, orgId, admin, 'ADMIN')
  await h.join(owner, orgId, viewer, 'VIEWER')
  const page = await owner.client.get(h.url('auth', `/settings/sso?org=${orgId}`))
  assert.equal(page.status, 200)
  // Four cards, in this order.
  const cards = ['Domains', 'Sign-in settings', 'Identity providers', 'SCIM provisioning'].map((title) => page.text.indexOf(`<h2>${title}</h2>`))
  assert.ok(cards.every((at) => at >= 0), String(cards))
  assert.deepEqual([...cards].sort((a, b) => a - b), cards, 'in order')
  assert.match(page.text, /href="http:\/\/insulinapps\.localhost\/settings\/sso\?org=[^"]+" aria-current="page"/, 'the tab')
  for (const person of [admin, viewer]) {
    assert.equal((await person.client.get(h.url('auth', `/settings/sso?org=${orgId}`))).status, 403)
    assert.doesNotMatch((await person.client.get(h.url('auth', `/settings/users?org=${orgId}`))).text, /Single sign-on/, 'no tab')
    assert.equal((await post(person, `/orgs/${orgId}/sso/domains`, { domain: 'sneaky.test' })).status, 403)
    assert.equal((await post(person, `/orgs/${orgId}/sso/scim-tokens`, { name: 'Sneaky' })).status, 403)
  }
  const stranger = await h.user()
  assert.equal((await stranger.client.get(h.url('auth', `/settings/sso?org=${orgId}`))).status, 404)
})

test('domains: claimed, proven with a DNS TXT record, held by one organization at a time', async () => {
  const owner = await h.user()
  const orgId = await h.org(owner.client, 'Domain Org')
  assert.equal((await post(owner, `/orgs/${orgId}/sso/domains`, { domain: 'gmail.com' })).status, 400, 'a shared provider')
  // The same list as owner domains: regional providers from email-providers too.
  for (const domain of ['hotmail.co.uk', 'web.de', 'naver.com']) {
    const refused = await post(owner, `/orgs/${orgId}/sso/domains`, { domain })
    assert.equal(refused.status, 400, domain)
    assert.match(refused.text, /Anyone can have an address at that provider, so it can&#x27;t be claimed\./, domain)
  }
  assert.equal((await post(owner, `/orgs/${orgId}/sso/domains`, { domain: 'not a domain' })).status, 400)
  assert.equal((await post(owner, `/orgs/${orgId}/sso/domains`, { domain: 'insulinapps.localhost' })).status, 400, 'the site itself')
  assert.equal((await post(owner, `/orgs/${orgId}/sso/domains`, { domain: ' Verify-Me.TEST. ' })).status, 303)
  const [claim] = await h.sql('SELECT domain, token, verified_at FROM sso_domains WHERE org_id = ?1', orgId)
  assert.equal(claim.domain, 'verify-me.test')
  assert.equal(claim.verified_at, null)
  const page = await owner.client.get(h.url('auth', `/settings/sso?org=${orgId}`))
  assert.ok(page.text.includes('_insulin-apps.verify-me.test'))
  assert.ok(page.text.includes(`insulin-apps-verification=${claim.token}`))

  let published = ['"insulin-apps-verification=something-else"']
  h.outbound.on('https://cloudflare-dns.com/', (_request, url) => {
    assert.equal(url.searchParams.get('name'), '_insulin-apps.verify-me.test')
    assert.equal(url.searchParams.get('type'), 'TXT')
    return { Status: 0, Answer: published.map((data) => ({ name: url.searchParams.get('name'), type: 16, data })) }
  })
  assert.equal((await post(owner, `/orgs/${orgId}/sso/domains/verify`, { domain: 'verify-me.test' })).status, 409, 'not published yet')
  // Long values come split into character strings, which count as one.
  published = [`"insulin-apps-verif" "ication=${claim.token}"`]
  assert.equal((await post(owner, `/orgs/${orgId}/sso/domains/verify`, { domain: 'verify-me.test' })).status, 303)
  assert.ok((await h.sql('SELECT verified_at FROM sso_domains WHERE org_id = ?1', orgId))[0].verified_at > 0)
  assert.equal(h.outbound.to('https://cloudflare-dns.com/').at(-1).headers.accept, 'application/dns-json')

  const rival = await h.user()
  const rivalOrg = await h.org(rival.client, 'Rival Org')
  assert.equal((await post(rival, `/orgs/${rivalOrg}/sso/domains`, { domain: 'verify-me.test' })).status, 409, 'verified elsewhere')
  assert.equal((await post(owner, `/orgs/${orgId}/sso/domains/remove`, { domain: 'verify-me.test' })).status, 303)
  assert.equal((await post(rival, `/orgs/${rivalOrg}/sso/domains`, { domain: 'verify-me.test' })).status, 303, 'free again once removed')
})

test("T11: /sso lists every enabled provider of the address's domain, each with its organization's name", async () => {
  const two = 't11-two.test'
  const { owner, orgId } = await orgWithDomain(two, 'T11 Robotics')
  h.outbound.on('https://oidc-t11.example.test/.well-known/openid-configuration', () => ({
    issuer: 'https://oidc-t11.example.test', authorization_endpoint: 'https://oidc-t11.example.test/authorize', token_endpoint: 'https://oidc-t11.example.test/token',
  }))
  const employees = await addProvider(owner, orgId, { domain: two, name: 'Employees' })
  const contractors = await addProvider(owner, orgId, { protocol: 'oidc', domain: two, name: 'Contractors', oidc_issuer: 'https://oidc-t11.example.test' })
  const interns = await addProvider(owner, orgId, { domain: two, name: 'Interns', enabled: false })
  const temps = await addProvider(owner, orgId, { domain: two, name: 'Temps' })
  await providerAction(owner, orgId, temps.id, 'delete')
  // Another organization's one provider, on its own domain.
  const one = 't11-one.test'
  const solo = await orgWithDomain(one, 'T11 Solo Works')
  const staff = await addProvider(solo.owner, solo.orgId, { domain: one, name: 'Staff' })

  const returnTo = h.url('captable', '/companies')
  const list = async (email) => {
    const page = await h.client().post(h.url('apex', '/sso'), { email, return_to: returnTo })
    assert.equal(page.status, 200, page.text.slice(0, 300))
    const entries = listed(page.text)
    // Each entry is its own form to /sso/start, carrying the provider, the typed address and where to go after.
    for (const entry of entries) {
      assert.equal(entry.method, 'post')
      assert.equal(entry.fields.email, email)
      assert.equal(entry.fields.return_to, returnTo)
    }
    return { page, byId: new Map(entries.map((entry) => [entry.fields.provider, entry])), ids: entries.map((entry) => entry.fields.provider).sort() }
  }
  const shows = (entry, ...names) => { for (const name of names) assert.ok(entry.text.includes(name), `${name} in "${entry.text}"`) }

  // Two on one domain: both, each with the organization's name and its own; the off one and the deleted one aren't there.
  const both = await list(`ada@${two}`)
  assert.deepEqual(both.ids, [employees.id, contractors.id].sort())
  shows(both.byId.get(employees.id), 'T11 Robotics', 'Employees')
  shows(both.byId.get(contractors.id), 'T11 Robotics', 'Contractors')
  assert.ok(!both.page.text.includes('Interns') && !both.page.text.includes('Temps'), 'neither the off nor the deleted provider')
  assert.ok(!both.page.text.includes(interns.id) && !both.page.text.includes(temps.id))
  // One on another domain: alone, and nothing of the first organization.
  const alone = await list(`ben@${one}`)
  assert.deepEqual(alone.ids, [staff.id])
  shows(alone.byId.get(staff.id), 'T11 Solo Works', 'Staff')
  assert.ok(!alone.page.text.includes('T11 Robotics'))
  // Turned off: no longer listed; turned on again: listed again.
  await providerAction(owner, orgId, contractors.id, 'disable')
  assert.deepEqual((await list(`ada@${two}`)).ids, [employees.id])
  await providerAction(owner, orgId, interns.id, 'enable')
  await providerAction(owner, orgId, contractors.id, 'enable')
  const again = await list(`ada@${two}`)
  assert.deepEqual(again.ids, [employees.id, contractors.id, interns.id].sort())
  shows(again.byId.get(interns.id), 'T11 Robotics', 'Interns')
  // An entry, submitted as it is, starts the sign-in.
  const chosen = again.byId.get(employees.id).fields
  const started = await h.client().post(h.url('apex', '/sso/start'), chosen)
  assert.equal(started.status, 200, started.text.slice(0, 300))
  assert.match(started.text, /<meta http-equiv="refresh" content="0; url=https:\/\/idp\.example\.test\/sso\?SAMLRequest=/)
})

test('T12: /sso answers the same for an address in no verified domain and one whose domain has no enabled provider, account or not', async () => {
  // A domain whose providers are all off (one added off, one turned off), and a verified domain with none.
  const off = 't12-off.test'
  const { owner, orgId } = await orgWithDomain(off, 'T12 Org')
  await addProvider(owner, orgId, { domain: off, name: 'Employees', enabled: false })
  const turnedOff = await addProvider(owner, orgId, { domain: off, name: 'Contractors' })
  await providerAction(owner, orgId, turnedOff.id, 'disable')
  await verifyDomain(orgId, 't12-bare.test')
  // Accounts at a domain without single sign-on, which must change nothing.
  const member = await h.user({ email: `cy@${off}` })
  const outsider = await h.user({ email: uniqueEmail('t12') })

  const ask = (email) => h.client().post(h.url('apex', '/sso'), { email })
  // The page echoes the typed address; everything else must be the same.
  const page = (response, email) => response.text.replaceAll(encodeURIComponent(email), '<address>').replaceAll(email, '<address>')
  const nowhere = 'ada@t12-nowhere.test'
  const reference = await ask(nowhere)
  assert.equal(reference.status, 404)
  assert.match(reference.text, NO_SSO)
  for (const email of [`ada@${off}`, member.email, 'ada@t12-bare.test', outsider.email]) {
    const answer = await ask(email)
    assert.equal(answer.status, 404, email)
    assert.match(answer.text, NO_SSO, email)
    assert.equal(page(answer, email), page(reference, nowhere), `${email}: the same page as an unknown domain`)
    assert.equal(listed(answer.text).length, 0, email)
  }
})

test('T13: /sso/start refuses a provider of another domain or organization, a disabled or deleted one, and a malformed id, storing nothing', async () => {
  const { owner, orgId } = await orgWithDomain('t13-a.test', 'T13 Org')
  await verifyDomain(orgId, 't13-b.test')
  const right = await addProvider(owner, orgId, { domain: 't13-a.test', name: 'Employees' })
  const otherDomain = await addProvider(owner, orgId, { domain: 't13-b.test', name: 'Employees' })
  const disabled = await addProvider(owner, orgId, { domain: 't13-a.test', name: 'Interns', enabled: false })
  const deleted = await addProvider(owner, orgId, { domain: 't13-a.test', name: 'Temps' })
  await providerAction(owner, orgId, deleted.id, 'delete')
  const rival = await orgWithDomain('t13-rival.test', 'T13 Rival')
  const otherOrg = await addProvider(rival.owner, rival.orgId, { domain: 't13-rival.test', name: 'Employees' })

  const email = 'ada@t13-a.test'
  const pending = () => count('SELECT COUNT(*) AS n FROM sso_requests')
  const before = await pending()
  for (const [why, provider] of [
    ['another domain of the same organization', otherDomain.id],
    ['another organization', otherOrg.id],
    ['disabled', disabled.id],
    ['deleted', deleted.id],
    ['malformed', 'not-a-uuid'],
  ]) {
    const refused = await h.client().post(h.url('apex', '/sso/start'), { email, provider })
    assert.equal(refused.status, 404, why)
    assert.match(refused.text, NOT_AVAILABLE, why)
    assert.doesNotMatch(refused.text, /http-equiv="refresh"/, why)
  }
  assert.equal(await pending(), before, 'no pending sign-in stored')

  // The right provider, at a version other than the first (turned off and on), records the domain and that version.
  await providerAction(owner, orgId, right.id, 'disable')
  await providerAction(owner, orgId, right.id, 'enable')
  assert.equal(await versionOf(right.id), 2)
  const started = await h.client().post(h.url('apex', '/sso/start'), { email, provider: right.id })
  assert.equal(started.status, 200, started.text.slice(0, 300))
  assert.match(started.text, /http-equiv="refresh"/)
  assert.equal(await pending(), before + 1)
  assert.deepEqual(await h.sql('SELECT domain, provider_version FROM sso_requests WHERE connection_id = ?1', right.id), [{ domain: 't13-a.test', provider_version: 2 }])
})

test('T14: SAML: a signed response through the chosen provider signs a new person in to the organization with its role, once', async () => {
  const domain = 'saml-corp.test'
  const { owner, orgId } = await orgWithDomain(domain, 'SAML Org')
  const sp = await addProvider(owner, orgId, { domain })
  const metadata = await h.client().get(h.url('apex', `/sso/saml/${sp.id}/metadata`))
  assert.equal(metadata.status, 200)
  assert.match(metadata.headers.get('content-type'), /^application\/samlmetadata\+xml/)
  assert.ok(metadata.text.includes(`entityID="${sp.entityId}"`))
  assert.ok(metadata.text.includes(`Location="${sp.acs}"`))

  const client = h.client()
  const email = `sam.${Date.now()}@${domain}`
  const { target } = await startSso(client, email.toUpperCase(), sp.id, h.url('captable', '/companies'))
  assert.ok(target.startsWith(`${IDP_ORIGIN}/sso?SAMLRequest=`))
  const { id, xml } = requestIdFrom(target)
  assert.match(xml, new RegExp(`AssertionConsumerServiceURL="${sp.acs.replaceAll('.', '\\.')}"`))
  assert.match(id, /^_[0-9a-f]{40}$/)

  const response = signResponse(samlResponse({ acs: sp.acs, entityId: sp.entityId, requestId: id, email, displayName: 'Sam Saml' }), IDP_KEY)
  const signedIn = await acsPost(client, sp.acs, response)
  assert.equal(signedIn.status, 200, signedIn.text.slice(0, 300))
  assert.match(signedIn.text, /url=http:\/\/captable\.insulinapps\.localhost\/companies/, 'continues to where it started')
  assert.ok(sessionCookies(signedIn).length > 0)
  const [user] = await h.sql('SELECT id, name, password_hash, email_verified_at FROM users WHERE email = ?1', email)
  assert.equal(user.name, 'Sam Saml')
  assert.equal(user.password_hash, null)
  assert.ok(user.email_verified_at > 0)
  assert.equal(await roleIn(orgId, user.id), 'VIEWER')
  const echo = JSON.parse((await client.get(h.url('captable', '/api/echo'))).text)
  assert.equal(echo.headers['x-suger-organization-id'], orgId, 'signed in to the organization')
  assert.equal(echo.headers['x-suger-app-role'], 'VIEWER')

  const replay = await acsPost(h.client(), sp.acs, response)
  assert.equal(replay.status, 400, 'the same response again (another browser)')
  const replaySame = await acsPost(client, sp.acs, response)
  assert.equal(replaySame.status, 400, 'the same response again (same browser)')
  assert.match(replaySame.text, /already used/)
})

test('T14: SAML: unsigned, wrongly signed, tampered, wrapped, misaddressed, expired or unrequested responses sign nobody in', async () => {
  const domain = 'saml-refuse.test'
  const { owner, orgId } = await orgWithDomain(domain, 'Refusing Org')
  const sp = await addProvider(owner, orgId, { domain })
  const email = `refused@${domain}`
  const attempt = async (build) => {
    const client = h.client()
    const { target } = await startSso(client, email, sp.id)
    const { id } = requestIdFrom(target)
    const response = await acsPost(client, sp.acs, build(id))
    assert.equal(sessionCookies(response).length, 0)
    return response
  }
  const base = (id, extra = {}) => samlResponse({ acs: sp.acs, entityId: sp.entityId, requestId: id, email, ...extra })
  const cases = [
    ['unsigned', (id) => base(id), /isn&#x27;t signed/],
    ['another key', (id) => signResponse(base(id), OTHER_KEY), /not signed with the identity provider/],
    ['tampered after signing', (id) => signResponse(base(id), IDP_KEY).replace(email, `boss@${domain}`), /not signed with the identity provider/],
    ['a second, unsigned assertion', (id) => {
      const signed = signResponse(base(id), IDP_KEY)
      const evil = base(id, { assertionId: '_evil', email: `boss@${domain}` }).match(/<saml:Assertion[\s\S]*<\/saml:Assertion>/)[0]
      return signed.replace('</samlp:Response>', `${evil}</samlp:Response>`)
    }, /exactly one Assertion/],
    ['the signed assertion moved, another in its place', (id) => {
      const signed = signResponse(base(id), IDP_KEY)
      const original = signed.match(/<saml:Assertion[\s\S]*<\/saml:Assertion>/)[0]
      const evil = base(id, { email: `boss@${domain}` }).match(/<saml:Assertion[\s\S]*<\/saml:Assertion>/)[0]
      return signed.replace(original, `${evil}<samlp:Extensions>${original}</samlp:Extensions>`)
    }, /Two elements share an ID|exactly one Assertion/],
    ['another audience', (id) => signResponse(base(id, { audience: 'https://other.example.test/sp' }), IDP_KEY), /another service/],
    ['another recipient', (id) => signResponse(base(id, { recipient: 'https://other.example.test/acs' }), IDP_KEY), /another service/],
    ['another issuer', (id) => signResponse(base(id, { issuer: 'https://evil.example.test' }), IDP_KEY), /another identity provider/],
    ['expired', (id) => signResponse(base(id, { notBefore: Date.now() - 3_600_000, notOnOrAfter: Date.now() - 600_000 }), IDP_KEY), /expired/],
    ['an unknown request', () => signResponse(base('_0000000000000000000000000000000000000000'), IDP_KEY), /expired, was already used/],
    ['assertion and response for different requests', (id) => signResponse(base(id, { assertionInResponseTo: '_other' }), IDP_KEY), /different requests/],
    ['a failure status', (id) => signResponse(base(id, { status: 'urn:oasis:names:tc:SAML:2.0:status:Responder' }), IDP_KEY), /didn&#x27;t sign you in/],
    ['a DTD', (id) => `<!DOCTYPE x [<!ENTITY a "b">]>${signResponse(base(id), IDP_KEY)}`, /DTDs/],
  ]
  for (const [why, build, message] of cases) {
    const response = await attempt(build)
    assert.equal(response.status, 400, why)
    assert.match(response.text, message, why)
  }
  // Without the flow cookie (a response replayed into another browser), even a valid one is refused.
  const client = h.client()
  const { target } = await startSso(client, email, sp.id)
  const { id } = requestIdFrom(target)
  assert.equal((await acsPost(h.client(), sp.acs, signResponse(base(id), IDP_KEY))).status, 400)
  assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email = ?1', email), 0, 'nobody was created')
  // The right one still works: none of the attempts used up this browser's pending sign-in.
  assert.equal((await acsPost(client, sp.acs, signResponse(base(id), IDP_KEY))).status, 303)
})

test("T14: SAML: a whole-response signature works too, and an address outside the provider's domain is refused", async () => {
  const domain = 'saml-whole.test'
  const { owner, orgId } = await orgWithDomain(domain, 'Whole Org')
  await saveSettings(owner, orgId, { default_role: 'EDITOR' })
  const sp = await addProvider(owner, orgId, { domain })
  const client = h.client()
  const { target } = await startSso(client, `whole@${domain}`, sp.id)
  const { id } = requestIdFrom(target)
  const outside = signResponse(samlResponse({ acs: sp.acs, entityId: sp.entityId, requestId: id, email: 'whole@elsewhere.test' }), IDP_KEY, { element: 'Response' })
  const refused = await acsPost(client, sp.acs, outside)
  assert.equal(refused.status, 403)
  assert.match(refused.text, OUTSIDE_DOMAIN)
  assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email = ?1', 'whole@elsewhere.test'), 0)
  const second = h.client()
  const { target: next } = await startSso(second, `whole@${domain}`, sp.id)
  const signed = signResponse(samlResponse({ acs: sp.acs, entityId: sp.entityId, requestId: requestIdFrom(next).id, email: `whole@${domain}` }), IDP_KEY, { element: 'Response' })
  assert.equal((await acsPost(second, sp.acs, signed)).status, 303)
  const user = await userByEmail(`whole@${domain}`)
  assert.equal(await roleIn(orgId, user.id), 'EDITOR')
})

test('T14: SAML: an unconfirmed account loses the password someone else may have chosen; an existing member keeps their role', async () => {
  const domain = 'saml-existing.test'
  const { owner, orgId } = await orgWithDomain(domain, 'Existing Org')
  const sp = await addProvider(owner, orgId, { domain })
  const squatted = `squat@${domain}`
  assert.equal((await h.signUp(h.client(), { email: squatted })).status, 200)
  const member = await h.user({ email: `member@${domain}` })
  await h.join(owner, orgId, member, 'ADMIN')
  for (const email of [squatted, member.email]) assert.equal((await samlSignIn(sp, email)).status, 303, email)
  const [user] = await h.sql('SELECT password_hash, email_verified_at, credential_version FROM users WHERE email = ?1', squatted)
  assert.equal(user.password_hash, null)
  assert.ok(user.email_verified_at > 0)
  assert.equal(user.credential_version, 1)
  assert.equal(await roleIn(orgId, member.id), 'ADMIN')
})

async function oidcSetup(domain, issuer) {
  const { owner, orgId } = await orgWithDomain(domain, 'OIDC Org')
  h.outbound.on(`${issuer}/.well-known/openid-configuration`, () => ({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token` }))
  const { id } = await addProvider(owner, orgId, { protocol: 'oidc', domain, oidc_issuer: `${issuer}/` })
  const [connection] = await h.sql('SELECT id, oidc_issuer, oidc_client_secret FROM sso_connections WHERE id = ?1', id)
  return { owner, orgId, connection }
}

/** Starts an OIDC sign-in, answers the token endpoint with `claims` (nonce from the request), calls back. */
async function oidcFlow(issuer, client, email, providerId, claims = {}) {
  const { target } = await startSso(client, email, providerId)
  const authorize = new URL(target)
  const nonce = authorize.searchParams.get('nonce')
  const now = Math.floor(Date.now() / 1000)
  h.outbound.on(`${issuer}/token`, () => ({
    token_type: 'Bearer',
    access_token: 'synthetic-access-token',
    id_token: jwt({ iss: issuer, aud: 'insulin-client', exp: now + 300, iat: now, nonce, email, email_verified: true, name: 'Olga Oidc', ...claims }),
  }))
  const callback = await client.get(`${authorize.searchParams.get('redirect_uri')}?${new URLSearchParams({ state: authorize.searchParams.get('state'), code: 'synthetic-code' })}`)
  return { authorize, callback }
}

test('T14: OpenID Connect: PKCE, state and nonce; the client secret is sealed; a good ID token signs in', async () => {
  const issuer = 'https://oidc-good.example.test'
  const domain = 'oidc-good.test'
  const { orgId, connection } = await oidcSetup(domain, issuer)
  assert.equal(connection.oidc_issuer, issuer)
  assert.match(connection.oidc_client_secret, /^v1\./, 'sealed, never stored as typed')
  const client = h.client()
  const email = `olga@${domain}`
  const { authorize, callback } = await oidcFlow(issuer, client, email, connection.id)
  assert.equal(authorize.origin + authorize.pathname, `${issuer}/authorize`)
  assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(authorize.searchParams.get('scope'), 'openid email profile')
  assert.equal(callback.status, 302, callback.text.slice(0, 300))
  assert.equal(callback.location, h.url('apex', '/'))
  const exchange = h.outbound.to(`${issuer}/token`).at(-1)
  assert.equal(exchange.params.get('client_secret'), 'synthetic-client-secret')
  assert.equal(exchange.params.get('client_id'), 'insulin-client')
  assert.equal(exchange.params.get('redirect_uri'), h.url('apex', `/sso/oidc/${connection.id}/callback`))
  const verifier = exchange.params.get('code_verifier')
  assert.equal(createHash('sha256').update(verifier).digest('base64url'), authorize.searchParams.get('code_challenge'))
  const user = await userByEmail(email)
  assert.equal(user.name, 'Olga Oidc')
  assert.equal(await roleIn(orgId, user.id), 'VIEWER')
  const replay = await client.get(`${authorize.searchParams.get('redirect_uri')}?${new URLSearchParams({ state: authorize.searchParams.get('state'), code: 'synthetic-code' })}`)
  assert.equal(replay.status, 400, 'a callback works once')
})

test('T14: OpenID Connect: a wrong nonce, audience or issuer, an unverified address, an expired token or a cancel sign nobody in', async () => {
  const issuer = 'https://oidc-refuse.example.test'
  const domain = 'oidc-refuse.test'
  const { connection } = await oidcSetup(domain, issuer)
  const email = `refused@${domain}`
  for (const [why, claims] of [
    ['wrong nonce', { nonce: 'not-the-nonce' }],
    ['wrong audience', { aud: 'someone-else' }],
    ['several audiences without azp', { aud: ['insulin-client', 'someone-else'] }],
    ['wrong issuer', { iss: 'https://evil.example.test' }],
    ['unverified address', { email_verified: false }],
    ['expired', { exp: Math.floor(Date.now() / 1000) - 600 }],
  ]) {
    const { callback } = await oidcFlow(issuer, h.client(), email, connection.id, claims)
    assert.equal(callback.status, 400, why)
    assert.equal(sessionCookies(callback).length, 0, why)
  }
  const client = h.client()
  const { target } = await startSso(client, email, connection.id)
  const authorize = new URL(target)
  const cancelled = await client.get(`${authorize.searchParams.get('redirect_uri')}?${new URLSearchParams({ state: authorize.searchParams.get('state'), error: 'access_denied' })}`)
  assert.equal(cancelled.status, 400)
  const forged = await h.client().get(`${authorize.searchParams.get('redirect_uri')}?${new URLSearchParams({ state: 'forged', code: 'x' })}`)
  assert.equal(forged.status, 400)
  assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email = ?1', email), 0)
})

test('T14: review: single sign-on asks for the code too when two-step sign-in is on, and signs in to its organization after it', async () => {
  const domain = 'saml-mfa.test'
  const { owner, orgId } = await orgWithDomain(domain, 'MFA SSO Org')
  const sp = await addProvider(owner, orgId, { domain })
  const person = await h.user({ email: `mfa.person@${domain}`, name: 'Mfa Person' })
  await h.org(person.client, 'Personal Org')
  await withMfa(person.id)
  const client = h.client()
  const signed = await finishSaml(await beginSaml(sp, person.email, client))
  assert.equal(signed.status, 303, signed.text.slice(0, 300))
  assert.equal(signed.location, h.url('apex', '/login/mfa'), 'a code first: the identity provider is no way around it')
  assert.equal(sessionCookies(signed).length, 0)
  // The challenge records the provider and its version, which the session insert checks again.
  const [challenge] = await h.sql('SELECT method, active_org_id, sso_connection_id, sso_connection_version FROM mfa_challenges WHERE user_id = ?1', person.id)
  assert.deepEqual(challenge, { method: 'sso', active_org_id: orgId, sso_connection_id: sp.id, sso_connection_version: 0 })
  const answered = await client.post(h.url('apex', '/login/mfa'), { code: await mfaCode() })
  assert.equal(answered.status, 303, answered.text.slice(0, 300))
  const echo = JSON.parse((await client.get(h.url('captable', '/api/echo'))).text)
  assert.equal(echo.headers['x-suger-organization-id'], orgId, "the code step keeps single sign-on's organization")
  // The owner's settings page says so, rather than leaving the second factor to the identity provider alone.
  const settings = (await owner.client.get(h.url('apex', `/settings/sso?org=${orgId}`))).text.replace(/\s+/g, ' ')
  assert.match(settings, /anyone who has turned on two-step sign-in for their Insulin Apps account also enters a code from their authenticator app, or a recovery code, before they are signed in/)
  assert.doesNotMatch(settings, /responsible for their second factor/)

  // An account with its own password learns, once, that the organization's identity provider can now sign it in.
  const mails = await ssoMails(person.email)
  assert.equal(mails.length, 1)
  assert.match(mails[0].text, /MFA SSO Org/)
  await h.sql('UPDATE users SET totp_secret = NULL WHERE id = ?1', person.id)
  assert.equal((await samlSignIn(sp, person.email)).status, 303)
  assert.equal((await ssoMails(person.email)).length, 1, 'only the first time')
  // An account single sign-on made itself has nothing to be told.
  const newcomer = `newcomer@${domain}`
  assert.equal((await samlSignIn(sp, newcomer)).status, 303)
  assert.equal((await h.mails(newcomer)).length, 0)
})

test('T14: review: SAML responses that are too large or nested too deeply get a plain refusal before any walk of the document', async () => {
  const domain = 'saml-limits.test'
  const { owner, orgId } = await orgWithDomain(domain, 'Limits Org')
  const sp = await addProvider(owner, orgId, { domain })
  const deep = `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" Version="2.0">${'<a>'.repeat(200)}${'</a>'.repeat(200)}</samlp:Response>`
  const tooDeep = await acsPost(h.client(), sp.acs, deep)
  assert.equal(tooDeep.status, 400)
  assert.match(tooDeep.text, /nested too deeply/)
  const huge = `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" Version="2.0"><x>${'a'.repeat(300 * 1024)}</x></samlp:Response>`
  const tooLarge = await h.client().post(sp.acs, { SAMLResponse: encode(huge) }, { origin: IDP_ORIGIN })
  assert.ok([400, 413].includes(tooLarge.status), String(tooLarge.status))
})

test("T15: an asserted address in another verified domain of the same organization is refused, and nobody joins", async () => {
  const main = 't15-main.test'
  const other = 't15-other.test'
  const { owner, orgId } = await orgWithDomain(main, 'T15 Org')
  await verifyDomain(orgId, other)
  const sp = await addProvider(owner, orgId, { domain: main })
  const members = () => count('SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?1', orgId)
  assert.equal(await members(), 1)
  // A new address there: refused before any account is made.
  const started = await beginSaml(sp, `ada@${main}`)
  const refused = await finishSaml(started, `eve@${other}`)
  assert.equal(refused.status, 403)
  assert.match(refused.text, OUTSIDE_DOMAIN)
  assert.equal(sessionCookies(refused).length, 0)
  assert.equal(await userByEmail(`eve@${other}`), null, 'no account for it')
  // An existing account there: not joined, not linked.
  const existing = await h.user({ email: `ed@${other}` })
  const refusedExisting = await finishSaml(await beginSaml(sp, `ed@${main}`), existing.email)
  assert.equal(refusedExisting.status, 403)
  assert.match(refusedExisting.text, OUTSIDE_DOMAIN)
  assert.equal(await roleIn(orgId, existing.id), null)
  assert.equal((await userByEmail(existing.email)).sso_linked_at, null)
  assert.equal(await members(), 1, 'nobody joined')
  // Positive control: an address in the provider's own domain joins.
  const joined = await samlSignIn(sp, `ada@${main}`)
  assert.equal(joined.status, 303, joined.text.slice(0, 300))
  assert.equal(await roleIn(orgId, (await userByEmail(`ada@${main}`)).id), 'VIEWER')
})

test('T16: a sign-in started before its provider was turned off, or deleted, signs nobody in', async () => {
  const domain = 't16.test'
  const { owner, orgId } = await orgWithDomain(domain, 'T16 Org')
  const sp = await addProvider(owner, orgId, { domain, name: 'Employees' })
  const backup = await addProvider(owner, orgId, { domain, name: 'Backup' })
  const pendingFor = (providerId) => count('SELECT COUNT(*) AS n FROM sso_requests WHERE connection_id = ?1', providerId)
  const signedInNobody = async (response, email, why) => {
    assert.equal(sessionCookies(response).length, 0, why)
    assert.equal(await userByEmail(email), null, `${why}: no account`)
    assert.equal(await count('SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?1', orgId), 1, `${why}: nobody joined`)
  }

  // Two sign-ins started, then the provider turned off: Disable ends its pending sign-ins.
  const first = await beginSaml(sp, `ada@${domain}`)
  const second = await beginSaml(sp, `bo@${domain}`)
  await providerAction(owner, orgId, sp.id, 'disable')
  assert.equal(await pendingFor(sp.id), 0)
  await signedInNobody(await finishSaml(first), first.email, 'disabled')
  assert.equal((await h.client().post(sp.acs, { SAMLResponse: 'x' }, { origin: IDP_ORIGIN })).status, 404, 'a disabled provider has no ACS')
  // Turned on again: a sign-in started before it was turned off still doesn't finish.
  await providerAction(owner, orgId, sp.id, 'enable')
  await signedInNobody(await finishSaml(second), second.email, 'disabled, then enabled')
  // Positive control: one started now signs in.
  const third = await samlSignIn(sp, `cy@${domain}`)
  assert.equal(third.status, 303, third.text.slice(0, 300))
  assert.ok(sessionCookies(third).length > 0)
  assert.equal(await roleIn(orgId, (await userByEmail(`cy@${domain}`)).id), 'VIEWER')

  // Started, then deleted: its pending sign-ins go with it.
  const fourth = await beginSaml(backup, `di@${domain}`)
  assert.equal(await pendingFor(backup.id), 1)
  await providerAction(owner, orgId, backup.id, 'delete')
  assert.equal(await pendingFor(backup.id), 0)
  const gone = await finishSaml(fourth)
  assert.equal(sessionCookies(gone).length, 0)
  assert.equal(await userByEmail(fourth.email), null)
  assert.equal(await count('SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?1', orgId), 2, 'only the positive control joined')
})

test('T17: a code step waiting after single sign-on starts no session once its provider is off or deleted, nor one without a provider', async () => {
  const domain = 't17.test'
  const { owner, orgId } = await orgWithDomain(domain, 'T17 Org')
  const person = async (local) => {
    const user = await h.user({ email: `${local}@${domain}` })
    await withMfa(user.id)
    return user
  }
  /** Through single sign-on to the code step: the browser now holding the challenge. */
  const toCodeStep = async (sp, user) => {
    const started = await beginSaml(sp, user.email)
    const answered = await finishSaml(started)
    assert.equal(answered.status, 303, answered.text.slice(0, 300))
    assert.equal(answered.location, h.url('apex', '/login/mfa'))
    return started.client
  }
  const sessionsOf = (user) => count('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1', user.id)
  const challengesOf = (user) => count('SELECT COUNT(*) AS n FROM mfa_challenges WHERE user_id = ?1', user.id)
  const noSession = async (answered, user, sessions, why) => {
    assert.equal(sessionCookies(answered).length, 0, why)
    assert.equal(await sessionsOf(user), sessions, `${why}: no new session`)
  }

  // Waiting, then the provider turned off: Disable ends the challenge, and the right code starts nothing.
  const off = await addProvider(owner, orgId, { domain, name: 'Employees' })
  const ada = await person('ada')
  const adaBrowser = await toCodeStep(off, ada)
  assert.deepEqual(await h.sql('SELECT sso_connection_id, sso_connection_version FROM mfa_challenges WHERE user_id = ?1', ada.id), [{ sso_connection_id: off.id, sso_connection_version: 0 }])
  const adaSessions = await sessionsOf(ada)
  await providerAction(owner, orgId, off.id, 'disable')
  assert.equal(await challengesOf(ada), 0, 'Disable ends its waiting code steps')
  await noSession(await adaBrowser.post(h.url('apex', '/login/mfa'), { code: await mfaCode() }), ada, adaSessions, 'disabled')

  // Waiting, then the provider deleted: the same.
  const deleted = await addProvider(owner, orgId, { domain, name: 'Contractors' })
  const ben = await person('ben')
  const benBrowser = await toCodeStep(deleted, ben)
  const benSessions = await sessionsOf(ben)
  await providerAction(owner, orgId, deleted.id, 'delete')
  assert.equal(await challengesOf(ben), 0, 'the delete takes its waiting code steps')
  await noSession(await benBrowser.post(h.url('apex', '/login/mfa'), { code: await mfaCode() }), ben, benSessions, 'deleted')

  // Positive control: with the provider on, the code starts the session.
  const current = await addProvider(owner, orgId, { domain, name: 'Staff' })
  const cy = await person('cy')
  const cyBrowser = await toCodeStep(current, cy)
  const cySessions = await sessionsOf(cy)
  const signedIn = await cyBrowser.post(h.url('apex', '/login/mfa'), { code: await mfaCode() })
  assert.equal(signedIn.status, 303, signedIn.text.slice(0, 300))
  assert.ok(sessionCookies(signedIn).length > 0)
  assert.equal(await sessionsOf(cy), cySessions + 1)

  // A single sign-on challenge without a provider, as the previous release made: refused, whatever provider exists.
  const di = await person('di')
  const eve = await person('eve')
  const diBrowser = await toCodeStep(current, di)
  const eveBrowser = await toCodeStep(current, eve)
  await h.sql('UPDATE mfa_challenges SET sso_connection_id = NULL WHERE user_id IN (?1, ?2)', di.id, eve.id)
  const diSessions = await sessionsOf(di)
  const unbound = await diBrowser.post(h.url('apex', '/login/mfa'), { code: await mfaCode() })
  assert.equal(unbound.status, 410, unbound.text.slice(0, 300))
  assert.match(unbound.text, /Please sign in again\./)
  await noSession(unbound, di, diSessions, 'no provider, its organization has one on')
  // The provider replaced on the same domain: the unbound challenge (which the delete doesn't take) still gets nothing.
  await providerAction(owner, orgId, current.id, 'delete')
  assert.equal(await challengesOf(eve), 1)
  await addProvider(owner, orgId, { domain, name: 'Replacement' })
  const eveSessions = await sessionsOf(eve)
  const afterReplacement = await eveBrowser.post(h.url('apex', '/login/mfa'), { code: await mfaCode() })
  assert.equal(afterReplacement.status, 410, afterReplacement.text.slice(0, 300))
  assert.match(afterReplacement.text, /Please sign in again\./)
  await noSession(afterReplacement, eve, eveSessions, 'no provider, a replacement added')
})

test("T18: new members join with the organization's role; changing it changes the next join, not existing members", async () => {
  const domain = 't18.test'
  const { owner, orgId } = await orgWithDomain(domain, 'T18 Org')
  const sp = await addProvider(owner, orgId, { domain })
  const kept = await h.user({ email: `kept@${domain}` })
  await h.join(owner, orgId, kept, 'VIEWER')
  const defaultRole = async () => (await h.sql('SELECT sso_default_role FROM orgs WHERE id = ?1', orgId))[0].sso_default_role
  const signIn = async (email) => {
    const response = await samlSignIn(sp, email)
    assert.equal(response.status, 303, `${email}: ${response.text.slice(0, 300)}`)
    return (await userByEmail(email)).id
  }

  assert.equal(await defaultRole(), 'VIEWER')
  await saveSettings(owner, orgId, { default_role: 'EDITOR' })
  assert.equal(await defaultRole(), 'EDITOR')
  const first = await signIn(`first@${domain}`)
  assert.equal(await roleIn(orgId, first), 'EDITOR', 'the next newcomer gets the new role')
  await signIn(kept.email)
  assert.equal(await roleIn(orgId, kept.id), 'VIEWER', 'an existing member keeps theirs')

  // Never owner (or admin) by default: refused, nothing changes.
  for (const role of ['OWNER', 'ADMIN']) {
    assert.equal((await post(owner, `/orgs/${orgId}/sso/settings`, { default_role: role })).status, 400, role)
    assert.equal(await defaultRole(), 'EDITOR', role)
  }

  // Back to Viewer: the next newcomer is a Viewer, and the Editor who joined before stays one.
  await saveSettings(owner, orgId, { default_role: 'VIEWER' })
  const second = await signIn(`second@${domain}`)
  assert.equal(await roleIn(orgId, second), 'VIEWER')
  await signIn(`first@${domain}`)
  assert.equal(await roleIn(orgId, first), 'EDITOR')
})

test("T40: through the ACS, the account work runs at the provider's current version, and the account's standing is checked before the join", async () => {
  const domain = 't40.test'
  const { owner, orgId } = await orgWithDomain(domain, 'T40 Org')
  const sp = await addProvider(owner, orgId, { domain })
  // Off and on again before any sign-in: version 2, which the ACS must carry from the consume to the account work.
  await providerAction(owner, orgId, sp.id, 'disable')
  await providerAction(owner, orgId, sp.id, 'enable')
  assert.equal(await versionOf(sp.id), 2)
  const sessionsOf = (userId) => count('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1', userId)
  const challengesOf = (userId) => count('SELECT COUNT(*) AS n FROM mfa_challenges WHERE user_id = ?1', userId)

  // A new address gets its account.
  const fresh = await samlSignIn(sp, `fresh@${domain}`)
  assert.equal(fresh.status, 303, fresh.text.slice(0, 300))
  assert.ok(sessionCookies(fresh).length > 0)
  const made = await userByEmail(`fresh@${domain}`)
  assert.ok(made.email_verified_at > 0)
  assert.equal(made.password_hash, null)
  assert.equal(await roleIn(orgId, made.id), 'VIEWER')

  // An unconfirmed account is confirmed: its password goes, its version rises.
  const unconfirmed = `pending@${domain}`
  assert.equal((await h.signUp(h.client(), { email: unconfirmed })).status, 200)
  const seeded = await userByEmail(unconfirmed)
  assert.equal(seeded.email_verified_at, null)
  assert.ok(seeded.password_hash)
  const confirmed = await samlSignIn(sp, unconfirmed)
  assert.equal(confirmed.status, 303, confirmed.text.slice(0, 300))
  assert.ok(sessionCookies(confirmed).length > 0)
  const after = await userByEmail(unconfirmed)
  assert.ok(after.email_verified_at > 0)
  assert.equal(after.password_hash, null)
  assert.equal(after.credential_version, seeded.credential_version + 1)

  // Suspended and disabled accounts, confirmed with a password, no membership and no link (so the mail would go): the
  // account-unavailable page, and nothing joined, linked, mailed, challenged or signed in.
  for (const status of ['suspended', 'disabled']) {
    const account = await h.user({ email: `${status}@${domain}` })
    await h.sql('UPDATE users SET status = ?2 WHERE id = ?1', account.id, status)
    const sessions = await sessionsOf(account.id)
    const refused = await samlSignIn(sp, account.email)
    assert.equal(refused.status, 403, `${status}: ${refused.text.slice(0, 300)}`)
    assert.match(refused.text, new RegExp(`This account is ${status}`))
    assert.equal(sessionCookies(refused).length, 0, status)
    assert.equal(await roleIn(orgId, account.id), null, `${status}: no membership`)
    assert.equal((await userByEmail(account.email)).sso_linked_at, null, `${status}: not linked`)
    assert.equal((await ssoMails(account.email)).length, 0, `${status}: no sso_linked mail`)
    assert.equal(await challengesOf(account.id), 0, status)
    assert.equal(await sessionsOf(account.id), sessions, `${status}: no new session`)
  }
  // Positive control: the same seed, active: joined, linked, mailed once, signed in.
  const active = await h.user({ email: `active@${domain}` })
  const activeSessions = await sessionsOf(active.id)
  const welcomed = await samlSignIn(sp, active.email)
  assert.equal(welcomed.status, 303, welcomed.text.slice(0, 300))
  assert.ok(sessionCookies(welcomed).length > 0)
  assert.equal(await roleIn(orgId, active.id), 'VIEWER')
  assert.ok((await userByEmail(active.email)).sso_linked_at > 0)
  assert.equal((await ssoMails(active.email)).length, 1)
  assert.equal(await sessionsOf(active.id), activeSessions + 1)

  // A suspended account whose address was never confirmed: the account work confirms it, then the page refuses it.
  const pendingSuspended = `pending.suspended@${domain}`
  assert.equal((await h.signUp(h.client(), { email: pendingSuspended })).status, 200)
  const before = await userByEmail(pendingSuspended)
  await h.sql("UPDATE users SET status = 'suspended' WHERE id = ?1", before.id)
  const refused = await samlSignIn(sp, pendingSuspended)
  assert.equal(refused.status, 403, refused.text.slice(0, 300))
  assert.match(refused.text, /This account is suspended/)
  assert.equal(sessionCookies(refused).length, 0)
  const afterwards = await userByEmail(pendingSuspended)
  assert.ok(afterwards.email_verified_at > 0, 'confirmed by the account work')
  assert.equal(afterwards.password_hash, null)
  assert.equal(afterwards.credential_version, before.credential_version + 1)
  assert.equal(await roleIn(orgId, before.id), null)
  assert.equal(await challengesOf(before.id), 0)
  assert.equal(await sessionsOf(before.id), 0)
})

test("the login page offers single sign-on, and the Identity providers list's Details show what each identity provider needs", async () => {
  const login = await h.client().get(h.url('auth', '/login'))
  assert.match(login.text, /href="\/sso">Sign in with SSO<\/a>/)
  const domain = 'details.test'
  const { owner, orgId } = await orgWithDomain(domain, 'Details Org')
  const saml = await addProvider(owner, orgId, { domain, name: 'Employees' })
  const oidc = await addProvider(owner, orgId, { protocol: 'oidc', domain, name: 'Contractors', enabled: false, oidc_issuer: 'https://oidc-details.example.test' })
  const page = await owner.client.get(h.url('auth', `/settings/sso?org=${orgId}`))
  assert.equal(page.status, 200)
  assert.ok(page.text.includes('Employees') && page.text.includes('Contractors'))
  // SAML: the entity ID, the ACS URL and the metadata URL; OIDC: the redirect URI.
  for (const value of [saml.entityId, saml.acs, h.url('apex', `/sso/saml/${saml.id}/metadata`), oidc.redirectUri]) {
    assert.ok(page.text.includes(value), value)
  }
  // Each protocol's own details only, and never the secret pasted at Add.
  assert.ok(!page.text.includes(`/sso/saml/${oidc.id}`), 'no SAML endpoints for the OIDC provider')
  assert.ok(!page.text.includes(`/sso/oidc/${saml.id}/callback`), 'no redirect URI for the SAML provider')
  assert.ok(!page.text.includes('synthetic-client-secret'))
})

// SUG-11046: an address reaches its one confirmed account in any spelling of its domain (DESIGN.md §5.1), and SCIM
// sees a member whatever spelling single sign-on made it in. Domains are written with escapes, so the source says
// which form each is in: `b\u00fccher` is NFC, `bu\u0308cher` NFD.
const sha256 = (text) => createHash('sha256').update(text).digest('hex')
const DAY = 24 * 60 * 60 * 1000
/** A Unicode domain's punycode form, as the WHATWG host parser writes it (the form domains are stored and verified in). */
const ascii = (domain) => new URL(`http://${domain}`).hostname
const echoOf = async (client) => {
  const response = await client.get(h.url('captable', '/api/echo'))
  return { status: response.status, headers: response.status === 200 ? JSON.parse(response.text).headers : {} }
}
const credentialsOf = async (id) => (await h.sql(
  'SELECT email, email_key, name, password_hash, email_verified_at, credential_version, google_sub FROM users WHERE id = ?1', id))[0]

/** A confirmed account straight in the database, with its key, no password and no organization. */
async function seedConfirmed(email, name) {
  const id = randomUUID()
  const now = Date.now() - DAY
  await h.sql(`INSERT INTO users (id, email, email_key, name, password_hash, email_verified_at, created_at, updated_at)
    VALUES (?1, ?2, ?3, ?4, NULL, ?5, ?5, ?5)`, id, email, emailKey(email), name, now)
  return { id, email, name }
}

const SCIM_PATCH = 'urn:ietf:params:scim:api:messages:2.0:PatchOp'
/** A SCIM token, created on the settings page as scim.test.mjs's provisioned() does. */
async function scimToken(owner, orgId) {
  const created = await owner.client.post(h.url('auth', `/orgs/${orgId}/sso/scim-tokens`), { name: 'Test IdP' })
  assert.equal(created.status, 201, created.text.slice(0, 300))
  return /<code[^>]*>([A-Za-z0-9_-]{43})<\/code>/.exec(created.text)[1]
}
function scim(token, method, path, body) {
  return h.client().request(h.url('apex', `/scim/v2${path}`), {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/scim+json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
}
const scimJson = (response) => JSON.parse(response.text)
const byUserName = (token, value) => scim(token, 'GET', `/Users?filter=${encodeURIComponent(`userName eq "${value}"`)}`)

test('T18 (SUG-11046): single sign-on asserting the other spelling signs in to the confirmed account, and the join, the code step and the session get its stored address', async () => {
  const unicode = 'b\u00fccher-t18.test'
  const domain = ascii(unicode)
  const { owner, orgId } = await orgWithDomain(domain, 'Acme Robotics')
  const sp = await addProvider(owner, orgId, { domain })
  const authority = { provider: sp.id, version: await versionOf(sp.id) }
  const sessionsOf = (userId) => count('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1', userId)

  // A confirmed account in punycode, with its own password; the identity provider asserts the Unicode form.
  const ida = await h.user({ email: `ida@${domain}`, name: 'Ida Example' })
  const idaBefore = await credentialsOf(ida.id)
  const idaSessions = await sessionsOf(ida.id)
  const client = h.client()
  const signed = await finishSaml(await beginSaml(sp, `ida@${unicode}`, client))
  assert.equal(signed.status, 303, signed.text.slice(0, 300))
  assert.ok(sessionCookies(signed).length > 0)
  assert.equal(await userByEmail(`ida@${unicode}`), null, 'no account in the asserted spelling')
  assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email_key = ?1', ida.email), 1)
  assert.deepEqual(await credentialsOf(ida.id), idaBefore, 'the account is as it was: password, version, address')
  assert.equal(await roleIn(orgId, ida.id), 'VIEWER', 'joinOrgBySso had the stored address (its users.email check)')
  assert.ok((await userByEmail(ida.email)).sso_linked_at > 0, 'markSsoLinked had the stored address')
  assert.equal((await ssoMails(ida.email)).length, 1, 'mailed at the stored address')
  assert.equal((await h.mails(`ida@${unicode}`)).length, 0)
  assert.equal(await sessionsOf(ida.id), idaSessions + 1, "the session's insert had the stored address")
  const echo = await echoOf(client)
  assert.equal(echo.status, 200)
  assert.equal(echo.headers['x-suger-user-id'], ida.id)
  assert.equal(decodeURIComponent(echo.headers['x-suger-user-email']), ida.email, 'the apps receive the stored address')
  assert.equal(echo.headers['x-suger-organization-id'], orgId)
  // The guards that make this mean something: each refuses the asserted spelling, and accepts the stored one.
  const now = Date.now()
  assert.equal(await joinOrgBySso(h.db, { orgId, userId: ida.id, email: `ida@${unicode}`, role: 'VIEWER', authority, now, limit: 100 }), 'refused')
  assert.equal(await joinOrgBySso(h.db, { orgId, userId: ida.id, email: ida.email, role: 'VIEWER', authority, now, limit: 100 }), 'member')
  const session = (email, idHash) => insertSession(h.db, {
    idHash, userId: ida.id, activeOrgId: orgId, credentialVersion: idaBefore.credential_version, now, expiresAt: now + DAY, signIn: { method: 'sso', email, authority },
  })
  assert.equal(await session(`ida@${unicode}`, sha256('t18 asserted spelling')), false)
  assert.equal(await session(ida.email, sha256('t18 stored spelling')), true)
  assert.equal(await sessionsOf(ida.id), idaSessions + 2)

  // The other way round, with two-step sign-in on: a confirmed Unicode-form account, the identity provider asserting
  // punycode. The code step's challenge, and the session after it, are made for the stored address.
  const ivy = await h.user({ email: `ivy@${unicode}`, name: 'Ivy Example' })
  await withMfa(ivy.id)
  const ivyBefore = await credentialsOf(ivy.id)
  const second = h.client()
  const challenged = await finishSaml(await beginSaml(sp, `ivy@${domain}`, second))
  assert.equal(challenged.status, 303, challenged.text.slice(0, 300))
  assert.equal(challenged.location, h.url('apex', '/login/mfa'))
  assert.equal(sessionCookies(challenged).length, 0)
  assert.equal(await userByEmail(`ivy@${domain}`), null, 'no account in the asserted spelling')
  assert.deepEqual(await h.sql('SELECT method, active_org_id, sso_connection_id FROM mfa_challenges WHERE user_id = ?1', ivy.id),
    [{ method: 'sso', active_org_id: orgId, sso_connection_id: sp.id }])
  assert.equal(await roleIn(orgId, ivy.id), 'VIEWER')
  const answered = await second.post(h.url('apex', '/login/mfa'), { code: await mfaCode() })
  assert.equal(answered.status, 303, answered.text.slice(0, 300))
  const ivyEcho = await echoOf(second)
  assert.equal(ivyEcho.status, 200)
  assert.equal(ivyEcho.headers['x-suger-user-id'], ivy.id)
  assert.equal(decodeURIComponent(ivyEcho.headers['x-suger-user-email']), ivy.email)
  assert.equal(ivyEcho.headers['x-suger-organization-id'], orgId)
  assert.deepEqual(await credentialsOf(ivy.id), ivyBefore)

  // providerAuthority still refuses another domain: an ASCII look-alike, and another internationalized domain.
  for (const outside of ['ida@bucher-t18.test', 'ida@b\u00fccher-t18-other.test']) {
    const refused = await finishSaml(await beginSaml(sp, `ida@${unicode}`), outside)
    assert.equal(refused.status, 403, outside)
    assert.match(refused.text, OUTSIDE_DOMAIN, outside)
    assert.equal(sessionCookies(refused).length, 0, outside)
    assert.equal(await userByEmail(outside), null, outside)
    assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email_key = ?1', emailKey(outside)), 0, outside)
  }
  assert.equal(await sessionsOf(ida.id), idaSessions + 2, 'the refusals signed nobody in')
})

test('T18 (SUG-11046): for a pair, single sign-on with an exact spelling signs in to that member, and a third spelling is refused with its message', async () => {
  const unicode = 'b\u00fccher-t18-pair.test'
  const domain = ascii(unicode)
  const { owner, orgId } = await orgWithDomain(domain, 'Acme Robotics')
  const sp = await addProvider(owner, orgId, { domain })
  const key = `ida@${domain}`
  // Two confirmed accounts holding one key, as the previous release could leave them: single sign-on made the Unicode
  // form, SCIM the punycode one.
  const first = await seedConfirmed(`ida@${unicode}`, 'Ida Example')
  const second = await seedConfirmed(key, 'Ida Sample')
  const third = `ida@${unicode}`.normalize('NFD')
  assert.notEqual(third, first.email)
  assert.equal(emailKey(third), key)
  const pair = () => h.sql('SELECT id, email, email_key, password_hash, email_verified_at, credential_version FROM users WHERE email_key = ?1 ORDER BY id', key)
  const seeded = await pair()
  assert.equal(seeded.length, 2)
  const sessionsOf = (userId) => count('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1', userId)

  const refused = await finishSaml(await beginSaml(sp, third))
  assert.equal(refused.status, 409, refused.text.slice(0, 300))
  assert.match(refused.text, /Two accounts use your email address in different forms, so single sign-on can(?:'|&#x27;)t choose one\./)
  assert.doesNotMatch(refused.text, /turned this sign-in off/)
  assert.equal(sessionCookies(refused).length, 0)
  const logged = h.logText().split('\n').filter((line) => line.includes('"event":"sso_account_pair"'))
  assert.equal(logged.length, 1)
  assert.ok(logged[0].includes(sp.id), 'the provider id')
  assert.doesNotMatch(logged[0], /@/, 'no address')
  assert.deepEqual(await pair(), seeded, 'no account made or changed')
  for (const account of [first, second]) {
    assert.equal(await roleIn(orgId, account.id), null, 'nobody joined')
    assert.equal(await sessionsOf(account.id), 0, 'nobody signed in')
  }

  // Positive controls: each exact spelling signs in to its own member.
  for (const account of [first, second]) {
    const client = h.client()
    const signed = await finishSaml(await beginSaml(sp, account.email, client))
    assert.equal(signed.status, 303, `${account.name}: ${signed.text.slice(0, 300)}`)
    assert.ok(sessionCookies(signed).length > 0)
    const echo = await echoOf(client)
    assert.equal(echo.headers['x-suger-user-id'], account.id, account.name)
    assert.equal(decodeURIComponent(echo.headers['x-suger-user-email']), account.email, account.name)
    assert.equal(await roleIn(orgId, account.id), 'VIEWER', account.name)
    assert.equal(await sessionsOf(account.id), 1, account.name)
  }
  assert.deepEqual(await pair(), seeded, 'still two accounts, unchanged')
})

test('T4 (SUG-11046): a member single sign-on made in the Unicode form is listed, found in every spelling, deactivated, reactivated and deleted through SCIM', async () => {
  const unicode = 'b\u00fccher-t4.test'
  const domain = ascii(unicode)
  const { owner, orgId } = await orgWithDomain(domain, 'Acme Robotics')
  const sp = await addProvider(owner, orgId, { domain })
  const email = `ida@${unicode}`
  const key = `ida@${domain}`

  // Single sign-on asserts the Unicode form: the account is made in it, keyed by the punycode form, and joins.
  const client = h.client()
  const signed = await finishSaml(await beginSaml(sp, email, client))
  assert.equal(signed.status, 303, signed.text.slice(0, 300))
  assert.ok(sessionCookies(signed).length > 0)
  const member = await userByEmail(email)
  assert.equal(member.email_key, key)
  assert.equal(member.password_hash, null)
  assert.ok(member.email_verified_at > 0)
  assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email_key = ?1', key), 1)
  assert.equal(await roleIn(orgId, member.id), 'VIEWER')
  assert.equal((await echoOf(client)).headers['x-suger-organization-id'], orgId, 'its session acts in the organization')
  const sessions = await count('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1', member.id)
  assert.equal(sessions, 1)
  const token = await scimToken(owner, orgId)

  // Listed, under the key; the owner's address isn't in the verified domain.
  const list = scimJson(await scim(token, 'GET', '/Users'))
  assert.equal(list.totalResults, 1)
  assert.deepEqual(list.Resources.map((user) => [user.id, user.userName, user.emails[0].value, user.active]), [[member.id, key, key, true]])
  // GET by id.
  const got = await scim(token, 'GET', `/Users/${member.id}`)
  assert.equal(got.status, 200)
  assert.deepEqual([scimJson(got).userName, scimJson(got).emails[0].value, scimJson(got).active], [key, key, true])
  // Filtered by userName in punycode, in the Unicode form, in upper case and in NFD: one result, the same id, the key.
  const spellings = [key, email, email.toUpperCase(), email.normalize('NFD')]
  assert.equal(new Set(spellings).size, 4)
  for (const spelling of spellings) {
    const found = await byUserName(token, spelling)
    assert.equal(found.status, 200, spelling)
    assert.equal(scimJson(found).totalResults, 1, spelling)
    assert.deepEqual(scimJson(found).Resources.map((user) => [user.id, user.userName]), [[member.id, key]], spelling)
  }
  // Control: another person at that domain is nobody.
  assert.equal(scimJson(await byUserName(token, `nobody@${unicode}`)).totalResults, 0)
  assert.equal(scimJson(await byUserName(token, `nobody@${domain}`)).totalResults, 0)

  // The organization's role for new members is now Editor; the member stays a Viewer until they rejoin.
  await saveSettings(owner, orgId, { default_role: 'EDITOR' })
  assert.equal(await roleIn(orgId, member.id), 'VIEWER')

  // PATCH active:false removes the membership, and the member's session can no longer act in the organization.
  const off = await scim(token, 'PATCH', `/Users/${member.id}`, { schemas: [SCIM_PATCH], Operations: [{ op: 'replace', path: 'active', value: false }] })
  assert.equal(off.status, 200, off.text)
  assert.deepEqual([scimJson(off).id, scimJson(off).userName, scimJson(off).active], [member.id, key, false])
  assert.equal(await roleIn(orgId, member.id), null)
  assert.equal((await echoOf(client)).status, 403, 'its next request is refused')
  assert.equal(await count('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1', member.id), sessions, 'the session stays; it acts nowhere it is not a member')
  assert.equal(await count('SELECT COUNT(*) AS n FROM scim_users WHERE org_id = ?1 AND user_id = ?2', orgId, member.id), 1, 'SCIM linked them')
  assert.equal(scimJson(await scim(token, 'GET', `/Users/${member.id}`)).active, false)
  assert.equal(scimJson(await byUserName(token, email.normalize('NFD'))).Resources[0].id, member.id, 'still found, inactive')

  // PATCH active:true rejoins with the organization's role for new members.
  const on = await scim(token, 'PATCH', `/Users/${member.id}`, { schemas: [SCIM_PATCH], Operations: [{ op: 'replace', path: 'active', value: true }] })
  assert.equal(on.status, 200, on.text)
  assert.deepEqual([scimJson(on).userName, scimJson(on).active], [key, true])
  assert.equal(await roleIn(orgId, member.id), 'EDITOR')
  const back = await echoOf(client)
  assert.equal(back.status, 200)
  assert.equal(back.headers['x-suger-organization-id'], orgId)

  // DELETE gives 204, then GET gives 404; the membership and the link go, the account stays.
  assert.equal((await scim(token, 'DELETE', `/Users/${member.id}`)).status, 204)
  assert.equal((await scim(token, 'GET', `/Users/${member.id}`)).status, 404)
  assert.equal(await roleIn(orgId, member.id), null)
  assert.equal(await count('SELECT COUNT(*) AS n FROM scim_users WHERE org_id = ?1 AND user_id = ?2', orgId, member.id), 0)
  assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE id = ?1', member.id), 1)
  assert.equal(scimJson(await byUserName(token, key)).totalResults, 0)
  assert.equal((await echoOf(client)).status, 403)
})

test("Single sign-on didn't work's Try again keeps an outline button's look: the message's link underline doesn't reach it", async () => {
  const domain = 'button-failed.test'
  const { owner, orgId } = await orgWithDomain(domain, 'Failed Button Org')
  const provider = await addProvider(owner, orgId, { domain })
  const failed = await h.client().post(provider.acs, { SAMLResponse: 'not a SAML answer' })
  assert.equal(failed.status, 400, failed.text.slice(0, 300))
  assert.match(failed.text, /Single sign-on didn&#x27;t work/)
  assertButtonLink(failed, await stylesheet(h), 'Try again', 'outline')
})
