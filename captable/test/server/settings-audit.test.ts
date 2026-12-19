import { afterEach, describe, expect, it } from 'vitest'
import { describeAudit } from '../../src/app/server/lib/read/records.ts'
import { getJson, readHarness, type ReadHarness } from '../support/read-helpers.ts'

let harness: ReadHarness | undefined
afterEach(async () => { await harness?.close(); harness = undefined })

async function lastAudit(h: ReadHarness, action: string): Promise<Record<string, unknown>> {
  const row = await h.db.prepare('SELECT details FROM audit_events WHERE org_id = ? AND action = ? ORDER BY org_seq DESC LIMIT 1')
    .bind(h.orgId, action).first<{ details: string }>()
  return JSON.parse(row!.details) as Record<string, unknown>
}

describe('company settings', () => {
  it('records each changed field and settings section with its before and after values, personal ones by name only', async () => {
    harness = await readHarness()
    const org = await getJson<{ version: number; settings: { display: unknown } }>(harness, harness.owner, '')
    const response = await harness.api('PATCH', harness.path(''), harness.editor, {
      version: org.version, displayName: 'Acme Renamed', ein: '98-7654321',
      settings: { display: { shareDecimals: 2, priceDecimals: 4 }, companyContact: { name: 'Equity team', email: 'equity@example.test' } },
    })
    expect(response.status, await response.clone().text()).toBe(200)
    const details = await lastAudit(harness, 'organization.updated')
    expect(details.fields).toEqual({
      displayName: { from: 'Acme Robotics', to: 'Acme Renamed' },
      'settings.display': { from: org.settings.display, to: { shareDecimals: 2, priceDecimals: 4 } },
    })
    expect(details.redactedFields).toEqual(['ein', 'settings.companyContact'])
    expect(JSON.stringify(details)).not.toContain('98-7654321')
    expect(JSON.stringify(details)).not.toContain('equity@example.test')
  })

  it('lets only an app admin turn on automatic expiry, and anyone who records changes turn it back to report-only', async () => {
    harness = await readHarness()
    const version = async () => (await getJson<{ version: number }>(harness!, harness!.owner, '')).version
    const automatic = { expiry: { mode: 'automatic' } }
    const refused = await harness.api('PATCH', harness.path(''), harness.editor, { version: await version(), settings: automatic })
    expect(refused.status).toBe(403)
    expect(await refused.json()).toMatchObject({ error: { code: 'forbidden', message: 'Only an app admin turns on automatic expiry' } })
    expect((await harness.api('PATCH', harness.path(''), harness.admin, { version: await version(), settings: automatic })).status).toBe(200)
    expect(await lastAudit(harness, 'organization.updated')).toMatchObject({
      fields: { 'settings.expiry': { from: { mode: 'report_only' }, to: { mode: 'automatic' } } },
    })
    // Saving it again unchanged isn't turning it on.
    expect((await harness.api('PATCH', harness.path(''), harness.editor, { version: await version(), settings: automatic })).status).toBe(200)
    expect((await harness.api('PATCH', harness.path(''), harness.editor, { version: await version(), settings: { expiry: { mode: 'report_only' } } })).status).toBe(200)
  })
})

describe('stakeholder edits', () => {
  it("records the before and after of non-personal fields, and only whether personal ones are set", async () => {
    harness = await readHarness()
    const id = harness.id('S05')
    const current = await getJson<{ version: number }>(harness, harness.editor, `/stakeholders/${id}`)
    // Portal access is an app admin's override.
    const response = await harness.api('PATCH', harness.path(`/stakeholders/${id}`), harness.admin, {
      version: current.version, taxStatus: 'non_us', phone: '+1 555 0100', portalAccess: 'closed',
    })
    expect(response.status, await response.clone().text()).toBe(200)
    const details = await lastAudit(harness, 'stakeholder.updated')
    expect(details.fields).toMatchObject({ taxStatus: { to: 'non_us' }, portalAccess: { to: 'closed' }, phone: { to: 'set' } })
    expect(JSON.stringify(details)).not.toContain('555 0100')
  })
})

describe('audit descriptions', () => {
  it('reads an imported action in plain words when the event carries no summary of its own', () => {
    expect(describeAudit({ action: 'esign.envelope_sent', details: null })).toBe('Sent for signature')
    expect(describeAudit({ action: 'payment_instructions.confirmed', details: '{}' })).toBe('Payment instructions confirmed')
    expect(describeAudit({ action: 'esign.envelope_sent', details: JSON.stringify({ summary: 'Sent OPT-7 for signature' }) })).toBe('Sent OPT-7 for signature')
    expect(describeAudit({ action: 'something.new_here', details: null })).toBe('Something new here')
  })
})
