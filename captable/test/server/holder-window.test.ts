import { describe, expect, it } from 'vitest'
import type { api } from '../../src/app/shared/index.ts'
import { consoleHeaders } from '../support/server-harness.ts'
import { errorOf, getJson, holderIdentity, ledgerHarness, type Identity, type LedgerHarness } from '../support/ledger-helpers.ts'

// When a matched holder sees their holdings (lib/access/holder-window.ts): `auto` follows the company's holder window
// while it's on (a security outstanding, or until April 30 of the year after the last one ended); an app admin's `open`
// or `closed` overrides it; outside counsel only while they hold vested equity; and the company's holder view switch
// turns everyone off. In Acme, S22's last holding ended in 2025, S13 holds only unvested options and S04 vested ones.

const WINDOW_ON = { access: { companyEmailDomains: [], holderWindow: true } }
const EDITOR: Identity = consoleHeaders({ userId: 'editor-user', role: 'EDITOR', email: 'editor@example.test', name: 'Editor Example' })

/** The stakeholders a member with this address is matched to. */
async function matches(l: LedgerHarness, email: string): Promise<string[]> {
  const me = await getJson<api.MeResponse>(l, holderIdentity(email), '/api/me')
  return me.portal.matches.map((match) => match.stakeholderId).sort()
}

async function stakeholder(l: LedgerHarness, label: string): Promise<api.Stakeholder> {
  return getJson<api.Stakeholder>(l, l.sa, `/stakeholders/${l.id(label)}`)
}

async function patch(l: LedgerHarness, label: string, identity: Identity, body: Record<string, unknown>) {
  const { version } = await stakeholder(l, label)
  return l.api('PATCH', l.path(`/stakeholders/${l.id(label)}`), identity, { version, ...body })
}

async function needsAttention(l: LedgerHarness, kind: string) {
  const dashboard = await getJson<api.DashboardResponse>(l, l.sa, '/dashboard')
  return dashboard.needsAttention.find((item) => item.kind === kind)
}

describe('the holder window', () => {
  it('leaves a former holder open while it is off, as before', async () => {
    const l = await ledgerHarness({ emails: { S22: 's22.home@example.test' } })
    expect(await matches(l, 's22.home@example.test')).toEqual([l.id('S22')])
    expect((await stakeholder(l, 'S22')).portalState).toBe('open')
    expect(await needsAttention(l, 'ACCESS_EXPIRING')).toBeUndefined()
  })

  it('closes on April 30 of the year after the last holding ended, and an app admin can keep it open', async () => {
    const l = await ledgerHarness({ emails: { S04: 's04.home@example.test', S22: 's22.home@example.test' }, settings: WINDOW_ON })
    expect(await matches(l, 's04.home@example.test')).toEqual([l.id('S04')])
    expect(await matches(l, 's22.home@example.test')).toEqual([])
    expect((await stakeholder(l, 'S22')).portalState).toBe('outside_window')

    expect((await patch(l, 'S22', EDITOR, { portalAccess: 'open' })).status).toBe(403)
    const opened = await patch(l, 'S22', l.rw, { portalAccess: 'open' })
    expect(opened.status).toBe(200)
    expect(await opened.json()).toMatchObject({ portalAccess: 'open', portalState: 'open' })
    expect(await matches(l, 's22.home@example.test')).toEqual([l.id('S22')])
    // Unchanged, portal access may be sent by anyone who records changes.
    expect((await patch(l, 'S22', EDITOR, { portalAccess: 'open', phone: '+1 555 0101' })).status).toBe(200)
  })

  it('stays open until that April 30, with the dashboard counting the windows that close within 30 days', async () => {
    const l = await ledgerHarness({ emails: { S22: 's22.home@example.test', S25: 's25.home@example.test' }, settings: WINDOW_ON })
    l.clock.time = Date.UTC(2026, 3, 10, 20)
    expect(await matches(l, 's22.home@example.test')).toEqual([l.id('S22')])
    expect(await matches(l, 's25.home@example.test')).toEqual([])
    expect(await needsAttention(l, 'ACCESS_EXPIRING')).toMatchObject({ count: 1, dueDate: '2026-04-30', href: '/stakeholders' })
    l.clock.time = Date.UTC(2026, 4, 1, 20)
    expect(await matches(l, 's22.home@example.test')).toEqual([])
    expect(await needsAttention(l, 'ACCESS_EXPIRING')).toBeUndefined()
  })

  it('counts on the dashboard only the former holders who can sign in', async () => {
    const l = await ledgerHarness({ settings: WINDOW_ON })
    l.clock.time = Date.UTC(2026, 3, 10, 20)
    const add = (body: Record<string, unknown>) => l.api('POST', l.path(`/stakeholders/${l.id('S22')}/emails`), l.sa, body)
    expect((await add({ email: 's22.mail@example.test', purpose: 'notices' })).status).toBe(201)
    expect(await needsAttention(l, 'ACCESS_EXPIRING')).toBeUndefined()
    expect((await add({ email: 's22.login@example.test', purpose: 'sign_in' })).status).toBe(201)
    expect(await needsAttention(l, 'ACCESS_EXPIRING')).toMatchObject({ count: 1, dueDate: '2026-04-30' })
  })
})

describe('outside counsel', () => {
  it('see their holdings only while they hold vested equity, whatever the window', async () => {
    const l = await ledgerHarness({ emails: { S04: 's04.home@example.test', S13: 's13.home@example.test' } })
    const marked = await patch(l, 'S13', EDITOR, { outsideCounsel: true })
    expect(marked.status, await marked.clone().text()).toBe(200)
    expect(await marked.json()).toMatchObject({ outsideCounsel: true, portalState: 'counsel_nothing_vested' })
    expect(await matches(l, 's13.home@example.test')).toEqual([])
    const audit = await l.db.prepare("SELECT details FROM audit_events WHERE org_id = ? AND action = 'stakeholder.updated' ORDER BY org_seq DESC LIMIT 1")
      .bind(l.orgId).first<{ details: string }>()
    expect(JSON.parse(audit!.details)).toMatchObject({ fields: { outsideCounsel: { from: false, to: true } } })

    expect((await patch(l, 'S04', EDITOR, { outsideCounsel: true })).status).toBe(200)
    expect(await matches(l, 's04.home@example.test')).toEqual([l.id('S04')])
    expect((await patch(l, 'S13', EDITOR, { outsideCounsel: false })).status).toBe(200)
    expect(await matches(l, 's13.home@example.test')).toEqual([l.id('S13')])
  })

  it('are never kept open, never use a company address, and are marked only in a browser', async () => {
    const l = await ledgerHarness({ emails: { S04: 's04.home@example.test', S06: 's06@acme.example' }, settings: { access: { companyEmailDomains: ['acme.example'], holderWindow: false } } })
    expect((await patch(l, 'S04', l.rw, { portalAccess: 'open' })).status).toBe(200)
    const forced = await patch(l, 'S04', EDITOR, { outsideCounsel: true })
    expect(forced.status).toBe(422)
    expect(errorOf(await forced.json()).violations).toEqual([expect.objectContaining({ code: 'OUTSIDE_COUNSEL_CANNOT_FORCE_OPEN' })])
    expect((await patch(l, 'S04', l.rw, { portalAccess: 'auto', outsideCounsel: true })).status).toBe(200)
    expect(errorOf(await (await patch(l, 'S04', l.rw, { portalAccess: 'open' })).json()).violations)
      .toEqual([expect.objectContaining({ code: 'OUTSIDE_COUNSEL_CANNOT_FORCE_OPEN' })])

    const company = await patch(l, 'S06', EDITOR, { outsideCounsel: true })
    expect(company.status).toBe(422)
    expect(errorOf(await company.json()).violations).toEqual([expect.objectContaining({ code: 'OUTSIDE_COUNSEL_COMPANY_ADDRESS' })])

    expect((await patch(l, 'S05', { ...EDITOR, 'x-suger-access-via': 'mcp' }, { outsideCounsel: true })).status).toBe(403)
  })
})

describe('the holder view switch', () => {
  it('turns every holder off until an app admin turns it on again', async () => {
    const l = await ledgerHarness({ emails: { S04: 's04.home@example.test' } })
    const version = async () => (await getJson<{ version: number }>(l, l.sa, '')).version
    expect((await l.api('POST', l.path('/kill-switches'), EDITOR, { version: await version(), holderViewOff: true })).status).toBe(403)
    const off = await l.api('POST', l.path('/kill-switches'), l.rw, { version: await version(), holderViewOff: true })
    expect(off.status).toBe(200)
    expect(await off.json()).toMatchObject({ settings: { holderView: { off: true } } })
    expect(await matches(l, 's04.home@example.test')).toEqual([])
    expect((await l.api('GET', '/api/portal/overview', holderIdentity('s04.home@example.test'))).status).toBe(404)
    expect((await stakeholder(l, 'S04')).portalState).toBe('holder_view_off')
    const audit = await l.db.prepare("SELECT details FROM audit_events WHERE org_id = ? AND action = 'system.kill_switch_changed' ORDER BY org_seq DESC LIMIT 1")
      .bind(l.orgId).first<{ details: string }>()
    expect(JSON.parse(audit!.details)).toMatchObject({ summary: 'Holder view turned off', holderViewOff: { from: false, to: true } })

    expect((await l.api('POST', l.path('/kill-switches'), l.rw, { version: await version(), holderViewOff: false })).status).toBe(200)
    expect(await matches(l, 's04.home@example.test')).toEqual([l.id('S04')])
  })
})
