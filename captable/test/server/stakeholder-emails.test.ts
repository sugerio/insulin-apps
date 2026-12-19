import { describe, expect, it } from 'vitest'
import { api } from '../../src/app/shared/index.ts'
import { consoleHeaders } from '../support/server-harness.ts'
import {
  ADMIN_EMAIL, commit, errorOf, getJson, holderIdentity, ledgerHarness, linkAdmin, type Identity, type LedgerHarness,
} from '../support/ledger-helpers.ts'

// What each stakeholder address is for (lib/access/stakeholder-email.ts): an address signs a member in as the
// stakeholder only when it is for signing in, and a company address only as an individual's own; mail about a holder's
// equity skips addresses that only sign in; a recovery address waits a day unless an app admin waives the wait; an
// individual's own address is changed in one step; and, while the company has e-mail domains, an individual keeps one
// company and one personal address.

const DOMAINS = { access: { companyEmailDomains: ['acme.example'], holderWindow: false } }
const DAY = 24 * 60 * 60 * 1000
const EDITOR: Identity = consoleHeaders({ userId: 'editor-user', role: 'EDITOR', email: 'editor@example.test', name: 'Editor Example' })

function emailsPath(l: LedgerHarness, label: string, suffix = '') {
  return l.path(`/stakeholders/${l.id(label)}/emails${suffix}`)
}

async function addEmail(l: LedgerHarness, label: string, body: Record<string, unknown>, identity: Identity = l.sa) {
  return l.api('POST', emailsPath(l, label), identity, body)
}

async function added(l: LedgerHarness, label: string, body: Record<string, unknown>): Promise<api.StakeholderEmail> {
  const response = await addEmail(l, label, body)
  const json = await response.json() as api.StakeholderEmail
  expect(response.status, JSON.stringify(json)).toBe(201)
  return json
}

async function emailId(l: LedgerHarness, label: string, email: string): Promise<string> {
  const row = await l.db.prepare('SELECT id FROM stakeholder_emails WHERE org_id = ? AND stakeholder_id = ? AND email = ? AND removed_at IS NULL')
    .bind(l.orgId, l.id(label), email).first<{ id: string }>()
  return row!.id
}

/** The stakeholders a member with this e-mail holds as, or null when the address signs no one in. */
async function signsInAs(l: LedgerHarness, email: string): Promise<string[] | null> {
  const response = await l.api('GET', '/api/portal/overview', holderIdentity(email))
  if (response.status === 404) return null
  expect(response.status).toBe(200)
  const overview = await response.json() as api.PortalOverview
  return [...new Set(overview.holdings.map((holding) => holding.stakeholderId))].sort()
}

async function lastAudit(l: LedgerHarness, action: string): Promise<{ details: Record<string, unknown>; reason: string | null }> {
  const row = await l.db.prepare('SELECT details, reason FROM audit_events WHERE org_id = ? AND action = ? ORDER BY org_seq DESC LIMIT 1')
    .bind(l.orgId, action).first<{ details: string; reason: string | null }>()
  return { details: JSON.parse(row!.details) as Record<string, unknown>, reason: row!.reason }
}

async function mailTo(l: LedgerHarness, type: string): Promise<{ to_email: string; change: unknown }[]> {
  const { results } = await l.db.prepare('SELECT to_email, params FROM notifications WHERE org_id = ? AND type = ? ORDER BY to_email, params')
    .bind(l.orgId, type).all<{ to_email: string; params: string }>()
  return results.map((row) => ({ to_email: row.to_email, change: (JSON.parse(row.params) as { change?: unknown }).change }))
}

describe('signing in by what an address is for', () => {
  it('matches addresses for signing in, of any kind, and keeps rows from before purposes matching as they did', async () => {
    const l = await ledgerHarness({ emails: { S04: 's04.home@example.test' } })
    // A row from before purposes: the stakeholder's own address signs in.
    expect(await signsInAs(l, 's04.home@example.test')).toEqual([l.id('S04')])

    expect(await added(l, 'S05', { email: 'adviser@example.test', kind: 'contact', contactName: 'Synthetic Adviser', purpose: 'both' }))
      .toMatchObject({ purpose: 'both', canSignIn: true, addedReason: 'admin', usableFrom: null })
    expect(await signsInAs(l, 'adviser@example.test')).toEqual([l.id('S05')])

    // A contact's address without a purpose gets notices only, as before.
    expect(await added(l, 'S05', { email: 'assistant@example.test', kind: 'contact', contactName: 'Synthetic Assistant' }))
      .toMatchObject({ purpose: 'notices', canSignIn: false })
    expect(await signsInAs(l, 'assistant@example.test')).toBeNull()

    await added(l, 'S06', { email: 's06.mail@example.test', purpose: 'notices' })
    expect(await signsInAs(l, 's06.mail@example.test')).toBeNull()
    await added(l, 'S06', { email: 's06.login@example.test', purpose: 'sign_in' })
    expect(await signsInAs(l, 's06.login@example.test')).toEqual([l.id('S06')])

    const row = await l.db.prepare('SELECT purpose, added_reason, added_by FROM stakeholder_emails WHERE email = ?')
      .bind('assistant@example.test').first()
    expect(row, 'an omitted purpose is stored as none, which reads by kind').toMatchObject({ purpose: null, added_reason: 'admin' })
  })

  it("signs a company address in only as an individual's own address", async () => {
    const l = await ledgerHarness({ settings: DOMAINS })
    const refused = await addEmail(l, 'S05', { email: 'colleague@acme.example', kind: 'contact', contactName: 'Synthetic Colleague', purpose: 'both' })
    expect(refused.status).toBe(400)
    expect(await refused.json()).toMatchObject({ error: { code: 'validation_failed', issues: [{ path: 'purpose' }] } })
    expect(await added(l, 'S05', { email: 'colleague@acme.example', kind: 'contact', contactName: 'Synthetic Colleague', purpose: 'notices' }))
      .toMatchObject({ canSignIn: false })

    // A row written before the company named its domains (an import, say) still doesn't sign in.
    await l.db.prepare(
      `INSERT INTO stakeholder_emails (id, org_id, stakeholder_id, email, kind, purpose, contact_name, created_at)
       VALUES (?, ?, ?, 'manager@acme.example', 'contact', 'both', 'Synthetic Manager', ?)`,
    ).bind(crypto.randomUUID(), l.orgId, l.id('S06'), l.clock.time).run()
    expect(await signsInAs(l, 'manager@acme.example')).toBeNull()

    expect(await added(l, 'S04', { email: 's04@acme.example' })).toMatchObject({ purpose: 'both', canSignIn: true })
    expect(await signsInAs(l, 's04@acme.example')).toEqual([l.id('S04')])

    const institution = await l.api('POST', l.path('/stakeholders'), l.sa, {
      kind: 'institution', displayName: 'Synthetic Fund LP', relationship: 'investor',
      emails: [{ email: 'fund@acme.example', kind: 'self' }],
    })
    expect(institution.status).toBe(400)
    expect(await institution.json()).toMatchObject({ error: { code: 'validation_failed', issues: [{ path: 'emails.0.purpose' }] } })
  })

  it('never lets outside counsel sign in with a company address', async () => {
    const l = await ledgerHarness({ settings: DOMAINS })
    await l.db.prepare('UPDATE stakeholders SET outside_counsel = 1, version = version + 1 WHERE org_id = ? AND id = ?').bind(l.orgId, l.id('S06')).run()
    const refused = await addEmail(l, 'S06', { email: 'counsel@acme.example' })
    expect(refused.status).toBe(422)
    expect(errorOf(await refused.json())).toMatchObject({ code: 'invariant_violation', violations: [{ code: 'OUTSIDE_COUNSEL_COMPANY_ADDRESS' }] })
    await added(l, 'S06', { email: 'counsel@example.test' })
  })

  it("sends mail about a holder's equity to every address but those that only sign in", async () => {
    const l = await ledgerHarness({ emails: { S10: 's10.home@example.test' } })
    await added(l, 'S10', { email: 's10.login@example.test', purpose: 'sign_in' })
    await added(l, 'S10', { email: 's10.adviser@example.test', kind: 'contact', contactName: 'Synthetic Adviser', purpose: 'notices' })
    await commit(l, l.rw, 'terminate-stakeholder', {
      stakeholderId: l.id('S10'), terminationDate: '2026-10-21', terminationType: 'voluntary',
    })
    expect((await mailTo(l, 'stakeholder.exit_summary')).map((row) => row.to_email))
      .toEqual(['s10.adviser@example.test', 's10.home@example.test'])
  })
})

describe('a recovery address', () => {
  it('signs in a day after it is added, with the evidence kept as the audit reason', async () => {
    const l = await ledgerHarness({ emails: { S04: 's04.home@example.test' } })
    const now = l.clock.time
    const email = await added(l, 'S04', { email: 's04.new@example.test', recovery: { evidenceNote: 'Checked on a video call against the hire record' } })
    expect(email).toMatchObject({ addedReason: 'recovery', usableFrom: now + DAY, canSignIn: true })
    expect(await signsInAs(l, 's04.new@example.test')).toBeNull()
    expect(await lastAudit(l, 'stakeholder_email.added')).toEqual({
      details: { stakeholderId: l.id('S04'), kind: 'self', purpose: 'both', addedReason: 'recovery' },
      reason: 'Checked on a video call against the hire record',
    })
    l.clock.time = now + DAY - 1
    expect(await signsInAs(l, 's04.new@example.test')).toBeNull()
    l.clock.time = now + DAY
    expect(await signsInAs(l, 's04.new@example.test')).toEqual([l.id('S04')])
  })

  it('signs in at once when an app admin waives the wait in a browser, never on their own record', async () => {
    const l = await ledgerHarness({ emails: { S04: 's04.home@example.test' } })
    const email = await added(l, 'S04', { email: 's04.new@example.test', recovery: { evidenceNote: 'Checked on a video call' } })
    const waive = (identity: Identity, note = 'The holder needs it today') =>
      l.api('POST', emailsPath(l, 'S04', `/${email.id}/waive-delay`), identity, { note })

    expect((await waive(EDITOR)).status).toBe(403)
    expect((await waive(l.ro)).status).toBe(403)
    expect((await waive({ ...l.rw, 'x-suger-access-via': 'mcp' })).status).toBe(403)
    const linkId = await linkAdmin(l.db, l.orgId, ADMIN_EMAIL, l.id('S04'))
    const selfDealing = await waive(l.rw)
    expect(selfDealing.status).toBe(403)
    expect(errorOf(await selfDealing.json()).code).toBe('self_dealing')
    await l.db.prepare('DELETE FROM admin_stakeholder_links WHERE id = ?').bind(linkId).run()
    expect(await signsInAs(l, 's04.new@example.test')).toBeNull()

    const waived = await waive(l.rw)
    expect(waived.status).toBe(200)
    expect(await waived.json()).toMatchObject({ id: email.id, usableFrom: l.clock.time, addedBy: 'Owner Example' })
    expect(await signsInAs(l, 's04.new@example.test')).toEqual([l.id('S04')])
    expect(await lastAudit(l, 'stakeholder_email.delay_waived')).toEqual({
      details: { stakeholderId: l.id('S04') }, reason: 'The holder needs it today',
    })
    const again = await waive(l.rw)
    expect(again.status).toBe(409)
  })

  it('is refused on an address that has no wait', async () => {
    const l = await ledgerHarness({ emails: { S04: 's04.home@example.test' } })
    const id = await emailId(l, 'S04', 's04.home@example.test')
    expect((await l.api('POST', emailsPath(l, 'S04', `/${id}/waive-delay`), l.rw, { note: 'No wait here' })).status).toBe(409)
  })
})

describe("changing an individual's own address", () => {
  it('replaces it in one step, keeping what it is for, and tells both addresses', async () => {
    const l = await ledgerHarness({ emails: { S04: 's04.home@example.test' } })
    const oldId = await emailId(l, 'S04', 's04.home@example.test')
    const response = await l.api('POST', emailsPath(l, 'S04', `/${oldId}/change`), l.rw, { email: 's04.moved@example.test', reason: 'New personal mailbox' })
    const body = await response.json() as api.StakeholderEmail
    expect(response.status, JSON.stringify(body)).toBe(200)
    expect(body).toMatchObject({ email: 's04.moved@example.test', kind: 'self', purpose: 'both', addedReason: 'admin', removedAt: null })

    const rows = await l.db.prepare('SELECT email, purpose, removed_at FROM stakeholder_emails WHERE stakeholder_id = ? ORDER BY created_at, email')
      .bind(l.id('S04')).all<{ email: string; purpose: string | null; removed_at: number | null }>()
    expect(rows.results).toEqual([
      { email: 's04.home@example.test', purpose: null, removed_at: l.clock.time },
      { email: 's04.moved@example.test', purpose: null, removed_at: null },
    ])
    expect(await signsInAs(l, 's04.home@example.test')).toBeNull()
    expect(await signsInAs(l, 's04.moved@example.test')).toEqual([l.id('S04')])
    expect(await mailTo(l, 'holder.email_changed')).toEqual([
      { to_email: 's04.home@example.test', change: 'added' },
      { to_email: 's04.home@example.test', change: 'removed' },
      { to_email: 's04.moved@example.test', change: 'added' },
      { to_email: 's04.moved@example.test', change: 'removed' },
    ])
    expect(await lastAudit(l, 'stakeholder_email.removed')).toEqual({
      details: { stakeholderId: l.id('S04'), kind: 'self', purpose: 'both', replacementId: body.id }, reason: 'New personal mailbox',
    })
    expect(await lastAudit(l, 'stakeholder_email.added')).toEqual({
      details: { stakeholderId: l.id('S04'), kind: 'self', purpose: 'both', addedReason: 'admin', replacedId: oldId },
      reason: 'New personal mailbox',
    })
  })

  it("refuses a contact's address, the same address, and a recovery address still waiting", async () => {
    const l = await ledgerHarness({ emails: { S04: 's04.home@example.test' } })
    const contact = await added(l, 'S04', { email: 'assistant@example.test', kind: 'contact', contactName: 'Synthetic Assistant' })
    const change = (id: string, email: string) => l.api('POST', emailsPath(l, 'S04', `/${id}/change`), l.rw, { email, reason: 'Moved' })
    expect((await change(contact.id, 'assistant2@example.test')).status).toBe(400)
    expect((await change(await emailId(l, 'S04', 's04.home@example.test'), 's04.home@example.test')).status).toBe(400)
    const recovery = await added(l, 'S04', { email: 's04.new@example.test', recovery: { evidenceNote: 'Checked on a video call' } })
    expect((await change(recovery.id, 's04.newer@example.test')).status).toBe(409)
    expect((await change(crypto.randomUUID(), 's04.newer@example.test')).status).toBe(404)
  })
})

describe('one company and one personal address', () => {
  it('limits an individual only while the company has e-mail domains', async () => {
    const free = await ledgerHarness({ emails: { S04: 's04.home@example.test' } })
    await added(free, 'S04', { email: 's04.other@example.test' })
    await added(free, 'S04', { email: 's04.third@example.test' })
  })

  it('refuses a second address of a type, and a change to the other type', async () => {
    const l = await ledgerHarness({ emails: { S04: 's04.home@example.test' }, settings: DOMAINS })
    const second = await addEmail(l, 'S04', { email: 's04.other@example.test' })
    expect(second.status).toBe(400)
    expect(await second.json()).toMatchObject({ error: { message: 'This individual already has a personal e-mail' } })
    await added(l, 'S04', { email: 's04@acme.example' })
    expect(await (await addEmail(l, 'S04', { email: 's04.two@acme.example' })).json())
      .toMatchObject({ error: { message: 'This individual already has a company e-mail' } })
    // A contact's address has no type.
    await added(l, 'S04', { email: 'assistant@example.test', kind: 'contact', contactName: 'Synthetic Assistant' })

    const personal = await emailId(l, 'S04', 's04.home@example.test')
    const change = (email: string) => l.api('POST', emailsPath(l, 'S04', `/${personal}/change`), l.rw, { email, reason: 'Moved' })
    const crossed = await change('s04.three@acme.example')
    expect(crossed.status).toBe(400)
    expect(await crossed.json()).toMatchObject({ error: { message: 'This is the personal e-mail' } })
    expect((await change('s04.moved@example.test')).status).toBe(200)
  })

  it('blocks a merge that would leave the record with two of a type', async () => {
    const l = await ledgerHarness({ emails: { S04: 's04.home@example.test', S05: 's05.home@example.test' }, settings: DOMAINS })
    const body = { mergedStakeholderId: l.id('S05'), survivingStakeholderId: l.id('S04'), reason: 'Two records for one synthetic person' }
    const dry = await l.api('POST', l.path('/commands/merge-stakeholders?dryRun=true'), l.sa, body)
    const preview = await dry.json() as api.CommandResult
    expect(preview.stakeholderMerge?.blockingItems).toContainEqual(expect.objectContaining({ type: 'duplicate_email_type' }))
  })
})

describe('the company e-mail domains', () => {
  it('are changed only by an app admin, in a browser, with the change audited', async () => {
    const l = await ledgerHarness()
    const version = async () => (await getJson<{ version: number }>(l, l.sa, '')).version
    const settings = { access: { companyEmailDomains: ['Acme.Example'], holderWindow: false } }
    const editor = await l.api('PATCH', l.path(''), EDITOR, { version: await version(), settings })
    expect(editor.status).toBe(403)
    expect(errorOf(await editor.json())).toMatchObject({ code: 'forbidden' })
    expect((await l.api('PATCH', l.path(''), { ...l.rw, 'x-suger-access-via': 'mcp' }, { version: await version(), settings })).status).toBe(403)

    const saved = await l.api('PATCH', l.path(''), l.rw, { version: await version(), settings })
    expect(saved.status, await saved.clone().text()).toBe(200)
    expect(await saved.json()).toMatchObject({ settings: { access: { companyEmailDomains: ['acme.example'], holderWindow: false } } })
    expect((await lastAudit(l, 'organization.updated')).details).toMatchObject({
      fields: { 'settings.access': { from: { companyEmailDomains: [], holderWindow: false }, to: { companyEmailDomains: ['acme.example'], holderWindow: false } } },
    })
    // Saving the domains unchanged, with the other settings, is open to anyone who records changes.
    expect((await l.api('PATCH', l.path(''), EDITOR, { version: await version(), settings })).status).toBe(200)
  })

  it('are not set when a company is created', () => {
    const setup = { orgKey: 'second-co', legalName: 'Synthetic Second Co, Inc.', displayName: 'Synthetic Second Co', timezone: 'America/Los_Angeles' }
    expect(api.createOrgRequestSchema.safeParse(setup).success).toBe(true)
    expect(api.createOrgRequestSchema.safeParse({ ...setup, settings: { access: { companyEmailDomains: ['second.example'] } } }).success).toBe(false)
  })
})
