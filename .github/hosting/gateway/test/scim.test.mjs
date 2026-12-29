// SCIM 2.0 provisioning (DESIGN.md §7): an owner's token, the discovery documents, Users with the filters and patch
// shapes Okta and Entra send, verified domains only, the last owner kept, and the organization's role for the people
// it adds, with no identity provider involved. All data is synthetic.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { PASSWORD, UUID_RE, startGateway } from './helpers/harness.mjs'
import { hashPassword } from '../src/crypto.ts'
import { joinOrgByScim } from '../src/db/sso.ts'

let h
before(async () => { h = await startGateway() })
after(async () => { await h?.close() })

const USER = 'urn:ietf:params:scim:schemas:core:2.0:User'
const PATCH = 'urn:ietf:params:scim:api:messages:2.0:PatchOp'

/** An owner, an organization with `domain` verified, and a SCIM token created on the settings page. */
async function provisioned(domain, ownerEmail) {
  const owner = await h.user(ownerEmail ? { email: ownerEmail } : {})
  const orgId = await h.org(owner.client, 'SCIM Org')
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

test('the token: shown once, required, revocable; the discovery documents', async () => {
  const { owner, orgId, token } = await provisioned('scim-token.test')
  const [row] = await h.sql('SELECT token_hash, last_used_at FROM scim_tokens WHERE org_id = ?1', orgId)
  assert.notEqual(row.token_hash, token, 'only its hash is stored')
  assert.equal(row.last_used_at, null)
  assert.doesNotMatch((await owner.client.get(h.url('auth', `/settings/sso?org=${orgId}`))).text, new RegExp(token), 'never shown again')

  const anonymous = await h.client().get(h.url('apex', '/scim/v2/Users'))
  assert.equal(anonymous.status, 401)
  assert.equal(anonymous.headers.get('www-authenticate'), 'Bearer realm="scim"')
  assert.match(anonymous.headers.get('content-type'), /^application\/scim\+json/)
  assert.deepEqual(json(anonymous).schemas, ['urn:ietf:params:scim:api:messages:2.0:Error'])
  assert.equal((await scim('A'.repeat(43), 'GET', '/Users')).status, 401)

  const config = await scim(token, 'GET', '/ServiceProviderConfig')
  assert.equal(config.status, 200)
  assert.equal(json(config).patch.supported, true)
  assert.equal(json(config).bulk.supported, false)
  assert.equal(json(await scim(token, 'GET', '/ResourceTypes')).Resources[0].endpoint, '/Users')
  assert.equal(json(await scim(token, 'GET', `/Schemas/${USER}`)).id, USER)
  assert.ok((await h.sql('SELECT last_used_at FROM scim_tokens WHERE org_id = ?1', orgId))[0].last_used_at > 0)

  const [{ id }] = await h.sql('SELECT id FROM scim_tokens WHERE org_id = ?1', orgId)
  assert.equal((await owner.client.post(h.url('auth', `/orgs/${orgId}/sso/scim-tokens/${id}/revoke`), {})).status, 303)
  assert.equal((await scim(token, 'GET', '/Users')).status, 401, 'revoked')
})

test('Users: create, find by userName, read, replace, patch (Okta and Entra shapes) and delete', async () => {
  const domain = 'scim-users.test'
  const { orgId, token } = await provisioned(domain)
  const email = `new.person@${domain}`
  const created = await scim(token, 'POST', '/Users', {
    schemas: [USER], userName: email.toUpperCase(), name: { givenName: 'Nina', familyName: 'New' }, emails: [{ value: email, primary: true }], active: true, externalId: 'ext-1',
  })
  assert.equal(created.status, 201, created.text)
  const user = json(created)
  assert.match(user.id, UUID_RE)
  assert.equal(user.userName, email)
  assert.equal(user.displayName, 'Nina New')
  assert.equal(user.active, true)
  assert.equal(user.externalId, 'ext-1')
  assert.equal(created.headers.get('location'), h.url('apex', `/scim/v2/Users/${user.id}`))
  const [account] = await h.sql('SELECT password_hash, email_verified_at FROM users WHERE id = ?1', user.id)
  assert.equal(account.password_hash, null)
  assert.ok(account.email_verified_at > 0, 'confirmed: the organization vouches for its domain')
  assert.equal((await h.sql('SELECT role FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, user.id))[0].role, 'VIEWER')

  assert.equal((await scim(token, 'POST', '/Users', { schemas: [USER], userName: email })).status, 409, 'uniqueness')
  const outside = await scim(token, 'POST', '/Users', { schemas: [USER], userName: 'someone@elsewhere.test' })
  assert.equal(outside.status, 400)
  assert.equal(json(outside).scimType, 'invalidValue')

  const found = json(await scim(token, 'GET', `/Users?filter=${encodeURIComponent(`userName eq "${email}"`)}`))
  assert.equal(found.totalResults, 1)
  assert.equal(found.Resources[0].id, user.id)
  assert.equal(json(await scim(token, 'GET', `/Users?filter=${encodeURIComponent('userName eq "nobody@scim-users.test"')}`)).totalResults, 0)
  assert.equal(json(await scim(token, 'GET', `/Users?filter=${encodeURIComponent('displayName co "N"')}`)).scimType, 'invalidFilter')

  // Okta deactivates with a value object; the person leaves the organization but stays visible as inactive.
  const deactivated = await scim(token, 'PATCH', `/Users/${user.id}`, { schemas: [PATCH], Operations: [{ op: 'replace', value: { active: false } }] })
  assert.equal(deactivated.status, 200, deactivated.text)
  assert.equal(json(deactivated).active, false)
  assert.equal((await h.sql('SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, user.id))[0].n, 0)
  assert.equal(json(await scim(token, 'GET', `/Users/${user.id}`)).active, false)
  // Entra reactivates with a path and a string boolean, and renames.
  const reactivated = await scim(token, 'PATCH', `/Users/${user.id}`, {
    schemas: [PATCH], Operations: [{ op: 'Replace', path: 'active', value: 'True' }, { op: 'Replace', path: 'displayName', value: 'Nina Renamed' }, { op: 'Add', path: 'title', value: 'Ignored' }],
  })
  assert.equal(reactivated.status, 200, reactivated.text)
  assert.equal(json(reactivated).active, true)
  assert.equal(json(reactivated).displayName, 'Nina Renamed')

  const replaced = await scim(token, 'PUT', `/Users/${user.id}`, { schemas: [USER], userName: email, name: { formatted: 'Nina Put' }, active: true })
  assert.equal(json(replaced).displayName, 'Nina Put')
  const renamed = await scim(token, 'PUT', `/Users/${user.id}`, { schemas: [USER], userName: `other@${domain}` })
  assert.equal(renamed.status, 400)
  assert.equal(json(renamed).scimType, 'mutability')

  assert.equal((await scim(token, 'DELETE', `/Users/${user.id}`)).status, 204)
  assert.equal((await scim(token, 'GET', `/Users/${user.id}`)).status, 404)
  assert.equal((await h.sql('SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, user.id))[0].n, 0)
  assert.equal((await h.sql('SELECT COUNT(*) AS n FROM users WHERE id = ?1', user.id))[0].n, 1, 'the account itself stays: it may belong to other organizations')
})

test('only the organization\'s own people in verified domains; paging; the last owner is kept', async () => {
  const domain = 'scim-owner.test'
  const { owner, orgId, token } = await provisioned(domain, `boss@${domain}`)
  const outsider = await h.user()
  await h.join(owner, orgId, outsider, 'EDITOR')
  const list = json(await scim(token, 'GET', '/Users'))
  assert.deepEqual(list.Resources.map((resource) => resource.userName), [owner.email], 'members outside the verified domains are not SCIM\'s')
  assert.equal((await scim(token, 'GET', `/Users/${outsider.id}`)).status, 404)
  assert.equal((await scim(token, 'DELETE', `/Users/${outsider.id}`)).status, 404)

  for (const name of ['a', 'b']) assert.equal((await scim(token, 'POST', '/Users', { schemas: [USER], userName: `${name}@${domain}` })).status, 201)
  const page = json(await scim(token, 'GET', '/Users?startIndex=2&count=1'))
  assert.equal(page.totalResults, 3)
  assert.equal(page.itemsPerPage, 1)
  assert.equal(page.startIndex, 2)

  const lastOwner = await scim(token, 'PATCH', `/Users/${owner.id}`, { schemas: [PATCH], Operations: [{ op: 'replace', path: 'active', value: false }] })
  assert.equal(lastOwner.status, 409)
  assert.equal((await scim(token, 'DELETE', `/Users/${owner.id}`)).status, 409)
  assert.equal((await h.sql('SELECT role FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, owner.id))[0].role, 'OWNER')

  const other = await provisioned('scim-other.test')
  assert.equal((await scim(other.token, 'GET', `/Users/${owner.id}`)).status, 404, 'another organization\'s token sees nothing here')
  assert.equal((await scim(token, 'PATCH', `/Users/${owner.id}`, { Operations: [] })).status, 400, 'a PatchOp needs its schema')
  const unsupported = await h.client().request(h.url('apex', '/scim/v2/Users'), { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'text/plain' }, body: 'x' })
  assert.equal(unsupported.status, 415)
  assert.equal((await scim(token, 'GET', '/Groups')).status, 404)
})

test('review: removing a domain removes the people SCIM provisioned on it, and SCIM can no longer reach or reactivate them', async () => {
  const domain = 'scim-removed.test'
  const { owner, orgId, token } = await provisioned(domain)
  const created = await scim(token, 'POST', '/Users', { schemas: [USER], userName: `gone@${domain}`, active: true })
  assert.equal(created.status, 201, created.text)
  const id = json(created).id
  const kept = await h.user({ email: `kept@${domain}` })
  await h.join(owner, orgId, kept, 'EDITOR')
  assert.equal((await owner.client.post(h.url('auth', `/orgs/${orgId}/sso/domains/remove`), { domain })).status, 303)
  assert.equal((await h.sql('SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, id))[0].n, 0, 'the provisioned person left')
  assert.equal((await h.sql('SELECT COUNT(*) AS n FROM scim_users WHERE org_id = ?1 AND user_id = ?2', orgId, id))[0].n, 0, 'and their link')
  assert.equal((await h.sql('SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, kept.id))[0].n, 1, 'people SCIM never touched stay')
  assert.equal((await h.sql("SELECT role FROM memberships WHERE org_id = ?1 AND user_id = ?2", orgId, owner.id))[0].role, 'OWNER')
  assert.equal((await scim(token, 'GET', `/Users/${id}`)).status, 404)
  const reactivate = await scim(token, 'PATCH', `/Users/${id}`, { schemas: [PATCH], Operations: [{ op: 'replace', path: 'active', value: true }] })
  assert.equal(reactivate.status, 404)
  assert.equal(json(await scim(token, 'GET', `/Users?filter=${encodeURIComponent(`userName eq "gone@${domain}"`)}`)).totalResults, 0)
  assert.equal((await scim(token, 'POST', '/Users', { schemas: [USER], userName: `again@${domain}` })).status, 400, 'no longer a verified domain')
})

test('review: a domain that loses its verification hides its people from SCIM, and joining re-checks it in the same statement', async () => {
  const domain = 'scim-unverified.test'
  const { orgId, token } = await provisioned(domain)
  const created = await scim(token, 'POST', '/Users', { schemas: [USER], userName: `paused@${domain}`, active: false })
  assert.equal(created.status, 201, created.text)
  const id = json(created).id
  await h.sql('UPDATE sso_domains SET verified_at = NULL WHERE org_id = ?1 AND domain = ?2', orgId, domain)
  const reactivate = await scim(token, 'PATCH', `/Users/${id}`, { schemas: [PATCH], Operations: [{ op: 'replace', path: 'active', value: true }] })
  assert.equal(reactivate.status, 404)
  assert.equal(await joinOrgByScim(h.db, { orgId, userId: id, tokenHash: sha256(token), role: 'VIEWER', now: Date.now(), limit: 100 }), false, 'the join itself refuses an address outside a verified domain')
  assert.equal((await h.sql('SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, id))[0].n, 0)
  assert.equal((await scim(token, 'POST', '/Users', { schemas: [USER], userName: 'anna@bücher.test' })).status, 400, 'a domain in its Unicode form')
})

const DAY = 24 * 60 * 60 * 1000
const sha256 = (text) => createHash('sha256').update(text).digest('hex')
const roleIn = async (orgId, userId) => (await h.sql('SELECT role FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, userId))[0]?.role ?? null
const count = async (query, ...params) => (await h.sql(query, ...params))[0].n

/**
 * An account at `email` straight in the database, with a password, a credential version of 7, a session and an e-mail
 * confirmation link, and no membership or SCIM link anywhere (either would make SCIM answer 409 before it confirms).
 */
async function seededAccount(email, { confirmed }) {
  const id = randomUUID()
  const now = Date.now()
  const passwordHash = await hashPassword(PASSWORD)
  const verifiedAt = confirmed ? now - DAY : null
  const sessionHash = sha256(randomBytes(32).toString('base64url'))
  const linkHash = sha256(randomBytes(32).toString('base64url'))
  await h.sql(`INSERT INTO users (id, email, name, password_hash, email_verified_at, credential_version, created_at, updated_at)
    VALUES (?1, ?2, 'Sid Seeded', ?3, ?4, 7, ?5, ?5)`, id, email, passwordHash, verifiedAt, now - DAY)
  await h.sql('INSERT INTO sessions (id_hash, user_id, active_org_id, credential_version, created_at, last_seen_at, expires_at) VALUES (?1, ?2, NULL, 7, ?3, ?3, ?4)',
    sessionHash, id, now, now + DAY)
  await h.sql("INSERT INTO email_tokens (token_hash, user_id, purpose, email, created_at, expires_at) VALUES (?1, ?2, 'verify_email', ?3, ?4, ?5)",
    linkHash, id, email, now, now + DAY)
  return { id, email, passwordHash, verifiedAt, sessionHash, linkHash }
}

// T24 runs in the same state twice: the organization's one identity provider, on the SCIM domain, turned off; and no
// identity provider at all. SCIM acts on its token's word, which belongs to no provider.
for (const [run, domain, provider] of [
  ['its one identity provider turned off', 't24-provider-off.test', true],
  ['no identity provider at all', 't24-no-provider.test', false],
]) {
  test(`T24: SCIM adds people with the organization's role, and confirms an unconfirmed account, with every provider off (${run})`, async () => {
    const { owner, orgId, token } = await provisioned(domain)
    if (provider) {
      // Turned off, as Disable leaves it: off, its version raised.
      await h.sql(`INSERT INTO sso_connections (id, org_id, domain, name, protocol, enabled, require_sso, default_role, saml_entity_id, saml_sso_url,
          saml_certificates, created_at, updated_at, version)
        VALUES (?1, ?2, ?3, 'Employees', 'saml', 0, 0, 'VIEWER', 'https://idp.example.test/saml', 'https://idp.example.test/sso', json_array('synthetic'), ?4, ?4, 1)`,
      randomUUID(), orgId, domain, Date.now())
    }
    assert.equal(await count('SELECT COUNT(*) AS n FROM sso_connections WHERE org_id = ?1 AND enabled = 1', orgId), 0, 'every provider off')
    // The organization's role for new members: Editor, not the default Viewer.
    const saved = await owner.client.post(h.url('apex', `/orgs/${orgId}/sso/settings`), { default_role: 'EDITOR' })
    assert.equal(saved.status, 303, saved.text.slice(0, 300))
    assert.deepEqual(await h.sql('SELECT sso_default_role, sso_required FROM orgs WHERE id = ?1', orgId), [{ sso_default_role: 'EDITOR', sso_required: 0 }])

    // A new person joins with it.
    const created = await scim(token, 'POST', '/Users', { schemas: [USER], userName: `new.person@${domain}`, active: true })
    assert.equal(created.status, 201, created.text)
    assert.equal(await roleIn(orgId, json(created).id), 'EDITOR')
    // And so does someone provisioned inactive, when the identity provider activates them.
    const paused = await scim(token, 'POST', '/Users', { schemas: [USER], userName: `paused.person@${domain}`, active: false })
    assert.equal(paused.status, 201, paused.text)
    assert.equal(await roleIn(orgId, json(paused).id), null)
    const activated = await scim(token, 'PATCH', `/Users/${json(paused).id}`, { schemas: [PATCH], Operations: [{ op: 'replace', path: 'active', value: true }] })
    assert.equal(activated.status, 200, activated.text)
    assert.equal(await roleIn(orgId, json(paused).id), 'EDITOR')

    // An existing account whose address was never confirmed: confirmed, as confirmByIdentityProvider does, and joined.
    const unconfirmed = await seededAccount(`unconfirmed@${domain}`, { confirmed: false })
    const confirming = await scim(token, 'POST', '/Users', { schemas: [USER], userName: unconfirmed.email, active: true })
    assert.equal(confirming.status, 201, confirming.text)
    assert.equal(json(confirming).id, unconfirmed.id, 'the seeded account, not a new one')
    const [after] = await h.sql('SELECT password_hash, credential_version, email_verified_at FROM users WHERE id = ?1', unconfirmed.id)
    assert.ok(after.email_verified_at > 0, 'confirmed')
    assert.equal(after.password_hash, null, 'the password someone else may have chosen is gone')
    assert.equal(after.credential_version, 8)
    assert.equal(await count('SELECT COUNT(*) AS n FROM sessions WHERE id_hash = ?1', unconfirmed.sessionHash), 0, 'its session ended')
    assert.equal(await count('SELECT COUNT(*) AS n FROM email_tokens WHERE token_hash = ?1', unconfirmed.linkHash), 0, 'its link ended')
    assert.equal(await roleIn(orgId, unconfirmed.id), 'EDITOR')

    // Beside it, an account already confirmed, seeded the same, joins as it is.
    const confirmed = await seededAccount(`confirmed@${domain}`, { confirmed: true })
    const joined = await scim(token, 'POST', '/Users', { schemas: [USER], userName: confirmed.email, active: true })
    assert.equal(joined.status, 201, joined.text)
    assert.equal(json(joined).id, confirmed.id)
    assert.deepEqual(await h.sql('SELECT password_hash, credential_version, email_verified_at FROM users WHERE id = ?1', confirmed.id),
      [{ password_hash: confirmed.passwordHash, credential_version: 7, email_verified_at: confirmed.verifiedAt }])
    assert.equal(await count('SELECT COUNT(*) AS n FROM sessions WHERE id_hash = ?1', confirmed.sessionHash), 1, 'its session stays')
    assert.equal(await count('SELECT COUNT(*) AS n FROM email_tokens WHERE token_hash = ?1', confirmed.linkHash), 1, 'its link stays')
    assert.equal(await roleIn(orgId, confirmed.id), 'EDITOR')
  })
}
