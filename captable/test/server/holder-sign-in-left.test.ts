import { describe, expect, it } from 'vitest'
import type { api } from '../../src/app/shared/index.ts'
import { runTick } from '../../src/app/server/lib/jobs/tick.ts'
import type { MembersEnv } from '../../src/app/server/lib/access/members.ts'
import { addEmail, commit, getJson, holderIdentity, ledgerHarness, type LedgerHarness } from '../support/ledger-helpers.ts'
import { memberPlatform } from '../support/member-platform.ts'

// A holder whose sign-in lost access to Cap Table (lib/access/members.ts, read/stakeholders.ts): when member events, or
// member status in a resync, say a holder who visited their holdings left, and no one else signs in for that holder,
// *Needs attention* counts them and their Access cell says so, until a member at another of their sign-in addresses is
// seen. A leaver's company address is the usual case: the termination removed it and added a personal one.

const DOMAINS = { access: { companyEmailDomains: ['acme.test'], holderWindow: false } }
const LEFT_AT = Date.parse('2026-10-20T20:00:00.000Z')

function tick(l: LedgerHarness, env: MembersEnv) {
  return runTick({ db: l.db, env, config: l.config, now: () => l.clock.time, budget: { left: () => true } })
}

async function visit(l: LedgerHarness, email: string): Promise<string> {
  const response = await l.api('POST', `/api/portal/orgs/${l.orgId}/visits`, holderIdentity(email))
  expect(response.status, await response.clone().text()).toBe(200)
  return (await l.db.prepare('SELECT user_id FROM portal_visits WHERE org_id = ? AND email = ?').bind(l.orgId, email).first<string>('user_id'))!
}

async function access(l: LedgerHarness, label: string): Promise<api.Stakeholder['access']> {
  return (await getJson<api.Stakeholder>(l, l.sa, `/stakeholders/${l.id(label)}`)).access
}

async function lostSignIn(l: LedgerHarness): Promise<api.NeedsAttention | undefined> {
  return (await getJson<api.DashboardResponse>(l, l.sa, '/dashboard')).needsAttention.find((item) => item.kind === 'SIGN_IN_LOST')
}

describe('a holder whose sign-in left', () => {
  it('is listed after a leaver\'s company sign-in leaves, until someone signs in at their personal address', async () => {
    const l = await ledgerHarness({ emails: { S10: 's10@acme.test' }, settings: DOMAINS })
    const platform = memberPlatform()
    platform.staffStay()
    const companyUser = await visit(l, 's10@acme.test')
    platform.member(companyUser, 'VIEWER', 'APPS')
    await tick(l, platform.env)
    expect(await access(l, 'S10')).toEqual({ state: 'signed_in', invitedAt: null, signInLostAt: null })

    await commit(l, l.rw, 'terminate-stakeholder', {
      stakeholderId: l.id('S10'), terminationDate: '2026-10-21', terminationType: 'voluntary', futureAccessEmail: 's10.home@example.test',
    })
    // Their company account still works until the organization removes it: nothing to flag yet.
    expect(await access(l, 'S10')).toMatchObject({ state: 'not_invited', signInLostAt: null })
    expect(await lostSignIn(l)).toBeUndefined()

    platform.emit({ type: 'left', user: companyUser })
    await tick(l, platform.env)
    expect(await access(l, 'S10')).toEqual({ state: 'not_invited', invitedAt: null, signInLostAt: LEFT_AT })
    expect(await lostSignIn(l)).toEqual({ kind: 'SIGN_IN_LOST', count: 1, dueDate: null, href: '/stakeholders' })

    await visit(l, 's10.home@example.test')
    expect(await access(l, 'S10')).toEqual({ state: 'signed_in', invitedAt: null, signInLostAt: null })
    expect(await lostSignIn(l)).toBeUndefined()
  })

  it('is cleared when the member returns or visits again, and never listed while another member signs in for them', async () => {
    const l = await ledgerHarness({ emails: { S10: 's10@example.test', S14: 's14@example.test' } })
    await addEmail(l.db, l.orgId, l.id('S14'), 's14.home@example.test')
    const platform = memberPlatform()
    platform.staffStay()
    const s10 = await visit(l, 's10@example.test')
    const s14 = await visit(l, 's14@example.test')
    const s14Home = await visit(l, 's14.home@example.test')
    for (const id of [s10, s14, s14Home]) platform.member(id, 'VIEWER', 'APPS')
    await tick(l, platform.env)

    platform.emit({ type: 'left', user: s10 })
    platform.emit({ type: 'left', user: s14 })
    await tick(l, platform.env)
    expect((await access(l, 'S10')).signInLostAt).toBe(LEFT_AT)
    // S14's personal address still signs in.
    expect(await access(l, 'S14')).toMatchObject({ state: 'signed_in', signInLostAt: null })
    expect(await lostSignIn(l)).toMatchObject({ count: 1 })

    platform.emit({ type: 'returned', user: s10, appRole: 'VIEWER', orgRole: 'APPS' })
    await tick(l, platform.env)
    expect(await access(l, 'S10')).toMatchObject({ state: 'signed_in', signInLostAt: null })

    platform.emit({ type: 'left', user: s10 })
    await tick(l, platform.env)
    expect((await access(l, 'S10')).signInLostAt).toBe(LEFT_AT)
    // Back in the organization without an event the app has read yet: their next visit counts.
    await visit(l, 's10@example.test')
    expect((await access(l, 'S10')).signInLostAt).toBeNull()
    const audit = await l.db.prepare(
      "SELECT action, target_id FROM audit_events WHERE org_id = ? AND action LIKE 'member.%' AND target_id = ? ORDER BY org_seq",
    ).bind(l.orgId, s10).all<{ action: string }>()
    expect(audit.results.map((row) => row.action)).toEqual(['member.left', 'member.returned', 'member.left'])
  })

  it('is found by a resync with member status, which checks the holders who visited', async () => {
    const l = await ledgerHarness({ emails: { S10: 's10@example.test' } })
    const platform = memberPlatform()
    platform.staffStay()
    const s10 = await visit(l, 's10@example.test')
    // The first run resyncs: S10's visitor is no member any more.
    await tick(l, platform.env)
    expect(platform.statusCalls.flatMap((call) => call.ids)).toContain(s10)
    expect((await access(l, 'S10')).signInLostAt).toBe(l.clock.time)
    const audit = await l.db.prepare("SELECT details FROM audit_events WHERE org_id = ? AND action = 'member.left' AND target_id = ?").bind(l.orgId, s10).first<string>('details')
    expect(JSON.parse(audit!)).toMatchObject({ source: 'member status' })

    // Back as a member: the next resync clears it, once.
    platform.member(s10, 'VIEWER', 'APPS')
    platform.state.expired = true
    await tick(l, platform.env)
    expect((await access(l, 'S10')).signInLostAt).toBeNull()
    expect(await l.db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE org_id = ? AND action = 'member.returned' AND target_id = ?").bind(l.orgId, s10).first<number>('n')).toBe(1)
  })

  it('is not listed while the company\'s rules keep their view closed', async () => {
    const l = await ledgerHarness({ emails: { S10: 's10@example.test' } })
    const platform = memberPlatform()
    platform.staffStay()
    await visit(l, 's10@example.test')
    await tick(l, platform.env)
    expect(await lostSignIn(l)).toMatchObject({ count: 1 })
    await l.db.prepare("UPDATE stakeholders SET portal_access = 'closed', version = version + 1 WHERE id = ?").bind(l.id('S10')).run()
    expect(await access(l, 'S10')).toEqual({ state: 'closed', invitedAt: null, signInLostAt: null })
    expect(await lostSignIn(l)).toBeUndefined()
  })
})
