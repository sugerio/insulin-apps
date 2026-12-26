import { inflateSync } from 'node:zlib'
import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { api, engine } from '../../src/app/shared/index.ts'
import { certificatePdf, sharesInWords, type CertificateContent } from '../../src/app/server/lib/certificates/pdf.ts'
import { appRequestWithDatabase } from '../support/server-harness.ts'
import {
  addDocument, batchIncludesSql, batchRaceInjector, commit, count, errorOf, getJson, holderIdentity, ledgerHarness, withRestrictedShares, type Identity, type LedgerHarness,
} from '../support/ledger-helpers.ts'
import { WINDOWS, type Acme } from '../shared/engine/fixtures/acme.ts'
import { usd, uuid } from '../shared/engine/fixtures/builder.ts'

// Stock certificates Cap Table generates (lib/certificates/): an outstanding share lot gets its PDF the first time an admin
// or its holder downloads it, and right after the command that issues it; the PDF is a frozen, generated document linked
// to the lot, and the lot's certificate reads VOID once the lot is no longer outstanding. The ledger never changes.

const S04_EMAIL = 's04.holder@example.test'
const S01_EMAIL = 's01.holder@example.test'
const S24_EMAIL = 's24.holder@example.test'

/** The text a pdf-lib PDF draws with a standard font: its Flate streams inflated, and each hex string decoded. */
function pdfText(bytes: Uint8Array): string {
  const raw = Buffer.from(bytes).toString('latin1')
  const out: string[] = []
  for (const match of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let content: string
    try {
      content = inflateSync(Buffer.from(match[1]!, 'latin1')).toString('latin1')
    } catch {
      content = match[1]!
    }
    for (const text of content.matchAll(/<([0-9A-Fa-f]*)>\s*Tj/g)) out.push(Buffer.from(text[1]!, 'hex').toString('latin1'))
  }
  return out.join('\n')
}

const adminPath = (l: LedgerHarness, label: string) => l.path(`/securities/${l.id(label)}/certificate`)
const holderPath = (l: LedgerHarness, id: string) => `/api/portal/orgs/${l.orgId}/securities/${id}/certificate`

async function pdf(response: Response): Promise<Uint8Array> {
  const bytes = new Uint8Array(await response.arrayBuffer())
  expect(response.status, Buffer.from(bytes).toString('utf8').slice(0, 300)).toBe(200)
  expect(response.headers.get('Content-Type')).toBe('application/pdf')
  return bytes
}

async function harness(extend: (acme: Acme) => void = withRestrictedShares): Promise<LedgerHarness> {
  const l = await ledgerHarness({ emails: { S04: S04_EMAIL, S01: S01_EMAIL, S24: S24_EMAIL }, extend })
  await l.db.prepare('UPDATE orgs SET jurisdiction = ?, version = version + 1 WHERE id = ?').bind('US-DE', l.orgId).run()
  await l.db.prepare('UPDATE stakeholders SET legal_name = ?, version = version + 1 WHERE id = ?').bind('Avery Synthetic Founder', l.id('S01')).run()
  const signatory = (id: string, name: string, title: string, capabilities: string[], created: number) => l.db.prepare(
    `INSERT INTO org_signatories (id, org_id, name, title, capabilities, active, email, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, ?, 1, ?, ?)`,
  ).bind(id, l.orgId, name, title, JSON.stringify(capabilities), `${id.slice(0, 4)}@example.test`, created, created).run()
  await signatory('00000000-0000-4000-8000-0000000051a1', 'Morgan Vale', 'Chief Executive Officer', ['options_signatory', 'certificate_primary'], 1)
  await signatory('00000000-0000-4000-8000-0000000051a2', 'Riley Stone', 'Secretary', ['certificate_secondary'], 2)
  await signatory('00000000-0000-4000-8000-0000000051a3', 'Jordan Pike', 'Treasurer', ['options_signatory'], 3)
  return l
}

/** S04's OPT-L, an NSO of 10,000 options vested at grant, with a legend recorded on the option itself. */
function withLegendedOption(acme: Acme): void {
  withRestrictedShares(acme)
  const { b, id, cls, plan } = acme
  b.command('grant:OPT-L', (c) => {
    const lot = c.security('OPT-L', { family: 'EQUITY_COMPENSATION', subtype: 'OPTION_NSO', stakeholderId: id('S04'), stockClassId: cls.CS, stockPlanId: plan, parentSecurityId: null })
    const vt = b.vestingTerms('vt:OPT-L', { type: 'EXPLICIT', events: [{ date: '2025-01-15', quantity: '10000' }] })
    c.tx('TX_EQUITY_COMPENSATION_ISSUANCE', '2025-01-15', {
      security_id: lot, custom_id: 'OPT-L', stakeholder_id: id('S04'), stock_plan_id: plan, stock_class_id: cls.CS, compensation_type: 'OPTION_NSO',
      quantity: '10000', exercise_price: usd('0.1'), vesting_terms_id: vt.id, x_definition_sha256: vt.sha, expiration_date: '2035-01-15',
      termination_exercise_windows: WINDOWS, board_approval_date: '2025-01-15', x_exemption: { federal: 'RULE_701' },
      x_legends: [{ legend_id: uuid('legend:OPT-L'), name: 'Synthetic option legend', text: 'Synthetic legend text recorded on the option.' }],
    })
    c.tx('TX_VESTING_START', '2025-01-15', { security_id: lot, x_vesting_start_date: '2025-01-15' })
  })
}

async function exerciseBody(l: LedgerHarness, extra: Record<string, unknown> = {}) {
  return {
    securityId: l.id('OPT-1'),
    quantity: '10000',
    notice: { documentId: await addDocument(l.db, l.orgId, 'NOTICE_OF_EXERCISE'), receivedOn: '2026-10-20' },
    payment: { amount: '1000', receivedOn: '2026-10-20', method: 'ACH', reference: 'EX-OPT-1' },
    exerciseDate: '2026-10-20',
    fmv: { source: 'valuation', valuationId: l.id('V5') },
    tax: { treatment: 'W2' },
    resultingShares: [{ portion: 'ISO', displayId: 'CS-11' }],
    ...extra,
  }
}

/** `reverse-command` as the UI sends it: after the reversal preview, with its head, diff hash and the lot typed. */
async function reverse(l: LedgerHarness, commandId: string, confirmation: string) {
  const shown = await getJson<api.ReversalPreview>(l, l.sa, `/commands/${commandId}/reversal-preview`)
  const response = await l.api('POST', l.path('/commands/reverse-command'), l.sa, {
    commandId, note: 'Recorded in error', expectedLedgerSeq: shown.ledgerSeq, expectedDiffSha256: shown.diffSha256, confirmation,
  })
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(200)
}

async function repurchaseCs4(l: LedgerHarness, identity: Identity = l.rw) {
  return commit(l, identity, 'record-repurchase', {
    securityId: l.id('CS-4'), effectiveDate: '2026-10-20', quantity: '34500', pricePerShare: '0.31',
    consideration: { method: 'CHECK', paidDate: '2026-10-20', reference: 'Check 1042' },
    noticeDocumentId: await addDocument(l.db, l.orgId, 'OTHER'), confirmation: 'CS-4',
  })
}

describe('a share lot\'s stock certificate', () => {
  it('is generated the first time an admin downloads it, with everything a certificate carries, and served again after', async () => {
    const l = await harness()
    const before = await getJson<api.SecurityDetail>(l, l.sa, `/securities/${l.id('CS-1')}`)
    expect(before.certificate).toBeNull()
    const seq = await l.db.prepare('SELECT seq FROM ledger_heads WHERE org_id = ?').bind(l.orgId).first<number>('seq')

    const bytes = await pdf(await l.api('GET', adminPath(l, 'CS-1'), l.sa))
    const text = pdfText(bytes)
    for (const expected of [
      'Acme Robotics, Inc.', 'Incorporated under the laws of the State of Delaware', 'STOCK CERTIFICATE', 'Certificate No. CS-1',
      '4,000,000 Shares', 'Avery Synthetic Founder', 'four million', 'Common Stock (common stock). Par value: $0.0001 per share',
      'Morgan Vale', 'Chief Executive Officer', 'Riley Stone', 'Secretary', 'Legends: certificate No. CS-1',
    ]) expect(text).toContain(expected)
    expect(text).not.toContain('Jordan Pike')
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(2)

    const detail = await getJson<api.SecurityDetail>(l, l.sa, `/securities/${l.id('CS-1')}`)
    expect(detail.certificate).toMatchObject({ number: 'CS-1', status: 'ISSUED', generated: true })
    const document = await l.db.prepare('SELECT kind, source, holder_visible, frozen_at, filename, sha256 FROM documents WHERE id = ?').bind(detail.certificate!.documentId).first()
    expect(document).toMatchObject({ kind: 'CERTIFICATE', source: 'generated', holder_visible: 0, filename: 'Stock certificate CS-1.pdf' })
    expect((document as { frozen_at: number | null }).frozen_at).not.toBeNull()
    const record = await l.db.prepare('SELECT certificate_number, status, issued_date, document_id, signatories, rendering_note FROM certificates WHERE security_id = ?').bind(l.id('CS-1')).first<Record<string, string>>()
    expect(record).toMatchObject({ certificate_number: 'CS-1', status: 'ISSUED', document_id: detail.certificate!.documentId, rendering_note: 'Generated by Cap Table' })
    expect(JSON.parse(record!.signatories!)).toEqual([
      { name: 'Morgan Vale', title: 'Chief Executive Officer', signedAt: null }, { name: 'Riley Stone', title: 'Secretary', signedAt: null },
    ])

    // A second download serves the same file and generates nothing.
    const again = await pdf(await l.api('GET', adminPath(l, 'CS-1'), l.rw))
    expect(Buffer.from(again).equals(Buffer.from(bytes))).toBe(true)
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM documents WHERE kind = 'CERTIFICATE' AND source = 'generated'")).toBe(1)
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM audit_events WHERE action = 'certificate.generate' AND target_id = ?", l.id('CS-1'))).toBe(1)
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM audit_events WHERE action = 'document.download' AND target_id = ?", detail.certificate!.documentId)).toBe(2)

    // A derived document, never a ledger fact: the ledger is where it was, and it still verifies.
    expect(await l.db.prepare('SELECT seq FROM ledger_heads WHERE org_id = ?').bind(l.orgId).first<number>('seq')).toBe(seq)
    const verified = await l.api('POST', `/api/admin/orgs/${l.orgId}/verify-ledger`, l.sa, undefined, { 'Idempotency-Key': 'verify-after-certificate' })
    expect(verified.status).toBe(200)
    expect(await verified.json()).toMatchObject({ ok: true })

    // The certificates list shows it with its PDF.
    const list = await getJson<{ items: api.Certificate[] }>(l, l.sa, '/certificates')
    expect(list.items).toEqual([expect.objectContaining({ securityId: l.id('CS-1'), certificateNumber: 'CS-1', status: 'ISSUED', generated: true, documentId: detail.certificate!.documentId })])
  })

  it('is generated right after the command that issues the lot, and the holder downloads it from their own view', async () => {
    const l = await harness()
    const result = await commit(l, l.rw, 'exercise-option', await exerciseBody(l))
    const lot = result.created.securityIds[0]!
    const record = await l.db.prepare('SELECT certificate_number, status, document_id FROM certificates WHERE security_id = ?').bind(lot).first<{ document_id: string | null }>()
    expect(record).toMatchObject({ certificate_number: 'CS-11', status: 'ISSUED' })
    expect(record!.document_id).not.toBeNull()
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM audit_events WHERE action = 'certificate.generate' AND target_id = ? AND actor_kind = 'system'", lot)).toBe(1)

    const holder = holderIdentity(S04_EMAIL)
    const detail = await getJson<api.PortalSecurityDetail>(l, holder, `/api/portal/orgs/${l.orgId}/securities/${lot}`)
    expect(detail.detail).toMatchObject({ family: 'STOCK', form: 'certificate', certificate: { number: 'CS-11', current: true } })
    const text = pdfText(await pdf(await l.api('GET', holderPath(l, lot), holder)))
    expect(text).toContain('Certificate No. CS-11')
    expect(text).toContain('10,000 (ten thousand) shares')
    expect(text).toContain('Issue date: October 20, 2026')
    expect(text).toContain('No legends are recorded for these shares.')
  })

  it('carries only the legends recorded on its lot: an exercise of an option with a legend gives its shares none', async () => {
    const l = await harness(withLegendedOption)
    const option = await getJson<api.SecurityDetail>(l, l.sa, `/securities/${l.id('OPT-L')}`)
    expect(option.legends.map((legend) => legend.name)).toEqual(['Synthetic option legend'])
    const result = await commit(l, l.rw, 'exercise-option', await exerciseBody(l, {
      securityId: l.id('OPT-L'), payment: { amount: '1000', receivedOn: '2026-10-20', method: 'ACH', reference: 'EX-OPT-L' },
      tax: { treatment: 'FORM_1099_NEC' }, resultingShares: [{ portion: 'NSO', displayId: 'CS-11' }],
    }))
    const lot = result.created.securityIds[0]!
    const shares = await getJson<api.SecurityDetail>(l, l.sa, `/securities/${lot}`)
    expect(shares.legends).toEqual([])
    const record = await l.db.prepare('SELECT legends FROM certificates WHERE security_id = ?').bind(lot).first<{ legends: string }>()
    expect(JSON.parse(record!.legends)).toEqual([])
    const text = pdfText(await pdf(await l.api('GET', l.path(`/securities/${lot}/certificate`), l.sa)))
    expect(text).toContain('No legends are recorded for these shares.')
    expect(text).not.toContain('Synthetic option legend')
  })

  it('is only ever its own holder\'s, and only for shares', async () => {
    const l = await harness()
    const s01 = holderIdentity(S01_EMAIL)
    // S04's lot CS-7, asked for by S01: not found, and nothing generated.
    const other = await l.api('GET', holderPath(l, l.id('CS-7')), s01)
    expect(other.status).toBe(404)
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM documents WHERE kind = 'CERTIFICATE'")).toBe(0)
    // An option has no stock certificate, for its holder or an admin.
    expect((await l.api('GET', holderPath(l, l.id('OPT-1')), holderIdentity(S04_EMAIL))).status).toBe(404)
    expect((await l.api('GET', adminPath(l, 'OPT-1'), l.sa)).status).toBe(404)
    // Someone with no holdings here gets none either.
    expect((await l.api('GET', holderPath(l, l.id('CS-1')), holderIdentity('nobody@example.test'))).status).toBe(404)
    // Their own lot, they do.
    await pdf(await l.api('GET', holderPath(l, l.id('CS-1')), s01))
    // A View-only admin with personal data downloads it (counted as an export).
    await pdf(await l.api('GET', adminPath(l, 'CS-1'), l.ro))
  })

  it('reads VOID once the lot is repurchased: kept for the company, never offered to the holder, current again when reversed', async () => {
    const l = await harness()
    await pdf(await l.api('GET', adminPath(l, 'CS-4'), l.sa))
    const repurchase = await repurchaseCs4(l)
    const detail = await getJson<api.SecurityDetail>(l, l.sa, `/securities/${l.id('CS-4')}`)
    expect(detail.certificate).toMatchObject({ number: 'CS-4', status: 'VOID', generated: true })
    // Kept: the record is unchanged and the admin still downloads it.
    expect(await l.db.prepare('SELECT status FROM certificates WHERE security_id = ?').bind(l.id('CS-4')).first('status')).toBe('ISSUED')
    await pdf(await l.api('GET', adminPath(l, 'CS-4'), l.sa))
    const list = await getJson<{ items: api.Certificate[] }>(l, l.sa, '/certificates')
    expect(list.items.find((item) => item.securityId === l.id('CS-4'))?.status).toBe('VOID')
    // The vested remainder is a new lot, with a certificate of its own from the command.
    const balance = repurchase.created.securityIds[0]!
    expect(await l.db.prepare('SELECT certificate_number FROM certificates WHERE security_id = ?').bind(balance).first('certificate_number')).toMatch(/^CS-/)

    // Reversed, the repurchase never happened: the certificate is current again.
    await reverse(l, repurchase.commandId!, 'CS-4')
    const restored = await getJson<api.SecurityDetail>(l, l.sa, `/securities/${l.id('CS-4')}`)
    expect(restored.certificate).toMatchObject({ status: 'ISSUED' })
    // The balance lot was reversed with it: its certificate is void, and kept.
    const after = await getJson<{ items: api.Certificate[] }>(l, l.sa, '/certificates')
    expect(after.items.find((item) => item.securityId === balance)?.status).toBe('VOID')
    expect(after.items.find((item) => item.securityId === l.id('CS-4'))?.status).toBe('ISSUED')
  })

  it('shows the holder a repurchased lot\'s generated certificate as their stock certificate, now void, never a migrated one', async () => {
    const l = await harness()
    await pdf(await l.api('GET', adminPath(l, 'CS-4'), l.sa))
    await repurchaseCs4(l)
    const detail = await getJson<api.PortalSecurityDetail>(l, holderIdentity(S24_EMAIL), `/api/portal/orgs/${l.orgId}/securities/${l.id('CS-4')}`)
    expect(detail.detail).toMatchObject({ form: 'certificate', certificate: { number: 'CS-4', current: false } })
  })

  it('reads in the cap table export as on the share\'s page: generated, generated at the first download, or void', async () => {
    const l = await harness()
    await pdf(await l.api('GET', adminPath(l, 'CS-1'), l.sa))
    await pdf(await l.api('GET', adminPath(l, 'CS-4'), l.sa))
    await repurchaseCs4(l)
    const report = await getJson<api.ReportJson>(l, l.sa, '/reports/cap-table?format=json')
    const shares = report.sheets.find((sheet) => sheet.name === 'Shares')!
    const status = (lot: string) => shares.rows.find((row) => row[0] === lot)?.[shares.columns.indexOf('Certificate Status')]
    expect([status('CS-1'), status('CS-2'), status('CS-4')]).toEqual(['generated by Cap Table', 'generated at the first download', 'void'])
  })

  it('is never offered to the holder once void', async () => {
    const l = await harness()
    const result = await commit(l, l.rw, 'exercise-option', await exerciseBody(l))
    const lot = result.created.securityIds[0]!
    await reverse(l, result.commandId!, 'OPT-1')
    const holder = holderIdentity(S04_EMAIL)
    const refused = await l.api('GET', holderPath(l, lot), holder)
    expect(refused.status).toBe(404)
    // The admin still has it, marked void, and can download it.
    expect((await getJson<api.SecurityDetail>(l, l.sa, `/securities/${l.id('OPT-1')}`)).numbers!.exercised).toBe('50000')
    expect(pdfText(await pdf(await l.api('GET', l.path(`/securities/${lot}/certificate`), l.sa)))).toContain('Certificate No. CS-11')
    expect(await l.db.prepare('SELECT status FROM certificates WHERE security_id = ?').bind(lot).first('status')).toBe('ISSUED')
    const list = await getJson<{ items: api.Certificate[] }>(l, l.sa, '/certificates')
    expect(list.items.find((item) => item.securityId === lot)?.status).toBe('VOID')
  })

  it('isn\'t generated while the company is frozen, but one already made still downloads', async () => {
    const l = await harness()
    await pdf(await l.api('GET', adminPath(l, 'CS-1'), l.sa))
    const org = await getJson<api.Org>(l, l.sa, '')
    expect((await l.api('POST', l.path('/kill-switches'), l.sa, { version: org.version, incidentReadOnly: true }, { 'Idempotency-Key': 'freeze-for-certificates' })).status).toBe(200)
    const frozen = await l.api('GET', adminPath(l, 'CS-2'), l.sa)
    expect(frozen.status).toBe(403)
    expect(errorOf(await frozen.json())).toMatchObject({ code: 'forbidden', reason: 'org_read_only' })
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM certificates WHERE security_id = ?", l.id('CS-2'))).toBe(0)
    await pdf(await l.api('GET', adminPath(l, 'CS-1'), l.sa))
  })

  it('gives an imported certificate record without a PDF the one Cap Table generates, keeping the record', async () => {
    const l = await harness()
    await l.db.prepare(
      `INSERT INTO certificates (id, org_id, security_id, certificate_number, status, issued_date, signatories, legends, version, created_at, updated_at, pulley_id)
       VALUES (?, ?, ?, 'CS-2', 'ISSUED', '2021-02-15', '[]', '[]', 1, 1, 1, 'syn-cert-2')`,
    ).bind('00000000-0000-4000-8000-00000000c002', l.orgId, l.id('CS-2')).run()
    await pdf(await l.api('GET', adminPath(l, 'CS-2'), l.sa))
    expect(await count(l.db, 'SELECT COUNT(*) AS n FROM certificates WHERE security_id = ?', l.id('CS-2'))).toBe(1)
    const detail = await getJson<api.SecurityDetail>(l, l.sa, `/securities/${l.id('CS-2')}`)
    expect(detail.certificate).toMatchObject({ id: '00000000-0000-4000-8000-00000000c002', number: 'CS-2', status: 'ISSUED', generated: true })
    expect(detail.certificate!.documentId).not.toBeNull()
  })

  it('is never offered to the holder when the record is cancelled, and gets no new PDF', async () => {
    const l = await harness()
    await l.db.prepare(
      `INSERT INTO certificates (id, org_id, security_id, certificate_number, status, issued_date, cancelled_date, cancel_reason, signatories, legends, version, created_at, updated_at, pulley_id)
       VALUES (?, ?, ?, 'CS-1', 'CANCELLED', '2021-02-15', '2024-01-01', 'Imported current certificate status', '[]', '[]', 1, 1, 1, 'syn-cert-1')`,
    ).bind('00000000-0000-4000-8000-00000000c001', l.orgId, l.id('CS-1')).run()
    const holder = holderIdentity(S01_EMAIL)
    expect((await l.api('GET', holderPath(l, l.id('CS-1')), holder)).status).toBe(404)
    const detail = await getJson<api.PortalSecurityDetail>(l, holder, `/api/portal/orgs/${l.orgId}/securities/${l.id('CS-1')}`)
    expect(detail.detail).toMatchObject({ certificate: { number: 'CS-1', current: false } })
    expect((await getJson<api.SecurityDetail>(l, l.sa, `/securities/${l.id('CS-1')}`)).certificate).toMatchObject({ status: 'CANCELLED', documentId: null })
    expect((await l.api('GET', adminPath(l, 'CS-1'), l.sa)).status).toBe(404)
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM documents WHERE kind = 'CERTIFICATE'")).toBe(0)
  })

  it('answers state_changed and stores nothing when the ledger moves while the certificate is generated', async () => {
    const l = await harness()
    const race = batchRaceInjector(l.db)
    race.arm(async () => { await repurchaseCs4(l) }, (statements) => batchIncludesSql(statements, 'INSERT INTO certificates'))
    const response = await appRequestWithDatabase(race.binding, adminPath(l, 'CS-4'), { method: 'GET' }, l.sa)
    expect(race.injections()).toBe(1)
    expect(response.status).toBe(409)
    expect(errorOf(await response.json())).toMatchObject({ code: 'conflict', reason: 'state_changed' })
    expect(await count(l.db, 'SELECT COUNT(*) AS n FROM certificates WHERE security_id = ?', l.id('CS-4'))).toBe(0)
    expect(await count(l.db, 'SELECT COUNT(*) AS n FROM document_upload_chunks')).toBe(0)
  })

  it('is listed for API clients and AI apps by what the caller may use', async () => {
    const l = await harness()
    const admin = await getJson<{ endpoints: { method: string; path: string }[] }>(l, l.sa, '/api/catalog')
    expect(admin.endpoints).toContainEqual(expect.objectContaining({ method: 'GET', path: '/api/orgs/{orgId}/securities/{id}/certificate' }))
    const holder = await getJson<{ endpoints: { method: string; path: string }[] }>(l, holderIdentity(S04_EMAIL), '/api/catalog')
    expect(holder.endpoints).toContainEqual(expect.objectContaining({ method: 'GET', path: '/api/portal/orgs/{orgId}/securities/{id}/certificate' }))
    expect(holder.endpoints.map((endpoint) => endpoint.path)).not.toContain('/api/orgs/{orgId}/securities/{id}/certificate')
  })
})

describe('the certificate PDF', () => {
  const content: CertificateContent = {
    company: { legalName: 'Acme Robotics, Inc.', state: 'Delaware' },
    number: 'CS-12', holder: 'Zoë Łukasz Example', shares: '1000.5',
    stockClass: { name: 'Series A-1 Preferred', type: 'PREFERRED', parValue: null, currency: 'USD' },
    issueDate: '2026-12-25', legends: [{ name: 'L1 · Securities Act legend', text: 'THE SHARES HAVE NOT BEEN REGISTERED.\nSECOND PARAGRAPH.' }],
    signatories: [{ name: 'Morgan Vale', title: 'Chief Executive Officer' }],
  }

  it('makes the same bytes from the same content, whatever the time, and never fails on a name the font can\'t draw', async () => {
    const first = await certificatePdf(content)
    await new Promise((resolve) => setTimeout(resolve, 5))
    const second = await certificatePdf(content)
    expect(Buffer.from(first).equals(Buffer.from(second))).toBe(true)
    const text = pdfText(first)
    expect(text).toContain('This certifies that Zo')
    expect(text).toContain('1,000.5 (one thousand point five) shares')
    expect(text).toContain('Series A-1 Preferred (preferred stock). Par value: none recorded')
    expect(text).toContain('Issue date: December 25, 2026')
    expect(text).toContain('THE SHARES HAVE NOT BEEN REGISTERED.')
  })

  it('keeps two signature lines, naming the officers there are', async () => {
    const text = pdfText(await certificatePdf(content))
    expect(text).toContain('Morgan Vale')
    expect(text).toContain('Authorized officer')
    const none = pdfText(await certificatePdf({ ...content, signatories: [] }))
    expect(none.split('Authorized officer').length - 1).toBe(2)
  })

  it('ends its last line with one period, whether or not the company\'s legal name ends with one', async () => {
    expect(pdfText(await certificatePdf(content))).toContain('Generated by Cap Table from the records of Acme Robotics, Inc.\n')
    const llc = pdfText(await certificatePdf({ ...content, company: { legalName: 'Acme Robotics LLC', state: 'Delaware' } }))
    expect(llc).toContain('Generated by Cap Table from the records of Acme Robotics LLC.\n')
  })

  it('keeps long names on the page', async () => {
    const long = { ...content, company: { legalName: 'Acme Robotics Holdings and Very Long Subsidiary Name for Testing Purposes, Incorporated'.repeat(2).slice(0, 200), state: 'Delaware' }, holder: 'Avery '.repeat(33).trim() }
    const bytes = await certificatePdf(long)
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(2)
  })
})

describe('shares in words', () => {
  it('writes a share count as a certificate does', () => {
    expect(sharesInWords('0')).toBe('zero')
    expect(sharesInWords('1')).toBe('one')
    expect(sharesInWords('10250')).toBe('ten thousand two hundred fifty')
    expect(sharesInWords('4000000')).toBe('four million')
    expect(sharesInWords('1234567891')).toBe('one billion two hundred thirty-four million five hundred sixty-seven thousand eight hundred ninety-one')
    expect(sharesInWords('100.5')).toBe('one hundred point five')
    expect(sharesInWords(engine.Dec.from('72000').toString())).toBe('seventy-two thousand')
    // Beyond the named scales the exact figure stands in, fraction and all.
    expect(sharesInWords('1234567890123456789012345678901234567.5')).toBe('1234567890123456789012345678901234567.5')
  })
})
