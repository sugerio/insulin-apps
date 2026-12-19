import { describe, expect, it } from 'vitest'
import type { api } from '../../src/app/shared/index.ts'
import type { MailEnv } from '../../src/app/server/lib/notifications/relay.ts'
import { appRequestWithDatabase } from '../support/server-harness.ts'
import {
  addDocument,
  commit,
  getJson,
  ledgerHarness,
  VS1_TEMPLATE_ID,
  type LedgerHarness,
} from '../support/ledger-helpers.ts'

// Mail to holders about their equity, written in the batch of the change it tells them about: the exit summary of a
// termination, an exercise recorded, the correction notice of a reversal of either, and the notice of a changed sign-in
// e-mail. The first three are held while the company's holder-mail hold is on; the e-mail notice never is.

const HOLD_OFF = { notifications: { hold: false } }

interface Mail { type: string; to_email: string; status: string; params: string; related_type: string | null; related_id: string | null }

async function mail(l: LedgerHarness, type?: string): Promise<(Omit<Mail, 'params'> & { params: Record<string, unknown> })[]> {
  const { results } = await l.db.prepare(
    `SELECT type, to_email, status, params, related_type, related_id FROM notifications
     WHERE org_id = ? AND (? IS NULL OR type = ?) ORDER BY type, to_email`,
  ).bind(l.orgId, type ?? null, type ?? null).all<Mail>()
  return results.map((row) => ({ ...row, params: JSON.parse(row.params) as Record<string, unknown> }))
}

function termination(l: LedgerHarness, label: string, extra: Record<string, unknown> = {}) {
  return { stakeholderId: l.id(label), terminationDate: '2026-10-21', terminationType: 'voluntary', ...extra }
}

async function exerciseBody(l: LedgerHarness) {
  return {
    securityId: l.id('OPT-1'),
    quantity: '10000',
    notice: { documentId: await addDocument(l.db, l.orgId, 'NOTICE_OF_EXERCISE'), receivedOn: '2026-10-20' },
    payment: { amount: '1000', receivedOn: '2026-10-20', method: 'ACH', reference: 'EX-OPT-1' },
    exerciseDate: '2026-10-20',
    fmv: { source: 'valuation', valuationId: l.id('V5') },
    tax: { treatment: 'W2' },
    resultingShares: [{ portion: 'ISO', displayId: 'CS-90' }],
  }
}

async function reverse(l: LedgerHarness, commandId: string, confirmation: string, extra: Record<string, unknown> = {}) {
  const shown = await getJson<api.ReversalPreview>(l, l.sa, `/commands/${commandId}/reversal-preview`)
  const response = await l.api('POST', l.path('/commands/reverse-command'), l.rw, {
    commandId, note: 'Recorded in error', expectedLedgerSeq: shown.ledgerSeq, expectedDiffSha256: shown.diffSha256, confirmation, ...extra,
  })
  expect(response.status, await response.clone().text()).toBe(200)
  return { shown, result: await response.json() as api.CommandResult }
}

/** A stand-in for the platform's mail relay, recording whom each message went to. */
function fakeRelay() {
  const sent: string[] = []
  const env: MailEnv = {
    SUGER_MAIL_URL: 'https://mail.example.test/v1/mail',
    SUGER_APP_TOKEN: 'app-token-example',
    MAIL_FETCH: (async (_url: string, init: RequestInit) => {
      sent.push((JSON.parse(String(init.body)) as { to: string }).to)
      return new Response(null, { status: 202 })
    }) as typeof fetch,
  }
  return { sent, env }
}

describe('the exit summary', () => {
  it("goes to each of the holder's addresses with the dates they need, held while the hold is on, and the result says so", async () => {
    const l = await ledgerHarness({ emails: { S10: 's10.home@example.test' } })
    const dry = await l.api('POST', l.path('/commands/terminate-stakeholder?dryRun=true'), l.rw, termination(l, 'S10'))
    const preview = await dry.json() as api.CommandResult
    expect(preview.notifications).toEqual([{ type: 'stakeholder.exit_summary', recipients: 1, held: true }])
    expect(await mail(l)).toEqual([])
    const result = await commit(l, l.rw, 'terminate-stakeholder', termination(l, 'S10'))
    expect(result.notifications).toEqual([{ type: 'stakeholder.exit_summary', recipients: 1, held: true }])
    const [summary, ...rest] = await mail(l)
    expect(rest).toEqual([])
    expect(summary).toMatchObject({
      type: 'stakeholder.exit_summary', to_email: 's10.home@example.test', status: 'held', related_type: 'command', related_id: result.commandId,
    })
    expect(summary!.params).toMatchObject({ organization: 'Acme Robotics', effectiveDate: '2026-10-21', lastVestingDate: '2026-10-21' })
    // The kept options' earliest deadlines: dates only, never a quantity or a price.
    expect(summary!.params.contractualDeadline).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(JSON.stringify(summary!.params)).not.toMatch(/quantity|price|\d{2},\d{3}/)
  })

  it("is never refused for a company name that reads like a figure: the message drops the sign and the separators", async () => {
    const l = await ledgerHarness({ emails: { S10: 's10.home@example.test' } })
    await l.db.prepare('UPDATE orgs SET display_name = ?, version = version + 1 WHERE id = ?').bind('Acme €1,000,000 Holdings', l.orgId).run()
    await commit(l, l.rw, 'terminate-stakeholder', termination(l, 'S10'))
    const [summary] = await mail(l, 'stakeholder.exit_summary')
    expect(summary!.params.organization).toBe('Acme 1000000 Holdings')
  })

  it("is queued to send with the hold off, and isn't written when unticked", async () => {
    const l = await ledgerHarness({ settings: HOLD_OFF, emails: { S10: 's10.home@example.test', S12: 's12.home@example.test' } })
    const sent = await commit(l, l.rw, 'terminate-stakeholder', termination(l, 'S10'))
    expect(sent.notifications).toEqual([{ type: 'stakeholder.exit_summary', recipients: 1, held: false }])
    expect((await mail(l)).map((row) => [row.to_email, row.status])).toEqual([['s10.home@example.test', 'queued']])
    const unticked = await commit(l, l.rw, 'terminate-stakeholder', termination(l, 'S12', { exitSummary: false }))
    expect(unticked.notifications).toEqual([])
    expect(await mail(l)).toHaveLength(1)
  })

  it('names a kept option still waiting for the holder\'s signature, with its deadline', async () => {
    const l = await ledgerHarness({ settings: HOLD_OFF, emails: { S10: 's10.home@example.test' } })
    await commit(l, l.rw, 'grant-equity-compensation', {
      stockPlanId: l.id('plan:P1'),
      stakeholderId: l.id('S10'),
      quantity: '4800',
      board: { approvalDate: '2026-10-20', consentDocumentId: await addDocument(l.db, l.orgId, 'BOARD_CONSENT') },
      optionType: 'NSO',
      vesting: { terms: { templateId: VS1_TEMPLATE_ID }, vestingStartDate: '2024-10-01', earlyExercisable: false, accelerationTerms: { kind: 'NONE' }, matchesSignedAgreement: true },
      exercisePrice: '0.95',
      valuationId: l.id('V5'),
      expirationDate: '2036-10-20',
      exemption: { federal: 'RULE_701' },
      displayId: 'OPT-80',
      awaitingSignatures: { missing: 'holder' },
    })
    await commit(l, l.rw, 'terminate-stakeholder', termination(l, 'S10'))
    const [summary] = await mail(l, 'stakeholder.exit_summary')
    expect(summary!.params.signatureNeeded).toEqual([{ grant: 'OPT-80', deadline: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) as unknown }])
  })

  it('goes when a scheduled termination is applied, as the admin chose when scheduling it', async () => {
    const l = await ledgerHarness({ settings: HOLD_OFF, emails: { S14: 's14.home@example.test', S10: 's10.home@example.test' } })
    for (const [label, exitSummary] of [['S14', true], ['S10', false]] as const) {
      const body = { stakeholderId: l.id(label), terminationDate: '2026-12-04', terminationType: 'voluntary', exitSummary }
      const dry = await l.api('POST', l.path('/commands/schedule-termination?dryRun=true'), l.rw, body)
      const shown = await dry.json() as api.ScheduleTerminationResponse
      expect(dry.status, JSON.stringify(shown)).toBe(200)
      // Nothing is sent when it is scheduled.
      expect(shown.preview.notifications).toEqual([])
      const scheduled = await l.api('POST', l.path('/commands/schedule-termination'), l.rw, { ...body, expectedDiffSha256: shown.preview.diffSha256, acknowledge: [] })
      expect(scheduled.status).toBe(200)
    }
    expect(await mail(l)).toEqual([])
    l.clock.time = Date.UTC(2026, 11, 4, 8, 10)
    const due = await l.api('POST', l.path('/process-due'), l.sa)
    expect(await due.json()).toMatchObject({ appliedTerminations: 2, failures: 0 })
    expect((await mail(l)).map((row) => [row.type, row.to_email])).toEqual([['stakeholder.exit_summary', 's14.home@example.test']])
  })
})

describe('the exercise notice and the correction notice', () => {
  it('tells the holder of a recorded exercise, then corrects it where it went when the exercise is reversed', async () => {
    const l = await ledgerHarness({ emails: { S04: 's04.home@example.test' } })
    const exercised = await commit(l, l.rw, 'exercise-option', await exerciseBody(l))
    expect(exercised.notifications).toEqual([{ type: 'exercise.recorded', recipients: 1, held: true }])
    const [notice] = await mail(l)
    expect(notice).toMatchObject({ type: 'exercise.recorded', to_email: 's04.home@example.test', status: 'held', related_id: exercised.commandId })
    expect(notice!.params).toEqual({ organization: 'Acme Robotics', exerciseDate: '2026-10-20', resultingShareId: 'CS-90', iso: true, form3921Deadline: '2027-02-01' })
    // A later address isn't told of a correction to mail it never got.
    await l.api('POST', l.path(`/stakeholders/${l.id('S04')}/emails`), l.rw, { email: 's04.new@example.test' })
    const { shown, result } = await reverse(l, exercised.commandId!, 'OPT-1')
    expect(shown.holderNotice).toEqual({ original: 'exercise.recorded', recipients: 1 })
    expect(result.notifications).toEqual([{ type: 'ledger.correction_notice', recipients: 1, held: true }])
    expect((await mail(l, 'ledger.correction_notice')).map((row) => [row.to_email, row.related_id, row.params])).toEqual([
      ['s04.home@example.test', result.commandId, { organization: 'Acme Robotics' }],
    ])
  })

  it("records an exercise whose new share ID could read as a figure, and leaves the ID out of the notice", async () => {
    const l = await ledgerHarness({ emails: { S04: 's04.home@example.test' } })
    await commit(l, l.rw, 'exercise-option', { ...await exerciseBody(l), resultingShares: [{ portion: 'ISO', displayId: '10,000' }] })
    const [notice] = await mail(l, 'exercise.recorded')
    expect(notice!.params).toEqual({ organization: 'Acme Robotics', exerciseDate: '2026-10-20', iso: true, form3921Deadline: '2027-02-01' })
  })

  it('sends no correction notice when unticked, or when the original sent no holder mail', async () => {
    const l = await ledgerHarness({ emails: { S10: 's10.home@example.test', S12: 's12.home@example.test' } })
    const told = await commit(l, l.rw, 'terminate-stakeholder', termination(l, 'S10'))
    const untold = await commit(l, l.rw, 'terminate-stakeholder', termination(l, 'S12', { exitSummary: false }))
    const unticked = await reverse(l, told.commandId!, await stakeholderName(l, 'S10'), { notifyHolder: false })
    expect(unticked.shown.holderNotice).toEqual({ original: 'stakeholder.exit_summary', recipients: 1 })
    expect(unticked.result.notifications).toEqual([])
    const nothing = await reverse(l, untold.commandId!, await stakeholderName(l, 'S12'))
    expect(nothing.shown.holderNotice).toEqual({ original: null, recipients: 0 })
    expect(nothing.result.notifications).toEqual([])
    expect(await mail(l, 'ledger.correction_notice')).toEqual([])
  })
})

async function stakeholderName(l: LedgerHarness, label: string): Promise<string> {
  return (await getJson<api.StakeholderDetail>(l, l.sa, `/stakeholders/${l.id(label)}`)).displayName
}

describe('the notice of a changed sign-in e-mail', () => {
  it('tells every address the holder had and the one added, or the one removed, at once and never held', async () => {
    const l = await ledgerHarness({ emails: { S04: 's04.home@example.test' } })
    const relay = fakeRelay()
    const send = (path: string, body: unknown) => appRequestWithDatabase(l.db, l.path(path), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }, l.rw, relay.env)
    const added = await send(`/stakeholders/${l.id('S04')}/emails`, { email: 's04.new@example.test' })
    expect(added.status, await added.clone().text()).toBe(201)
    const changed = await mail(l, 'holder.email_changed')
    expect(changed.map((row) => [row.to_email, row.status, row.params])).toEqual([
      ['s04.home@example.test', 'sent', { organization: 'Acme Robotics', change: 'added', changedEmail: 's04.new@example.test' }],
      ['s04.new@example.test', 'sent', { organization: 'Acme Robotics', change: 'added', changedEmail: 's04.new@example.test' }],
    ])
    expect(changed.every((row) => row.related_type === 'stakeholder' && row.related_id === l.id('S04'))).toBe(true)
    expect(relay.sent.sort()).toEqual(['s04.home@example.test', 's04.new@example.test'])

    // The removed address is told too, so a holder hears of a change they didn't make.
    const { id } = await added.json() as api.StakeholderEmail
    const removed = await send(`/stakeholders/${l.id('S04')}/emails/${id}/remove`, { reason: 'Typed in error' })
    expect(removed.status, await removed.clone().text()).toBe(200)
    expect((await mail(l, 'holder.email_changed')).filter((row) => row.params.change === 'removed').map((row) => [row.to_email, row.status])).toEqual([
      ['s04.home@example.test', 'sent'],
      ['s04.new@example.test', 'sent'],
    ])
    expect(relay.sent).toHaveLength(4)
  })
})
