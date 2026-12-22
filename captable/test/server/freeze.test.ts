import { describe, expect, it } from 'vitest'
import { api } from '../../src/app/shared/index.ts'
import { consoleHeaders } from '../support/server-harness.ts'
import { count, errorOf, getJson, ledgerHarness, type LedgerHarness } from '../support/ledger-helpers.ts'

// The incident freeze: an app admin freezes a company's records; every write but the routes marked
// `whileFrozen` answers 403 org_read_only, audited; due work waits on every path; reads and verification go on.

const EDITOR = consoleHeaders({ userId: 'editor-user', role: 'EDITOR', email: 'editor@example.test', name: 'Editor Example' })

async function setFreeze(l: LedgerHarness, on: boolean, identity = l.sa, key = `freeze-${on}-${Math.random().toString(36).slice(2)}`) {
  const org = await getJson<api.Org>(l, l.sa, '')
  return l.api('POST', l.path('/kill-switches'), identity, { version: org.version, incidentReadOnly: on }, { 'Idempotency-Key': key })
}

async function schedule(l: LedgerHarness, label: string, date: string): Promise<string> {
  const body = { stakeholderId: l.id(label), terminationDate: date, terminationType: 'voluntary' }
  const dry = await l.api('POST', l.path('/commands/schedule-termination?dryRun=true'), l.rw, body)
  const shown = await dry.json() as api.ScheduleTerminationResponse
  const response = await l.api('POST', l.path('/commands/schedule-termination'), l.rw, { ...body, expectedDiffSha256: shown.preview.diffSha256, acknowledge: [] })
  expect(response.status).toBe(200)
  return (await response.json() as api.ScheduleTerminationResponse).scheduledTerminationId!
}

describe('the incident freeze', () => {
  it('refuses every write while it is on, audited, and lets them through again once it is lifted', async () => {
    const l = await ledgerHarness()
    const frozen = await setFreeze(l, true)
    expect(frozen.status, await frozen.clone().text()).toBe(200)
    expect((await frozen.json() as api.Org).settings.incident).toEqual({ readOnly: true })
    const audit = await l.db.prepare("SELECT details FROM audit_events WHERE org_id = ? AND action = 'system.kill_switch_changed'").bind(l.orgId).first<string>('details')
    expect(JSON.parse(audit!)).toEqual({ summary: 'Records frozen for an incident', incidentReadOnly: { from: false, to: true } })

    const org = await getJson<api.Org>(l, l.sa, '')
    const writes: [string, string, Record<string, unknown> | undefined][] = [
      ['PATCH', '', { version: org.version, displayName: 'Acme Frozen' }],
      ['POST', '/stakeholders', { kind: 'individual', displayName: 'Synthetic Holder', relationship: 'employee' }],
      ['POST', '/commands/schedule-termination?dryRun=true', { stakeholderId: l.id('S14'), terminationDate: '2026-12-04', terminationType: 'voluntary' }],
      ['POST', '/process-due', undefined],
    ]
    for (const [method, suffix, body] of writes) {
      const response = await l.api(method, l.path(suffix), l.sa, body, { 'Idempotency-Key': `frozen-write-${suffix.length}` })
      expect(response.status, `${method} ${suffix}`).toBe(403)
      expect(errorOf(await response.json()), `${method} ${suffix}`).toMatchObject({ code: 'forbidden', reason: 'org_read_only', message: api.FREEZE_TEXT.incident })
    }
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM audit_events WHERE org_id = ? AND action = 'access.denied' AND reason = 'org_read_only'", l.orgId)).toBe(writes.length)

    // Reads, previews and verification go on.
    expect((await l.api('GET', l.path('/dashboard'), l.ro)).status).toBe(200)
    expect((await l.api('POST', `/api/admin/orgs/${l.orgId}/verify-ledger`, l.sa, undefined, { 'Idempotency-Key': 'verify-while-frozen' })).status).toBe(200)

    expect((await setFreeze(l, false)).status).toBe(200)
    const after = await getJson<api.Org>(l, l.sa, '')
    expect((await l.api('PATCH', l.path(''), l.sa, { version: after.version, displayName: 'Acme Thawed' }, { 'Idempotency-Key': 'thawed-rename' })).status).toBe(200)
  })

  it('is an app admin\'s alone, and never set with a PATCH of the company', async () => {
    const l = await ledgerHarness()
    expect((await setFreeze(l, true, EDITOR)).status).toBe(403)
    const org = await getJson<api.Org>(l, l.sa, '')
    const patched = await l.api('PATCH', l.path(''), l.sa, { version: org.version, settings: { incident: { readOnly: true } } }, { 'Idempotency-Key': 'patch-the-freeze' })
    expect(patched.status).toBe(400)
    expect((await getJson<api.Org>(l, l.sa, '')).settings.incident.readOnly).toBe(false)
    // A stale version is refused like any stale edit.
    const stale = await l.api('POST', l.path('/kill-switches'), l.sa, { version: org.version + 5, incidentReadOnly: true }, { 'Idempotency-Key': 'stale-freeze' })
    expect(stale.status).toBe(409)
  })

  it('holds due work on the dashboard while frozen', async () => {
    const l = await ledgerHarness()
    const id = await schedule(l, 'S14', '2026-12-04')
    expect((await setFreeze(l, true)).status).toBe(200)
    l.clock.time = Date.UTC(2026, 11, 4, 9)
    expect((await l.api('GET', l.path('/dashboard'), l.sa)).status).toBe(200)
    expect(await l.db.prepare('SELECT status FROM scheduled_terminations WHERE id = ?').bind(id).first<string>('status')).toBe('SCHEDULED')
    expect((await setFreeze(l, false)).status).toBe(200)
    expect((await l.api('GET', l.path('/dashboard'), l.sa)).status).toBe(200)
    expect(await l.db.prepare('SELECT status FROM scheduled_terminations WHERE id = ?').bind(id).first<string>('status')).toBe('APPLIED')
  })
})
