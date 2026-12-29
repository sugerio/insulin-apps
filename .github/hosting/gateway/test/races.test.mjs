// Interleavings from the security review, replayed against the real database. A request reads and checks something,
// another request changes it, and then the first request writes. The write runs through the gateway's own data
// modules (called with Miniflare's D1 binding), so the guard under test is the one in the SQL, and it must change
// nothing.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { PASSWORD, SECRET_KEY, TOKENS, startGateway, uniqueEmail } from './helpers/harness.mjs'
import { makeIdentityProviderKey } from './helpers/saml-idp.mjs'
import { hashPassword, seal } from '../src/crypto.ts'
import { base32Decode, hotp, timeStep } from '../src/auth/totp.ts'
import { changePassword, findUserByAddress, insertUser, resetPassword, resolveAddress } from '../src/db/users.ts'
import { enableMfa, setPendingSecret } from '../src/db/mfa.ts'
import { insertSession } from '../src/db/sessions.ts'
import { changeRole, deleteOrg, removeMember, renameOrg } from '../src/db/orgs.ts'
import { claimResend, findInvitation, insertInvitation, revokeInvitation } from '../src/db/invitations.ts'
import {
  accountByScim, accountBySso, addProvider, deleteProvider, disableProvider, enableProvider, joinOrgByScim, linkScimUser, saveSsoSettings,
} from '../src/db/sso.ts'
import { setOrgStatus } from '../src/super/db.ts'
import { emailKey } from '../src/owner-domain.ts'

let h
before(async () => { h = await startGateway() })
after(async () => { await h?.close() })

const sha256 = (text) => createHash('sha256').update(text).digest('hex')
const DAY = 24 * 60 * 60 * 1000

async function count(query, ...params) {
  return (await h.sql(query, ...params))[0].n
}

/** A password reset with a fresh link of its own, as the reset page sends it (db/users.ts resetPassword). */
async function resetWithLink(id, email, password) {
  const tokenHash = sha256(`reset link ${randomUUID()}`)
  await h.sql("INSERT INTO email_tokens (token_hash, user_id, purpose, email, created_at, expires_at) VALUES (?1, ?2, 'reset_password', ?3, ?4, ?5)",
    tokenHash, id, email, Date.now(), Date.now() + DAY)
  const used = await resetPassword(h.db, { tokenHash, userId: id, email, passwordHash: await hashPassword(password), now: Date.now() })
  assert.equal(used.outcome, 'done')
  return used.version
}

test('review 2, first interleaving: a sign-in that verified the old password before a reset gets no session', async () => {
  const { email, id } = await h.user()
  // The sign-in reads the account and verifies the old password...
  const seen = await findUserByAddress(h.db, email)
  // ...the owner resets the password in the meantime...
  const version = await resetWithLink(id, email, 'the reset password')
  assert.equal(version, seen.credential_version + 1)
  // ...and the sign-in's session insert, conditional on the version it verified, creates nothing.
  const created = await insertSession(h.db, {
    idHash: sha256('late sign-in'), userId: id, activeOrgId: null, credentialVersion: seen.credential_version, now: Date.now(), expiresAt: Date.now() + DAY,
  })
  assert.equal(created, false)
  assert.equal(await count('SELECT COUNT(*) AS n FROM sessions WHERE id_hash = ?1', sha256('late sign-in')), 0)
  // The same insert under the current version works: the guard is the version, nothing else.
  assert.equal(await insertSession(h.db, {
    idHash: sha256('fresh sign-in'), userId: id, activeOrgId: null, credentialVersion: version, now: Date.now(), expiresAt: Date.now() + DAY,
  }), true)
})

test('review 2: a session row from before a credential change no longer authenticates, even if it exists', async () => {
  const { client, email, id } = await h.user()
  const [before] = await h.sql('SELECT * FROM sessions WHERE user_id = ?1', id)
  await h.client().post(h.url('auth', '/forgot-password'), { email, 'cf-turnstile-response': TOKENS.forgot })
  const link = await h.link(email, '/reset-password')
  await h.client().post(h.url('auth', '/reset-password'), { token: new URL(link).searchParams.get('token'), password: 'a password after reset' })
  // Put the old session row back, as a session created under the old version would be: it must not count.
  await h.sql(
    'INSERT INTO sessions (id_hash, user_id, active_org_id, credential_version, created_at, last_seen_at, expires_at) VALUES (?1, ?2, NULL, ?3, ?4, ?4, ?5)',
    before.id_hash, id, before.credential_version, Date.now(), Date.now() + DAY,
  )
  const home = await client.get(h.url('auth', '/account'))
  assert.equal(home.status, 302, 'the old cookie is signed out')
  assert.match(home.location, /\/login/)
})

test('review 2, second interleaving: a password change that verified the old password before a reset cannot overwrite it', async () => {
  const user = await h.user()
  // The change request loads its session (credential version v) and checks the current password...
  const [session] = await h.sql('SELECT id_hash, credential_version FROM sessions WHERE user_id = ?1', user.id)
  // ...a reset lands first...
  await resetWithLink(user.id, user.email, 'the reset password')
  // ...then the change writes, conditional on v: refused, and the reset's password stands.
  const changed = await changePassword(h.db, {
    userId: user.id, passwordHash: await hashPassword('the late change'), verifiedVersion: session.credential_version, sessionHash: session.id_hash, now: Date.now(),
  })
  assert.equal(changed, false)
  assert.equal((await h.signIn(h.client(), { email: user.email, password: 'the reset password' })).status, 303)
  assert.equal((await h.signIn(h.client(), { email: user.email, password: 'the late change' })).status, 401)
})

test('review 2: a password change raises the version, keeps this session and ends the others, in one transaction', async () => {
  const user = await h.user()
  const other = h.client()
  await h.signIn(other, { email: user.email })
  const [{ credential_version: before }] = await h.sql('SELECT credential_version FROM users WHERE id = ?1', user.id)
  const changed = await user.client.post(h.url('auth', '/account/password'), { current_password: 'correct horse battery staple', password: 'a changed password' })
  assert.equal(changed.status, 303)
  const [{ credential_version: afterward }] = await h.sql('SELECT credential_version FROM users WHERE id = ?1', user.id)
  assert.equal(afterward, before + 1)
  assert.equal((await user.client.get(h.url('auth', '/account'))).status, 200, 'this session moved to the new version')
  assert.equal((await other.get(h.url('auth', '/account'))).status, 302, 'the other one ended')
  assert.deepEqual((await h.sql('SELECT DISTINCT credential_version AS v FROM sessions WHERE user_id = ?1', user.id)).map((row) => row.v), [afterward])
})

/** An organization with an owner, a second owner, an admin and two other members. */
async function team() {
  const owner = await h.user()
  const orgId = await h.org(owner.client, 'Race Org')
  const people = { owner }
  for (const [key, role] of [['second', 'OWNER'], ['admin', 'ADMIN'], ['editor', 'EDITOR'], ['viewer', 'VIEWER']]) {
    people[key] = await h.user()
    await h.join(owner, orgId, people[key], role)
  }
  return { orgId, ...people }
}

test('review 4: an owner who loses the role or is removed mid-request can neither rename nor delete the organization', async () => {
  const { orgId, owner, second } = await team()
  // `second` passed the OWNER check, then lost the role before the write.
  await h.sql("UPDATE memberships SET role = 'ADMIN' WHERE org_id = ?1 AND user_id = ?2", orgId, second.id)
  assert.equal(await renameOrg(h.db, orgId, second.id, 'Taken over', Date.now()), false)
  assert.equal(await deleteOrg(h.db, orgId, second.id), false)
  await h.sql('DELETE FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, second.id)
  assert.equal(await renameOrg(h.db, orgId, second.id, 'Taken over', Date.now()), false)
  assert.equal(await deleteOrg(h.db, orgId, second.id), false)
  assert.equal((await h.sql('SELECT name FROM orgs WHERE id = ?1', orgId))[0].name, 'Race Org')
  assert.equal(await renameOrg(h.db, orgId, owner.id, 'Renamed by an owner', Date.now()), true, 'a current owner still can')
})

test('review 4: an admin whose role is lowered or who is removed mid-request cannot invite, revoke, resend, change roles or remove members', async () => {
  const { orgId, owner, admin, editor, viewer } = await team()
  const pendingEmail = uniqueEmail('pending-before-race')
  await owner.client.post(h.url('auth', `/orgs/${orgId}/invitations`), { email: pendingEmail, role: 'VIEWER' })
  const pending = await findInvitation(h.db, (await h.sql('SELECT id FROM invitations WHERE email = ?1', pendingEmail))[0].id)
  // Old enough to resend, so the resend below is refused only because of the actor's role.
  await h.sql('UPDATE invitations SET last_sent_at = ?1 WHERE id = ?2', Date.now() - 11 * 60 * 1000, pending.id)
  const stale = await findInvitation(h.db, pending.id)

  for (const lower of [
    () => h.sql("UPDATE memberships SET role = 'EDITOR' WHERE org_id = ?1 AND user_id = ?2", orgId, admin.id),
    () => h.sql('DELETE FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, admin.id),
  ]) {
    await lower()
    const invited = await insertInvitation(h.db, {
      id: randomUUID(), orgId, email: uniqueEmail('raced-invite'), role: 'VIEWER', grants: [], app: null, invitedBy: admin.id, now: Date.now(), expiresAt: Date.now() + DAY, pendingLimit: 50,
    })
    assert.equal(invited, false, 'invite')
    assert.equal(await revokeInvitation(h.db, pending.id, admin.id, Date.now()), false, 'revoke')
    assert.equal(await claimResend(h.db, stale, admin.id, Date.now(), 10 * 60 * 1000, Date.now() + DAY), false, 'resend')
    assert.equal(await changeRole(h.db, { orgId, userId: editor.id, current: 'EDITOR', next: 'VIEWER', actorId: admin.id, now: Date.now() }), false, 'change a role')
    assert.equal(await removeMember(h.db, orgId, viewer.id, 'VIEWER', admin.id), false, 'remove a member')
  }
  assert.equal(await count("SELECT COUNT(*) AS n FROM invitations WHERE org_id = ?1 AND email LIKE 'raced-invite%'", orgId), 0)
  assert.equal((await findInvitation(h.db, pending.id)).status, 'pending')
  assert.equal((await h.sql('SELECT role FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, editor.id))[0].role, 'EDITOR')
  assert.equal(await count('SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, viewer.id), 1)
  // An owner, whose role is current, still can.
  assert.equal(await changeRole(h.db, { orgId, userId: editor.id, current: 'EDITOR', next: 'VIEWER', actorId: owner.id, now: Date.now() }), true)
  assert.equal(await revokeInvitation(h.db, pending.id, owner.id, Date.now()), true)
})

test('review 4: an admin keeps the OWNER limits inside the statement', async () => {
  const { orgId, admin, second } = await team()
  assert.equal(await changeRole(h.db, { orgId, userId: second.id, current: 'OWNER', next: 'VIEWER', actorId: admin.id, now: Date.now() }), false, 'cannot change an owner')
  assert.equal(await removeMember(h.db, orgId, second.id, 'OWNER', admin.id), false, 'cannot remove an owner')
  assert.equal(await insertInvitation(h.db, {
    id: randomUUID(), orgId, email: uniqueEmail('owner-invite'), role: 'OWNER', grants: [], app: null, invitedBy: admin.id, now: Date.now(), expiresAt: Date.now() + DAY, pendingLimit: 50,
  }), false, 'cannot invite an owner')
})

test('review 8: concurrent invitations cannot pass the 50-pending cap', async () => {
  const owner = await h.user()
  const orgId = await h.org(owner.client, 'Cap Race Org')
  const now = Date.now()
  for (let i = 0; i < 48; i += 1) {
    await h.sql("INSERT INTO invitations (id, org_id, email, role, invited_by, status, created_at, expires_at, last_sent_at) VALUES (?1, ?2, ?3, 'VIEWER', ?4, 'pending', ?5, ?6, ?5)",
      randomUUID(), orgId, `queued.${i}@example.test`, owner.id, now, now + DAY)
  }
  const responses = await Promise.all(Array.from({ length: 6 }, (_, i) => owner.client.post(h.url('auth', `/orgs/${orgId}/invitations`), { email: uniqueEmail(`burst-${i}`), role: 'VIEWER' })))
  assert.deepEqual(responses.map((response) => response.status).sort(), [303, 303, 409, 409, 409, 409])
  assert.equal(await count("SELECT COUNT(*) AS n FROM invitations WHERE org_id = ?1 AND status = 'pending'", orgId), 50)
  assert.equal(await insertInvitation(h.db, {
    id: randomUUID(), orgId, email: uniqueEmail('over-cap'), role: 'VIEWER', grants: [], app: null, invitedBy: owner.id, now: Date.now(), expiresAt: Date.now() + DAY, pendingLimit: 50,
  }), false, 'the insert itself enforces the cap')
})

// Identity providers on verified domains (DESIGN.md §7): the five-provider limit under concurrent Adds, the provider's
// authority after a sign-in's pending request was consumed (during the OIDC token exchange and while the sso_linked
// mail is sent), owners demoted mid-request, and a domain claim made again while its DNS lookup runs. Every identity
// provider is a stub: SAML with a key made for this run, OIDC answered by the outbound hook.
const IDP_KEY = makeIdentityProviderKey('Race IdP')
const SAML_ISSUER = 'https://idp.example.test/saml'
const IDP_ORIGIN = 'https://idp.example.test'
const OIDC_CLIENT = 'insulin-client'
const OPERATOR = { id: '00000000-0000-4000-8000-0000000000bb', email: 'ops@staff.example.test', name: 'Synthetic Operator' }
const MFA_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'
const b64url = (value) => Buffer.from(value).toString('base64url')
const jwt = (claims) => `${b64url(JSON.stringify({ alg: 'RS256' }))}.${b64url(JSON.stringify(claims))}.c2lnbmF0dXJl`
const randomToken = () => randomBytes(32).toString('base64url')
const mfaCode = () => hotp(base32Decode(MFA_SECRET), timeStep(Date.now()))
const sessionCookies = (response) => response.cookies.filter((cookie) => cookie.startsWith('insulin_session='))
const roleIn = async (orgId, userId) => (await h.sql('SELECT role FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, userId))[0]?.role ?? null
const ssoMails = async (email) => (await h.mails(email)).filter((mail) => /single sign-on/.test(mail.subject))

// The texts the contract fixes (HTML escapes ' as &#x27;).
const TURNED_OFF = /Your organization turned this sign-in off while you were signing in\. Please start again\./
const PROVIDERS_FULL = /At most 5 identity providers\. Delete one to add another\./
const NO_LONGER_ALLOWED = /doesn(?:'|&#x27;)t allow that|changed while you were working/

let seededPasswordHash
const passwordHash = async () => (seededPasswordHash ??= await hashPassword(PASSWORD))

/** A verified domain, inserted directly (DNS has its own test). */
async function verifyDomain(orgId, domain) {
  await h.sql('INSERT INTO sso_domains (org_id, domain, token, created_at, verified_at) VALUES (?1, ?2, ?3, ?4, ?4)', orgId, domain, 'synthetic-token', Date.now())
}

/** A provider straight in the database, on unless `enabled` is false, at version 0: SAML with the stand-in's details, or OIDC. */
async function insertProvider(orgId, domain, { name = 'Employees', protocol = 'saml', enabled = true, issuer = null } = {}) {
  const id = randomUUID()
  const now = Date.now()
  if (protocol === 'saml') {
    await h.sql(`INSERT INTO sso_connections (id, org_id, domain, name, protocol, enabled, require_sso, default_role, saml_entity_id, saml_sso_url,
        saml_certificates, created_at, updated_at)
      VALUES (?1, ?2, ?3, ?4, 'saml', ?5, 0, 'VIEWER', ?6, ?7, json_array(?8), ?9, ?9)`, id, orgId, domain, name, enabled ? 1 : 0, SAML_ISSUER, `${IDP_ORIGIN}/sso`, IDP_KEY.certificate, now)
  } else {
    const secret = await seal(Buffer.from(SECRET_KEY, 'base64'), 'oidc-client-secret', 'synthetic-client-secret')
    await h.sql(`INSERT INTO sso_connections (id, org_id, domain, name, protocol, enabled, require_sso, default_role, oidc_issuer, oidc_client_id,
        oidc_client_secret, created_at, updated_at)
      VALUES (?1, ?2, ?3, ?4, 'oidc', ?5, 0, 'VIEWER', ?6, ?7, ?8, ?9, ?9)`, id, orgId, domain, name, enabled ? 1 : 0, issuer, OIDC_CLIENT, secret, now)
  }
  return id
}

/** What Add stores for a complete SAML provider (src/db/sso.ts addProvider's input). */
const samlInput = (id, domain, name) => ({
  id, protocol: 'saml', name, domain, enabled: true, samlEntityId: SAML_ISSUER, samlSsoUrl: `${IDP_ORIGIN}/sso`, samlCertificates: [IDP_KEY.certificate],
  oidcIssuer: null, oidcClientId: null, oidcClientSecret: null,
})

test('T7: Adds fired together at an organization with four providers store exactly one more: five', async () => {
  const owner = await h.user()
  const orgId = await h.org(owner.client, 'Burst Org')
  const domain = 't7-burst.test'
  await verifyDomain(orgId, domain)
  // Four already, two on and two off: every provider counts.
  for (const [n, enabled] of [[1, true], [2, false], [3, true], [4, false]]) await insertProvider(orgId, domain, { name: `Existing ${n}`, enabled })
  // Each Add has its own page, so its own id, before any of them is posted.
  const ids = []
  for (let i = 0; i < 6; i += 1) {
    const page = await owner.client.get(h.url('apex', `/settings/sso/providers/new?org=${orgId}&protocol=saml`))
    assert.equal(page.status, 200, page.text.slice(0, 300))
    ids.push(/name="id" value="([0-9a-f-]{36})"/.exec(page.text)[1])
  }
  assert.equal(new Set(ids).size, ids.length)
  const responses = await Promise.all(ids.map((id, i) => owner.client.post(h.url('apex', `/orgs/${orgId}/sso/providers`), {
    id, protocol: 'saml', name: `Burst ${i + 1}`, domain, enabled: 'on', saml_entity_id: SAML_ISSUER, saml_sso_url: `${IDP_ORIGIN}/sso`, saml_certificate: IDP_KEY.certificate,
  })))
  assert.deepEqual(responses.map((response) => response.status).sort(), [303, 409, 409, 409, 409, 409])
  for (const refused of responses.filter((response) => response.status === 409)) assert.match(refused.text, PROVIDERS_FULL)
  assert.equal(await count('SELECT COUNT(*) AS n FROM sso_connections WHERE org_id = ?1', orgId), 5)
  // The one stored is the one whose answer said so.
  const stored = ids[responses.findIndex((response) => response.status === 303)]
  assert.deepEqual((await h.sql("SELECT id FROM sso_connections WHERE org_id = ?1 AND name LIKE 'Burst %'", orgId)).map((row) => row.id), [stored])
})

/** An organization of `owner` with a verified domain and one OIDC provider on it (on, version 0), its discovery stubbed. */
async function oidcOrg(owner, label) {
  const orgId = await h.org(owner.client, `${label} Org`)
  const domain = `${label}.test`
  const issuer = `https://${label}.idp.example.test`
  await verifyDomain(orgId, domain)
  const provider = await insertProvider(orgId, domain, { protocol: 'oidc', issuer })
  h.outbound.on(`${issuer}/.well-known/openid-configuration`, () => ({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token` }))
  return { owner, orgId, domain, issuer, provider }
}

/**
 * Someone at `domain`, straight in the database. 'new': no account. 'unconfirmed': an account whose address was never
 * confirmed, with a password, a session and an e-mail confirmation link. 'confirmed': with a password, not yet linked
 * to single sign-on (so its first single sign-on sends the sso_linked mail). 'mfa': as confirmed, with two-step
 * sign-in on. With `orgId`, an Editor there already.
 */
async function seedPerson(domain, kind, { orgId = null } = {}) {
  const email = `${kind}.${randomBytes(4).toString('hex')}@${domain}`
  if (kind === 'new') return { kind, email }
  const id = randomUUID()
  const now = Date.now()
  const hash = await passwordHash()
  await h.sql(`INSERT INTO users (id, email, email_key, name, password_hash, email_verified_at, credential_version, created_at, updated_at)
    VALUES (?1, ?2, ?6, 'Pat Person', ?3, ?4, 0, ?5, ?5)`, id, email, hash, kind === 'unconfirmed' ? null : now - DAY, now, emailKey(email))
  const person = { kind, email, id, passwordHash: hash }
  if (kind === 'mfa') {
    await h.sql('UPDATE users SET totp_secret = ?2, totp_enabled_at = ?3 WHERE id = ?1', id, await seal(Buffer.from(SECRET_KEY, 'base64'), 'totp', MFA_SECRET), now)
  }
  if (kind === 'unconfirmed') {
    person.sessionHash = sha256(randomToken())
    person.linkHash = sha256(randomToken())
    await h.sql('INSERT INTO sessions (id_hash, user_id, active_org_id, credential_version, created_at, last_seen_at, expires_at) VALUES (?1, ?2, NULL, 0, ?3, ?3, ?4)',
      person.sessionHash, id, now, now + DAY)
    await h.sql("INSERT INTO email_tokens (token_hash, user_id, purpose, email, created_at, expires_at) VALUES (?1, ?2, 'verify_email', ?3, ?4, ?5)",
      person.linkHash, id, email, now, now + DAY)
  }
  if (orgId) await h.sql("INSERT INTO memberships (org_id, user_id, role, created_at, updated_at) VALUES (?1, ?2, 'EDITOR', ?3, ?3)", orgId, id, now)
  return person
}

/**
 * An OIDC sign-in for `email` in a new browser through `org`'s provider: the list, the choice, then the callback. The
 * token endpoint answers a valid ID token only once `during()` has finished: a change made while the exchange runs,
 * after the pending sign-in was consumed and before the account work.
 */
async function oidcSignIn(org, email, during = async () => {}) {
  const client = h.client()
  const list = await client.post(h.url('apex', '/sso'), { email })
  assert.equal(list.status, 200, list.text.slice(0, 300))
  const page = await client.post(h.url('apex', '/sso/start'), { email, provider: org.provider })
  assert.equal(page.status, 200, page.text.slice(0, 300))
  const authorize = new URL(/<meta http-equiv="refresh" content="0; url=([^"]+)"/.exec(page.text)[1].replaceAll('&amp;', '&'))
  let answered = false
  const stop = h.outbound.on(`${org.issuer}/token`, async () => {
    await during()
    answered = true
    const now = Math.floor(Date.now() / 1000)
    return {
      token_type: 'Bearer',
      access_token: 'synthetic-access-token',
      id_token: jwt({ iss: org.issuer, aud: OIDC_CLIENT, exp: now + 300, iat: now, nonce: authorize.searchParams.get('nonce'), email, email_verified: true, name: 'Rae Race' }),
    }
  })
  try {
    const callback = await client.get(`${authorize.searchParams.get('redirect_uri')}?${new URLSearchParams({ state: authorize.searchParams.get('state'), code: 'synthetic-code' })}`)
    // A change that failed would leave the exchange unanswered (a 502), which no refusal below may be mistaken for.
    assert.ok(answered, `the token endpoint answered after the change: ${callback.status} ${callback.text.slice(0, 200)}`)
    return { client, callback }
  } finally {
    stop()
  }
}

/** The provider's owner turns it off or on, or deletes it, on the Identity providers list. */
async function providerAction(org, action) {
  const done = await org.owner.client.post(h.url('apex', `/orgs/${org.orgId}/sso/providers/${org.provider}/${action}`), {})
  assert.equal(done.status, 303, `${action}: ${done.text.slice(0, 200)}`)
}
const orgStatus = (org, status) => setOrgStatus(h.db, { orgId: org.orgId, status, reason: 'Synthetic check', operator: OPERATOR, label: `${org.domain} organization`, now: Date.now() })

/** Each way a provider loses its authority. The organization's standing gets its own page (completeSignIn reads it). */
const REVOCATIONS = {
  off: { label: 'the provider turned off', revoke: (org) => providerAction(org, 'disable') },
  'off-on': { label: 'the provider turned off and on again', revoke: async (org) => { await providerAction(org, 'disable'); await providerAction(org, 'enable') } },
  deleted: { label: 'the provider deleted', revoke: (org) => providerAction(org, 'delete') },
  // No page does this: the trigger deletes the domain's providers when it happens some other way.
  unverified: { label: 'its domain\'s verification cleared', revoke: (org) => h.sql('UPDATE sso_domains SET verified_at = NULL WHERE org_id = ?1 AND domain = ?2', org.orgId, org.domain) },
  suspended: { label: 'its organization suspended', revoke: (org) => orgStatus(org, 'suspended'), standing: 'suspended' },
  disabled: { label: 'its organization disabled', revoke: (org) => orgStatus(org, 'disabled'), standing: 'disabled' },
}

/** The answer to a sign-in whose provider lost its authority during the token exchange: no session cookie either way. */
function assertRefused(callback, revocation, why) {
  if (revocation.standing) {
    assert.equal(callback.status, 403, `${why}: ${callback.text.slice(0, 200)}`)
    assert.match(callback.text, new RegExp(`This organization is ${revocation.standing}`), why)
  } else {
    assert.equal(callback.status, 409, `${why}: ${callback.text.slice(0, 200)}`)
    assert.match(callback.text, TURNED_OFF, why)
  }
  assert.equal(sessionCookies(callback).length, 0, why)
}

/** After a refused sign-in: no account made or changed, no link or its mail, no membership, challenge or session. */
async function assertNothingGranted(org, person, why) {
  if (person.kind === 'new') {
    assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email = ?1', person.email), 0, `${why}: no account has the address`)
    return
  }
  const [user] = await h.sql('SELECT password_hash, credential_version, email_verified_at, sso_linked_at FROM users WHERE id = ?1', person.id)
  assert.equal(user.password_hash, person.passwordHash, `${why}: the password stays`)
  assert.equal(user.credential_version, 0, why)
  assert.equal(user.sso_linked_at, null, `${why}: no link recorded`)
  assert.equal((await ssoMails(person.email)).length, 0, `${why}: no sso_linked mail`)
  if (person.kind === 'unconfirmed') {
    assert.equal(user.email_verified_at, null, `${why}: still unconfirmed`)
    assert.deepEqual(await h.sql('SELECT id_hash FROM sessions WHERE user_id = ?1', person.id), [{ id_hash: person.sessionHash }], `${why}: only its own session`)
    assert.equal(await count('SELECT COUNT(*) AS n FROM email_tokens WHERE token_hash = ?1', person.linkHash), 1, `${why}: its link stays`)
  } else {
    assert.ok(user.email_verified_at > 0, why)
    assert.equal(await count('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1', person.id), 0, `${why}: no session`)
  }
  assert.equal(await roleIn(org.orgId, person.id), null, `${why}: no membership`)
  assert.equal(await count('SELECT COUNT(*) AS n FROM mfa_challenges WHERE user_id = ?1', person.id), 0, `${why}: no challenge`)
}

// (a) a new address, (b) an unconfirmed account, (c) a confirmed account with a password, not yet linked, (d) as (c)
// with two-step sign-in on.
const T38_PEOPLE = ['new', 'unconfirmed', 'confirmed', 'mfa']

for (const [key, revocation] of Object.entries(REVOCATIONS)) {
  test(`T38: ${revocation.label} during the OIDC token exchange, before the account work: no account made or changed, no membership, challenge or session`, async () => {
    const owner = await h.user()
    for (const kind of T38_PEOPLE) {
      const org = await oidcOrg(owner, `t38-${key}-${kind}`)
      const person = await seedPerson(org.domain, kind)
      const { callback } = await oidcSignIn(org, person.email, () => revocation.revoke(org))
      assertRefused(callback, revocation, kind)
      await assertNothingGranted(org, person, kind)
    }
  })
}

test('T38: positive control: with nothing revoked during the token exchange, each of the four signs in', async () => {
  const owner = await h.user()
  for (const kind of T38_PEOPLE) {
    const org = await oidcOrg(owner, `t38-control-${kind}`)
    const person = await seedPerson(org.domain, kind)
    const { client, callback } = await oidcSignIn(org, person.email)
    assert.equal(callback.status, 302, `${kind}: ${callback.text.slice(0, 200)}`)
    const [user] = await h.sql('SELECT id, password_hash, credential_version, email_verified_at, sso_linked_at FROM users WHERE email = ?1', person.email)
    assert.ok(user.email_verified_at > 0, kind)
    assert.equal(await roleIn(org.orgId, user.id), 'VIEWER', kind)
    if (kind === 'mfa') {
      // (d) The code step, recording the provider and its version; the code then starts the session.
      assert.equal(callback.location, h.url('apex', '/login/mfa'))
      assert.equal(sessionCookies(callback).length, 0)
      assert.deepEqual(await h.sql('SELECT method, sso_connection_id, sso_connection_version FROM mfa_challenges WHERE user_id = ?1', user.id),
        [{ method: 'sso', sso_connection_id: org.provider, sso_connection_version: 0 }])
      const answered = await client.post(h.url('apex', '/login/mfa'), { code: await mfaCode() })
      assert.equal(answered.status, 303, answered.text.slice(0, 200))
      assert.equal(sessionCookies(answered).length, 1)
      continue
    }
    assert.equal(sessionCookies(callback).length, 1, kind)
    assert.equal(await count('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1', user.id), 1, `${kind}: signed in`)
    if (kind === 'new') {
      // (a) The account exists, confirmed, with no password.
      assert.equal(user.password_hash, null)
    } else if (kind === 'unconfirmed') {
      // (b) Confirmed: its password gone, its version one higher, its seeded session and link gone.
      assert.equal(user.password_hash, null)
      assert.equal(user.credential_version, 1)
      assert.equal(await count('SELECT COUNT(*) AS n FROM sessions WHERE id_hash = ?1', person.sessionHash), 0)
      assert.equal(await count('SELECT COUNT(*) AS n FROM email_tokens WHERE token_hash = ?1', person.linkHash), 0)
    } else {
      // (c) The link recorded, and told once by e-mail.
      assert.ok(user.sso_linked_at > 0)
      assert.equal((await ssoMails(person.email)).length, 1)
    }
  }
})

// T30's people: someone new to the organization (an account of their own, so that two-step sign-in can be on; T38
// has the address with no account) and an existing member, each with and without two-step sign-in.
const T30_CASES = ['off', 'off-on', 'suspended'].flatMap((key) => [false, true].flatMap((member) => [false, true].map((mfa) => ({
  key, member, mfa, label: `${REVOCATIONS[key].label}, ${member ? 'an existing member' : 'a new person'}${mfa ? ' with two-step sign-in' : ''}`,
}))))
const t30Label = ({ key, member, mfa }, moment) => `t30-${moment}-${key}-${member ? 'member' : 'new'}${mfa ? '-mfa' : ''}`

/** No session and no challenge; a membership from before the revocation stays, as made. */
async function assertNoWayIn(org, person, callback, { member, newMemberRole }, why) {
  assert.equal(sessionCookies(callback).length, 0, why)
  assert.equal(await count('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1', person.id), 0, `${why}: no session`)
  assert.equal(await count('SELECT COUNT(*) AS n FROM mfa_challenges WHERE user_id = ?1', person.id), 0, `${why}: no challenge`)
  assert.equal(await roleIn(org.orgId, person.id), member ? 'EDITOR' : newMemberRole, `${why}: membership`)
}

test('T30: revoked while the OIDC token endpoint answers, after the consume: no session and no challenge, for a new person and an existing member, with and without two-step sign-in', async () => {
  const owner = await h.user()
  for (const c of T30_CASES) {
    const org = await oidcOrg(owner, t30Label(c, 'token'))
    const person = await seedPerson(org.domain, c.mfa ? 'mfa' : 'confirmed', { orgId: c.member ? org.orgId : null })
    const { callback } = await oidcSignIn(org, person.email, () => REVOCATIONS[c.key].revoke(org))
    assertRefused(callback, REVOCATIONS[c.key], c.label)
    // Revoked before the join: the new person never joined.
    await assertNoWayIn(org, person, callback, { member: c.member, newMemberRole: null }, c.label)
  }
  // The control: unrevoked, an existing member signs in.
  const org = await oidcOrg(owner, 't30-token-control')
  const person = await seedPerson(org.domain, 'confirmed', { orgId: org.orgId })
  const { callback } = await oidcSignIn(org, person.email)
  assert.equal(callback.status, 302, callback.text.slice(0, 200))
  assert.equal(sessionCookies(callback).length, 1)
})

// The moment the sso_linked mail is sent, held with a trigger on the mail log, whose row the gateway writes as it
// takes the mail's slot (src/mail/transport.ts sendMail): after the join and the link's record, before the session or
// the challenge. In test mode the mail is captured in D1 rather than sent through the Email Service binding, so the
// trigger stands where the mail stub would; each case's revocation is the SQL its action runs.
const AT_MAIL = {
  off: (org) => `UPDATE sso_connections SET enabled = 0, version = version + 1 WHERE id = '${org.provider}'`,
  'off-on': (org) => `UPDATE sso_connections SET version = version + 2 WHERE id = '${org.provider}'`,
  suspended: (org) => `UPDATE orgs SET status = 'suspended' WHERE id = '${org.orgId}'`,
}
const AFTER_MAIL = {
  off: async (org) => assert.deepEqual(await h.sql('SELECT enabled, version FROM sso_connections WHERE id = ?1', org.provider), [{ enabled: 0, version: 1 }]),
  'off-on': async (org) => assert.deepEqual(await h.sql('SELECT enabled, version FROM sso_connections WHERE id = ?1', org.provider), [{ enabled: 1, version: 2 }]),
  suspended: async (org) => assert.equal((await h.sql('SELECT status FROM orgs WHERE id = ?1', org.orgId))[0].status, 'suspended'),
}

test('T30: revoked while the sso_linked mail is sent, after the join: no session and no challenge, for a new person and an existing member, with and without two-step sign-in; the membership the join made stays', async () => {
  const owner = await h.user()
  for (const c of T30_CASES) {
    const org = await oidcOrg(owner, t30Label(c, 'mail'))
    const person = await seedPerson(org.domain, c.mfa ? 'mfa' : 'confirmed', { orgId: c.member ? org.orgId : null })
    await h.db.prepare(`CREATE TRIGGER t30_at_mail AFTER INSERT ON mail_log WHEN NEW.kind = 'sso_linked' BEGIN ${AT_MAIL[c.key](org)}; END`).run()
    let callback
    try {
      ({ callback } = await oidcSignIn(org, person.email))
    } finally {
      await h.db.prepare('DROP TRIGGER IF EXISTS t30_at_mail').run()
    }
    // The moment came: the link was recorded and its mail sent, then the revocation.
    assert.equal((await ssoMails(person.email)).length, 1, `${c.label}: the mail`)
    assert.ok((await h.sql('SELECT sso_linked_at FROM users WHERE id = ?1', person.id))[0].sso_linked_at > 0, `${c.label}: the link, as made`)
    await AFTER_MAIL[c.key](org)
    assert.equal(callback.status, 409, `${c.label}: ${callback.text.slice(0, 200)}`)
    assert.match(callback.text, TURNED_OFF, c.label)
    // The join came before the revocation, so the new person's membership stays, with the organization's role.
    await assertNoWayIn(org, person, callback, { member: c.member, newMemberRole: 'VIEWER' }, c.label)
  }
  // The control: with nothing revoked at the mail, an existing member with two-step sign-in gets the code step.
  const org = await oidcOrg(owner, 't30-mail-control')
  const person = await seedPerson(org.domain, 'mfa', { orgId: org.orgId })
  const { callback } = await oidcSignIn(org, person.email)
  assert.equal(callback.status, 302, callback.text.slice(0, 200))
  assert.equal(callback.location, h.url('apex', '/login/mfa'))
  assert.equal((await ssoMails(person.email)).length, 1)
  assert.equal(await count('SELECT COUNT(*) AS n FROM mfa_challenges WHERE user_id = ?1', person.id), 1)
})

test('T31: an owner who loses the role or is removed mid-request adds, turns off, turns on, deletes and saves nothing', async () => {
  const owner = await h.user()
  const orgId = await h.org(owner.client, 'Demoted Org')
  const second = await h.user()
  await h.join(owner, orgId, second, 'OWNER')
  const domain = 't31-demoted.test'
  await verifyDomain(orgId, domain)
  const on = await insertProvider(orgId, domain, { name: 'On' })
  const off = await insertProvider(orgId, domain, { name: 'Off', enabled: false })
  const state = async () => ({
    providers: await h.sql('SELECT id, name, enabled, version, updated_at FROM sso_connections WHERE org_id = ?1 ORDER BY name', orgId),
    settings: await h.sql('SELECT sso_required, sso_default_role FROM orgs WHERE id = ?1', orgId),
    retired: await count('SELECT COUNT(*) AS n FROM sso_retired_connections WHERE id IN (?1, ?2)', on, off),
  })
  const before = await state()
  // `second` read the pages as an owner (the Add page gave it an id)...
  const page = await second.client.get(h.url('apex', `/settings/sso/providers/new?org=${orgId}&protocol=saml`))
  assert.equal(page.status, 200, page.text.slice(0, 300))
  const formId = /name="id" value="([0-9a-f-]{36})"/.exec(page.text)[1]
  // ...then lost the role before the write. Each guarded statement, called directly, re-checks OWNER itself.
  const writes = {
    add: () => addProvider(h.db, { orgId, input: samlInput(randomUUID(), domain, 'Raced in'), actorId: second.id, now: Date.now() }),
    disable: () => disableProvider(h.db, orgId, on, second.id, Date.now()),
    enable: () => enableProvider(h.db, orgId, off, second.id, Date.now()),
    delete: () => deleteProvider(h.db, orgId, on, second.id),
    settings: () => saveSsoSettings(h.db, { orgId, role: 'EDITOR', required: false, actorId: second.id }),
  }
  // And through the pages, the same requests.
  const post = (path, fields = {}) => second.client.post(h.url('apex', `/orgs/${orgId}/sso${path}`), fields)
  const posts = {
    add: () => post('/providers', { id: formId, protocol: 'saml', name: 'Raced in', domain, enabled: 'on', saml_entity_id: SAML_ISSUER, saml_sso_url: `${IDP_ORIGIN}/sso`, saml_certificate: IDP_KEY.certificate }),
    disable: () => post(`/providers/${on}/disable`),
    enable: () => post(`/providers/${off}/enable`),
    delete: () => post(`/providers/${on}/delete`),
    settings: () => post('/settings', { default_role: 'EDITOR' }),
  }
  for (const [how, lower, refused] of [
    ['demoted', () => h.sql("UPDATE memberships SET role = 'ADMIN' WHERE org_id = ?1 AND user_id = ?2", orgId, second.id), [403, 409]],
    ['removed', () => h.sql('DELETE FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, second.id), [404]],
  ]) {
    await lower()
    for (const [name, write] of Object.entries(writes)) assert.equal(await write(), false, `${how}: ${name}`)
    for (const [name, send] of Object.entries(posts)) {
      const answer = await send()
      assert.ok(refused.includes(answer.status), `${how}: ${name} answered ${answer.status}`)
      if (how === 'demoted') assert.match(answer.text, NO_LONGER_ALLOWED, `${how}: ${name}`)
    }
    assert.deepEqual(await state(), before, `${how}: nothing changed`)
  }
  // An owner whose role is current still can, with the same statements.
  assert.equal(await addProvider(h.db, { orgId, input: samlInput(formId, domain, 'Added by an owner'), actorId: owner.id, now: Date.now() }), true, 'add')
  assert.equal(await disableProvider(h.db, orgId, on, owner.id, Date.now()), true, 'disable')
  assert.equal(await enableProvider(h.db, orgId, off, owner.id, Date.now()), true, 'enable')
  assert.equal(await deleteProvider(h.db, orgId, on, owner.id), true, 'delete')
  assert.equal(await saveSsoSettings(h.db, { orgId, role: 'EDITOR', required: false, actorId: owner.id }), true, 'settings')
  assert.deepEqual(await h.sql('SELECT sso_default_role FROM orgs WHERE id = ?1', orgId), [{ sso_default_role: 'EDITOR' }])
})

test('T33: a domain claim removed and claimed again while the DNS lookup runs isn\'t verified by the old claim\'s record', async () => {
  const owner = await h.user()
  const orgId = await h.org(owner.client, 'Reclaimed Org')
  const domain = 't33-reclaimed.test'
  const post = (path, fields) => owner.client.post(h.url('apex', `/orgs/${orgId}/sso/domains${path}`), fields)
  const claim = async () => (await h.sql('SELECT token, verified_at FROM sso_domains WHERE org_id = ?1 AND domain = ?2', orgId, domain))[0]
  assert.equal((await post('', { domain })).status, 303)
  const old = (await claim()).token
  let published = old
  let reclaimed = null
  const stop = h.outbound.on('https://cloudflare-dns.com/', async (_request, url) => {
    // While the lookup runs, the owner removes the claim and claims the domain again, with a new token...
    reclaimed ??= [(await post('/remove', { domain })).status, (await post('', { domain })).status]
    // ...and DNS answers with the record of the claim the verify read.
    return { Status: 0, Answer: [{ name: url.searchParams.get('name'), type: 16, data: `"insulin-apps-verification=${published}"` }] }
  })
  try {
    const verify = await post('/verify', { domain })
    assert.deepEqual(reclaimed, [303, 303], 'removed and claimed again during the lookup')
    const fresh = await claim()
    assert.notEqual(fresh.token, old, 'the claim made again has its own token')
    assert.equal(verify.status, 409, verify.text.slice(0, 300))
    assert.equal(fresh.verified_at, null, 'not verified by the old record')
    // The new claim's own record verifies it.
    published = fresh.token
    const verified = await post('/verify', { domain })
    assert.equal(verified.status, 303, verified.text.slice(0, 300))
    assert.ok((await claim()).verified_at > 0)
  } finally {
    stop()
  }
})

test('review N9: turning two-step sign-in on after another session replaced the setup turns nothing on and adds no recovery codes', async () => {
  const { id } = await h.user()
  const key = Buffer.from(SECRET_KEY, 'base64')
  const [{ credential_version: version }] = await h.sql('SELECT credential_version FROM users WHERE id = ?1', id)
  // Session A started a setup and its enable read the pending secret and checked a code...
  const mine = await seal(key, `totp-setup:${sha256('session a')}`, 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP')
  assert.ok(await setPendingSecret(h.db, id, mine, version, Date.now()))
  // ...session B started a new setup in the meantime...
  const theirs = await seal(key, `totp-setup:${sha256('session b')}`, 'KRSXG5BAMFZGK3TUKRSXG5BAMFZGK3TU')
  assert.ok(await setPendingSecret(h.db, id, theirs, version, Date.now()))
  // ...and A's write, conditional on the pending secret it read, changes nothing.
  const enabled = await enableMfa(h.db, {
    userId: id, pending: mine, secret: await seal(key, 'totp', 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'), verifiedVersion: version, step: timeStep(Date.now()),
    codeHashes: [sha256('abcdefghijklmnop')], now: Date.now(),
  })
  assert.equal(enabled, null)
  assert.deepEqual(await h.sql('SELECT totp_secret, totp_pending, credential_version FROM users WHERE id = ?1', id), [{ totp_secret: null, totp_pending: theirs, credential_version: version }])
  assert.equal(await count('SELECT COUNT(*) AS n FROM mfa_recovery_codes WHERE user_id = ?1', id), 0)
})

// SUG-11046: SCIM's account work is one batch keyed by the address's key, with no read before its writes, and every
// SCIM statement that grants something carries SCIM's authority (DESIGN.md §5.1, §7). Synthetic: `bücher-<n>.test`.

const punycodeOf = (domain) => emailKey(`x@${domain}`).slice(2)

/** An organization that verified `domain` (punycode), with a SCIM token whose hash is returned. */
async function scimFixture(domain) {
  const orgId = randomUUID()
  const now = Date.now()
  const tokenHash = sha256(`scim token ${orgId}`)
  await h.sql("INSERT INTO orgs (id, name, created_at, updated_at) VALUES (?1, 'SCIM Race Org', ?2, ?2)", orgId, now)
  await h.sql('INSERT INTO sso_domains (org_id, domain, token, created_at, verified_at) VALUES (?1, ?2, ?3, ?4, ?4)', orgId, domain, 'synthetic-token', now)
  await h.sql("INSERT INTO scim_tokens (id, org_id, name, token_hash, created_at) VALUES (?1, ?2, 'IdP', ?3, ?4)", randomUUID(), orgId, tokenHash, now)
  return { orgId, tokenHash, domain }
}

const scimWork = (f, email, { id = randomUUID(), now = Date.now() } = {}) =>
  accountByScim(h.db, { orgId: f.orgId, tokenHash: f.tokenHash, email, name: 'Ida Example', id, now })

/** A sign-up's unconfirmed account, as insertUser makes it, with a password. */
async function signUpRow(email) {
  const id = randomUUID()
  const hash = await hashPassword(PASSWORD)
  assert.equal(await insertUser(h.db, { id, email, name: 'Una Signup', passwordHash: hash, verifiedAt: null, googleSub: null, now: Date.now() }), 'inserted')
  return { id, hash }
}

/** A confirmed account straight in the database, keyed. */
async function confirmedRow(email) {
  const id = randomUUID()
  await h.sql(`INSERT INTO users (id, email, email_key, name, password_hash, email_verified_at, created_at, updated_at)
    VALUES (?1, ?2, ?3, 'Ida Confirmed', NULL, ?4, ?4, ?4)`, id, email, emailKey(email), Date.now() - DAY)
  return id
}

const userRow = async (id) => (await h.sql('SELECT email, email_key, password_hash, email_verified_at IS NOT NULL AS confirmed, credential_version FROM users WHERE id = ?1', id))[0]

test('T12: a sign-up landing between SCIM\'s read and its batch: the same spelling is confirmed, then joined; another spelling stays inert', async () => {
  const domain = punycodeOf('bücher-r12.test')
  const f = await scimFixture(domain)
  // The same spelling: the read finds nothing, a sign-up lands, then the batch confirms that account.
  const same = `same@${domain}`
  assert.equal((await resolveAddress(h.db, same)).user, null, 'the read found nothing')
  const signup = await signUpRow(same)
  const work = await scimWork(f, same)
  assert.deepEqual([work.created, work.confirmed, work.user?.id, work.authorized, work.ready], [false, true, signup.id, true, true])
  assert.deepEqual(await userRow(signup.id), { email: same, email_key: same, password_hash: null, confirmed: 1, credential_version: 1 }, 'its password is gone')
  assert.equal(await joinOrgByScim(h.db, { orgId: f.orgId, userId: signup.id, tokenHash: f.tokenHash, role: 'VIEWER', now: Date.now(), limit: 100 }), true)
  assert.equal(await count('SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?1 AND user_id = ?2', f.orgId, signup.id), 1)
  // Another spelling: the sign-up's account stays unconfirmed, with its password; SCIM makes its own.
  const other = 'other@bücher-r12.test'
  assert.equal((await resolveAddress(h.db, `other@${domain}`)).user, null)
  const inert = await signUpRow(other)
  const made = await scimWork(f, `other@${domain}`)
  assert.equal(made.created, true)
  assert.notEqual(made.user.id, inert.id)
  assert.deepEqual(await userRow(inert.id), { email: other, email_key: `other@${domain}`, password_hash: inert.hash, confirmed: 0, credential_version: 0 }, 'inert')
  assert.equal(await count('SELECT COUNT(*) AS n FROM memberships WHERE user_id = ?1', inert.id), 0)
  // Positive control: with no sign-up in between, a new account.
  const fresh = await scimWork(f, `fresh@${domain}`)
  assert.deepEqual([fresh.created, fresh.confirmed, fresh.user?.email], [true, false, `fresh@${domain}`])
})

test('T12: every branch of SCIM\'s batch: new, exact unconfirmed, exact confirmed, the sole holder in another spelling, a pair, an inert unconfirmed beside a holder', async () => {
  const unicode = 'bücher-r12b.test'
  const domain = punycodeOf(unicode)
  const f = await scimFixture(domain)
  // A new account.
  const fresh = await scimWork(f, `new@${domain}`)
  assert.deepEqual([fresh.created, fresh.confirmed, fresh.holders, fresh.user?.email], [true, false, 1, `new@${domain}`])
  // The exact spelling, unconfirmed: confirmed.
  const una = await signUpRow(`una@${domain}`)
  const confirmed = await scimWork(f, `una@${domain}`)
  assert.deepEqual([confirmed.created, confirmed.confirmed, confirmed.user?.id], [false, true, una.id])
  // The exact spelling, confirmed: returned as it is.
  const cleo = await confirmedRow(`cleo@${domain}`)
  const before = await userRow(cleo)
  const kept = await scimWork(f, `cleo@${domain}`)
  assert.deepEqual([kept.created, kept.confirmed, kept.user?.id], [false, false, cleo])
  assert.deepEqual(await userRow(cleo), before)
  // The sole confirmed holder, in another spelling: reached, no new row.
  const ida = await confirmedRow(`ida@${unicode}`)
  const users = await count('SELECT COUNT(*) AS n FROM users')
  const holder = await scimWork(f, `ida@${domain}`)
  assert.deepEqual([holder.created, holder.confirmed, holder.user?.id, holder.holders], [false, false, ida, 1])
  assert.equal(await count('SELECT COUNT(*) AS n FROM users'), users)
  // A pair (NFC and NFD, both confirmed): no account, two holders.
  await confirmedRow(`pia@${unicode}`)
  await confirmedRow(`pia@${unicode.normalize('NFD')}`)
  const pair = await scimWork(f, `pia@${domain}`)
  assert.deepEqual([pair.created, pair.confirmed, pair.user, pair.holders], [false, false, null, 2])
  assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email = ?1', `pia@${domain}`), 0)
  // An inert unconfirmed account in the received spelling, beside a confirmed holder in another: the holder; the inert one unchanged.
  const holderId = await confirmedRow(`vic@${unicode}`)
  const stranger = await signUpRow(`vic@${domain}`).catch(() => null)
  assert.equal(stranger, null, 'the sign-up itself is refused beside a confirmed holder (C6)')
  const inertId = randomUUID()
  const hash = await hashPassword(PASSWORD)
  await h.sql(`INSERT INTO users (id, email, email_key, name, password_hash, email_verified_at, created_at, updated_at)
    VALUES (?1, ?2, ?2, 'Vic Inert', ?3, NULL, ?4, ?4)`, inertId, `vic@${domain}`, hash, Date.now())
  const beside = await scimWork(f, `vic@${domain}`)
  assert.deepEqual([beside.created, beside.confirmed, beside.user?.id], [false, false, holderId])
  assert.deepEqual(await userRow(inertId), { email: `vic@${domain}`, email_key: `vic@${domain}`, password_hash: hash, confirmed: 0, credential_version: 0 })
})

test('T13: SCIM\'s authority at each step: a token revoked, the organization suspended or the domain unverified grants nothing from then on', async () => {
  const breakers = [
    ['revoked', (f) => h.sql('DELETE FROM scim_tokens WHERE token_hash = ?1', f.tokenHash)],
    ['suspended', (f) => h.sql("UPDATE orgs SET status = 'suspended' WHERE id = ?1", f.orgId)],
    ['unverified', (f) => h.sql('UPDATE sso_domains SET verified_at = NULL WHERE org_id = ?1', f.orgId)],
  ]
  let n = 0
  for (const [why, breakIt] of [...breakers, ['nothing (positive control)', async () => {}]]) {
    for (const step of ['batch', 'join', 'link']) {
      n += 1
      const label = `${why}, before the ${step}`
      const domain = punycodeOf(`bücher-r13-${n}.test`)
      const f = await scimFixture(domain)
      const unconfirmed = await signUpRow(`una@${domain}`)
      const control = why.startsWith('nothing')
      if (step === 'batch') await breakIt(f)
      const work = await scimWork(f, `una@${domain}`)
      if (step === 'batch' && !control) {
        assert.deepEqual([work.authorized, work.confirmed, work.created], [false, false, false], label)
        assert.deepEqual(await userRow(unconfirmed.id), { email: `una@${domain}`, email_key: `una@${domain}`, password_hash: unconfirmed.hash, confirmed: 0, credential_version: 0 }, `${label}: unchanged`)
        continue
      }
      assert.equal(work.confirmed, true, label)
      if (step === 'join') await breakIt(f)
      const joined = await joinOrgByScim(h.db, { orgId: f.orgId, userId: unconfirmed.id, tokenHash: f.tokenHash, role: 'VIEWER', now: Date.now(), limit: 100 })
      const members = await count('SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?1 AND user_id = ?2', f.orgId, unconfirmed.id)
      if (step === 'join' && !control) {
        assert.deepEqual([joined, members], [false, 0], label)
        assert.equal((await userRow(unconfirmed.id)).confirmed, 1, `${label}: what came before stays`)
        continue
      }
      assert.deepEqual([joined, members], [true, 1], label)
      if (step === 'link') await breakIt(f)
      const link = await linkScimUser(h.db, { orgId: f.orgId, userId: unconfirmed.id, tokenHash: f.tokenHash, externalId: 'ext', now: Date.now() })
      const links = await count('SELECT COUNT(*) AS n FROM scim_users WHERE org_id = ?1 AND user_id = ?2', f.orgId, unconfirmed.id)
      if (!control) {
        assert.deepEqual([link, links], [false, 0], label)
        assert.equal(members, 1, `${label}: the membership stays`)
      } else {
        assert.deepEqual([link, links], [true, 1], label)
        assert.equal(await linkScimUser(h.db, { orgId: f.orgId, userId: unconfirmed.id, tokenHash: f.tokenHash, externalId: 'ext-2', now: Date.now() }), false, 'a second link creates nothing')
        assert.deepEqual(await h.sql('SELECT external_id FROM scim_users WHERE org_id = ?1 AND user_id = ?2', f.orgId, unconfirmed.id), [{ external_id: 'ext-2' }], 'and updates the external id')
      }
    }
  }
})

test('T14: two SCIM POSTs fired together make one account, answer 201 once and 409 once', async () => {
  const domain = 'r14-together.test'
  const owner = await h.user()
  const orgId = await (async () => {
    const response = await owner.client.post(h.url('auth', '/orgs/new'), { name: 'Race Org' })
    return new RegExp('[?&]org=([0-9a-f-]{36})').exec(response.location)[1]
  })()
  await h.sql('INSERT INTO sso_domains (org_id, domain, token, created_at, verified_at) VALUES (?1, ?2, ?3, ?4, ?4)', orgId, domain, 'synthetic-token', Date.now())
  const created = await owner.client.post(h.url('auth', `/orgs/${orgId}/sso/scim-tokens`), { name: 'Test IdP' })
  const token = /<code[^>]*>([A-Za-z0-9_-]{43})<\/code>/.exec(created.text)[1]
  const post = () => h.client().request(h.url('apex', '/scim/v2/Users'), {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/scim+json' },
    body: JSON.stringify({ schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'], userName: `twice@${domain}` }),
  })
  const answers = await Promise.all([post(), post()])
  assert.deepEqual(answers.map((answer) => answer.status).sort(), [201, 409], answers.map((answer) => answer.text).join('\n'))
  assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email = ?1', `twice@${domain}`), 1)
  assert.equal(await count('SELECT COUNT(*) AS n FROM scim_users WHERE org_id = ?1', orgId), 1)
})

test('T14: SCIM in punycode and single sign-on asserting the Unicode form, together, reach one confirmed account', async () => {
  const unicode = 'bücher-r14.test'
  const domain = punycodeOf(unicode)
  const f = await scimFixture(domain)
  const provider = randomUUID()
  await h.sql(`INSERT INTO sso_connections (id, org_id, domain, name, protocol, enabled, require_sso, default_role, saml_entity_id, saml_sso_url,
      saml_certificates, created_at, updated_at, version)
    VALUES (?1, ?2, ?3, 'Employees', 'saml', 1, 0, 'VIEWER', 'https://idp.example.test/saml', 'https://idp.example.test/sso', json_array('synthetic'), ?4, ?4, 0)`,
  provider, f.orgId, domain, Date.now())
  const [byScim, bySso] = await Promise.all([
    scimWork(f, `ida@${domain}`),
    accountBySso(h.db, { provider, version: 0, email: `ida@${unicode}`, name: 'Ida Example', id: randomUUID(), now: Date.now() }),
  ])
  assert.ok(byScim.user && bySso.user, 'both reach an account')
  assert.equal(byScim.user.id, bySso.user.id, 'the same one')
  assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email_key = ?1 AND email_verified_at IS NOT NULL', `ida@${domain}`), 1, 'one confirmed account')
  assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email_key = ?1', `ida@${domain}`), 1, 'and no other')
})

test('T14: two sign-ups in two spellings make two unconfirmed accounts; their links used together confirm exactly one', async () => {
  const unicode = 'bücher-r14b.test'
  const domain = punycodeOf(unicode)
  const [nfc, puny] = [`ida@${unicode}`, `ida@${domain}`]
  const clients = [h.client(), h.client()]
  const signups = await Promise.all([h.signUp(clients[0], { email: nfc }), h.signUp(clients[1], { email: puny })])
  assert.deepEqual(signups.map((signup) => signup.status), [200, 200])
  assert.deepEqual(await h.sql('SELECT email, email_verified_at FROM users WHERE email_key = ?1 ORDER BY email', puny),
    [{ email: nfc, email_verified_at: null }, { email: puny, email_verified_at: null }].sort((a, b) => (a.email < b.email ? -1 : 1)))
  const tokens = await Promise.all([nfc, puny].map(async (email) => new URL(await h.link(email, '/verify-email')).searchParams.get('token')))
  const answers = await Promise.all(tokens.map((token, i) => clients[i].post(h.url('auth', '/verify-email'), { token })))
  const statuses = answers.map((answer) => answer.status)
  assert.equal(statuses.filter((status) => status === 303).length, 1, `exactly one confirmed: ${statuses}`)
  const refused = answers.find((answer) => answer.status !== 303)
  assert.equal(refused.status, 409)
  assert.match(refused.text, /This address already has an account/)
  assert.ok(!refused.cookies.some((cookie) => /session/i.test(cookie) && !/Max-Age=0/i.test(cookie)), 'the refused one signs nobody in')
  assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email_key = ?1 AND email_verified_at IS NOT NULL', puny), 1)
  // Used up (housekeeping then deletes used links): it can't be used again.
  assert.equal(await count('SELECT COUNT(*) AS n FROM email_tokens WHERE token_hash = ?1 AND used_at IS NULL', sha256(tokens[statuses.indexOf(409)])), 0, 'the refused link is used up')
  assert.equal((await clients[statuses.indexOf(409)].post(h.url('auth', '/verify-email'), { token: tokens[statuses.indexOf(409)] })).status, 400, 'and is no longer valid')
})
