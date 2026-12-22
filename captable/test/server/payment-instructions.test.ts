import { afterEach, describe, expect, it } from 'vitest'
import { api } from '../../src/app/shared/index.ts'
import { renderNotification } from '../../src/app/server/lib/notifications/templates.ts'
import { consoleHeaders } from '../support/server-harness.ts'
import { getJson, readHarness, type ReadHarness } from '../support/read-helpers.ts'

let harness: ReadHarness | undefined
afterEach(async () => { await harness?.close(); harness = undefined })

const DETAILS = {
  bankName: 'Example Bank',
  beneficiaryName: 'Acme Robotics, Inc.',
  beneficiaryAddress: '1 Main Street',
  accountNumber: '000111222333',
  routingNumber: '021000021',
  iban: 'GB29NWBK60161331927766',
  swift: 'EXAMPLT1',
  referenceFormat: 'Holder name and grant number',
}
const REPLACEMENT = { ...DETAILS, bankName: 'Replacement Example Bank', accountNumber: '999888777666' }
const ADMIN_API = consoleHeaders({ userId: 'admin-user', role: 'ADMIN', email: 'admin@example.test', name: 'Admin Example', via: 'api' })

type Proposal = api.PaymentInstruction

async function propose(h: ReadHarness, identity: Record<string, string>, details = DETAILS): Promise<Proposal> {
  const response = await h.api('POST', h.path('/payment-instructions'), identity, { details })
  expect(response.status, await response.clone().text()).toBe(201)
  return api.paymentInstructionSchema.parse(await response.json())
}

async function decide(h: ReadHarness, identity: Record<string, string>, proposal: Proposal, action: 'confirm' | 'reject' | 'withdraw', extra: Record<string, unknown> = {}) {
  return h.api('POST', h.path(`/payment-instructions/${proposal.id}/${action}`), identity, { version: proposal.version, ...extra })
}

async function instructions(h: ReadHarness, identity: Record<string, string>) {
  return api.paymentInstructionsResponseSchema.parse(await getJson(h, identity, '/payment-instructions'))
}

async function holderRow(h: ReadHarness) {
  return h.db.prepare('SELECT details, updated_by, updated_at, version FROM payment_instructions WHERE org_id = ?').bind(h.orgId)
    .first<{ details: string; updated_by: string; updated_at: number; version: number }>()
}

describe('payment instructions change in two steps', () => {
  it('lets an app admin propose and confirm their own change, typing CONFIRM, and tells every app admin seen', async () => {
    harness = await readHarness()
    expect(await instructions(harness, harness.owner)).toEqual({ active: null, proposed: null, history: [] })
    // Both app admins have been seen, so both are told.
    await getJson(harness, harness.owner, '/api/me')
    const proposal = await propose(harness, harness.admin)
    expect(proposal).toMatchObject({ status: 'PROPOSED', details: DETAILS, proposedById: 'admin-user', version: 1, decidedBy: null })
    // Holders still see nothing: only a confirmation writes the active copy.
    expect(await holderRow(harness)).toBeNull()

    const refused = await decide(harness, harness.admin, proposal, 'confirm', { confirmation: 'confirm' })
    expect(refused.status).toBe(400)
    const confirmed = await decide(harness, harness.admin, proposal, 'confirm', { confirmation: 'CONFIRM' })
    expect(confirmed.status, await confirmed.clone().text()).toBe(200)
    expect(await confirmed.json()).toMatchObject({ id: proposal.id, status: 'ACTIVE', version: 2, decidedBy: 'Admin Example' })
    expect(await holderRow(harness)).toMatchObject({ updated_by: 'admin-user', version: 1 })
    expect(JSON.parse((await holderRow(harness))!.details)).toEqual(DETAILS)

    const mail = await harness.db.prepare(
      "SELECT to_email, params FROM notifications WHERE org_id = ? AND type = 'payment_instructions.changed' ORDER BY to_email",
    ).bind(harness.orgId).all<{ to_email: string; params: string }>()
    expect(mail.results.map((row) => row.to_email)).toEqual(['admin@example.test', 'owner@example.test'])
    const params = JSON.parse(mail.results[0]!.params) as Record<string, unknown>
    expect(params).toMatchObject({ proposedBy: 'Admin Example', confirmedBy: 'Admin Example' })
    // No bank details travel in mail.
    expect(JSON.stringify(mail.results)).not.toContain('000111222333')
    const rendered = renderNotification('payment_instructions.changed', mail.results[0]!.params, { link: (path) => `https://captable.example.test${path}`, contact: null })
    expect(rendered.subject).toBe('Acme Robotics: the payment instructions changed')
    expect(rendered.text).toContain('Admin Example proposed and confirmed new payment instructions for Acme Robotics.')
    expect(rendered.text).toContain('This message holds no bank details.')
    expect(rendered.text).toContain('https://captable.example.test/company#payment')
    expect(rendered.text).not.toContain('2333')
    expect(await harness.db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action IN ('payment_instructions.proposed', 'payment_instructions.confirmed')").first<number>('n')).toBe(2)
  })

  it('supersedes the active version on the next confirmation and keeps every version', async () => {
    harness = await readHarness()
    const first = await propose(harness, harness.admin)
    expect((await decide(harness, harness.admin, first, 'confirm', { confirmation: 'CONFIRM' })).status).toBe(200)
    const second = await propose(harness, harness.owner, REPLACEMENT)
    expect((await decide(harness, harness.admin, second, 'confirm', { confirmation: 'CONFIRM' })).status).toBe(200)
    const read = await instructions(harness, harness.owner)
    expect(read.active).toMatchObject({ id: second.id, details: REPLACEMENT, proposedBy: 'Owner Example', decidedBy: 'Admin Example' })
    expect(read.proposed).toBeNull()
    expect(read.history).toEqual([expect.objectContaining({ id: first.id, status: 'SUPERSEDED', version: 3, decidedBy: 'Admin Example' })])
    expect(JSON.parse((await holderRow(harness))!.details)).toEqual(REPLACEMENT)
    expect((await holderRow(harness))!.version).toBe(2)
    // The superseded version can't be confirmed again.
    expect((await decide(harness, harness.admin, { ...first, version: 3 }, 'confirm', { confirmation: 'CONFIRM' })).status).toBe(409)
  })

  it('lets only another app admin reject, with a reason, and only the proposer withdraw', async () => {
    harness = await readHarness()
    const proposal = await propose(harness, harness.admin)
    const own = await decide(harness, harness.admin, proposal, 'reject', { note: 'Wrong account' })
    expect(own.status).toBe(403)
    expect(await own.json()).toMatchObject({ error: { code: 'forbidden', reason: 'four_eyes_required' } })
    const other = await decide(harness, harness.owner, proposal, 'withdraw')
    expect(other.status).toBe(403)
    expect(await other.json()).toMatchObject({ error: { code: 'forbidden', reason: 'proposer_only' } })
    expect(await harness.db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action = 'access.denied' AND target_type = 'payment_instruction'").first<number>('n')).toBe(2)
    expect((await decide(harness, harness.owner, proposal, 'reject', { note: '' })).status).toBe(400)
    const rejected = await decide(harness, harness.owner, proposal, 'reject', { note: 'The account number does not match the letter' })
    expect(rejected.status, await rejected.clone().text()).toBe(200)
    expect(await rejected.json()).toMatchObject({ status: 'REJECTED', decisionNote: 'The account number does not match the letter', decidedBy: 'Owner Example' })

    const again = await propose(harness, harness.admin, REPLACEMENT)
    const withdrawn = await decide(harness, harness.admin, again, 'withdraw')
    expect(withdrawn.status).toBe(200)
    expect(await withdrawn.json()).toMatchObject({ status: 'WITHDRAWN', decidedBy: 'Admin Example' })
    // A decided proposal is decided once.
    expect((await decide(harness, harness.owner, again, 'reject', { note: 'Too late' })).status).toBe(409)
    const read = await instructions(harness, harness.owner)
    expect(read.active).toBeNull()
    expect(read.history.map((row) => row.status)).toEqual(['WITHDRAWN', 'REJECTED'])
    expect(await holderRow(harness)).toBeNull()
  })

  it('keeps one change pending at a time and replays the same request', async () => {
    harness = await readHarness()
    const key = crypto.randomUUID()
    const first = await harness.api('POST', harness.path('/payment-instructions'), harness.admin, { details: DETAILS }, { 'Idempotency-Key': key })
    expect(first.status).toBe(201)
    const replay = await harness.api('POST', harness.path('/payment-instructions'), harness.admin, { details: DETAILS }, { 'Idempotency-Key': key })
    expect(replay.status).toBe(201)
    expect(replay.headers.get('Idempotent-Replay')).toBe('true')
    const recorded = await first.json() as Proposal
    expect(await replay.json()).toEqual(recorded)
    const second = await harness.api('POST', harness.path('/payment-instructions'), harness.owner, { details: REPLACEMENT })
    expect(second.status).toBe(409)
    expect(await second.json()).toMatchObject({ error: { code: 'conflict', reason: 'state_changed' } })
    expect(await harness.db.prepare('SELECT COUNT(*) AS n FROM payment_instruction_proposals').first<number>('n')).toBe(1)
    const stale = await decide(harness, harness.owner, { ...recorded, version: 2 }, 'confirm', { confirmation: 'CONFIRM' })
    expect(stale.status).toBe(409)
  })

  it('refuses an Editor, a View-only person and an API client, masks bank details for all but app admins, and validates', async () => {
    harness = await readHarness()
    const proposal = await propose(harness, harness.admin)
    for (const identity of [harness.editor, harness.reader]) {
      expect((await harness.api('POST', harness.path('/payment-instructions'), identity, { details: REPLACEMENT })).status).toBe(403)
      expect((await decide(harness, identity, proposal, 'confirm', { confirmation: 'CONFIRM' })).status).toBe(403)
    }
    for (const action of ['confirm', 'reject', 'withdraw'] as const) {
      const response = await decide(harness, ADMIN_API, proposal, action, { confirmation: 'CONFIRM', note: 'x' })
      expect(response.status, action).toBe(403)
    }
    expect((await harness.api('POST', harness.path('/payment-instructions'), ADMIN_API, { details: REPLACEMENT })).status).toBe(403)
    expect((await decide(harness, harness.admin, proposal, 'confirm', { confirmation: 'CONFIRM' })).status).toBe(200)
    for (const identity of [harness.editor, harness.reader]) {
      expect((await instructions(harness, identity)).active?.details).toMatchObject({ accountNumber: '••••2333', iban: '••••7766', routingNumber: '021000021' })
    }
    expect((await instructions(harness, harness.owner)).active?.details).toEqual(DETAILS)
    // Holders pay to the full details.
    const invalid = await harness.api('POST', harness.path('/payment-instructions'), harness.owner, {
      details: { ...DETAILS, routingNumber: 'not-a-routing-number' },
    })
    expect(invalid.status).toBe(400)
    expect(await invalid.json()).toMatchObject({ error: { code: 'validation_failed' } })
  })

  it('writes the active copy only from a confirmed proposal, and never changes or deletes a version', async () => {
    harness = await readHarness()
    await expect(harness.db.prepare(
      "INSERT INTO payment_instructions (org_id, details, updated_by, updated_at) VALUES (?, '{}', 'admin-user', 1)",
    ).bind(harness.orgId).run()).rejects.toThrow(/only by confirming a proposal/)
    const proposal = await propose(harness, harness.admin)
    expect((await decide(harness, harness.admin, proposal, 'confirm', { confirmation: 'CONFIRM' })).status).toBe(200)
    await expect(harness.db.prepare("UPDATE payment_instructions SET details = '{}', version = version + 1 WHERE org_id = ?").bind(harness.orgId).run())
      .rejects.toThrow(/only by confirming a proposal/)
    await expect(harness.db.prepare("UPDATE payment_instruction_proposals SET details = '{}', version = version + 1 WHERE id = ?").bind(proposal.id).run())
      .rejects.toThrow(/never change|illegal payment instruction transition/)
    await expect(harness.db.prepare("UPDATE payment_instruction_proposals SET status = 'PROPOSED', decided_by = NULL, decided_at = NULL, version = version + 1 WHERE id = ?").bind(proposal.id).run())
      .rejects.toThrow(/illegal payment instruction transition|CHECK/)
    await expect(harness.db.prepare('DELETE FROM payment_instruction_proposals WHERE id = ?').bind(proposal.id).run())
      .rejects.toThrow(/never deleted/)
  })
})
