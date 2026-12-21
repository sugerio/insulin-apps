import { describe, expect, it } from 'vitest'
import type { api } from '../../src/app/shared/index.ts'
import { consoleHeaders } from '../support/server-harness.ts'
import { getJson, ledgerHarness, type LedgerHarness } from '../support/ledger-helpers.ts'

// Company › Signatories (routes/signatories.ts): an app admin adds the officers who sign for the company, and gives one,
// imported or not, the address e-signing sends the company's signing link to. Both writes are app-admin only, stay in
// a browser, carry the version read, and are audited.

const IMPORTED = '00000000-0000-4000-8000-000000000301'
const EDITOR = consoleHeaders({ userId: 'editor-user', role: 'EDITOR', email: 'editor@example.test', name: 'Editor Example' })
const ADMIN_MCP = consoleHeaders({ userId: 'admin-user', role: 'ADMIN', email: 'admin@example.test', name: 'Admin Example', via: 'mcp' })

async function seedImported(l: LedgerHarness) {
  await l.db.prepare(
    `INSERT INTO org_signatories (id, org_id, name, title, capabilities, active, created_at, updated_at, pulley_id)
     VALUES (?, ?, 'Morgan Vale', 'Chief Executive Officer', '["options_signatory","certificate_primary"]', 1, ?, ?, 'sig-1')`,
  ).bind(IMPORTED, l.orgId, l.clock.time, l.clock.time).run()
}

async function audits(l: LedgerHarness) {
  const { results } = await l.db.prepare(
    "SELECT action, target_id, details FROM audit_events WHERE org_id = ? AND action LIKE 'signatory.%' ORDER BY org_seq",
  ).bind(l.orgId).all<{ action: string; target_id: string; details: string }>()
  return results.map((row) => ({ action: row.action, target: row.target_id, ...JSON.parse(row.details) as Record<string, unknown> }))
}

describe('signatory writes', () => {
  it('lets an app admin add one and give an imported one an e-mail, audited, active first', async () => {
    const l = await ledgerHarness()
    await seedImported(l)
    expect((await getJson<api.OrgSignatoryList>(l, l.ro, '/signatories')).items).toEqual([
      { id: IMPORTED, name: 'Morgan Vale', title: 'Chief Executive Officer', email: null, capabilities: ['options_signatory', 'certificate_primary'], active: true, importedFromPulley: true, version: 1 },
    ])

    const created = await l.api('POST', l.path('/signatories'), l.sa, { name: ' Casey Officer ', title: 'Chief Technology Officer', email: 'Casey.Officer@Example.Test' })
    expect(created.status, await created.clone().text()).toBe(201)
    const casey = await created.json() as api.OrgSignatory
    expect(casey).toMatchObject({ name: 'Casey Officer', email: 'casey.officer@example.test', capabilities: ['options_signatory'], active: true, importedFromPulley: false, version: 1 })

    const patched = await l.api('PATCH', l.path(`/signatories/${IMPORTED}`), l.rw, { version: 1, email: 'morgan.vale@example.test', title: null })
    expect(patched.status, await patched.clone().text()).toBe(200)
    expect(await patched.json()).toMatchObject({ email: 'morgan.vale@example.test', title: null, importedFromPulley: true, version: 2 })
    const retired = await l.api('PATCH', l.path(`/signatories/${casey.id}`), l.rw, { version: 1, active: false })
    expect(await retired.json()).toMatchObject({ active: false, version: 2 })

    const list = await getJson<api.OrgSignatoryList>(l, l.ro, '/signatories')
    expect(list.items.map((item) => [item.name, item.email, item.active])).toEqual([
      ['Morgan Vale', 'morgan.vale@example.test', true],
      ['Casey Officer', 'casey.officer@example.test', false],
    ])
    expect(await audits(l)).toEqual([
      { action: 'signatory.created', target: casey.id, capabilities: ['options_signatory'], summary: 'Company signatory added' },
      { action: 'signatory.updated', target: IMPORTED, fields: ['title', 'email'], summary: 'Company signatory changed' },
      { action: 'signatory.updated', target: casey.id, fields: ['active'], summary: 'Company signatory changed' },
    ])
  })

  it('refuses a stale change, an unknown signatory, an editor, and an AI client', async () => {
    const l = await ledgerHarness()
    await seedImported(l)
    expect((await l.api('PATCH', l.path(`/signatories/${IMPORTED}`), l.rw, { version: 1, name: 'Morgan A. Vale' })).status).toBe(200)
    const stale = await l.api('PATCH', l.path(`/signatories/${IMPORTED}`), l.rw, { version: 1, title: null })
    expect(stale.status).toBe(409)
    expect(await stale.json()).toMatchObject({ error: { code: 'conflict', reason: 'stale_version' } })
    expect((await l.api('PATCH', l.path('/signatories/00000000-0000-4000-8000-000000000399'), l.rw, { version: 1, active: false })).status).toBe(404)
    expect((await l.api('POST', l.path('/signatories'), EDITOR, { name: 'Not Allowed', email: 'not.allowed@example.test' })).status).toBe(403)
    const mcp = await l.api('POST', l.path('/signatories'), ADMIN_MCP, { name: 'Agent Officer', email: 'agent.officer@example.test' })
    expect(mcp.status).toBe(403)
    expect((await getJson<api.OrgSignatoryList>(l, l.ro, '/signatories')).items.map((item) => [item.name, item.title, item.version])).toEqual([
      ['Morgan A. Vale', 'Chief Executive Officer', 2],
    ])
  })
})
