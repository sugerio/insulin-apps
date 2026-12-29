// Invitations: one pending per organization and address, roles within reach, limits, and acceptance only by a
// signed-in user whose confirmed address is the invited one.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { PASSWORD, fillMembers, startGateway, uniqueEmail } from './helpers/harness.mjs'
import { hashPassword } from '../src/crypto.ts'
import { acceptInvitation, declineInvitation } from '../src/db/invitations.ts'
import { emailKey } from '../src/owner-domain.ts'

let h
before(async () => { h = await startGateway() })
after(async () => { await h?.close() })

const DAY = 24 * 60 * 60 * 1000
const invite = (person, orgId, email, role = 'VIEWER') => person.client.post(h.url('auth', `/orgs/${orgId}/invitations`), { email, role })

async function invitation(orgId, email) {
  const [row] = await h.sql('SELECT * FROM invitations WHERE org_id = ?1 AND email = ?2 ORDER BY created_at DESC', orgId, email)
  return row
}

test('an invitation email names the inviter, organization and role and links to the invitation', async () => {
  const owner = await h.user({ name: 'Iris Inviter' })
  const orgId = await h.org(owner.client, 'Invite & <Co>')
  const email = uniqueEmail('invitee')
  const sent = await invite(owner, orgId, email.toUpperCase(), 'EDITOR')
  assert.equal(sent.status, 303)
  assert.equal(sent.location, h.url('auth', `/settings/users?org=${orgId}&notice=invited`))
  const row = await invitation(orgId, email)
  assert.equal(row.status, 'pending')
  assert.equal(row.role, 'EDITOR')
  assert.equal(row.expires_at - row.created_at, 7 * DAY)
  const [mail] = await h.waitForMail(email)
  assert.equal(mail.subject, 'Iris Inviter invited you to Invite & <Co> on Insulin Apps')
  assert.match(mail.text, /as Editor/)
  assert.ok(mail.text.includes(h.url('auth', `/invitations/${row.id}`)))
  assert.ok(mail.html.includes('Invite &amp; &lt;Co&gt;'), 'the HTML part escapes the organization name')
  assert.ok(!mail.html.includes('<Co>'))
})

test('one pending invitation per organization and address; an expired one makes room', async () => {
  const owner = await h.user()
  const orgId = await h.org(owner.client, 'Single Invite Org')
  const email = uniqueEmail('once')
  assert.equal((await invite(owner, orgId, email)).status, 303)
  const duplicate = await invite(owner, orgId, email, 'VIEWER')
  assert.equal(duplicate.status, 409)
  assert.match(duplicate.text, /already a pending invitation/)
  await h.sql('UPDATE invitations SET expires_at = ?1 WHERE org_id = ?2 AND email = ?3', Date.now() - 1, orgId, email)
  assert.equal((await invite(owner, orgId, email, 'VIEWER')).status, 303)
  const rows = await h.sql('SELECT status, role FROM invitations WHERE org_id = ?1 AND email = ?2 ORDER BY created_at', orgId, email)
  assert.deepEqual(rows.map((r) => r.status), ['expired', 'pending'])
  const member = await h.user()
  await h.join(owner, orgId, member, 'VIEWER')
  assert.equal((await invite(owner, orgId, member.email)).status, 409, 'already a member')
})

test('an admin can invite admins but not owners', async () => {
  const owner = await h.user()
  const admin = await h.user()
  const orgId = await h.org(owner.client, 'Admin Invite Org')
  await h.join(owner, orgId, admin, 'ADMIN')
  const asOwner = await invite(admin, orgId, uniqueEmail('would-be-owner'), 'OWNER')
  assert.equal(asOwner.status, 403)
  assert.match(asOwner.text, /can&#x27;t give Owner access/)
  assert.equal((await invite(admin, orgId, uniqueEmail('new-admin'), 'ADMIN')).status, 303)
  assert.equal((await invite(owner, orgId, uniqueEmail('new-owner'), 'OWNER')).status, 303)
})

test('revoking closes the invitation, and resending is limited to once every 10 minutes', async () => {
  const owner = await h.user()
  const orgId = await h.org(owner.client, 'Revoke Org')
  const email = uniqueEmail('revoked')
  await invite(owner, orgId, email)
  const row = await invitation(orgId, email)
  const early = await owner.client.post(h.url('auth', `/orgs/${orgId}/invitations/${row.id}/resend`), {})
  assert.equal(early.status, 429)
  assert.match(early.text, /once every 10 minutes/)
  await h.sql('UPDATE invitations SET last_sent_at = ?1, expires_at = ?2 WHERE id = ?3', Date.now() - 11 * 60 * 1000, Date.now() + DAY, row.id)
  const resent = await owner.client.post(h.url('auth', `/orgs/${orgId}/invitations/${row.id}/resend`), {})
  assert.equal(resent.status, 303)
  await h.waitForMail(email, 2)
  assert.ok((await invitation(orgId, email)).expires_at > Date.now() + 6 * DAY, 'resending renews the expiry')
  assert.equal((await owner.client.post(h.url('auth', `/orgs/${orgId}/invitations/${row.id}/resend`), {})).status, 429)

  const revoked = await owner.client.post(h.url('auth', `/orgs/${orgId}/invitations/${row.id}/revoke`), {})
  assert.equal(revoked.status, 303)
  assert.equal((await invitation(orgId, email)).status, 'revoked')
  const invitee = await h.user({ email })
  const page = await invitee.client.get(h.url('auth', `/invitations/${row.id}`))
  assert.equal(page.status, 410)
  assert.match(page.text, /no longer valid/)
  const accept = await invitee.client.post(h.url('auth', `/invitations/${row.id}/accept`), {})
  assert.equal(accept.status, 410)
  assert.equal((await h.sql('SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, invitee.id))[0].n, 0)
})

test('limits: 50 pending invitations, 30 invitation emails a day, 300 members', async () => {
  const owner = await h.user()
  const orgId = await h.org(owner.client, 'Limits Org')
  const now = Date.now()
  for (let i = 0; i < 50; i += 1) {
    await h.sql("INSERT INTO invitations (id, org_id, email, role, invited_by, status, created_at, expires_at, last_sent_at) VALUES (?1, ?2, ?3, 'VIEWER', ?4, 'pending', ?5, ?6, ?5)",
      randomUUID(), orgId, `bulk.${i}@example.test`, owner.id, now, now + DAY)
  }
  const pending = await invite(owner, orgId, uniqueEmail('fifty-first'))
  assert.equal(pending.status, 409)
  assert.match(pending.text, /50 pending invitations/)
  await h.sql("DELETE FROM invitations WHERE org_id = ?1 AND email LIKE 'bulk.%'", orgId)

  for (let i = 0; i < 30; i += 1) await h.sql("INSERT INTO mail_log (recipient_hash, kind, org_id, created_at) VALUES (?1, 'invitation', ?2, ?3)", `hash-${i}`, orgId, now)
  const daily = await invite(owner, orgId, uniqueEmail('thirty-first'))
  assert.equal(daily.status, 429)
  assert.match(daily.text, /30 invitation emails/)
  await h.sql("DELETE FROM mail_log WHERE org_id = ?1", orgId)

  const late = uniqueEmail('late-joiner')
  assert.equal((await invite(owner, orgId, late)).status, 303)
  await fillMembers(h, orgId, 299)
  const full = await invite(owner, orgId, uniqueEmail('three-hundred-first'))
  assert.equal(full.status, 409)
  assert.match(full.text, /limit of 300 members/)
  const joiner = await h.user({ email: late })
  const row = await invitation(orgId, late)
  const refused = await joiner.client.post(h.url('auth', `/invitations/${row.id}/accept`), {})
  assert.equal(refused.status, 409)
  assert.match(refused.text, /limit of 300 members/)
  assert.equal((await h.sql('SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?1', orgId))[0].n, 300)
})

test('only the invited, confirmed address can accept; the link alone grants nothing', async () => {
  const owner = await h.user()
  const orgId = await h.org(owner.client, 'Match Org')
  const email = uniqueEmail('Mixed.Case')
  await invite(owner, orgId, email, 'ADMIN')
  const link = await h.link(email.toLowerCase(), '/invitations/')
  const id = new URL(link).pathname.split('/').pop()

  const anonymous = await h.client().get(link)
  assert.equal(anonymous.status, 200)
  assert.match(anonymous.text, /<h1>You&#x27;re invited<\/h1>/)
  const signupHref = anonymous.text.match(/href="(\/signup\?[^"]+)"/)[1].replaceAll('&amp;', '&')
  const signupUrl = new URL(signupHref, h.url('auth'))
  assert.equal(signupUrl.searchParams.get('email'), email.toLowerCase())
  assert.equal(signupUrl.searchParams.get('return_to'), link)
  const signedOut = await h.client().post(`${link}/accept`, {})
  assert.equal(signedOut.status, 303, 'signed out: sign in first')
  assert.equal(signedOut.location, h.url('auth', `/login?return_to=${encodeURIComponent(link)}`), 'and come back to the invitation')

  const stranger = await h.user()
  const mismatch = await stranger.client.get(link)
  assert.equal(mismatch.status, 403)
  assert.match(mismatch.text, /for another email address/)
  assert.equal((await stranger.client.post(`${link}/accept`, {})).status, 403)
  assert.equal((await h.sql('SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?1', orgId))[0].n, 1, 'nobody joined')

  // The invitee signs up from the invitation page, confirms, comes back, and accepts.
  const invitee = h.client()
  await h.signUp(invitee, { email: email.toLowerCase(), returnTo: link })
  const confirmed = await h.confirm(invitee, email.toLowerCase())
  assert.equal(confirmed.status, 303)
  assert.equal(confirmed.location, link, 'back to the invitation')
  const open = await invitee.get(link)
  assert.equal(open.status, 200)
  assert.match(open.text, /Accept invitation/)
  const accepted = await invitee.post(`${link}/accept`, {})
  assert.equal(accepted.status, 303)
  assert.equal(accepted.location, h.url('auth', `/settings/users?org=${orgId}&notice=joined`))
  const [row] = await h.sql('SELECT status FROM invitations WHERE id = ?1', id)
  assert.equal(row.status, 'accepted')
  const echo = JSON.parse((await invitee.get(h.url('captable', '/api/echo'))).text).headers
  assert.equal(echo['x-suger-organization-id'], orgId)
  assert.equal(echo['x-suger-app-role'], 'ADMIN')
  assert.equal((await invitee.post(`${link}/accept`, {})).status, 410, 'answered once')
})

test('an expired invitation cannot be accepted', async () => {
  const owner = await h.user()
  const orgId = await h.org(owner.client, 'Expiry Org')
  const invitee = await h.user()
  await invite(owner, orgId, invitee.email)
  const row = await invitation(orgId, invitee.email)
  await h.sql('UPDATE invitations SET expires_at = ?1 WHERE id = ?2', Date.now() - 1, row.id)
  assert.equal((await invitee.client.post(h.url('auth', `/invitations/${row.id}/accept`), {})).status, 410)
  assert.equal((await h.sql('SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, invitee.id))[0].n, 0)
})

test('open invitations are listed on the home page and on /orgs/new, where they can be declined or accepted', async () => {
  const owner = await h.user()
  const orgA = await h.org(owner.client, 'Listed Org A')
  const orgB = await h.org(owner.client, 'Listed Org B')
  const invitee = await h.user()
  await invite(owner, orgA, invitee.email, 'VIEWER')
  await invite(owner, orgB, invitee.email, 'EDITOR')
  const home = await invitee.client.get(h.url('auth', '/'))
  assert.match(home.text, /<h2>Invitations<\/h2>/)
  assert.match(home.text, /Listed Org A/)
  assert.match(home.text, /Listed Org B/)
  const appUrl = h.url('captable', '/companies')
  const newOrg = await invitee.client.get(h.url('auth', `/orgs/new?return_to=${encodeURIComponent(appUrl)}`))
  assert.match(newOrg.text, /Listed Org A/)
  assert.ok(newOrg.text.includes(`name="return_to" value="${appUrl}"`), 'accepting from here returns to the app')
  const a = await invitation(orgA, invitee.email)
  const b = await invitation(orgB, invitee.email)
  const declined = await invitee.client.post(h.url('auth', `/invitations/${a.id}/decline`), {})
  assert.equal(declined.status, 303)
  assert.equal((await invitation(orgA, invitee.email)).status, 'declined')
  const accepted = await invitee.client.post(h.url('auth', `/invitations/${b.id}/accept`), { return_to: appUrl })
  assert.equal(accepted.status, 200, 'continues to the app through a page')
  assert.match(accepted.text, /url=http:\/\/captable\.insulinapps\.localhost\/companies/)
  assert.doesNotMatch((await invitee.client.get(h.url('auth', '/'))).text, /<h2>Invitations<\/h2>/)
})

// SUG-11046: an invitation reaches its address's one confirmed account in any spelling of its domain, and never the
// other account of a pair (DESIGN.md §5.1). The Unicode form of a domain is written `bücher-<n>.test`, a fresh one for
// every test; emailKey gives its punycode spelling.
let serial = 0
const bucher = () => `bücher-${Date.now().toString(36)}${(serial += 1)}.test`
const sha256 = (text) => createHash('sha256').update(text).digest('hex')
const roleIn = async (orgId, userId) => (await h.sql('SELECT role FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, userId))[0]?.role ?? null
const grantsIn = (orgId, userId) => h.sql('SELECT app, role FROM app_grants WHERE org_id = ?1 AND user_id = ?2 ORDER BY app', orgId, userId)
const statusOf = async (id) => (await h.sql('SELECT status FROM invitations WHERE id = ?1', id))[0].status
const appsInvite = (person, orgId, email, grants) => person.client.post(h.url('auth', `/orgs/${orgId}/invitations`), { email, role: 'APPS', ...grants })
const appPost = (person, path, fields) => person.client.post(h.url('apex', `/apps/captable${path}`), fields)

/** A confirmed account with its key, seeded as an earlier release could leave the second account of a pair, signed in. */
async function seededMember(email, name) {
  const id = randomUUID()
  const now = Date.now()
  await h.sql('INSERT INTO users (id, email, email_key, name, password_hash, email_verified_at, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?6)',
    id, email, emailKey(email), name, await hashPassword(PASSWORD), now)
  const client = h.client()
  const signedIn = await h.signIn(client, { email })
  assert.equal(signedIn.status, 303, signedIn.text.slice(0, 300))
  return { id, email, name, client }
}

test('T20: an invitation in punycode is accepted, or declined, by the Unicode-form account', async () => {
  const owner = await h.user({ name: 'Olive Owner' })
  const orgId = await h.org(owner.client, 'Acme Robotics')
  const otherOrg = await h.org(owner.client, 'Acme Labs')
  const unicode = `ida@${bucher()}`
  const puny = emailKey(unicode)
  const ida = await h.user({ name: 'Ida Example', email: unicode })
  assert.equal((await appsInvite(owner, orgId, puny, { 'app:captable': 'EDITOR' })).status, 303)
  const row = await invitation(orgId, puny)
  assert.equal(row.email, puny, 'kept in the spelling it was sent to')
  const link = await h.link(puny, '/invitations/')

  // Someone else can't; the Unicode-form account sees and accepts it.
  const stranger = await h.user()
  assert.equal((await stranger.client.get(link)).status, 403)
  assert.equal((await stranger.client.post(`${link}/accept`, {})).status, 403)
  assert.equal(await roleIn(orgId, stranger.id), null)
  const page = await ida.client.get(link)
  assert.equal(page.status, 200)
  assert.match(page.text, /Accept invitation/)
  const accepted = await ida.client.post(`${link}/accept`, {})
  assert.equal(accepted.status, 303, accepted.text.slice(0, 300))
  assert.equal(await roleIn(orgId, ida.id), 'APPS')
  assert.deepEqual(await grantsIn(orgId, ida.id), [{ app: 'captable', role: 'EDITOR' }])
  assert.equal(await statusOf(row.id), 'accepted')

  // A second case: declined.
  assert.equal((await owner.client.post(h.url('auth', `/orgs/${otherOrg}/invitations`), { email: puny, role: 'VIEWER' })).status, 303)
  const second = await invitation(otherOrg, puny)
  const declined = await ida.client.post(h.url('auth', `/invitations/${second.id}/decline`), {})
  assert.equal(declined.status, 303)
  assert.equal(await statusOf(second.id), 'declined')
  assert.equal(await roleIn(otherOrg, ida.id), null)
  assert.deepEqual(await grantsIn(otherOrg, ida.id), [])
})

test('T20: for a pair, an invitation to one account is answered by that account only, and one in a third spelling by neither', async () => {
  const owner = await h.user({ name: 'Olive Owner' })
  const orgId = await h.org(owner.client, 'Acme Robotics')
  const unicode = `ida@${bucher()}`
  const puny = emailKey(unicode)
  const third = unicode.normalize('NFD')
  const ida = await h.user({ name: 'Ida Example', email: unicode })
  const twin = await seededMember(puny, 'Ida Twin')
  for (const email of [unicode, puny, third]) assert.equal((await appsInvite(owner, orgId, email, { 'app:captable': 'VIEWER' })).status, 303)
  const toIda = await invitation(orgId, unicode)
  const toTwin = await invitation(orgId, puny)
  const toThird = await invitation(orgId, third)

  for (const [who, row] of [[twin, toIda], [ida, toTwin], [ida, toThird], [twin, toThird]]) {
    const what = `${who.name} on the invitation to ${row.email === third ? 'the third spelling' : row.email === puny ? 'punycode' : 'Unicode'}`
    const page = await who.client.get(h.url('auth', `/invitations/${row.id}`))
    assert.equal(page.status, 403, what)
    assert.match(page.text, /for another email address/, what)
    assert.equal((await who.client.post(h.url('auth', `/invitations/${row.id}/accept`), {})).status, 403, what)
    assert.equal((await who.client.post(h.url('auth', `/invitations/${row.id}/decline`), {})).status, 403, what)
    // The statements refuse it themselves, not only the page.
    assert.equal(await acceptInvitation(h.db, { id: row.id, userId: who.id, invitedEmail: row.email, now: Date.now(), memberLimit: 300 }), false, what)
    assert.equal(await declineInvitation(h.db, { id: row.id, userId: who.id, invitedEmail: row.email, now: Date.now() }), false, what)
  }
  for (const person of [ida, twin]) {
    assert.equal(await roleIn(orgId, person.id), null)
    assert.deepEqual(await grantsIn(orgId, person.id), [])
  }
  for (const row of [toIda, toTwin, toThird]) assert.equal(await statusOf(row.id), 'pending')

  // Positive controls: each account answers the invitation to its own spelling.
  assert.equal((await ida.client.post(h.url('auth', `/invitations/${toIda.id}/accept`), {})).status, 303)
  assert.equal((await twin.client.post(h.url('auth', `/invitations/${toTwin.id}/accept`), {})).status, 303)
  for (const person of [ida, twin]) {
    assert.equal(await roleIn(orgId, person.id), 'APPS')
    assert.deepEqual(await grantsIn(orgId, person.id), [{ app: 'captable', role: 'VIEWER' }])
  }
  assert.deepEqual([await statusOf(toIda.id), await statusOf(toTwin.id), await statusOf(toThird.id)], ['accepted', 'accepted', 'pending'])
  assert.equal(await acceptInvitation(h.db, { id: toThird.id, userId: ida.id, invitedEmail: third, now: Date.now(), memberLimit: 300 }), false, 'still neither, as members')
  assert.equal(await statusOf(toThird.id), 'pending')
})

test('T20: an unconfirmed acceptor is refused, and grants and status follow the membership', async () => {
  const owner = await h.user({ name: 'Olive Owner' })
  const orgId = await h.org(owner.client, 'Acme Robotics')
  const otherOrg = await h.org(owner.client, 'Acme Labs')
  const unicode = `ida@${bucher()}`
  const puny = emailKey(unicode)
  assert.equal((await h.signUp(h.client(), { name: 'Ida Example', email: unicode })).status, 200)
  const [user] = await h.sql('SELECT id, credential_version FROM users WHERE email = ?1 AND email_verified_at IS NULL', unicode)
  assert.equal((await appsInvite(owner, orgId, puny, { 'app:captable': 'EDITOR' })).status, 303)
  assert.equal((await appsInvite(owner, otherOrg, unicode, { 'app:captable': 'VIEWER' })).status, 303)
  const toKey = await invitation(orgId, puny)
  const toExact = await invitation(otherOrg, unicode)

  // A session of the unconfirmed account (none is made for it normally) gets the confirm-first page.
  const value = randomBytes(32).toString('base64url')
  const now = Date.now()
  await h.sql('INSERT INTO sessions (id_hash, user_id, active_org_id, credential_version, created_at, last_seen_at, expires_at) VALUES (?1, ?2, NULL, ?3, ?4, ?4, ?5)',
    sha256(value), user.id, user.credential_version, now, now + DAY)
  const client = h.client()
  client.jar.store(new URL(h.url('auth')), [`insulin_session=${value}; Domain=${h.domain}; Path=/`])
  for (const row of [toKey, toExact]) {
    const refused = await client.post(h.url('auth', `/invitations/${row.id}/accept`), {})
    assert.equal(refused.status, 403)
    assert.match(refused.text, /Confirm your email first/)
    assert.equal(await acceptInvitation(h.db, { id: row.id, userId: user.id, invitedEmail: row.email, now: Date.now(), memberLimit: 300 }), false, row.email)
    assert.equal(await declineInvitation(h.db, { id: row.id, userId: user.id, invitedEmail: row.email, now: Date.now() }), false, row.email)
    assert.equal(await roleIn(row.org_id, user.id), null)
    assert.deepEqual(await grantsIn(row.org_id, user.id), [])
    assert.equal(await statusOf(row.id), 'pending')
  }

  // Positive control: confirmed, the account accepts both, the one in punycode as the key's only confirmed account.
  assert.equal((await h.confirm(client, unicode)).status, 303)
  for (const [row, role] of [[toKey, 'EDITOR'], [toExact, 'VIEWER']]) {
    assert.equal((await client.post(h.url('auth', `/invitations/${row.id}/accept`), {})).status, 303, row.email)
    assert.equal(await roleIn(row.org_id, user.id), 'APPS')
    assert.deepEqual(await grantsIn(row.org_id, user.id), [{ app: 'captable', role }])
    assert.equal(await statusOf(row.id), 'accepted')
  }
})

test('T21: inviting another spelling of a member reaches that member: "already a member", or the app grant', async () => {
  const owner = await h.user({ name: 'Olive Owner' })
  const orgId = await h.org(owner.client, 'Acme Robotics')
  const domain = bucher()
  const ida = await h.user({ name: 'Ida Example', email: `ida@${domain}` })
  await h.join(owner, orgId, ida, 'EDITOR')

  const again = await invite(owner, orgId, emailKey(ida.email))
  assert.equal(again.status, 409)
  assert.match(again.text, /That person is already a member/)
  assert.equal(await invitation(orgId, emailKey(ida.email)), undefined, 'no invitation')
  assert.equal(await roleIn(orgId, ida.id), 'EDITOR')
  // Positive control: the punycode spelling of an address with no account is invited.
  const newcomer = emailKey(`kai@${domain}`)
  assert.equal((await invite(owner, orgId, newcomer)).status, 303)
  assert.equal((await invitation(orgId, newcomer)).status, 'pending')

  // From the app's people page: the other spelling of a specific-apps member gives that member the grant at once.
  const bo = await h.user({ name: 'Bo Example', email: `bo@${domain}` })
  assert.equal((await appsInvite(owner, orgId, bo.email, { 'app:ledger': 'EDITOR' })).status, 303)
  assert.equal((await bo.client.post(`${await h.link(bo.email, '/invitations/')}/accept`, {})).status, 303)
  const granted = await appPost(owner, '/settings/users/invite', { org_id: orgId, email: emailKey(bo.email), role: 'VIEWER' })
  assert.equal(granted.status, 303, granted.text.slice(0, 300))
  assert.match(granted.location, /notice=access-added/)
  assert.deepEqual(await grantsIn(orgId, bo.id), [{ app: 'captable', role: 'VIEWER' }, { app: 'ledger', role: 'EDITOR' }])
  assert.equal(await roleIn(orgId, bo.id), 'APPS')
  assert.equal(await invitation(orgId, emailKey(bo.email)), undefined, 'no invitation')
  // The other spelling of a full member is refused there, as its own spelling is.
  const full = await appPost(owner, '/settings/users/invite', { org_id: orgId, email: emailKey(ida.email), role: 'VIEWER' })
  assert.equal(full.status, 409)
  assert.match(full.text, /already has access to every app/)
  assert.deepEqual(await grantsIn(orgId, ida.id), [])
  // Positive control: a punycode address with no account gets an invitation to the app.
  const appNewcomer = emailKey(`lu@${domain}`)
  const invited = await appPost(owner, '/settings/users/invite', { org_id: orgId, email: appNewcomer, role: 'VIEWER' })
  assert.equal(invited.status, 303)
  assert.match(invited.location, /notice=invited/)
  const row = await invitation(orgId, appNewcomer)
  assert.equal(row.role, 'APPS')
  assert.deepEqual(await h.sql('SELECT app, role FROM invitation_grants WHERE invitation_id = ?1', row.id), [{ app: 'captable', role: 'VIEWER' }])
})
