// The member limit (300 per organization) on every path that adds a member besides an organization invitation, which
// invitations.test.mjs covers with its acceptance: an app's own invitation and SCIM provisioning. Each fills the
// organization to one below the limit, adds the 300th, and is refused the 301st. Single sign-on adds nobody
// (DESIGN.md §7), so at the limit it still signs people in: a non-member without joining, a member into the
// organization. All data is synthetic.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { APPS, fillMembers, startGateway } from './helpers/harness.mjs'
import { encode, makeIdentityProviderKey, requestIdFrom, samlResponse, signResponse } from './helpers/saml-idp.mjs'

const LIMIT = 300

let h
before(async () => { h = await startGateway({ apps: APPS }) })
after(async () => { await h?.close() })

const members = async (orgId) => (await h.sql('SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?1', orgId))[0].n
const sha256 = (text) => createHash('sha256').update(text).digest('hex')

test("an app's own invitation adds the 300th member and is refused the 301st", async () => {
  const owner = await h.user({ name: 'Limit Owner' })
  const orgId = await h.org(owner.client, 'App Limit Org')
  await fillMembers(h, orgId, LIMIT - 2)
  assert.equal(await members(orgId), LIMIT - 1)
  const appPost = (fields) => owner.client.post(h.url('apex', '/apps/captable/settings/users/invite'), { org_id: orgId, ...fields })

  const holder = await h.user({ name: 'Last Holder' })
  const invited = await appPost({ email: holder.email, role: 'VIEWER' })
  assert.equal(invited.status, 303, invited.text.slice(0, 300))
  const link = await h.link(holder.email, '/invitations/')
  assert.equal((await holder.client.post(`${link}/accept`, {})).status, 303)
  assert.equal(await members(orgId), LIMIT)

  const late = await h.user({ name: 'One Too Many' })
  const refused = await appPost({ email: late.email, role: 'VIEWER' })
  assert.equal(refused.status, 409)
  assert.match(refused.text, /limit of 300 members/)
  assert.equal(await members(orgId), LIMIT)
})

const IDP_KEY = makeIdentityProviderKey('Limit IdP')
const SAML_ISSUER = 'https://idp.example.test/saml'
const IDP_ORIGIN = 'https://idp.example.test'

/** A SAML identity provider on `domain`, added as an owner does: the Add page for its id, then Add. */
async function addSamlProvider(owner, orgId, domain) {
  const page = await owner.client.get(h.url('apex', `/settings/sso/providers/new?org=${orgId}&protocol=saml`))
  assert.equal(page.status, 200, page.text.slice(0, 300))
  const id = /name="id" value="([0-9a-f-]{36})"/.exec(page.text)[1]
  const added = await owner.client.post(h.url('apex', `/orgs/${orgId}/sso/providers`), {
    id, protocol: 'saml', name: 'Employees', domain, enabled: 'on', saml_entity_id: SAML_ISSUER, saml_sso_url: `${IDP_ORIGIN}/sso`,
    saml_certificate: IDP_KEY.certificate,
  })
  assert.equal(added.status, 303, added.text.slice(0, 300))
  return { id, acs: h.url('apex', `/sso/saml/${id}/acs`), entityId: h.url('apex', `/sso/saml/${id}`) }
}

/**
 * A SAML sign-in for `email` from start to finish in a new browser (the /sso list, the provider chosen on /sso/start,
 * the identity provider's signed answer); the response to the identity provider's post, with that browser.
 */
async function samlSignIn(connection, email) {
  const client = h.client()
  const list = await client.post(h.url('apex', '/sso'), { email })
  assert.equal(list.status, 200, list.text.slice(0, 300))
  const page = await client.post(h.url('apex', '/sso/start'), { email, provider: connection.id })
  assert.equal(page.status, 200, page.text.slice(0, 300))
  const target = /<meta http-equiv="refresh" content="0; url=([^"]+)"/.exec(page.text)[1].replaceAll('&amp;', '&')
  const { id } = requestIdFrom(target)
  const xml = signResponse(samlResponse({ acs: connection.acs, entityId: connection.entityId, requestId: id, email, displayName: 'Sso Person' }), IDP_KEY)
  const answer = await client.post(connection.acs, { SAMLResponse: encode(xml) }, { origin: IDP_ORIGIN })
  return { ...answer, client }
}

/** The session a browser holds: its row, found by the SHA-256 of its cookie (only that is stored), or null. */
async function sessionOf(client) {
  const cookie = client.jar.get('insulin_session')
  if (!cookie) return null
  return (await h.sql('SELECT user_id, active_org_id FROM sessions WHERE id_hash = ?1', sha256(cookie.value)))[0] ?? null
}
const roleOf = async (orgId, userId) => (await h.sql('SELECT role FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, userId))[0]?.role ?? null

test('S5: at the member limit, single sign-on still signs in a non-member (a session, no membership) and a member (a session in the organization)', async () => {
  const domain = 'limit-sso.test'
  const owner = await h.user({ name: 'Sso Owner' })
  const orgId = await h.org(owner.client, 'SSO Limit Org')
  await h.sql('INSERT INTO sso_domains (org_id, domain, token, created_at, verified_at) VALUES (?1, ?2, ?3, ?4, ?4)', orgId, domain, 'synthetic-token', Date.now())
  const connection = await addSamlProvider(owner, orgId, domain)
  // A member at the domain, added by an invitation (as Editor) before the organization fills up: single sign-on adds
  // nobody, so it can't make her one.
  const ida = await h.user({ name: 'Ida Member', email: `ida@${domain}` })
  await h.join(owner, orgId, ida, 'EDITOR')
  await fillMembers(h, orgId, LIMIT - 2)
  assert.equal(await members(orgId), LIMIT)
  // Control: the organization is full, and a way in that does add someone is refused.
  const outsider = await h.user({ name: 'Limit Outsider' })
  const invited = await owner.client.post(h.url('apex', '/apps/captable/settings/users/invite'), { org_id: orgId, email: outsider.email, role: 'VIEWER' })
  assert.equal(invited.status, 409)
  assert.match(invited.text, /limit of 300 members/)

  // A non-member, a new address: signed in, with no "full" refusal, and not added: the session has no organization.
  const email = `one.too.many@${domain}`
  const stranger = await samlSignIn(connection, email)
  assert.ok([200, 303].includes(stranger.status), `${stranger.status} ${stranger.text.slice(0, 300)}`)
  assert.doesNotMatch(stranger.text, /limit of 300 members/)
  const [created] = await h.sql('SELECT id FROM users WHERE email = ?1', email)
  assert.ok(created, 'the account is created')
  assert.deepEqual(await sessionOf(stranger.client), { user_id: created.id, active_org_id: null })
  assert.equal(await roleOf(orgId, created.id), null, 'no membership')
  assert.equal(await members(orgId), LIMIT)

  // The member: signed in, the session in the organization, her role as it was.
  const member = await samlSignIn(connection, ida.email)
  assert.ok([200, 303].includes(member.status), `${member.status} ${member.text.slice(0, 300)}`)
  assert.doesNotMatch(member.text, /limit of 300 members/)
  assert.deepEqual(await sessionOf(member.client), { user_id: ida.id, active_org_id: orgId })
  assert.equal(await roleOf(orgId, ida.id), 'EDITOR')
  assert.equal(await members(orgId), LIMIT)
})

test('SCIM provisioning adds the 300th member and is refused the 301st', async () => {
  const domain = 'limit-scim.test'
  const owner = await h.user({ name: 'Scim Owner' })
  const orgId = await h.org(owner.client, 'SCIM Limit Org')
  await h.sql('INSERT INTO sso_domains (org_id, domain, token, created_at, verified_at) VALUES (?1, ?2, ?3, ?4, ?4)', orgId, domain, 'synthetic-token', Date.now())
  const created = await owner.client.post(h.url('auth', `/orgs/${orgId}/sso/scim-tokens`), { name: 'Limit IdP' })
  assert.equal(created.status, 201, created.text.slice(0, 300))
  const token = /<code[^>]*>([A-Za-z0-9_-]{43})<\/code>/.exec(created.text)[1]
  const provision = (email) => h.client().request(h.url('apex', '/scim/v2/Users'), {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/scim+json' },
    body: JSON.stringify({ schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'], userName: email, name: { givenName: 'Scim', familyName: 'Person' }, active: true }),
  })
  await fillMembers(h, orgId, LIMIT - 2)

  const added = await provision(`last.person@${domain}`)
  assert.equal(added.status, 201, added.text.slice(0, 300))
  assert.equal(await members(orgId), LIMIT)

  const refused = await provision(`one.too.many@${domain}`)
  assert.equal(refused.status, 409)
  assert.match(refused.text, /limit of 300 members/)
  assert.equal(await members(orgId), LIMIT)
})
