import { describe, expect, it } from 'vitest'
import type { api } from '../../src/app/shared/index.ts'
import {
  ACME_NOW, ADMIN_USER_ID, addEmail, commit, getJson, holderIdentity, ledgerHarness, type LedgerHarness,
} from '../support/ledger-helpers.ts'

// The hand-over of a leaver's sign-in. While the company has e-mail domains, an individual's company address stops
// signing in when the termination takes effect, and a personal address given with it is added (at once when the
// termination is scheduled), so they keep seeing their holdings. Every address hears of each change. In Acme, S10 and
// S14 are current employees with holdings.

const DOMAINS = { access: { companyEmailDomains: ['acme.test'], holderWindow: false } }

function terminationBody(l: LedgerHarness, label: string, extra: Record<string, unknown> = {}) {
  return { stakeholderId: l.id(label), terminationDate: '2026-10-21', terminationType: 'voluntary', ...extra }
}

async function dryRun(l: LedgerHarness, body: Record<string, unknown>, command = 'terminate-stakeholder') {
  return l.api('POST', l.path(`/commands/${command}?dryRun=true`), l.rw, body)
}

async function liveEmails(l: LedgerHarness, label: string): Promise<{ email: string; kind: string; purpose: string | null; added_by: string | null }[]> {
  const rows = await l.db.prepare(
    'SELECT email, kind, purpose, added_by FROM stakeholder_emails WHERE stakeholder_id = ? AND removed_at IS NULL ORDER BY created_at, id',
  ).bind(l.id(label)).all()
  return rows.results as { email: string; kind: string; purpose: string | null; added_by: string | null }[]
}

async function notices(l: LedgerHarness, type: string): Promise<string[]> {
  const rows = await l.db.prepare('SELECT to_email, params FROM notifications WHERE type = ? ORDER BY to_email, params').bind(type).all()
  return (rows.results as { to_email: string; params: string }[]).map((row) => {
    const params = JSON.parse(row.params) as { change?: string; changedEmail?: string }
    return params.change ? `${params.change} ${params.changedEmail} → ${row.to_email}` : row.to_email
  })
}

/** Each exit summary's recipient, and the address it says they keep signing in with. */
async function summaries(l: LedgerHarness): Promise<string[]> {
  const rows = await l.db.prepare("SELECT to_email, params FROM notifications WHERE type = 'stakeholder.exit_summary' ORDER BY to_email").all()
  return (rows.results as { to_email: string; params: string }[]).map((row) => {
    const params = JSON.parse(row.params) as { personalSignInEmail?: string }
    return `${row.to_email}: ${params.personalSignInEmail ?? 'no personal address'}`
  })
}

async function audits(l: LedgerHarness): Promise<string[]> {
  const rows = await l.db.prepare(
    "SELECT action, reason, actor_user_id FROM audit_events WHERE action LIKE 'stakeholder_email.%' ORDER BY id",
  ).all()
  return (rows.results as { action: string; reason: string; actor_user_id: string }[]).map((row) => `${row.action} ${row.reason} ${row.actor_user_id}`)
}

async function matches(l: LedgerHarness, email: string): Promise<string[]> {
  const me = await getJson<api.MeResponse>(l, holderIdentity(email), '/api/me')
  return me.portal.matches.map((match) => match.stakeholderId)
}

async function codes(response: Response, field: 'violations' | 'warnings'): Promise<string[]> {
  const body = await response.json() as { error?: { violations?: { code: string }[] }; warnings?: { code: string }[] }
  return field === 'violations' ? (body.error?.violations ?? []).map((item) => item.code) : (body.warnings ?? []).map((item) => item.code)
}

describe('the termination hand-over', () => {
  it('removes the company address, adds the personal one, and tells every address', async () => {
    const l = await ledgerHarness({ emails: { S10: 's10@acme.test' }, settings: DOMAINS })
    const result = await commit(l, l.rw, 'terminate-stakeholder', terminationBody(l, 'S10', { futureAccessEmail: 'S10.Home@example.test' }))
    expect(result.warnings).toEqual([])
    expect(await liveEmails(l, 'S10')).toEqual([{ email: 's10.home@example.test', kind: 'self', purpose: 'both', added_by: ADMIN_USER_ID }])
    const removed = await l.db.prepare("SELECT removed_by FROM stakeholder_emails WHERE email = 's10@acme.test'").first<string>('removed_by')
    expect(removed).toBe(ADMIN_USER_ID)
    expect(await audits(l)).toEqual([`stakeholder_email.removed termination ${ADMIN_USER_ID}`, `stakeholder_email.added termination ${ADMIN_USER_ID}`])
    expect(await notices(l, 'holder.email_changed')).toEqual([
      'added s10.home@example.test → s10.home@example.test',
      'removed s10@acme.test → s10.home@example.test',
      'added s10.home@example.test → s10@acme.test',
      'removed s10@acme.test → s10@acme.test',
    ])
    // The exit summary reaches the company address it leaves, and the personal one.
    expect(await notices(l, 'stakeholder.exit_summary')).toEqual(['s10.home@example.test', 's10@acme.test'])
    expect(await matches(l, 's10@acme.test')).toEqual([])
    expect(await matches(l, 's10.home@example.test')).toEqual([l.id('S10')])
  })

  it('names in the exit summary the address they keep signing in with', async () => {
    const added = await ledgerHarness({ emails: { S10: 's10@acme.test' }, settings: DOMAINS })
    await commit(added, added.rw, 'terminate-stakeholder', terminationBody(added, 'S10', { futureAccessEmail: 's10.home@example.test' }))
    expect(await summaries(added)).toEqual(['s10.home@example.test: s10.home@example.test', 's10@acme.test: s10.home@example.test'])

    // One already on the record: their own, not a contact's added before it, nor the company address they lose.
    const kept = await ledgerHarness({ emails: { S10: 's10@acme.test' }, settings: DOMAINS })
    await kept.db.prepare(
      `INSERT INTO stakeholder_emails (id, org_id, stakeholder_id, email, kind, contact_name, purpose, created_at)
       VALUES (?, ?, ?, 'contact@example.test', 'contact', 'Synthetic Contact', 'both', ?)`,
    ).bind(crypto.randomUUID(), kept.orgId, kept.id('S10'), ACME_NOW - 60_000).run()
    await addEmail(kept.db, kept.orgId, kept.id('S10'), 's10.home@example.test')
    await commit(kept, kept.rw, 'terminate-stakeholder', terminationBody(kept, 'S10'))
    const lines = await summaries(kept)
    expect(lines).toContain('s10.home@example.test: s10.home@example.test')
    expect(lines.filter((line) => !line.endsWith(': s10.home@example.test'))).toEqual([])

    // None: the summary says no personal address is on record.
    const none = await ledgerHarness({ emails: { S10: 's10@acme.test' }, settings: DOMAINS })
    await commit(none, none.rw, 'terminate-stakeholder', terminationBody(none, 'S10'))
    expect(await summaries(none)).toEqual(['s10@acme.test: no personal address'])
  })

  it('warns when the company address is the last that signs in, and refuses a company or a second personal address', async () => {
    const l = await ledgerHarness({ emails: { S10: 's10@acme.test' }, settings: DOMAINS })
    expect(await codes(await dryRun(l, terminationBody(l, 'S10')), 'warnings')).toEqual(['NO_PERSONAL_SIGN_IN_EMAIL'])
    expect(await codes(await dryRun(l, terminationBody(l, 'S10', { futureAccessEmail: 's10.new@acme.test' })), 'violations')).toEqual(['FUTURE_ACCESS_EMAIL_IS_COMPANY'])

    await addEmail(l.db, l.orgId, l.id('S10'), 's10.home@example.test')
    expect(await codes(await dryRun(l, terminationBody(l, 'S10')), 'warnings')).toEqual([])
    expect(await codes(await dryRun(l, terminationBody(l, 'S10', { futureAccessEmail: 's10.other@example.test' })), 'violations')).toEqual(['SECOND_PERSONAL_EMAIL'])
    // The personal address they already have is kept as it is.
    await commit(l, l.rw, 'terminate-stakeholder', terminationBody(l, 'S10', { futureAccessEmail: 's10.home@example.test' }))
    expect((await liveEmails(l, 'S10')).map((row) => row.email)).toEqual(['s10.home@example.test'])
    expect(await notices(l, 'holder.email_changed')).toEqual([
      'removed s10@acme.test → s10.home@example.test',
      'removed s10@acme.test → s10@acme.test',
    ])

    const institution = await dryRun(l, terminationBody(l, 'S31', { futureAccessEmail: 'fund@example.test' }))
    expect(institution.status).toBe(400)
  })

  it('adds the personal address when a termination is scheduled, and removes the company one on its date', async () => {
    const l = await ledgerHarness({ emails: { S14: 's14@acme.test' }, settings: DOMAINS })
    const body = terminationBody(l, 'S14', { terminationDate: '2026-12-04', futureAccessEmail: 's14.home@example.test' })
    const dry = await dryRun(l, body, 'schedule-termination')
    const shown = await dry.json() as api.ScheduleTerminationResponse
    expect(dry.status, JSON.stringify(shown)).toBe(200)
    const scheduled = await l.api('POST', l.path('/commands/schedule-termination'), l.rw, { ...body, expectedDiffSha256: shown.preview.diffSha256, acknowledge: [] })
    expect(scheduled.status, await scheduled.clone().text()).toBe(200)
    expect((await liveEmails(l, 'S14')).map((row) => row.email)).toEqual(['s14@acme.test', 's14.home@example.test'])
    expect(await notices(l, 'holder.email_changed')).toEqual([
      'added s14.home@example.test → s14.home@example.test',
      'added s14.home@example.test → s14@acme.test',
    ])

    l.clock.time = Date.UTC(2026, 11, 4, 8, 10)
    const due = await l.api('POST', l.path('/process-due'), l.sa)
    expect(await due.json()).toMatchObject({ appliedTerminations: 1, failures: 0 })
    expect((await liveEmails(l, 'S14')).map((row) => row.email)).toEqual(['s14.home@example.test'])
    expect(await summaries(l)).toEqual(['s14.home@example.test: s14.home@example.test', 's14@acme.test: s14.home@example.test'])
    // Removed as the admin who scheduled it.
    expect(await audits(l)).toEqual([`stakeholder_email.added termination ${ADMIN_USER_ID}`, `stakeholder_email.removed termination ${ADMIN_USER_ID}`])
    expect(await notices(l, 'holder.email_changed')).toHaveLength(4)
  })

  it('without company domains, removes nothing and adds the personal address beside the others', async () => {
    const l = await ledgerHarness({ emails: { S10: 's10@acme.test', S14: 's14.home@example.test' } })
    const result = await commit(l, l.rw, 'terminate-stakeholder', terminationBody(l, 'S10', { futureAccessEmail: 's10.home@example.test' }))
    expect(result.warnings).toEqual([])
    expect((await liveEmails(l, 'S10')).map((row) => row.email)).toEqual(['s10@acme.test', 's10.home@example.test'])
    expect(await notices(l, 'holder.email_changed')).toEqual([
      'added s10.home@example.test → s10.home@example.test',
      'added s10.home@example.test → s10@acme.test',
    ])
    // An address already on the record stays as it is.
    await commit(l, l.rw, 'terminate-stakeholder', terminationBody(l, 'S14', { futureAccessEmail: 'S14.Home@example.test' }))
    expect((await liveEmails(l, 'S14')).map((row) => row.email)).toEqual(['s14.home@example.test'])
    expect(await notices(l, 'holder.email_changed')).toHaveLength(2)
  })

  it('keeps a personal address added since the review, and adds no second one', async () => {
    const l = await ledgerHarness({ emails: { S10: 's10@acme.test' }, settings: DOMAINS })
    const body = terminationBody(l, 'S10', { futureAccessEmail: 's10.home@example.test' })
    const dry = await dryRun(l, body)
    const preview = await dry.json() as api.CommandResult
    expect(dry.status).toBe(200)
    await addEmail(l.db, l.orgId, l.id('S10'), 's10.home@example.test')
    const response = await l.api('POST', l.path('/commands/terminate-stakeholder'), l.rw, {
      ...body, expectedLedgerSeq: preview.ledgerSeq, expectedDiffSha256: preview.diffSha256, acknowledge: [],
    })
    expect(response.status, await response.clone().text()).toBe(200)
    expect((await liveEmails(l, 'S10')).map((row) => row.email)).toEqual(['s10.home@example.test'])
    expect(await notices(l, 'holder.email_changed')).toEqual([
      'removed s10@acme.test → s10.home@example.test',
      'removed s10@acme.test → s10@acme.test',
    ])
  })
})
