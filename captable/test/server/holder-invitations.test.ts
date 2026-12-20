import { describe, expect, it } from 'vitest'
import type { api } from '../../src/app/shared/index.ts'
import { consoleHeaders } from '../support/server-harness.ts'
import {
  ACME_NOW, ADMIN_EMAIL, ADMIN_USER_ID, addEmail, errorOf, getJson, holderIdentity, ledgerHarness, linkAdmin, type LedgerHarness,
} from '../support/ledger-helpers.ts'

// The Stakeholders list's Access column, from Cap Table's own data, and "Invite to Cap Table": the platform sends the
// invitation, and Cap Table records when, on each address that signs in, and answers the addresses to invite. In Acme
// no stakeholder has an address until a test gives one; S13 holds only unvested options.

const ADMIN_MCP = consoleHeaders({ userId: 'admin-user', role: 'ADMIN', email: 'admin@example.test', name: 'Admin Example', via: 'mcp' })

async function access(l: LedgerHarness, label: string): Promise<api.Stakeholder['access']> {
  return (await getJson<api.Stakeholder>(l, l.sa, `/stakeholders/${l.id(label)}`)).access
}

async function listed(l: LedgerHarness, label: string): Promise<api.Stakeholder['access'] | undefined> {
  const list = await getJson<api.StakeholderList>(l, l.sa, '/stakeholders')
  return list.items.find((item) => item.id === l.id(label))?.access
}

async function invite(l: LedgerHarness, labels: string[], identity = l.rw, headers: Record<string, string> = {}) {
  return l.api('POST', l.path('/stakeholders/invitations'), identity, { stakeholderIds: labels.map((label) => l.id(label)) }, headers)
}

async function invitedAt(l: LedgerHarness, email: string): Promise<number | null> {
  return l.db.prepare('SELECT invited_at FROM stakeholder_emails WHERE email = ?').bind(email).first<number | null>('invited_at')
}

async function invitations(l: LedgerHarness): Promise<{ target_id: string; details: string }[]> {
  const rows = await l.db.prepare("SELECT target_id, details FROM audit_events WHERE action = 'stakeholder.invited' ORDER BY id").all()
  return rows.results as { target_id: string; details: string }[]
}

describe('the Access column', () => {
  it('reads each state from Cap Table’s own data', async () => {
    const l = await ledgerHarness({ emails: { S04: 's04.home@example.test', S06: 's06.home@example.test', S07: 's07.home@example.test' } })
    expect(await access(l, 'S04')).toEqual({ state: 'not_invited', invitedAt: null, signInLostAt: null })
    expect(await access(l, 'S05')).toEqual({ state: 'no_sign_in_email', invitedAt: null, signInLostAt: null })

    // A holder's first visit, or a member with staff access seen at the address who hasn't left.
    expect((await l.api('POST', `/api/portal/orgs/${l.orgId}/visits`, holderIdentity('S04.Home@example.test'))).status).toBe(200)
    await l.db.prepare(
      `INSERT INTO seen_members (org_id, user_id, email, app_role, first_seen_at, last_seen_at, access_changed_at, left_at)
       VALUES (?1, 'user-s06', 's06.home@example.test', 'EDITOR', ?2, ?2, ?2, NULL),
              (?1, 'user-s07', 's07.home@example.test', 'EDITOR', ?2, ?2, ?2, ?2)`,
    ).bind(l.orgId, ACME_NOW).run()
    expect(await access(l, 'S04')).toEqual({ state: 'signed_in', invitedAt: null, signInLostAt: null })
    expect(await listed(l, 'S04')).toEqual({ state: 'signed_in', invitedAt: null, signInLostAt: null })
    expect(await access(l, 'S06')).toEqual({ state: 'signed_in', invitedAt: null, signInLostAt: null })
    // S07's member left, and no one else signs in for them.
    expect(await access(l, 'S07')).toEqual({ state: 'not_invited', invitedAt: null, signInLostAt: ACME_NOW })

    // The company's rules keep the view closed whatever the address.
    const { version } = await getJson<api.Stakeholder>(l, l.sa, `/stakeholders/${l.id('S04')}`)
    expect((await l.api('PATCH', l.path(`/stakeholders/${l.id('S04')}`), l.rw, { version, portalAccess: 'closed' })).status).toBe(200)
    expect(await access(l, 'S04')).toEqual({ state: 'closed', invitedAt: null, signInLostAt: null })
  })

  it('takes the latest invitation over the addresses that still sign in', async () => {
    const l = await ledgerHarness({ emails: { S04: 's04.home@example.test' } })
    const work = await addEmail(l.db, l.orgId, l.id('S04'), 's04.work@example.test')
    await l.db.prepare("UPDATE stakeholder_emails SET invited_at = ?1 WHERE email = 's04.home@example.test'").bind(ACME_NOW - 2000).run()
    await l.db.prepare('UPDATE stakeholder_emails SET invited_at = ?1 WHERE id = ?2').bind(ACME_NOW - 1000, work).run()
    expect(await access(l, 'S04')).toEqual({ state: 'invited', invitedAt: ACME_NOW - 1000, signInLostAt: null })
    await l.db.prepare("UPDATE stakeholder_emails SET removed_at = ?1, removed_by = ?3 WHERE id = ?2").bind(ACME_NOW, work, ADMIN_USER_ID).run()
    expect(await access(l, 'S04')).toEqual({ state: 'invited', invitedAt: ACME_NOW - 2000, signInLostAt: null })
  })
})

describe('Invite to Cap Table', () => {
  it('records the invitation on each address that signs in, and names the holders it leaves out', async () => {
    const l = await ledgerHarness({ emails: { S04: 's04.home@example.test', S06: 's06.home@example.test', S13: 's13.home@example.test' } })
    await addEmail(l.db, l.orgId, l.id('S04'), 's04.work@example.test')
    const removed = await addEmail(l.db, l.orgId, l.id('S04'), 's04.old@example.test')
    await l.db.prepare("UPDATE stakeholder_emails SET removed_at = ?1, removed_by = ?3 WHERE id = ?2").bind(ACME_NOW - 1000, removed, ADMIN_USER_ID).run()
    const { version } = await getJson<api.Stakeholder>(l, l.sa, `/stakeholders/${l.id('S13')}`)
    expect((await l.api('PATCH', l.path(`/stakeholders/${l.id('S13')}`), l.rw, { version, portalAccess: 'closed' })).status).toBe(200)

    const response = await invite(l, ['S04', 'S05', 'S13', 'S04'])
    expect(response.status, await response.clone().text()).toBe(200)
    expect(await response.json()).toEqual({
      invitedAt: ACME_NOW,
      invited: [{ stakeholderId: l.id('S04'), displayName: expect.any(String), emails: ['s04.home@example.test', 's04.work@example.test'] }],
      skipped: [
        { stakeholderId: l.id('S05'), displayName: expect.any(String), reason: 'no_sign_in_email' },
        { stakeholderId: l.id('S13'), displayName: expect.any(String), reason: 'closed' },
      ],
    })
    expect(await invitedAt(l, 's04.home@example.test')).toBe(ACME_NOW)
    expect(await invitedAt(l, 's04.work@example.test')).toBe(ACME_NOW)
    expect(await invitedAt(l, 's04.old@example.test')).toBeNull()
    expect(await invitedAt(l, 's06.home@example.test')).toBeNull()
    expect(await invitedAt(l, 's13.home@example.test')).toBeNull()
    expect(await access(l, 'S04')).toEqual({ state: 'invited', invitedAt: ACME_NOW, signInLostAt: null })
    expect(await invitations(l)).toEqual([{ target_id: l.id('S04'), details: expect.stringContaining('"addresses":2') }])
  })

  it('invites a holder again, and replays a retried request', async () => {
    const l = await ledgerHarness({ emails: { S04: 's04.home@example.test' } })
    const key = { 'Idempotency-Key': 'invite-s04-once' }
    expect((await invite(l, ['S04'], l.rw, key)).status).toBe(200)
    l.clock.time = ACME_NOW + 60_000
    const retried = await invite(l, ['S04'], l.rw, key)
    expect(retried.status).toBe(200)
    expect(await retried.json()).toMatchObject({ invitedAt: ACME_NOW })
    expect(await invitedAt(l, 's04.home@example.test')).toBe(ACME_NOW)
    expect(await invitations(l)).toHaveLength(1)

    expect((await invite(l, ['S04'])).status).toBe(200)
    expect(await access(l, 'S04')).toEqual({ state: 'invited', invitedAt: ACME_NOW + 60_000, signInLostAt: null })
    expect(await invitations(l)).toHaveLength(2)
  })

  it('refuses readers, AI apps, unknown holders and the admin’s own record, and writes nothing', async () => {
    const l = await ledgerHarness({ emails: { S04: 's04.home@example.test', S06: 's06.home@example.test' } })
    expect((await invite(l, ['S04'], l.ro)).status).toBe(403)
    const viaAi = await invite(l, ['S04'], ADMIN_MCP)
    expect(viaAi.status).toBe(403)
    expect(errorOf(await viaAi.json())).toMatchObject({ code: 'forbidden' })
    const unknown = await l.api('POST', l.path('/stakeholders/invitations'), l.rw, { stakeholderIds: [l.id('S04'), crypto.randomUUID()] })
    expect(unknown.status).toBe(404)

    await linkAdmin(l.db, l.orgId, ADMIN_EMAIL, l.id('S06'))
    const own = await invite(l, ['S04', 'S06'])
    expect(own.status).toBe(403)
    expect(errorOf(await own.json())).toMatchObject({ code: 'self_dealing' })
    expect((await invite(l, ['S04', 'S06'], l.sa)).status).toBe(200)
    expect(await invitedAt(l, 's06.home@example.test')).toBe(ACME_NOW)

    const empty = await l.api('POST', l.path('/stakeholders/invitations'), l.rw, { stakeholderIds: [] })
    expect(empty.status).toBe(400)
    expect(await invitations(l)).toHaveLength(2)
  })
})
