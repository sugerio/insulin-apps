// SCIM 2.0 provisioning (DESIGN.md §7): an owner's token, the discovery documents, Users with the filters and patch
// shapes Okta and Entra send, verified domains only, the last owner kept, and the people it adds always Viewers (SCIM
// never sets or changes a role), with no identity provider involved. All data is synthetic.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { PASSWORD, UUID_RE, fillMembers, startGateway } from './helpers/harness.mjs'
import { hashPassword } from '../src/crypto.ts'
import { joinOrgByScim } from '../src/db/sso.ts'
import { fillEmailKeys } from '../src/db/users.ts'
import { emailKey } from '../src/owner-domain.ts'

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
  assert.equal(await joinOrgByScim(h.db, { orgId, userId: id, tokenHash: sha256(token), now: Date.now(), limit: 100 }), false, 'the join itself refuses an address outside a verified domain')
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
  await h.sql(`INSERT INTO users (id, email, email_key, name, password_hash, email_verified_at, credential_version, created_at, updated_at)
    VALUES (?1, ?2, ?6, 'Sid Seeded', ?3, ?4, 7, ?5, ?5)`, id, email, passwordHash, verifiedAt, now - DAY, emailKey(email))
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
  test(`T24: SCIM adds people as Viewers whatever the old saved role, and confirms an unconfirmed account, with every provider off (${run})`, async () => {
    const { orgId, token } = await provisioned(domain)
    if (provider) {
      // Turned off, as Disable leaves it: off, its version raised.
      await h.sql(`INSERT INTO sso_connections (id, org_id, domain, name, protocol, enabled, require_sso, default_role, saml_entity_id, saml_sso_url,
          saml_certificates, created_at, updated_at, version)
        VALUES (?1, ?2, ?3, 'Employees', 'saml', 0, 0, 'VIEWER', 'https://idp.example.test/saml', 'https://idp.example.test/sso', json_array('synthetic'), ?4, ?4, 1)`,
      randomUUID(), orgId, domain, Date.now())
    }
    assert.equal(await count('SELECT COUNT(*) AS n FROM sso_connections WHERE org_id = ?1 AND enabled = 1', orgId), 0, 'every provider off')
    // The old role for new members, Editor, straight in the database as the previous release's settings page saved it.
    // Nothing reads it now (DESIGN.md §7), so SCIM adds Viewers all the same; nothing writes it either (checked at the end).
    await h.sql("UPDATE orgs SET sso_default_role = 'EDITOR' WHERE id = ?1", orgId)
    assert.deepEqual(await h.sql('SELECT sso_default_role, sso_required FROM orgs WHERE id = ?1', orgId), [{ sso_default_role: 'EDITOR', sso_required: 0 }])

    // A new person joins as a Viewer.
    const created = await scim(token, 'POST', '/Users', { schemas: [USER], userName: `new.person@${domain}`, active: true })
    assert.equal(created.status, 201, created.text)
    assert.equal(await roleIn(orgId, json(created).id), 'VIEWER')
    // And so does someone provisioned inactive, when the identity provider activates them.
    const paused = await scim(token, 'POST', '/Users', { schemas: [USER], userName: `paused.person@${domain}`, active: false })
    assert.equal(paused.status, 201, paused.text)
    assert.equal(await roleIn(orgId, json(paused).id), null)
    const activated = await scim(token, 'PATCH', `/Users/${json(paused).id}`, { schemas: [PATCH], Operations: [{ op: 'replace', path: 'active', value: true }] })
    assert.equal(activated.status, 200, activated.text)
    assert.equal(await roleIn(orgId, json(paused).id), 'VIEWER')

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
    assert.equal(await roleIn(orgId, unconfirmed.id), 'VIEWER')

    // T11: a Unicode-form account at an internationalized domain the organization verified, reached by its punycode.
    const unicodeDomain = `bücher-${domain}`
    await h.sql('INSERT INTO sso_domains (org_id, domain, token, created_at, verified_at) VALUES (?1, ?2, ?3, ?4, ?4)', orgId, domainKey(unicodeDomain), 'synthetic-token', Date.now())
    const unicode = await h.user({ email: `ida@${unicodeDomain}` })
    const reached = await scim(token, 'POST', '/Users', { schemas: [USER], userName: `ida@${domainKey(unicodeDomain)}`, active: true })
    assert.equal(reached.status, 201, reached.text)
    assert.equal(json(reached).id, unicode.id)
    assert.equal(await roleIn(orgId, unicode.id), 'VIEWER')

    // Beside it, an account already confirmed, seeded the same, joins as it is.
    const confirmed = await seededAccount(`confirmed@${domain}`, { confirmed: true })
    const joined = await scim(token, 'POST', '/Users', { schemas: [USER], userName: confirmed.email, active: true })
    assert.equal(joined.status, 201, joined.text)
    assert.equal(json(joined).id, confirmed.id)
    assert.deepEqual(await h.sql('SELECT password_hash, credential_version, email_verified_at FROM users WHERE id = ?1', confirmed.id),
      [{ password_hash: confirmed.passwordHash, credential_version: 7, email_verified_at: confirmed.verifiedAt }])
    assert.equal(await count('SELECT COUNT(*) AS n FROM sessions WHERE id_hash = ?1', confirmed.sessionHash), 1, 'its session stays')
    assert.equal(await count('SELECT COUNT(*) AS n FROM email_tokens WHERE token_hash = ?1', confirmed.linkHash), 1, 'its link stays')
    assert.equal(await roleIn(orgId, confirmed.id), 'VIEWER')
    assert.equal(await count("SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?1 AND role <> 'VIEWER'", orgId), 1, 'nobody but the owner is anything but a Viewer')
    assert.deepEqual(await h.sql('SELECT sso_default_role, sso_required FROM orgs WHERE id = ?1', orgId), [{ sso_default_role: 'EDITOR', sso_required: 0 }], 'the old role column is never written')
  })
}

// SUG-11046: an address in any spelling of its domain reaches its one confirmed account (DESIGN.md §5.1), and SCIM
// compares the key's domain (punycode) with its verified domains (§7). The examples are synthetic: `bücher-<n>.test`.

const domainKey = (domain) => emailKey(`x@${domain}`).slice(2)
const filter = (token, value) => scim(token, 'GET', `/Users?filter=${encodeURIComponent(`userName eq "${value}"`)}`)
const membership = async (orgId, userId) => count('SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, userId)
const linked = async (orgId, userId) => count('SELECT COUNT(*) AS n FROM scim_users WHERE org_id = ?1 AND user_id = ?2', orgId, userId)

/** An organization that verified the punycode form of `unicodeDomain`, with a SCIM token. */
async function provisionedUnicode(unicodeDomain) {
  const domain = domainKey(unicodeDomain)
  assert.match(domain, /^xn--/)
  return { ...(await provisioned(domain)), domain }
}

/** A confirmed account at `email` (signed up and confirmed through the pages), with its client. */
async function signedUp(email) {
  const person = await h.user({ email, name: 'Ida Example' })
  const [row] = await h.sql('SELECT email, email_key FROM users WHERE id = ?1', person.id)
  assert.deepEqual(row, { email, email_key: emailKey(email) }, 'stored as typed, keyed by the Worker')
  return person
}

/** A user row straight in the database, keyed unless `key` says otherwise. */
async function seeded(email, { confirmed = true, key = emailKey(email), password = true } = {}) {
  const id = randomUUID()
  const now = Date.now()
  await h.sql(`INSERT INTO users (id, email, email_key, name, password_hash, email_verified_at, credential_version, created_at, updated_at)
    VALUES (?1, ?2, ?3, 'Ida Seeded', ?4, ?5, 3, ?6, ?6)`, id, email, key, password ? await hashPassword(PASSWORD) : null, confirmed ? now - DAY : null, now - DAY)
  return id
}

test('T2: the key vectors through the Worker: sign-up stores the key workerd computes, and the filter finds the member in each spelling', async () => {
  const { owner, orgId, token, domain } = await provisionedUnicode('bücher-t2.test')
  assert.equal(domain, domainKey('bücher-t2.test'))
  const member = await signedUp('ida@bücher-t2.test')
  await h.join(owner, orgId, member, 'VIEWER')
  for (const spelling of ['ida@bücher-t2.test', 'ida@bu\u0308cher-t2.test', 'ida@\uff42ücher-t2.test', 'IDA@BÜCHER-T2.TEST', `ida@${domain}`, `IDA@${domain.toUpperCase()}`, 'ida@bü\u00adcher-t2.test']) {
    const found = json(await filter(token, spelling))
    assert.equal(found.totalResults, 1, spelling)
    assert.equal(found.Resources[0].id, member.id, spelling)
    assert.equal(found.Resources[0].userName, `ida@${domain}`, spelling)
  }
  // Each vector's own address, signed up through the Worker: its stored key is the one Node computes (workerd's URL
  // parser agrees), and an address that is its own key keeps it.
  const vectors = ['ida.nfd@bu\u0308cher-t2.test', 'ida.wide@\uff42ücher-t2.test', 'ida.dot@bücher-t2\u3002acme.test', 'ida.full@bücher-t2\uff0eacme.test',
    'ida.circle@x.\u24d0-t2.test', 'ida.sigma@\u03b1\u03c2-t2.test', 'ida.joiner@\u0915\u094d\u200c\u0937-t2.test', 'ida.sharp@faß-t2.test',
    'ida.port@bücher-t2.test:80', 'ida.hash@acme-t2.test#.bücher.test', 'ida.pct@b%c3.bücher-t2.test', 'ida.zwj@bü\u200dcher-t2.test',
    'ida.alabel@xn--zz.bücher-t2.test', 'ida.ascii@acme-t2.test:80', 'ida.numeric@0x7f.1']
  for (const email of vectors) {
    const signup = await h.signUp(h.client(), { email })
    assert.equal(signup.status, 200, `${email}: ${signup.text.slice(0, 200)}`)
    assert.deepEqual(await h.sql('SELECT email_key FROM users WHERE email = ?1', email), [{ email_key: emailKey(email) }], email)
  }
})

test('T3: a Unicode-form member (password sign-up and an invitation) is listed, found in any spelling, deactivated, reactivated and deleted', async () => {
  const { owner, orgId, token, domain } = await provisionedUnicode('bücher-t3.test')
  const member = await signedUp('ida@bücher-t3.test')
  await h.join(owner, orgId, member, 'EDITOR')
  const listed = json(await scim(token, 'GET', '/Users')).Resources.find((resource) => resource.id === member.id)
  assert.ok(listed, 'listed')
  assert.equal(listed.userName, `ida@${domain}`)
  assert.equal(listed.emails[0].value, `ida@${domain}`)
  assert.equal(listed.active, true)
  const read = await scim(token, 'GET', `/Users/${member.id}`)
  assert.equal(read.status, 200)
  assert.equal(json(read).userName, `ida@${domain}`)
  for (const spelling of [`ida@${domain}`, 'ida@bücher-t3.test', `IDA@${domain.toUpperCase()}`, 'ida@bu\u0308cher-t3.test']) {
    const found = json(await filter(token, spelling))
    assert.equal(found.totalResults, 1, spelling)
    assert.deepEqual(found.Resources.map((resource) => [resource.id, resource.userName]), [[member.id, `ida@${domain}`]], spelling)
  }
  // Before: the member's session acts in the organization.
  const before = await member.client.get(h.url('captable', '/api/echo'))
  assert.equal(before.status, 200)
  assert.equal(JSON.parse(before.text).headers['x-suger-organization-id'], orgId)
  assert.equal(decodeURIComponent(JSON.parse(before.text).headers['x-suger-user-email']), 'ida@bücher-t3.test', 'the header keeps the stored address')

  const off = await scim(token, 'PATCH', `/Users/${member.id}`, { schemas: [PATCH], Operations: [{ op: 'replace', path: 'active', value: false }] })
  assert.equal(off.status, 200, off.text)
  assert.equal(json(off).active, false)
  assert.equal(await membership(orgId, member.id), 0)
  const after = await member.client.get(h.url('captable', '/api/echo'))
  assert.ok(after.status !== 200 || JSON.parse(after.text).headers['x-suger-organization-id'] !== orgId, 'the session no longer acts in the organization')

  const on = await scim(token, 'PATCH', `/Users/${member.id}`, { schemas: [PATCH], Operations: [{ op: 'replace', path: 'active', value: true }] })
  assert.equal(on.status, 200, on.text)
  assert.equal(await roleIn(orgId, member.id), 'VIEWER', 'back as a Viewer, not the Editor they were: SCIM never restores or sets a role')

  assert.equal((await scim(token, 'DELETE', `/Users/${member.id}`)).status, 204)
  assert.equal((await scim(token, 'GET', `/Users/${member.id}`)).status, 404)
  assert.equal(await membership(orgId, member.id), 0)
  assert.equal(await linked(orgId, member.id), 0)
  assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE id = ?1', member.id), 1, 'the account stays')
})

test('T5: PUT and PATCH accept userName in the other spelling and in the key, and change nothing; another address is refused', async () => {
  const { owner, orgId, token, domain } = await provisionedUnicode('bücher-t5.test')
  const member = await signedUp('ida@bücher-t5.test')
  await h.join(owner, orgId, member, 'EDITOR')
  const [before] = await h.sql('SELECT email, email_key, name, credential_version FROM users WHERE id = ?1', member.id)
  for (const userName of [`ida@${domain}`, 'ida@bücher-t5.test', 'ida@bu\u0308cher-t5.test']) {
    const put = await scim(token, 'PUT', `/Users/${member.id}`, { schemas: [USER], userName, active: true })
    assert.equal(put.status, 200, `PUT ${userName}: ${put.text}`)
    const patch = await scim(token, 'PATCH', `/Users/${member.id}`, { schemas: [PATCH], Operations: [{ op: 'replace', path: 'userName', value: userName }] })
    assert.equal(patch.status, 200, `PATCH ${userName}: ${patch.text}`)
  }
  assert.deepEqual(await h.sql('SELECT email, email_key, name, credential_version FROM users WHERE id = ?1', member.id), [before], 'nothing changed')
  assert.equal(await roleIn(orgId, member.id), 'EDITOR')
  for (const userName of [`other@${domain}`, 'ida@bücher-t5-other.test']) {
    const put = await scim(token, 'PUT', `/Users/${member.id}`, { schemas: [USER], userName })
    assert.equal(put.status, 400)
    assert.equal(json(put).scimType, 'mutability')
    const patch = await scim(token, 'PATCH', `/Users/${member.id}`, { schemas: [PATCH], Operations: [{ op: 'replace', path: 'userName', value: userName }] })
    assert.equal(patch.status, 400)
    assert.equal(json(patch).scimType, 'mutability')
  }
})

test('T6: POST in punycode reaches the Unicode-form account, confirms the exact spelling\'s unconfirmed one, and refuses a visible one', async () => {
  const { owner, orgId, token, domain } = await provisionedUnicode('bücher-t6.test')
  // A confirmed Unicode-form account the organization can't see yet.
  const outside = await signedUp('ida@bücher-t6.test')
  const users = await count('SELECT COUNT(*) AS n FROM users')
  const created = await scim(token, 'POST', '/Users', { schemas: [USER], userName: `ida@${domain}`, externalId: 'ext-t6' })
  assert.equal(created.status, 201, created.text)
  assert.equal(json(created).id, outside.id, 'that account, not a new one')
  assert.equal(json(created).userName, `ida@${domain}`)
  assert.equal(await count('SELECT COUNT(*) AS n FROM users'), users, 'no new users row')
  assert.equal(await roleIn(orgId, outside.id), 'VIEWER')
  assert.deepEqual(await h.sql('SELECT external_id FROM scim_users WHERE org_id = ?1 AND user_id = ?2', orgId, outside.id), [{ external_id: 'ext-t6' }])
  assert.deepEqual(await h.sql('SELECT email, email_verified_at IS NOT NULL AS confirmed FROM users WHERE id = ?1', outside.id), [{ email: 'ida@bücher-t6.test', confirmed: 1 }])

  // An unconfirmed account with exactly the punycode spelling: confirmed, then joined.
  const unconfirmed = await seededAccount(`una@${domain}`, { confirmed: false })
  await h.sql('UPDATE users SET email_key = email WHERE id = ?1', unconfirmed.id)
  const confirming = await scim(token, 'POST', '/Users', { schemas: [USER], userName: `una@${domain}` })
  assert.equal(confirming.status, 201, confirming.text)
  assert.equal(json(confirming).id, unconfirmed.id)
  const [after] = await h.sql('SELECT password_hash, credential_version, email_verified_at FROM users WHERE id = ?1', unconfirmed.id)
  assert.equal(after.password_hash, null)
  assert.equal(after.credential_version, 8)
  assert.ok(after.email_verified_at > 0)
  assert.equal(await count('SELECT COUNT(*) AS n FROM sessions WHERE id_hash = ?1', unconfirmed.sessionHash), 0)
  assert.equal(await count('SELECT COUNT(*) AS n FROM email_tokens WHERE token_hash = ?1', unconfirmed.linkHash), 0)
  assert.equal(await roleIn(orgId, unconfirmed.id), 'VIEWER')

  // A Unicode-form account already visible: 409, and nothing changes.
  const visible = await signedUp('vera@bücher-t6.test')
  await h.join(owner, orgId, visible, 'EDITOR')
  const [snapshot] = await h.sql('SELECT * FROM users WHERE id = ?1', visible.id)
  const again = await scim(token, 'POST', '/Users', { schemas: [USER], userName: `vera@${domain}` })
  assert.equal(again.status, 409)
  assert.equal(json(again).scimType, 'uniqueness')
  assert.match(json(again).detail, /already exists/)
  assert.deepEqual(await h.sql('SELECT * FROM users WHERE id = ?1', visible.id), [snapshot])
  assert.equal(await roleIn(orgId, visible.id), 'EDITOR')
  assert.equal(await linked(orgId, visible.id), 0)
})

test('T7: an unconfirmed account in the Unicode spelling stays inert: SCIM makes its own account, and the old link is refused', async () => {
  const { orgId, token, domain } = await provisionedUnicode('bücher-t7.test')
  const inert = await seededAccount('ida@bücher-t7.test', { confirmed: false })
  await h.sql('UPDATE users SET email_key = ?2 WHERE id = ?1', inert.id, `ida@${domain}`)
  const created = await scim(token, 'POST', '/Users', { schemas: [USER], userName: `ida@${domain}` })
  assert.equal(created.status, 201, created.text)
  const id = json(created).id
  assert.notEqual(id, inert.id, 'a new account')
  assert.deepEqual(await h.sql('SELECT email, email_key, password_hash, email_verified_at IS NOT NULL AS confirmed FROM users WHERE id = ?1', id),
    [{ email: `ida@${domain}`, email_key: `ida@${domain}`, password_hash: null, confirmed: 1 }])
  assert.equal(await roleIn(orgId, id), 'VIEWER')
  assert.equal(await linked(orgId, id), 1)
  assert.deepEqual(await h.sql('SELECT password_hash, credential_version, email_verified_at FROM users WHERE id = ?1', inert.id),
    [{ password_hash: inert.passwordHash, credential_version: 7, email_verified_at: null }], 'the unconfirmed account keeps its password')
  assert.equal(await count('SELECT COUNT(*) AS n FROM memberships WHERE user_id = ?1', inert.id), 0)
  assert.equal(await count('SELECT COUNT(*) AS n FROM scim_users WHERE user_id = ?1', inert.id), 0)
  assert.equal(await count('SELECT COUNT(*) AS n FROM sessions WHERE id_hash = ?1', inert.sessionHash), 1, 'its session as it was')
  // Its confirmation link is then refused, and signs nobody in.
  const token43 = randomBytes(32).toString('base64url')
  await h.sql("INSERT INTO email_tokens (token_hash, user_id, purpose, email, created_at, expires_at) VALUES (?1, ?2, 'verify_email', ?3, ?4, ?5)",
    sha256(token43), inert.id, inert.email, Date.now(), Date.now() + DAY)
  const refused = await h.client().post(h.url('auth', '/verify-email'), { token: token43 })
  assert.equal(refused.status, 409)
  assert.match(refused.text, /This address already has an account/)
  assert.equal(refused.cookies.length, 0, 'no session')
  // Used up (housekeeping then deletes used links): it can't be used again.
  assert.equal(await count('SELECT COUNT(*) AS n FROM email_tokens WHERE token_hash = ?1 AND used_at IS NULL', sha256(token43)), 0)
  assert.equal((await h.client().post(h.url('auth', '/verify-email'), { token: token43 })).status, 400)
  assert.equal((await h.sql('SELECT email_verified_at FROM users WHERE id = ?1', inert.id))[0].email_verified_at, null)
})

test('T8: a pair (two confirmed accounts with one key) is never chosen between, and each member stays reachable by its own spelling', async () => {
  const { orgId, token, domain } = await provisionedUnicode('bücher-t8.test')
  const nfc = 'ida@bücher-t8.test'
  const nfd = 'ida@bu\u0308cher-t8.test'
  const a = await seeded(nfc)
  const b = await seeded(nfd)
  assert.equal(emailKey(nfc), emailKey(nfd))
  for (const id of [a, b]) await h.sql("INSERT INTO memberships (org_id, user_id, role, created_at, updated_at) VALUES (?1, ?2, 'VIEWER', 0, 0)", orgId, id)
  const users = await count('SELECT COUNT(*) AS n FROM users')
  // A third spelling (punycode) reaches neither: POST answers 409 and logs the pair.
  const posted = await scim(token, 'POST', '/Users', { schemas: [USER], userName: `ida@${domain}` })
  assert.equal(posted.status, 409, posted.text)
  assert.equal(json(posted).scimType, 'uniqueness')
  assert.match(json(posted).detail, /Two accounts use this address in different forms/)
  assert.match(h.logText(), new RegExp(`"event":"scim_account_pair","org":"${orgId}"`))
  assert.equal(await count('SELECT COUNT(*) AS n FROM users'), users)
  assert.equal(await count('SELECT COUNT(*) AS n FROM scim_users WHERE org_id = ?1', orgId), 0)
  // Each exact spelling finds its own member; the third finds nothing.
  assert.deepEqual(json(await filter(token, nfc)).Resources.map((resource) => resource.id), [a])
  assert.deepEqual(json(await filter(token, nfd)).Resources.map((resource) => resource.id), [b])
  assert.equal(json(await filter(token, `ida@${domain}`)).totalResults, 0)
  // Both listed, under their stored addresses: distinct userNames.
  const listed = json(await scim(token, 'GET', '/Users')).Resources.filter((resource) => [a, b].includes(resource.id))
  assert.deepEqual(listed.map((resource) => resource.userName).sort(), [nfc, nfd].sort())
  // Each can be deactivated by id.
  for (const id of [a, b]) {
    const off = await scim(token, 'PATCH', `/Users/${id}`, { schemas: [PATCH], Operations: [{ op: 'replace', path: 'active', value: false }] })
    assert.equal(off.status, 200, off.text)
    assert.equal(await membership(orgId, id), 0)
  }
  // An exact pair member outside the organization's view is never answered with its visible sibling.
  // (A PATCH links the person it changes, so a's link goes too.)
  await h.sql('DELETE FROM scim_users WHERE org_id = ?1 AND user_id = ?2', orgId, a)
  await h.sql("INSERT INTO memberships (org_id, user_id, role, created_at, updated_at) VALUES (?1, ?2, 'VIEWER', 0, 0)", orgId, b)
  assert.equal(json(await filter(token, nfc)).totalResults, 0, 'a is outside the view; b is never returned for it')
  assert.deepEqual(json(await filter(token, nfd)).Resources.map((resource) => resource.id), [b], 'positive control')
})

test('T9: active:false on POST creates or confirms and links, without joining; PATCH active:true joins', async () => {
  const { orgId, token, domain } = await provisionedUnicode('bücher-t9.test')
  const person = await signedUp('ida@bücher-t9.test')
  const created = await scim(token, 'POST', '/Users', { schemas: [USER], userName: `ida@${domain}`, active: false })
  assert.equal(created.status, 201, created.text)
  assert.equal(json(created).id, person.id)
  assert.equal(json(created).active, false)
  assert.equal(await membership(orgId, person.id), 0)
  assert.equal(await linked(orgId, person.id), 1)
  const fresh = await scim(token, 'POST', '/Users', { schemas: [USER], userName: `new@${domain}`, active: false })
  assert.equal(fresh.status, 201, fresh.text)
  assert.equal(await membership(orgId, json(fresh).id), 0)
  assert.equal(await linked(orgId, json(fresh).id), 1)
  for (const id of [person.id, json(fresh).id]) {
    const on = await scim(token, 'PATCH', `/Users/${id}`, { schemas: [PATCH], Operations: [{ op: 'replace', path: 'active', value: true }] })
    assert.equal(on.status, 200, on.text)
    assert.equal(json(on).active, true)
    assert.equal(await roleIn(orgId, id), 'VIEWER')
  }
})

test('T10: removing the domain removes the Unicode-form member SCIM provisioned and their link; an owner and an unlinked member stay', async () => {
  const unicodeDomain = 'bücher-t10.test'
  const domain = domainKey(unicodeDomain)
  const { owner, orgId, token } = await provisioned(domain, `boss@${unicodeDomain}`)
  const provisionedMember = await signedUp(`ida@${unicodeDomain}`)
  assert.equal((await scim(token, 'POST', '/Users', { schemas: [USER], userName: `ida@${domain}` })).status, 201)
  assert.equal(await linked(orgId, provisionedMember.id), 1)
  const unlinked = await signedUp(`una@${unicodeDomain}`)
  await h.join(owner, orgId, unlinked, 'EDITOR')
  assert.equal((await owner.client.post(h.url('auth', `/orgs/${orgId}/sso/domains/remove`), { domain })).status, 303)
  assert.equal(await membership(orgId, provisionedMember.id), 0, 'the provisioned member left')
  assert.equal(await linked(orgId, provisionedMember.id), 0, 'and their link')
  assert.equal(await roleIn(orgId, unlinked.id), 'EDITOR', 'a member SCIM never linked stays')
  assert.equal(await roleIn(orgId, owner.id), 'OWNER', 'the owner at that domain stays')
})

test('T28: a member whose key passes 254 characters is shown under the stored address, which round-trips', async () => {
  const unicodeDomain = `${Array(6).fill('üü').join('.')}.test`
  const { orgId, token } = await provisionedUnicode(unicodeDomain)
  const email = `${'a'.repeat(198)}@${unicodeDomain}`
  assert.equal(email.length, 221)
  assert.equal(emailKey(email).length, 257)
  const id = await seeded(email)
  await h.sql("INSERT INTO memberships (org_id, user_id, role, created_at, updated_at) VALUES (?1, ?2, 'VIEWER', 0, 0)", orgId, id)
  const read = json(await scim(token, 'GET', `/Users/${id}`))
  assert.equal(read.userName, email)
  assert.equal(read.emails[0].value, email)
  assert.deepEqual(json(await filter(token, email)).Resources.map((resource) => resource.id), [id])
  assert.equal((await scim(token, 'PUT', `/Users/${id}`, { schemas: [USER], userName: email, active: true })).status, 200)
  assert.equal((await scim(token, 'PATCH', `/Users/${id}`, { schemas: [PATCH], Operations: [{ op: 'replace', path: 'userName', value: email }] })).status, 200)
  assert.ok(json(await scim(token, 'GET', '/Users')).Resources.some((resource) => resource.id === id && resource.userName === email), 'listed')
})

test('T29: userName shows the key for a sole holder; when the fill keys a second confirmed account both show their addresses, and the key returns when one goes', async () => {
  const { orgId, token, domain } = await provisionedUnicode('bücher-t29.test')
  const nfc = 'ida@bücher-t29.test'
  const nfd = 'ida@bu\u0308cher-t29.test'
  const a = await seeded(nfc)
  await h.sql("INSERT INTO memberships (org_id, user_id, role, created_at, updated_at) VALUES (?1, ?2, 'VIEWER', 0, 0)", orgId, a)
  assert.equal(json(await scim(token, 'GET', `/Users/${a}`)).userName, `ida@${domain}`, 'a sole holder shows its key')
  // A second confirmed account in another spelling, as the previous release could write it: no key yet.
  const b = await seeded(nfd, { key: null })
  await h.sql("INSERT INTO memberships (org_id, user_id, role, created_at, updated_at) VALUES (?1, ?2, 'VIEWER', 0, 0)", orgId, b)
  assert.equal(json(await scim(token, 'GET', `/Users/${a}`)).userName, nfc, 'not ready: the stored address')
  await fillEmailKeys(h.db)
  assert.equal((await h.sql('SELECT email_key FROM users WHERE id = ?1', b))[0].email_key, `ida@${domain}`)
  assert.equal(json(await scim(token, 'GET', `/Users/${a}`)).userName, nfc, 'a pair: the stored address')
  assert.equal(json(await scim(token, 'GET', `/Users/${b}`)).userName, nfd)
  await h.sql('DELETE FROM users WHERE id = ?1', b)
  assert.equal(json(await scim(token, 'GET', `/Users/${a}`)).userName, `ida@${domain}`, 'the key again')
})

test('T30: a legacy unconfirmed member is found by its exact spelling, never shadowed by a confirmed account outside the view', async () => {
  const { orgId, token, domain } = await provisionedUnicode('bücher-t30.test')
  const legacy = await seeded(`ida@${domain}`, { confirmed: false })
  await h.sql("INSERT INTO memberships (org_id, user_id, role, created_at, updated_at) VALUES (?1, ?2, 'VIEWER', 0, 0)", orgId, legacy)
  await h.sql('INSERT INTO scim_users (org_id, user_id, external_id, created_at, updated_at) VALUES (?1, ?2, NULL, 0, 0)', orgId, legacy)
  const outside = await seeded('ida@bücher-t30.test')
  assert.equal(emailKey('ida@bücher-t30.test'), `ida@${domain}`)
  const found = json(await filter(token, `ida@${domain}`))
  assert.deepEqual(found.Resources.map((resource) => [resource.id, resource.userName]), [[legacy, `ida@${domain}`]])
  assert.notEqual(found.Resources[0].id, outside)
  // The Unicode spelling reaches the confirmed account, which this organization can't see: nothing.
  assert.equal(json(await filter(token, 'ida@bücher-t30.test')).totalResults, 0)
})

// SUG-11879: SCIM adds people as Viewers, always (DESIGN.md §7). Nothing in a request is read as a role, nor is the
// organization's old role for new members (orgs.sso_default_role), which stays in the table, set here straight in the
// database where a test shows it decides nothing. An existing member keeps their role. Ida and her colleagues work at
// Acme Robotics, whose verified domains are *-acme.test.

const ENTERPRISE = 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User'
const LIMIT = 300
const oldSavedRole = (orgId) => h.sql("UPDATE orgs SET sso_default_role = 'EDITOR' WHERE id = ?1", orgId)
const activeOp = (value) => ({ schemas: [PATCH], Operations: [{ op: 'replace', path: 'active', value }] })

test('S14: SCIM create, with active absent, adds a Viewer: the old saved role (Editor) and roles, role, title or an enterprise extension in the body decide nothing', async () => {
  const domain = 's14-acme.test'
  const { orgId, token } = await provisioned(domain)
  await oldSavedRole(orgId)
  assert.deepEqual(await h.sql('SELECT sso_default_role FROM orgs WHERE id = ?1', orgId), [{ sso_default_role: 'EDITOR' }], 'control: the old role is Editor')
  const bodies = {
    plain: {},
    roles: { roles: [{ value: 'OWNER', primary: true }, { value: 'ADMIN' }, { value: 'EDITOR', type: 'work' }] },
    role: { role: 'OWNER' },
    title: { title: 'EDITOR' },
    enterprise: { schemas: [USER, ENTERPRISE], [ENTERPRISE]: { employeeNumber: '7', organization: 'Acme Robotics', department: 'ADMIN', manager: { value: 'OWNER' } } },
    everything: {
      schemas: [USER, ENTERPRISE], roles: [{ value: 'ADMIN', primary: true }], role: 'EDITOR', title: 'Owner', userType: 'OWNER',
      [ENTERPRISE]: { department: 'Owners', organization: 'Acme Robotics' },
    },
  }
  for (const [kind, extra] of Object.entries(bodies)) {
    const body = { schemas: [USER], userName: `ida.${kind}@${domain}`, name: { givenName: 'Ida', familyName: kind }, ...extra }
    assert.equal('active' in body, false, `${kind}: active absent`)
    const created = await scim(token, 'POST', '/Users', body)
    assert.equal(created.status, 201, `${kind}: ${created.text}`)
    assert.equal(json(created).active, true, kind)
    assert.equal(await roleIn(orgId, json(created).id), 'VIEWER', kind)
  }
  assert.equal(await count("SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?1 AND role = 'VIEWER'", orgId), Object.keys(bodies).length)
  assert.equal(await count("SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?1 AND role <> 'VIEWER'", orgId), 1, 'only the owner is anything but a Viewer')
  assert.deepEqual(await h.sql('SELECT sso_default_role FROM orgs WHERE id = ?1', orgId), [{ sso_default_role: 'EDITOR' }], 'nor is the old role written')
})

test('S15: SCIM create with active false links the person and adds nobody; PATCH active true, and a PUT without active after a deactivation, add a Viewer', async () => {
  const domain = 's15-acme.test'
  const { orgId, token } = await provisioned(domain)
  await oldSavedRole(orgId)
  const email = `ida@${domain}`
  const created = await scim(token, 'POST', '/Users', { schemas: [USER], userName: email, name: { formatted: 'Ida Paused' }, active: false })
  assert.equal(created.status, 201, created.text)
  const { id } = json(created)
  assert.equal(json(created).active, false)
  assert.equal(await linked(orgId, id), 1, 'the link')
  assert.equal(await membership(orgId, id), 0, 'no membership')
  assert.equal(json(await scim(token, 'GET', `/Users/${id}`)).active, false, 'SCIM sees them, as inactive')

  const on = await scim(token, 'PATCH', `/Users/${id}`, activeOp(true))
  assert.equal(on.status, 200, on.text)
  assert.equal(json(on).active, true)
  assert.equal(await roleIn(orgId, id), 'VIEWER', 'PATCH active: true')

  const off = await scim(token, 'PATCH', `/Users/${id}`, activeOp(false))
  assert.equal(off.status, 200, off.text)
  assert.equal(json(off).active, false)
  assert.equal(await membership(orgId, id), 0, 'deactivated')
  assert.equal(await linked(orgId, id), 1, 'still linked')
  const put = await scim(token, 'PUT', `/Users/${id}`, { schemas: [USER], userName: email, name: { formatted: 'Ida Back' } })
  assert.equal(put.status, 200, put.text)
  assert.equal(json(put).active, true, 'a PUT without active means active')
  assert.equal(json(put).displayName, 'Ida Back')
  assert.equal(await roleIn(orgId, id), 'VIEWER', 'PUT without active')
})

test('S16: an existing Editor stays an Editor through PATCH active true, PUT and create (409 uniqueness); removed on People, active true adds them back as a Viewer', async () => {
  const domain = 's16-acme.test'
  const { owner, orgId, token } = await provisioned(domain)
  const ida = await h.user({ email: `ida@${domain}`, name: 'Ida Editor' })
  await h.join(owner, orgId, ida, 'EDITOR')
  assert.equal(await roleIn(orgId, ida.id), 'EDITOR', 'control: an Editor')

  const on = await scim(token, 'PATCH', `/Users/${ida.id}`, activeOp(true))
  assert.equal(on.status, 200, on.text)
  assert.equal(json(on).active, true)
  assert.equal(await roleIn(orgId, ida.id), 'EDITOR', 'PATCH active: true')
  assert.equal(await linked(orgId, ida.id), 1, 'the PATCH linked them')
  const put = await scim(token, 'PUT', `/Users/${ida.id}`, { schemas: [USER], userName: ida.email, name: { formatted: 'Ida Editor' }, active: true })
  assert.equal(put.status, 200, put.text)
  assert.equal(await roleIn(orgId, ida.id), 'EDITOR', 'PUT')
  const again = await scim(token, 'POST', '/Users', { schemas: [USER], userName: ida.email, roles: [{ value: 'VIEWER', primary: true }] })
  assert.equal(again.status, 409, again.text)
  assert.equal(json(again).scimType, 'uniqueness')
  assert.equal(await roleIn(orgId, ida.id), 'EDITOR', 'create')

  // Removed on People, by the owner's Remove: the SCIM link stays, so SCIM sees her as inactive. active: true adds her
  // back as a Viewer: neither her old role nor the old saved role (Editor too, from here on) comes back.
  await oldSavedRole(orgId)
  const removed = await owner.client.post(h.url('apex', `/orgs/${orgId}/members/${ida.id}/remove`), {})
  assert.equal(removed.status, 303, removed.text.slice(0, 300))
  assert.equal(await membership(orgId, ida.id), 0, 'removed')
  assert.equal(await linked(orgId, ida.id), 1, 'the link stays')
  assert.equal(json(await scim(token, 'GET', `/Users/${ida.id}`)).active, false)
  const back = await scim(token, 'PATCH', `/Users/${ida.id}`, activeOp(true))
  assert.equal(back.status, 200, back.text)
  assert.equal(json(back).active, true)
  assert.equal(await roleIn(orgId, ida.id), 'VIEWER', 'back as a Viewer')
})

test('S17: at the member limit SCIM create answers 409 and adds nobody; an existing member\'s active true answers 200 and keeps their role', async () => {
  const domain = 's17-acme.test'
  const { owner, orgId, token } = await provisioned(domain)
  const ida = await h.user({ email: `ida@${domain}`, name: 'Ida Editor' })
  await h.join(owner, orgId, ida, 'EDITOR')
  await fillMembers(h, orgId, LIMIT - 3)
  const members = () => count('SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?1', orgId)
  assert.equal(await members(), LIMIT - 1)
  // Control: the last seat, which SCIM takes, as a Viewer.
  const last = await scim(token, 'POST', '/Users', { schemas: [USER], userName: `last@${domain}` })
  assert.equal(last.status, 201, last.text)
  assert.equal(await roleIn(orgId, json(last).id), 'VIEWER')
  assert.equal(await members(), LIMIT)

  // At the limit: 409, and nobody added, nor linked.
  const lateEmail = `late@${domain}`
  const late = await scim(token, 'POST', '/Users', { schemas: [USER], userName: lateEmail })
  assert.equal(late.status, 409, late.text)
  assert.match(json(late).detail, /limit of 300 members/)
  assert.equal(await members(), LIMIT)
  assert.equal(await count('SELECT COUNT(*) AS n FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = ?1 AND u.email = ?2', orgId, lateEmail), 0, 'no membership')
  assert.equal(await count('SELECT COUNT(*) AS n FROM scim_users s JOIN users u ON u.id = s.user_id WHERE s.org_id = ?1 AND u.email = ?2', orgId, lateEmail), 0, 'no link')
  assert.equal(json(await filter(token, lateEmail)).totalResults, 0, 'SCIM doesn\'t see them')

  // An existing member at the limit: active true answers 200, and she stays an Editor.
  const on = await scim(token, 'PATCH', `/Users/${ida.id}`, activeOp(true))
  assert.equal(on.status, 200, on.text)
  assert.equal(json(on).active, true)
  const put = await scim(token, 'PUT', `/Users/${ida.id}`, { schemas: [USER], userName: ida.email, active: true })
  assert.equal(put.status, 200, put.text)
  assert.equal(json(put).active, true)
  assert.equal(await roleIn(orgId, ida.id), 'EDITOR')
  // The join statement itself, at the limit: true for the existing member, who keeps her role; false for a newcomer.
  const join = (userId) => joinOrgByScim(h.db, { orgId, userId, tokenHash: sha256(token), now: Date.now(), limit: LIMIT })
  assert.equal(await join(ida.id), true)
  assert.equal(await roleIn(orgId, ida.id), 'EDITOR')
  const [lateUser] = await h.sql('SELECT id FROM users WHERE email = ?1', lateEmail)
  assert.ok(lateUser, 'the account work came before the refused join')
  assert.equal(await join(lateUser.id), false)
  assert.equal(await members(), LIMIT)
})
