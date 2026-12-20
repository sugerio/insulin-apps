import { describe, expect, it } from 'vitest'
import { api, engine } from '../../src/app/shared/index.ts'
import { DUE_WORK_COMPANIES_PER_TICK, runTick, type TickBudget } from '../../src/app/server/lib/jobs/tick.ts'
import { consoleHeaders } from '../support/server-harness.ts'
import { count, getJson, ledgerHarness, type LedgerHarness } from '../support/ledger-helpers.ts'

// The platform's tick (lib/jobs/tick.ts): due work once a company-local day after 00:15 for companies that turned it on
// and aren't frozen, at most three a tick; the daily checks (a checkpoint and a verification) for every active company;
// housekeeping; and the usage report. Each stops when the 20-second budget runs out and resumes on the next tick.

const always: TickBudget = { left: () => true }
const EDITOR = consoleHeaders({ userId: 'editor-user', role: 'EDITOR', email: 'editor@example.test', name: 'Editor Example' })

function tick(l: LedgerHarness, budget: TickBudget = always) {
  return runTick({ db: l.db, env: {}, config: l.config, now: () => l.clock.time, budget })
}

/** A budget that runs out after `checks` looks at the clock. */
function budgetOf(checks: number): TickBudget {
  let left = checks
  return { left: () => left-- > 0 }
}

async function schedule(l: LedgerHarness, label: string, date: string): Promise<string> {
  const body = { stakeholderId: l.id(label), terminationDate: date, terminationType: 'voluntary' }
  const dry = await l.api('POST', l.path('/commands/schedule-termination?dryRun=true'), l.rw, body)
  const shown = await dry.json() as api.ScheduleTerminationResponse
  expect(dry.status, JSON.stringify(shown)).toBe(200)
  const response = await l.api('POST', l.path('/commands/schedule-termination'), l.rw, { ...body, expectedDiffSha256: shown.preview.diffSha256, acknowledge: [] })
  expect(response.status).toBe(200)
  return (await response.json() as api.ScheduleTerminationResponse).scheduledTerminationId!
}

/** Another company, in another Insulin organization, with an empty ledger. */
async function otherCompany(l: LedgerHarness, n: number, settings: Record<string, unknown> = { dueWork: { onTick: true } }): Promise<string> {
  const id = `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`
  await l.db.batch([
    l.db.prepare(
      `INSERT INTO orgs (id, console_organization_id, org_key, slug, status, legal_name, display_name, timezone, settings, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'active', ?, ?, 'UTC', ?, ?, ?)`,
    ).bind(id, `tick-org-${n}`, `other-${n}`, `other-${n}`, `Other ${n}, Inc.`, `Other ${n}`, JSON.stringify(settings), l.clock.time, l.clock.time),
    l.db.prepare('INSERT INTO ledger_heads (org_id, seq, genesis_hash, head_hash, updated_at) VALUES (?, 0, ?, NULL, ?)').bind(id, engine.genesisHash(id), l.clock.time),
  ])
  return id
}

const applied = (l: LedgerHarness, id: string) =>
  l.db.prepare('SELECT status FROM scheduled_terminations WHERE id = ?').bind(id).first<string>('status')

describe('due work on the tick', () => {
  it('runs once a company-local day after 00:15, only for a company that turned it on', async () => {
    const l = await ledgerHarness({ settings: { dueWork: { onTick: true } } })
    const id = await schedule(l, 'S14', '2026-12-04')
    // 00:10 on Dec 4 in Los Angeles: the date has come, but the tick waits until 00:15.
    l.clock.time = Date.UTC(2026, 11, 4, 8, 10)
    expect((await tick(l)).jobs['due-work']).toEqual({ status: 'ok', companies: 0 })
    expect(await applied(l, id)).toBe('SCHEDULED')
    l.clock.time = Date.UTC(2026, 11, 4, 8, 20)
    expect((await tick(l)).jobs['due-work']).toEqual({ status: 'ok', companies: 1 })
    expect(await applied(l, id)).toBe('APPLIED')
    const cursor = await l.db.prepare("SELECT last_local_date, lease_until, last_status FROM job_cursors WHERE job = 'due-work' AND org_id = ?").bind(l.orgId).first()
    expect(cursor).toEqual({ last_local_date: '2026-12-04', lease_until: null, last_status: 'ok' })
    // Later that day, nothing runs again.
    l.clock.time = Date.UTC(2026, 11, 4, 20)
    expect((await tick(l)).jobs['due-work']).toEqual({ status: 'ok', companies: 0 })
  })

  it('leaves a company that hasn\'t turned it on to the dashboard, and skips a frozen one', async () => {
    const l = await ledgerHarness()
    const id = await schedule(l, 'S14', '2026-12-04')
    l.clock.time = Date.UTC(2026, 11, 4, 9)
    await tick(l)
    expect(await applied(l, id)).toBe('SCHEDULED')
    await l.db.prepare(`UPDATE orgs SET settings = json_patch(settings, '{"dueWork":{"onTick":true},"incident":{"readOnly":true}}'), version = version + 1 WHERE id = ?`).bind(l.orgId).run()
    await tick(l)
    expect(await applied(l, id)).toBe('SCHEDULED')
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM job_cursors WHERE job = 'due-work' AND org_id = ?", l.orgId)).toBe(0)
    // Lifted, the day's work runs on the next tick.
    await l.db.prepare(`UPDATE orgs SET settings = json_patch(settings, '{"incident":{"readOnly":false}}'), version = version + 1 WHERE id = ?`).bind(l.orgId).run()
    await tick(l)
    expect(await applied(l, id)).toBe('APPLIED')
  })

  it('runs at most three companies a tick, and the rest on the next', async () => {
    const l = await ledgerHarness({ settings: { dueWork: { onTick: true } } })
    for (const n of [1, 2, 3]) await otherCompany(l, n)
    expect((await tick(l)).jobs['due-work']).toEqual({ status: 'ok', companies: DUE_WORK_COMPANIES_PER_TICK })
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM job_cursors WHERE job = 'due-work' AND org_id <> ''")).toBe(3)
    expect((await tick(l)).jobs['due-work']).toEqual({ status: 'ok', companies: 1 })
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM job_cursors WHERE job = 'due-work' AND last_local_date IS NOT NULL")).toBe(4)
  })

  it('stops when the budget runs out, and resumes on the next tick', async () => {
    const l = await ledgerHarness({ settings: { dueWork: { onTick: true } } })
    await otherCompany(l, 1)
    // Three looks at the clock for the outbox (before the job, before each company's digest), two for e-signature
    // (before the job, before marking signed grants executed), then two for due work (before the job, before its first
    // company): the first company runs, then the tick is out of time for everything after it but the usage report.
    const first = await tick(l, budgetOf(7))
    expect(first.jobs).toEqual({
      outbox: { status: 'ok' },
      esign: { status: 'ok' },
      'due-work': { status: 'cut_off', companies: 1 },
      'member-events': { status: 'cut_off' },
      'daily-checks': { status: 'cut_off' },
      housekeeping: { status: 'cut_off' },
      'usage-report': { status: 'ok' },
    })
    expect(first.metrics).toBe('not_configured')
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM job_cursors WHERE job = 'due-work' AND last_local_date IS NOT NULL")).toBe(1)
    await tick(l)
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM job_cursors WHERE job = 'due-work' AND last_local_date IS NOT NULL")).toBe(2)
  })

  it('never runs a company\'s day twice when two ticks overlap', async () => {
    const l = await ledgerHarness({ settings: { dueWork: { onTick: true } } })
    const id = await schedule(l, 'S14', '2026-12-04')
    l.clock.time = Date.UTC(2026, 11, 4, 9)
    const [a, b] = await Promise.all([tick(l), tick(l)])
    expect((a.jobs['due-work']?.companies ?? 0) + (b.jobs['due-work']?.companies ?? 0)).toBe(1)
    expect(await applied(l, id)).toBe('APPLIED')
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM commands WHERE type = 'terminate-stakeholder' AND actor_kind = 'system'")).toBe(1)
    expect(await count(l.db, 'SELECT COUNT(*) AS n FROM ledger_checkpoints WHERE org_id = ?', l.orgId)).toBe(1)
  })
})

describe('the daily checks', () => {
  it('writes one checkpoint a day and records a passing verification, frozen companies included', async () => {
    const l = await ledgerHarness({ settings: { incident: { readOnly: true } } })
    await tick(l)
    await tick(l)
    const checkpoints = await l.db.prepare('SELECT local_date, seq, head_hash FROM ledger_checkpoints WHERE org_id = ?').bind(l.orgId).all()
    const head = await l.db.prepare('SELECT seq, head_hash FROM ledger_heads WHERE org_id = ?').bind(l.orgId).first<{ seq: number; head_hash: string }>()
    expect(checkpoints.results).toEqual([{ local_date: '2026-10-21', seq: head!.seq, head_hash: head!.head_hash }])
    expect(await l.db.prepare('SELECT kind, ok FROM ledger_verifications WHERE org_id = ?').bind(l.orgId).all().then((r) => r.results)).toEqual([{ kind: 'daily', ok: 1 }])
    // The next day: another checkpoint, covering the audit rows written since.
    l.clock.time += 86_400_000
    await tick(l)
    expect(await count(l.db, 'SELECT COUNT(*) AS n FROM ledger_checkpoints WHERE org_id = ?', l.orgId)).toBe(2)
  })

  it('finds a changed audit row and a changed chain link, and says so until a check passes', async () => {
    const l = await ledgerHarness()
    const org = await getJson<api.Org>(l, l.sa, '')
    const renamed = await l.api('PATCH', l.path(''), l.rw, { version: org.version, displayName: 'Acme Renamed' }, { 'Idempotency-Key': 'rename-the-company' })
    expect(renamed.status, await renamed.clone().text()).toBe(200)
    await tick(l)
    const corrupt = async (sql: string, ...params: unknown[]) => {
      // As a restore from a damaged copy would: the append-only triggers are bypassed.
      const triggers = await l.db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND (tbl_name IN ('audit_events', 'transactions', 'document_blobs'))").all<{ name: string; sql: string }>()
      for (const trigger of triggers.results) await l.db.prepare(`DROP TRIGGER ${trigger.name}`).run()
      await l.db.prepare(sql).bind(...params).run()
      for (const trigger of triggers.results) await l.db.prepare(trigger.sql).run()
    }
    const failed = async () => {
      l.clock.time += 86_400_000
      await tick(l)
      const row = await l.db.prepare('SELECT ok, checks FROM ledger_verifications WHERE org_id = ? ORDER BY id DESC LIMIT 1').bind(l.orgId).first<{ ok: number; checks: string }>()
      return (JSON.parse(row!.checks) as api.LedgerVerification['checks']).filter((check) => !check.ok).map((check) => check.name)
    }

    const auditId = await l.db.prepare("SELECT id FROM audit_events WHERE org_id = ? AND action = 'organization.updated'").bind(l.orgId).first<number>('id')
    await corrupt("UPDATE audit_events SET action = 'tampered' WHERE id = ?", auditId)
    expect(await failed()).toEqual(['checkpoints'])
    const alert = await l.db.prepare("SELECT actor_kind, result, details FROM audit_events WHERE org_id = ? AND action = 'ledger.verification_failed' ORDER BY id DESC LIMIT 1").bind(l.orgId).first<{ actor_kind: string; result: string; details: string }>()
    expect(alert).toMatchObject({ actor_kind: 'system', result: 'error' })
    expect(JSON.parse(alert!.details)).toMatchObject({ summary: 'The daily ledger check found a problem', failed: ['checkpoints'] })
    const dashboard = await getJson<api.DashboardResponse>(l, l.ro, '/dashboard')
    expect(dashboard.needsAttention).toContainEqual({ kind: 'LEDGER_CHECK_FAILED', count: 1, dueDate: null, href: '/system' })

    // Put back, the next check passes and the item goes.
    await corrupt("UPDATE audit_events SET action = 'organization.updated' WHERE id = ?", auditId)
    expect(await failed()).toEqual([])
    expect((await getJson<api.DashboardResponse>(l, l.ro, '/dashboard')).needsAttention.map((item) => item.kind)).not.toContain('LEDGER_CHECK_FAILED')

    const seq = await l.db.prepare('SELECT seq FROM ledger_heads WHERE org_id = ?').bind(l.orgId).first<number>('seq')
    await corrupt('UPDATE transactions SET chain_hash = ? WHERE org_id = ? AND seq = ?', 'f'.repeat(64), l.orgId, seq)
    expect(await failed()).toEqual(expect.arrayContaining(['chain', 'checkpoints']))
  })

  it('checks the stored bytes of a sample of documents', async () => {
    const l = await ledgerHarness()
    // A stored document: its row and its bytes, as an upload leaves them.
    const bytes = new TextEncoder().encode('%PDF-1.4 synthetic agreement')
    const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((value) => value.toString(16).padStart(2, '0')).join('')
    const document = crypto.randomUUID()
    await l.db.batch([
      l.db.prepare(
        `INSERT INTO documents (id, org_id, filename, content_type, byte_size, sha256, kind, source, created_at, updated_at)
         VALUES (?, ?, 'agreement.pdf', 'application/pdf', ?, ?, 'AGREEMENT', 'upload', ?, ?)`,
      ).bind(document, l.orgId, bytes.byteLength, sha256, l.clock.time, l.clock.time),
      l.db.prepare('INSERT INTO document_blobs (org_id, document_id, chunk_index, bytes, created_at) VALUES (?, ?, 0, ?, ?)').bind(l.orgId, document, bytes, l.clock.time),
    ])
    await tick(l)
    expect(await l.db.prepare('SELECT ok FROM ledger_verifications WHERE org_id = ? ORDER BY id DESC').bind(l.orgId).first<number>('ok')).toBe(1)
    const triggers = await l.db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'document_blobs'").all<{ name: string; sql: string }>()
    for (const trigger of triggers.results) await l.db.prepare(`DROP TRIGGER ${trigger.name}`).run()
    await l.db.prepare('UPDATE document_blobs SET bytes = ? WHERE document_id = ? AND chunk_index = 0').bind(new Uint8Array([1, 2, 3]), document).run()
    for (const trigger of triggers.results) await l.db.prepare(trigger.sql).run()
    l.clock.time += 86_400_000
    await tick(l)
    const row = await l.db.prepare('SELECT ok, checks FROM ledger_verifications WHERE org_id = ? ORDER BY id DESC').bind(l.orgId).first<{ ok: number; checks: string }>()
    expect(row!.ok).toBe(0)
    const documents = (JSON.parse(row!.checks) as api.LedgerVerification['checks']).find((check) => check.name === 'documents')!
    expect(documents.problems).toEqual([`The stored bytes of document ${document} no longer match its SHA-256`])
  })
})

describe('housekeeping', () => {
  it('removes staging rows of unfinished uploads a day after they were written', async () => {
    const l = await ledgerHarness()
    const insert = (documentId: string, createdAt: number, consoleOrganizationId: string) => l.db.prepare(
      `INSERT INTO document_upload_chunks (org_id, document_id, chunk_index, bytes, created_at, console_organization_id) VALUES (?, ?, 0, ?, ?, ?)`,
    ).bind(l.orgId, documentId, new Uint8Array([1]), createdAt, consoleOrganizationId).run()
    await insert('old-staging', l.clock.time - 86_400_001, 'console-org-a')
    await insert('other-old-staging', l.clock.time - 86_400_001, 'console-org-b')
    await insert('fresh-staging', l.clock.time, 'console-org-a')
    expect((await tick(l)).jobs.housekeeping).toEqual({ status: 'ok' })
    const left = await l.db.prepare('SELECT document_id FROM document_upload_chunks ORDER BY document_id').all<{ document_id: string }>()
    expect(left.results.map((row) => row.document_id)).toEqual(['fresh-staging'])
  })

  it('removes at most 500 staging rows a tick, oldest first', async () => {
    const l = await ledgerHarness()
    const old = l.clock.time - 86_400_001
    await l.db.batch(Array.from({ length: 501 }, (_, index) => l.db.prepare(
      `INSERT INTO document_upload_chunks (org_id, document_id, chunk_index, bytes, created_at, console_organization_id) VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(l.orgId, 'old-staging', index, new Uint8Array([index % 251]), old - (index === 500 ? 0 : 1), 'console-org-a')))
    await tick(l)
    const left = await l.db.prepare('SELECT chunk_index FROM document_upload_chunks').all<{ chunk_index: number }>()
    expect(left.results).toEqual([{ chunk_index: 500 }])
    await tick(l)
    expect(await l.db.prepare('SELECT COUNT(*) AS n FROM document_upload_chunks').first('n')).toBe(0)
  })
})

describe('the System page', () => {
  it('shows an app admin each job\'s last run, the checkpoint and the verification', async () => {
    const l = await ledgerHarness({ settings: { dueWork: { onTick: true } } })
    await tick(l)
    const status = await getJson<api.SystemStatus>(l, l.sa, '/system')
    expect(status).toMatchObject({
      orgId: l.orgId,
      frozen: null,
      dueWorkOnTick: true,
      dueWork: { lastLocalDate: '2026-10-21', lastStatus: 'ok', lastError: null },
      dailyChecks: { lastLocalDate: '2026-10-21', lastStatus: 'ok' },
      lastCheckpoint: { localDate: '2026-10-21' },
      lastVerification: { kind: 'daily', ok: true, failedChecks: [], problems: [] },
    })
    expect(status.jobs.map((job) => [job.job, job.lastStatus])).toEqual([
      ['outbox', 'ok'], ['esign', 'ok'], ['due-work', 'ok'], ['member-events', 'ok'], ['daily-checks', 'ok'], ['housekeeping', 'ok'], ['usage-report', 'ok'],
    ])
    // An editor isn't an app admin.
    await getJson(l, EDITOR, '/system', 403)
  })

  it('records a verification on demand, frozen or not, by anyone who records changes', async () => {
    const l = await ledgerHarness({ settings: { incident: { readOnly: true } } })
    const response = await l.api('POST', `/api/admin/orgs/${l.orgId}/verify-ledger`, l.sa, undefined, { 'Idempotency-Key': 'verify-now' })
    expect(response.status, await response.clone().text()).toBe(200)
    const report = await response.json() as api.LedgerVerification
    expect(report.ok).toBe(true)
    expect(report.checks.map((check) => check.name)).toEqual(['payload_hashes', 'chain', 'seals', 'replay', 'dependencies', 'checkpoints', 'documents'])
    expect(await getJson<api.SystemStatus>(l, l.sa, '/system')).toMatchObject({ frozen: 'incident', lastVerification: { kind: 'on_demand', ok: true } })
    // Verifying isn't one of the app admin's powers: an Editor may too, though only an app admin sees the System page.
    expect((await l.api('POST', `/api/admin/orgs/${l.orgId}/verify-ledger`, EDITOR, undefined, { 'Idempotency-Key': 'verify-editor' })).status).toBe(200)
    expect((await l.api('GET', l.path('/system'), EDITOR)).status).toBe(403)
  })
})
