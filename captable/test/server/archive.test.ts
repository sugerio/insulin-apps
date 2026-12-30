import { afterEach, describe, expect, it } from 'vitest'
import { unzipSync } from 'fflate'
import { api, archive } from '../../src/app/shared/index.ts'
import { companyRowsPage } from '../../src/app/server/lib/archive/rows.ts'
import { seenAdminEmails } from '../../src/app/server/lib/notifications/admins.ts'
import { ledgerCache } from '../../src/app/server/lib/read/ledger.ts'
import { openMigratedDatabase } from '../db/helpers.ts'
import { recordExercise } from '../shared/engine/fixtures/acme.ts'
import { TEST_SEAL_KEY } from '../support/fake-esign.ts'
import { appRequestWithDatabase, consoleHeaders } from '../support/server-harness.ts'
import {
  ACME_NOW,
  CONSOLE_ORGANIZATION_ID,
  OWNER_EMAIL,
  count,
  errorOf,
  getJson,
  holderName,
  ledgerHarness,
  commit,
  type Identity,
  type LedgerHarness,
} from '../support/ledger-helpers.ts'

// The company archive: an app admin exports a company under a lease that freezes it, and an import writes the archive
// into a new company, step by step, which arrives frozen until an app admin releases it. The browser's code (shared
// archive/client.ts) drives the routes here, as the System page and the setup page do.

const PDF = (text: string) => new TextEncoder().encode(`%PDF-1.4\n${text}\n%%EOF`)
const hex = async (bytes: Uint8Array) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)), (b) => b.toString(16).padStart(2, '0')).join('')

const others: { close: () => void }[] = []
afterEach(() => {
  while (others.length > 0) others.pop()!.close()
})

/** Sends to one database as the browser does. */
type Send = (method: string, path: string, identity: Identity, body?: unknown, headers?: Record<string, string>) => Promise<Response>
const ENV = { CAPTABLE_SEAL_KEY: TEST_SEAL_KEY }
const sendTo = (db: D1Database): Send => (method, path, identity, body, headers = {}) => appRequestWithDatabase(db, path, {
  method,
  headers: { Accept: 'application/json', ...(body === undefined || body instanceof Uint8Array ? {} : { 'Content-Type': 'application/json' }), ...headers },
  body: body === undefined ? undefined : body instanceof Uint8Array ? body as Uint8Array<ArrayBuffer> : JSON.stringify(body),
}, identity, ENV)

async function ok<T>(response: Response, status = 200): Promise<T> {
  const text = await response.text()
  expect(response.status, text).toBe(status)
  return (text ? JSON.parse(text) : null) as T
}

async function upload(l: LedgerHarness, name: string, link?: { type: 'stakeholder' | 'security'; id: string; role: string }): Promise<api.Document> {
  const bytes = PDF(name)
  const response = await appRequestWithDatabase(l.db, l.path('/documents'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/pdf', 'X-Filename': `${name}.pdf`, 'X-Document-Kind': 'OTHER', 'X-Content-SHA256': await hex(bytes),
      ...(link ? { 'X-Link-Target': link.type, 'X-Link-Id': link.id, 'X-Link-Role': link.role } : {}),
    },
    body: bytes,
  }, l.sa)
  return ok<api.Document>(response, 201)
}

/** The export as the System page runs it: lease, tables, documents, manifest, finish. */
async function exportCompany(send: Send, orgId: string, identity: Identity): Promise<{ built: archive.BuiltArchive; zip: Uint8Array }> {
  const base = `/api/orgs/${orgId}/archive/export`
  const lease = await ok<api.StartExportResponse>(await send('POST', base, identity), 201)
  const auth = { leaseId: lease.leaseId, token: lease.token }
  const read = await archive.readCompany({
    rows: async (table, after) => ok(await send('POST', `${base}/rows`, identity, { ...auth, table, after })),
    document: async (id) => {
      const response = await send('POST', `${base}/documents/${id}`, identity, auth)
      expect(response.status).toBe(200)
      return new Uint8Array(await response.arrayBuffer())
    },
  })
  const built = archive.buildArchive({ source: 'export', orgId, exportedAt: ACME_NOW, snapshot: lease.snapshot, read })
  await ok(await send('POST', `${base}/finish`, identity, { ...auth, manifestSha256: built.manifestSha256 }))
  return { built, zip: archive.zipArchive(built.files) }
}

function importClient(send: Send, identity: Identity): archive.ImportClient {
  return {
    open: async () => (await ok<{ import: api.ArchiveImport | null }>(await send('GET', '/api/archive-imports/open', identity))).import,
    preflight: async (table, ids) => (await ok<{ collisions: number }>(await send('POST', '/api/archive-imports/preflight', identity, { table, ids }))).collisions,
    create: async (request) => ok(await send('POST', '/api/archive-imports', identity, request), 201),
    step: async (importId, step) => (await ok<{ stepsDone: number }>(await send('POST', `/api/archive-imports/${importId}/steps`, identity, step))).stepsDone,
    document: async (importId, id, sha256, bytes) => (await ok<{ missingDocuments: number }>(await send(
      'PUT', `/api/archive-imports/${importId}/documents/${id}`, identity, bytes, { 'Content-Type': 'application/octet-stream', 'X-Content-SHA256': sha256 },
    ))).missingDocuments,
    finish: async (importId) => ok(await send('POST', `/api/archive-imports/${importId}/finish`, identity)),
  }
}

/** A second, empty database, with the owner known to it. */
async function freshDatabase(identity: Identity): Promise<{ db: D1Database; send: Send }> {
  const local = await openMigratedDatabase()
  others.push(local)
  const db = local as unknown as D1Database
  const send = sendTo(db)
  await ok(await send('GET', '/api/me', identity))
  return { db, send }
}

/** Every imported table's rows of a company, as the archive holds them, up to the audit row `auditOrgSeq`. */
async function companyTables(db: D1Database, orgId: string, auditOrgSeq: number): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {}
  for (const table of archive.IMPORTED_TABLES) {
    if (table.name === 'users') continue
    const lines: string[] = []
    let after: (string | number)[] | null = null
    do {
      const page: { rows: api.ArchiveRow[]; next: (string | number)[] | null } = await companyRowsPage(db, orgId, table, after)
      const rows = table.name === 'audit_events' ? page.rows.filter((row) => Number(row.org_seq) <= auditOrgSeq) : page.rows
      lines.push(...rows.map((row) => archive.archiveLine(table, row)))
      after = page.next
    } while (after)
    out[table.name] = lines
  }
  return out
}

const PAYMENT = {
  bankName: 'Example Bank', beneficiaryName: 'Acme Robotics, Inc.', beneficiaryAddress: '1 Main Street', accountNumber: '000111222333',
  routingNumber: '021000021', iban: 'GB29NWBK60161331927766', swift: 'EXAMPLT1', referenceFormat: 'Holder name and grant number',
}
const COMPANY_ADDRESS = { line1: '100 Example Plaza', city: 'Example City', region: 'CA', postalCode: '94105', country: 'US' }

/**
 * A company with what the plan must stage or order by a trigger: a merged holder, a holder-visible document, a frozen
 * one, a replaced payment instruction, a scheduled termination, and a Form 3921 a correction superseded.
 */
async function richCompany(): Promise<LedgerHarness> {
  const l = await ledgerHarness({
    extend: (acme) => {
      recordExercise(acme, 'exercise:archive-S21', 'OPT-20', 'S21', 'CS-T2', '30000', 'ISO', '0.31', '2026-10-20')
    },
  })
  const send = sendTo(l.db)
  for (const details of [PAYMENT, { ...PAYMENT, bankName: 'Replacement Example Bank', accountNumber: '999888777666' }]) {
    const proposal = await ok<api.PaymentInstruction>(await send('POST', l.path('/payment-instructions'), l.sa, { details }), 201)
    await ok(await send('POST', l.path(`/payment-instructions/${proposal.id}/confirm`), l.sa, { version: proposal.version, confirmation: 'CONFIRM' }))
  }
  const termination = { stakeholderId: l.id('S14'), terminationDate: '2026-12-04', terminationType: 'voluntary' }
  const shown = await ok<api.ScheduleTerminationResponse>(await send('POST', l.path('/commands/schedule-termination?dryRun=true'), l.rw, termination))
  await ok(await send('POST', l.path('/commands/schedule-termination'), l.rw, { ...termination, expectedDiffSha256: shown.preview.diffSha256, acknowledge: [] }))

  // Form 3921: S21's ISO exercise, issued, then corrected for a new tax id.
  await l.db.prepare('UPDATE orgs SET ein = ?, address = ?, version = version + 1 WHERE id = ?').bind('12-3456789', JSON.stringify(COMPANY_ADDRESS), l.orgId).run()
  await l.db.prepare('UPDATE stakeholders SET address = ?, version = version + 1, updated_at = updated_at + 1 WHERE id = ?')
    .bind(JSON.stringify({ ...COMPANY_ADDRESS, line1: '21 Example Way' }), l.id('S21')).run()
  await ok(await send('PUT', l.path(`/stakeholders/${l.id('S21')}/tax-id`), l.sa, { kind: 'SSN', tin: '123-45-6703' }))
  await ok(await send('POST', l.path('/tax-forms/prepare'), l.sa, { taxYear: 2026 }))
  await ok(await send('POST', l.path('/tax-forms/issue'), l.sa, { taxYear: 2026, confirmation: '2026' }))
  await ok(await send('PUT', l.path(`/stakeholders/${l.id('S21')}/tax-id`), l.sa, { kind: 'SSN', tin: '123-45-6704' }))
  const forms = await ok<api.TaxFormsResponse>(await send('GET', l.path('/tax-forms?taxYear=2026'), l.sa))
  const issued = forms.forms.filter((form) => form.stakeholderId === l.id('S21') && form.status === 'issued')
  expect(issued.length).toBeGreaterThan(0)
  for (const form of issued) await ok(await send('POST', l.path(`/tax-forms/${form.id}/correct`), l.sa, { version: form.version }))
  expect(await count(l.db, "SELECT COUNT(*) AS n FROM tax_form_records WHERE org_id = ? AND status = 'superseded'", l.orgId)).toBeGreaterThan(0)

  const visible = await upload(l, 'Synthetic offer letter', { type: 'stakeholder', id: l.id('S04'), role: 'AGREEMENT' })
  await ok(await sendTo(l.db)('POST', l.path(`/documents/${visible.id}/holder-visibility`), l.sa, { version: visible.version, visible: true }))
  const frozen = await upload(l, 'Synthetic board consent', { type: 'stakeholder', id: l.id('S05'), role: 'CONSENT' })
  await ok(await sendTo(l.db)('POST', l.path(`/documents/${frozen.id}/freeze`), l.sa, { version: frozen.version }))
  await upload(l, 'Synthetic loose note')
  await commit(l, l.sa, 'merge-stakeholders', {
    mergedStakeholderId: l.id('S05'), survivingStakeholderId: l.id('S04'), reason: 'One synthetic person recorded twice', confirmation: holderName('S05'),
  })
  return l
}

describe('the company archive', () => {
  it('restores an export into an empty database: every row, document and the ledger the same, frozen until released', async () => {
    const l = await richCompany()
    const { built, zip } = await exportCompany(sendTo(l.db), l.orgId, l.sa)
    expect(Object.keys(unzipSync(zip)).sort()).toEqual(Object.keys(built.files).sort())
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM audit_events WHERE org_id = ? AND action = 'company.exported'", l.orgId)).toBe(1)
    expect(await count(l.db, 'SELECT COUNT(*) AS n FROM export_leases')).toBe(0)

    ledgerCache().clear()
    const target = await freshDatabase(l.sa)
    const contents = await archive.readArchive(zip)
    const prepared = archive.prepareImport(contents, 'keep', ACME_NOW)
    const done = await archive.runImport(importClient(target.send, l.sa), prepared, null)
    expect(done, JSON.stringify(done.finish)).toMatchObject({ status: 'arrived', orgId: l.orgId, finish: { phase: 'arrive', problems: [] } })

    // Every row the same as the source's (the export's own end and the arrival are audited after), and every document's bytes.
    const upTo = built.manifest.auditOrgSeq
    expect(await companyTables(target.db, l.orgId, upTo)).toEqual(await companyTables(l.db, l.orgId, upTo))
    for (const document of built.manifest.documents) {
      const response = await target.send('GET', `/api/orgs/${l.orgId}/documents/${document.id}/download`, l.sa)
      expect(response.status).toBe(200)
      expect(await hex(new Uint8Array(await response.arrayBuffer()))).toBe(document.sha256)
    }
    const verified = await ok<api.LedgerVerification>(await target.send('POST', `/api/admin/orgs/${l.orgId}/verify-ledger`, l.sa))
    expect(verified.ok).toBe(true)

    // Arrived: frozen with the arrival's reason, the hold on, until an app admin releases it by typing its name.
    const org = await ok<api.Org>(await target.send('GET', `/api/orgs/${l.orgId}`, l.sa))
    expect(org.frozen).toBe('arrival')
    expect((await ok<api.SystemStatus>(await target.send('GET', `/api/orgs/${l.orgId}/system`, l.sa))).frozen).toBe('arrival')
    expect(org.settings.notifications.hold).toBe(true)
    const refused = await target.send('PATCH', `/api/orgs/${l.orgId}`, l.sa, { version: org.version, displayName: 'Acme Renamed' })
    expect(refused.status).toBe(403)
    expect(errorOf(await refused.json())).toMatchObject({ reason: 'org_read_only', message: api.FREEZE_TEXT.arrival })
    const wrongName = await target.send('POST', `/api/archive-imports/${done.id}/release`, l.sa, { version: done.version, confirmation: 'Acme' })
    expect(wrongName.status).toBe(400)
    const released = await ok<api.ArchiveImport>(await target.send('POST', `/api/archive-imports/${done.id}/release`, l.sa, { version: done.version, confirmation: org.displayName }))
    expect(released.status).toBe('released')
    const after = await ok<api.Org>(await target.send('GET', `/api/orgs/${l.orgId}`, l.sa))
    expect(after.frozen).toBeNull()
    await ok(await target.send('PATCH', `/api/orgs/${l.orgId}`, l.sa, { version: after.version, displayName: 'Acme Renamed' }))
    expect(await count(target.db, "SELECT COUNT(*) AS n FROM audit_events WHERE org_id = ? AND action IN ('company.arrived', 'company.arrival_released')", l.orgId)).toBe(2)
    // The released import can't be abandoned.
    expect((await target.send('POST', `/api/archive-imports/${done.id}/abandon`, l.sa, { version: released.version, confirmation: org.displayName })).status).toBe(409)
  })

  it('restores beside the original with new ids, in another organization of the same database', async () => {
    const l = await richCompany()
    const { zip } = await exportCompany(sendTo(l.db), l.orgId, l.sa)
    const other: Identity = consoleHeaders({ userId: 'console-user-2', organizationId: 'console-org-2', email: 'second.owner@example.test', name: 'Second Owner' })
    const send = sendTo(l.db)
    await ok(await send('GET', '/api/me', other))
    const contents = await archive.readArchive(zip)
    const client = importClient(send, other)

    // Keeping the ids collides with the original, and nothing is written.
    await expect(archive.runImport(client, archive.prepareImport(contents, 'keep', ACME_NOW), null)).rejects.toThrow(archive.ArchiveIdsTakenError)
    expect(await count(l.db, 'SELECT COUNT(*) AS n FROM archive_imports')).toBe(0)

    const prepared = archive.prepareImport(contents, 'remap', ACME_NOW + 1)
    expect(archive.remapAttemptOf(prepared.request.company.id)).toBe(ACME_NOW + 1)
    const done = await archive.runImport(client, prepared, null)
    expect(done, JSON.stringify(done.finish)).toMatchObject({ status: 'arrived', idMode: 'remap' })
    expect(done.orgId).not.toBe(l.orgId)
    const verified = await ok<api.LedgerVerification>(await send('POST', `/api/admin/orgs/${done.orgId}/verify-ledger`, other))
    expect(verified.ok).toBe(true)
    // The same cap table under the new ids.
    const original = await ok<api.DashboardResponse>(await send('GET', `/api/orgs/${l.orgId}/dashboard`, l.sa))
    const restored = await ok<api.DashboardResponse>(await send('GET', `/api/orgs/${done.orgId}/dashboard`, other))
    expect(restored.company).toEqual(original.company)
    expect(restored.topStakeholders.map((row) => [row.name, row.fullyDiluted])).toEqual(original.topStakeholders.map((row) => [row.name, row.fullyDiluted]))
    // The people the original has seen aren't the restored company's: its admin notices go to its own app admins once
    // they are seen.
    expect(await seenAdminEmails(l.db, l.orgId)).toContain(OWNER_EMAIL)
    await ok(await send('GET', `/api/orgs/${done.orgId}`, other))
    expect(await seenAdminEmails(l.db, done.orgId)).toEqual(['second.owner@example.test'])
    // The original is untouched and not frozen.
    expect((await ok<api.Org>(await send('GET', `/api/orgs/${l.orgId}`, l.sa))).frozen).toBeNull()
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM orgs WHERE console_organization_id = ? AND status = 'active'", CONSOLE_ORGANIZATION_ID)).toBe(1)
  })
})

describe('an admin link in the archive', () => {
  it('keeps one at an internationalized address as stored, and the guard still knows its administrator', async () => {
    const l = await ledgerHarness()
    const send = sendTo(l.db)
    const link = await ok<api.AdminStakeholderLink>(await send('POST', l.path('/admin-links'), l.sa, {
      email: 'Ida@Bücher.test', stakeholderId: l.id('S04'), source: 'admin',
    }), 201)
    expect(link.email).toBe('ida@bücher.test')
    const { zip } = await exportCompany(send, l.orgId, l.sa)

    ledgerCache().clear()
    const target = await freshDatabase(l.sa)
    const done = await archive.runImport(importClient(target.send, l.sa), archive.prepareImport(await archive.readArchive(zip), 'keep', ACME_NOW), null)
    expect(done, JSON.stringify(done.finish)).toMatchObject({ status: 'arrived', orgId: l.orgId })
    expect(await target.db.prepare('SELECT email FROM admin_stakeholder_links WHERE id = ?').bind(link.id).first('email')).toBe('ida@bücher.test')
    expect(await ok<{ items: api.AdminStakeholderLink[] }>(await target.send('GET', l.path('/admin-links'), l.sa))).toEqual({ items: [link] })
    const ida = consoleHeaders({ userId: 'user-ida', role: 'ADMIN', email: encodeURIComponent('ida@bücher.test'), name: 'Ida Example' })
    expect((await ok<api.MeResponse>(await target.send('GET', '/api/me', ida))).ownStakeholderIds).toEqual([l.id('S04')])
  })
})

describe('an export lease', () => {
  it('freezes the company for its holder alone, and ends at its expiry or when any app admin ends it', async () => {
    const l = await ledgerHarness()
    const send = sendTo(l.db)
    const base = l.path('/archive/export')
    const lease = await ok<api.StartExportResponse>(await send('POST', base, l.sa), 201)
    const auth = { leaseId: lease.leaseId, token: lease.token }
    // One lease per company.
    expect((await send('POST', base, l.rw)).status).toBe(409)
    const status = await ok<api.ArchiveStatus>(await send('GET', l.path('/archive'), l.rw))
    expect(status.lease).toMatchObject({ leaseId: lease.leaseId, mine: false, holder: { email: OWNER_EMAIL } })

    // Frozen, with the export's reason.
    const org = await ok<api.Org>(await send('GET', l.path(''), l.rw))
    expect(org.frozen).toBe('export')
    const refused = await send('PATCH', l.path(''), l.rw, { version: org.version, displayName: 'Acme Moved' })
    expect(refused.status).toBe(403)
    expect(errorOf(await refused.json())).toMatchObject({ reason: 'org_read_only', message: api.FREEZE_TEXT.export })

    // Only its holder reads, with its token, and only the tables an archive holds.
    const rows = { ...auth, table: 'stakeholders', after: null }
    expect((await send('POST', `${base}/rows`, l.rw, rows)).status).toBe(409)
    expect((await send('POST', `${base}/rows`, l.sa, { ...rows, token: 'x'.repeat(43) })).status).toBe(409)
    const page = await ok<api.ExportRowsResponse>(await send('POST', `${base}/rows`, l.sa, rows))
    expect(page.rows.length).toBeGreaterThan(0)
    expect(page.rows.every((row) => row.org_id === l.orgId)).toBe(true)
    expect((await send('POST', `${base}/rows`, l.sa, { ...rows, table: 'stakeholder_tax_ids' })).status).toBe(400)
    expect((await send('POST', `${base}/rows`, l.sa, { ...rows, after: ['two', 'values'] })).status).toBe(400)

    // Its holder renews it.
    l.clock.time += 5 * 60_000
    expect(await ok(await send('POST', `${base}/renew`, l.sa, auth))).toEqual({ expiresAt: l.clock.time + api.ARCHIVE_LIMITS.leaseMs })
    expect((await send('POST', `${base}/renew`, l.rw, auth)).status).toBe(409)

    // Another app admin ends it at once: the freeze lifts, and the holder's export is over.
    expect((await send('POST', `${base}/end`, l.rw, { leaseId: lease.leaseId })).status).toBe(204)
    expect((await send('POST', `${base}/end`, l.rw, { leaseId: lease.leaseId })).status).toBe(204)
    expect((await send('POST', `${base}/finish`, l.sa, { ...auth, manifestSha256: 'a'.repeat(64) })).status).toBe(409)
    await ok(await send('PATCH', l.path(''), l.rw, { version: org.version, displayName: 'Acme Moved' }))

    // A lease a closed page left lapses after 10 minutes, and another can start.
    await ok(await send('POST', base, l.rw), 201)
    l.clock.time += api.ARCHIVE_LIMITS.leaseMs + 1
    expect((await ok<api.Org>(await send('GET', l.path(''), l.sa))).frozen).toBeNull()
    await ok(await send('POST', base, l.sa), 201)
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM audit_events WHERE org_id = ? AND action = 'company.export_started'", l.orgId)).toBe(3)
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM audit_events WHERE org_id = ? AND action = 'company.export_ended'", l.orgId)).toBe(1)
  })

  it('fails at its end when records moved while it read them, but not for what the app records itself', async () => {
    const l = await ledgerHarness()
    const send = sendTo(l.db)
    const base = l.path('/archive/export')
    let lease = await ok<api.StartExportResponse>(await send('POST', base, l.sa), 201)
    await l.db.prepare(
      "INSERT INTO stakeholders (id, org_id, kind, display_name, relationship, created_at, updated_at) VALUES (?, ?, 'individual', 'Slipped In', 'employee', ?, ?)",
    ).bind(crypto.randomUUID(), l.orgId, ACME_NOW, ACME_NOW).run()
    const moved = await send('POST', `${base}/finish`, l.sa, { leaseId: lease.leaseId, token: lease.token, manifestSha256: 'a'.repeat(64) })
    expect(moved.status).toBe(409)
    expect(JSON.stringify(await moved.json())).toContain('Records changed while exporting (stakeholders)')
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM audit_events WHERE org_id = ? AND action = 'company.export_ended' AND result = 'error'", l.orgId)).toBe(1)
    expect(await count(l.db, 'SELECT COUNT(*) AS n FROM export_leases')).toBe(0)

    // A refused write is audited while frozen, and so is a person's download, which the freeze allows: neither moved anything.
    const document = await upload(l, 'Board consent')
    lease = await ok<api.StartExportResponse>(await send('POST', base, l.sa), 201)
    const org = await ok<api.Org>(await send('GET', l.path(''), l.rw))
    expect((await send('PATCH', l.path(''), l.rw, { version: org.version, displayName: 'Acme Moved' })).status).toBe(403)
    expect((await send('GET', l.path(`/documents/${document.id}/download`), l.ro)).status).toBe(200)
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM audit_events WHERE org_id = ? AND action = 'document.download'", l.orgId)).toBe(1)
    await ok(await send('POST', `${base}/finish`, l.sa, { leaseId: lease.leaseId, token: lease.token, manifestSha256: 'a'.repeat(64) }))
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM audit_events WHERE org_id = ? AND action = 'company.exported'", l.orgId)).toBe(1)

    // A person's audited change that moved no count still fails it.
    lease = await ok<api.StartExportResponse>(await send('POST', base, l.sa), 201)
    await l.db.prepare("INSERT INTO audit_events (occurred_at, org_id, org_seq, actor_user_id, auth_method, action, result) VALUES (?, ?, (SELECT MAX(org_seq) + 1 FROM audit_events WHERE org_id = ?), ?, 'console', 'stakeholder.update', 'success')")
      .bind(ACME_NOW, l.orgId, l.orgId, l.rw['x-suger-user-id']).run()
    const changed = await send('POST', `${base}/finish`, l.sa, { leaseId: lease.leaseId, token: lease.token, manifestSha256: 'a'.repeat(64) })
    expect(changed.status).toBe(409)
    expect(JSON.stringify(await changed.json())).toContain('Records changed while exporting (an audited change)')
  })
})

describe('an archive import', () => {
  it('writes its steps in order under its rules, takes a repeat, and continues where a closed page left it', async () => {
    const l = await richCompany()
    const { zip } = await exportCompany(sendTo(l.db), l.orgId, l.sa)
    const target = await freshDatabase(l.sa)
    const prepared = archive.prepareImport(await archive.readArchive(zip), 'keep', ACME_NOW)
    const created = await ok<api.ArchiveImport>(await target.send('POST', '/api/archive-imports', l.sa, prepared.request), 201)
    expect(created).toMatchObject({ status: 'writing', stepsDone: 0, stepCount: prepared.steps.length })
    expect(await count(target.db, "SELECT COUNT(*) AS n FROM audit_events WHERE org_id IS NULL AND action = 'company.import_started'")).toBe(1)
    // One open import per organization.
    expect((await target.send('POST', '/api/archive-imports', l.sa, prepared.request)).status).toBe(409)

    const steps = `/api/archive-imports/${created.id}/steps`
    expect((await target.send('POST', steps, l.sa, prepared.steps[1])).status).toBe(409)
    const first = prepared.steps[0]!
    const owned = first.ops.find((op): op is Extract<api.ArchiveOp, { op: 'insert' }> => op.op === 'insert' && 'org_id' in op.row)!
    const refusals: [api.ArchiveOp, string][] = [
      [{ ...owned, row: { ...owned.row, org_id: '00000000-0000-4000-8000-0000000000ff' } }, 'belongs to another company'],
      [{ op: 'insert', table: 'export_leases', row: { org_id: l.orgId } }, 'doesn\'t write export_leases'],
      [{ ...owned, row: { ...owned.row, console_organization_id: 'console-org-9' } }, 'no console_organization_id'],
      [{ op: 'insert', table: 'audit_events', row: { id: 1, org_id: l.orgId } }, 'no id'],
      [{ ...owned, row: { ...owned.row, version: 'one' } }, 'wrong type'],
      [{ op: 'update', table: 'stakeholders', key: { id: l.id('S04') }, expect: {}, set: { display_name: 'Someone Else' } }, 'names the state'],
      [{ op: 'update', table: 'stakeholders', key: { id: l.id('S04') }, expect: { version: 1 }, set: { org_id: l.orgId } }, 'keeps its key and company'],
      // D1's limits, which a step under 256 KiB can reach: bound values here, statements below.
      [{
        op: 'update', table: 'stakeholders', key: { id: l.id('S04') }, set: { display_name: 'Someone Else' },
        expect: Object.fromEntries(Array.from({ length: 99 }, (_, index) => [`column_${index}`, 1])),
      }, 'binds more than 100 values'],
    ]
    for (const [op, message] of refusals) {
      const refused = await target.send('POST', steps, l.sa, { n: 1, ops: [op] })
      expect(refused.status, message).toBe(422)
      expect(errorOf(await refused.json()).violations, message).toContainEqual(expect.objectContaining({ code: 'ARCHIVE_STEP_REFUSED', message: expect.stringContaining(message) }))
    }
    const crowded = await target.send('POST', steps, l.sa, { n: 1, ops: Array.from({ length: 50 }, () => owned) })
    expect(crowded.status).toBe(422)
    expect(errorOf(await crowded.json()).violations).toContainEqual(expect.objectContaining({
      code: 'ARCHIVE_STEP_REFUSED', message: 'Step 1 needs more than 50 statements, the limit for one step',
    }))
    // A row the database refuses fails its whole step: nothing of it is written.
    const broken = await target.send('POST', steps, l.sa, { n: 1, ops: [...first.ops, { ...owned, row: { ...owned.row } }] })
    expect(broken.status).toBe(422)
    expect(await count(target.db, 'SELECT COUNT(*) AS n FROM stakeholders')).toBe(0)

    // The first step, and its repeat, which answers the same; Finish waits for the rest.
    expect(await ok(await target.send('POST', steps, l.sa, first))).toEqual({ stepsDone: 1 })
    expect(await ok(await target.send('POST', steps, l.sa, first))).toEqual({ stepsDone: 1 })
    expect((await target.send('POST', `/api/archive-imports/${created.id}/finish`, l.sa)).status).toBe(409)
    // A document before its row is written, or with other bytes, is refused.
    const [documentId, document] = [...prepared.documents][0]!
    const early = await target.send('PUT', `/api/archive-imports/${created.id}/documents/${documentId}`, l.sa, document.bytes, { 'Content-Type': 'application/octet-stream', 'X-Content-SHA256': document.sha256 })
    expect(early.status).toBe(404)

    // The page reopens and carries on from the open import. Once the row is written, other bytes under the document's
    // own digest are refused, and nothing is stored.
    const plain = importClient(target.send, l.sa)
    let tampered = 0
    const client: archive.ImportClient = {
      ...plain,
      document: async (importId, id, sha256, bytes) => {
        if (tampered++ === 0) {
          const other = new Uint8Array(bytes)
          other[0] = other[0]! ^ 1
          const refused = await target.send('PUT', `/api/archive-imports/${importId}/documents/${id}`, l.sa, other, { 'Content-Type': 'application/octet-stream', 'X-Content-SHA256': sha256 })
          expect(refused.status).toBe(422)
          expect(errorOf(await refused.json())).toMatchObject({ code: 'digest_mismatch' })
          expect((await plain.open())!.missingDocuments).toContain(id)
        }
        return plain.document(importId, id, sha256, bytes)
      },
    }
    const open = await client.open()
    expect(open).toMatchObject({ id: created.id, stepsDone: 1 })
    const done = await archive.runImport(client, prepared, open)
    expect(tampered).toBeGreaterThan(0)
    expect(done, JSON.stringify(done.finish)).toMatchObject({ status: 'arrived' })
    expect(await client.open()).toBeNull()
  })

  it('keeps a reference that names a row by its id alone inside the importing company', async () => {
    const l = await richCompany()
    const { zip } = await exportCompany(sendTo(l.db), l.orgId, l.sa)
    const other: Identity = consoleHeaders({ userId: 'console-user-2', organizationId: 'console-org-2', email: 'second.owner@example.test', name: 'Second Owner' })
    const send = sendTo(l.db)
    await ok(await send('GET', '/api/me', other))
    const prepared = archive.prepareImport(await archive.readArchive(zip), 'remap', ACME_NOW + 1)
    const created = await ok<api.ArchiveImport>(await send('POST', '/api/archive-imports', other, prepared.request), 201)
    const message = await l.db.prepare('SELECT id FROM notifications WHERE org_id = ? LIMIT 1').bind(l.orgId).first<{ id: string }>()
    expect(message).not.toBeNull()

    // A delivery attempt naming the original company's message, which is read by its message alone.
    const attempt: api.ArchiveOp = {
      op: 'insert', table: 'notification_attempts',
      row: { notification_id: message!.id, org_id: created.orgId, attempt_no: 1, lease_token: 'synthetic-lease', started_at: ACME_NOW, finished_at: ACME_NOW, outcome: 'sent' },
    }
    const refused = await send('POST', `/api/archive-imports/${created.id}/steps`, other, { n: 1, ops: [attempt] })
    expect(refused.status).toBe(422)
    expect(errorOf(await refused.json()).violations).toContainEqual(expect.objectContaining({
      code: 'ARCHIVE_STEP_REFUSED', message: expect.stringContaining('names a notifications row that isn\'t this company\'s'),
    }))
    expect(await count(l.db, 'SELECT COUNT(*) AS n FROM notification_attempts WHERE org_id = ?', created.orgId)).toBe(0)

    // The restore's own references, the merged holder's among them, stay inside it.
    const client = importClient(send, other)
    const done = await archive.runImport(client, prepared, await client.open())
    expect(done, JSON.stringify(done.finish)).toMatchObject({ status: 'arrived', idMode: 'remap' })
    expect(await count(l.db, 'SELECT COUNT(*) AS n FROM stakeholders WHERE org_id = ? AND merged_into_id IS NOT NULL', done.orgId)).toBe(1)
  })

  it('finds a company unlike its archive at Finish, and is abandoned by its typed name; a retry remaps', async () => {
    const l = await ledgerHarness()
    const { zip } = await exportCompany(sendTo(l.db), l.orgId, l.sa)
    const target = await freshDatabase(l.sa)
    const contents = await archive.readArchive(zip)
    const prepared = archive.prepareImport(contents, 'keep', ACME_NOW)
    // A step changed after the archive was made: a holder's name.
    const step = prepared.steps.find((candidate) => candidate.ops.some((op) => op.op === 'insert' && op.table === 'stakeholders'))!
    const index = step.ops.findIndex((op) => op.op === 'insert' && op.table === 'stakeholders')
    const op = step.ops[index] as Extract<api.ArchiveOp, { op: 'insert' }>
    step.ops[index] = { ...op, row: { ...op.row, display_name: 'Someone Else' } }
    const client = importClient(target.send, l.sa)
    const found = await archive.runImport(client, prepared, null)
    expect(found.status).toBe('finishing')
    expect(found.finish?.problems).toContain('stakeholders: the rows written differ from the archive\'s')
    const again = await target.send('POST', `/api/archive-imports/${found.id}/finish`, l.sa)
    expect(again.status).toBe(422)
    expect(errorOf(await again.json()).violations).toContainEqual(expect.objectContaining({ code: 'ARCHIVE_MISMATCH' }))

    const abandon = `/api/archive-imports/${found.id}/abandon`
    expect((await target.send('POST', abandon, l.sa, { version: found.version, confirmation: 'Someone Else' })).status).toBe(400)
    expect((await target.send('POST', abandon, l.sa, { version: found.version + 1, confirmation: found.displayName })).status).toBe(409)
    expect(await ok(await target.send('POST', abandon, l.sa, { version: found.version, confirmation: found.displayName }))).toMatchObject({ status: 'abandoned' })
    expect(await target.db.prepare('SELECT status FROM orgs WHERE id = ?').bind(l.orgId).first('status')).toBe('archived')

    // The abandoned company keeps the archive's ids: a retry gives new ones.
    await expect(archive.runImport(client, archive.prepareImport(contents, 'keep', ACME_NOW), null)).rejects.toThrow(archive.ArchiveIdsTakenError)
    const retry = await archive.runImport(client, archive.prepareImport(contents, 'remap', ACME_NOW + 60_000), null)
    expect(retry, JSON.stringify(retry.finish)).toMatchObject({ status: 'arrived', idMode: 'remap' })
  })

  it('refuses an organization whose company holds records, and replaces an empty one at arrival', async () => {
    const l = await ledgerHarness()
    const { zip } = await exportCompany(sendTo(l.db), l.orgId, l.sa)
    const prepared = archive.prepareImport(await archive.readArchive(zip), 'remap', ACME_NOW)
    const refused = await sendTo(l.db)('POST', '/api/archive-imports', l.sa, prepared.request)
    expect(refused.status).toBe(422)
    expect(errorOf(await refused.json()).violations).toContainEqual(expect.objectContaining({ code: 'ARCHIVE_COMPANY_HAS_RECORDS' }))

    const target = await freshDatabase(l.sa)
    const empty = await ok<api.Org>(await target.send('POST', '/api/orgs', l.sa, {
      orgKey: 'placeholder-example', legalName: 'Placeholder Example, Inc.', displayName: 'Placeholder Example', timezone: 'UTC',
    }), 201)
    const done = await archive.runImport(importClient(target.send, l.sa), prepared, null)
    expect(done.status).toBe('arrived')
    expect(await target.db.prepare('SELECT status FROM orgs WHERE id = ?').bind(empty.id).first('status')).toBe('archived')
    // The restored company takes the replaced one's key, so the access policy's lists still name it.
    const keys = await target.db.prepare('SELECT id, org_key, slug FROM orgs ORDER BY created_at').all<{ id: string; org_key: string; slug: string }>()
    expect(keys.results.find((row) => row.id === done.orgId)?.org_key).toBe(empty.orgKey)
  })
})

describe('the export reminder', () => {
  it('asks app admins for an export when none finished in 35 days', async () => {
    const l = await ledgerHarness()
    const send = sendTo(l.db)
    await l.db.prepare('UPDATE orgs SET created_at = ?, version = version + 1 WHERE id = ?').bind(ACME_NOW - api.ARCHIVE_LIMITS.exportDueMs - 60_000, l.orgId).run()
    const due = async (identity: Identity) => (await ok<api.DashboardResponse>(await send('GET', l.path('/dashboard'), identity))).needsAttention
      .filter((item) => item.kind === 'ARCHIVE_EXPORT_DUE')
    expect(await due(l.sa)).toEqual([{ kind: 'ARCHIVE_EXPORT_DUE', count: 1, dueDate: null, href: api.SYSTEM_HREF }])
    expect(await due(l.ro)).toEqual([])
    expect((await ok<api.ArchiveStatus>(await send('GET', l.path('/archive'), l.sa))).exportDue).toBe(true)
    await exportCompany(send, l.orgId, l.sa)
    expect(await due(l.sa)).toEqual([])
    expect(await ok<api.ArchiveStatus>(await send('GET', l.path('/archive'), l.sa))).toMatchObject({ lastExportAt: ACME_NOW, exportDue: false, lease: null })
  })
})
