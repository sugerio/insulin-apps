import { inflateSync } from 'node:zlib'
import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { api, engine } from '../../src/app/shared/index.ts'
import { recordExercise, WINDOWS, type Acme } from '../shared/engine/fixtures/acme.ts'
import { usd } from '../shared/engine/fixtures/builder.ts'
import { IRIS_3921_COLUMNS } from '../../src/app/server/lib/tax/iris.ts'
import { alertUnreadableTaxIds, clearExpiredTaxIds, resealTaxIds } from '../../src/app/server/lib/tax/housekeeping.ts'
import { resealTaxId, type TaxIdRow } from '../../src/app/server/lib/tax/tax-ids.ts'
import { keyRingOf } from '../../src/app/server/lib/seal.ts'
import { runTick } from '../../src/app/server/lib/jobs/tick.ts'
import { sealedValues } from '../../src/app/server/lib/sealed-values.ts'
import { appRequestWithDatabase, consoleHeaders } from '../support/server-harness.ts'
import { TEST_SEAL_KEY } from '../support/fake-esign.ts'
import {
  batchIncludesSql, batchRaceInjector, checkContract, count, holderIdentity, ledgerHarness, linkAdmin, type Identity, type LedgerHarness,
} from '../support/ledger-helpers.ts'

// Form 3921 (routes/tax-forms.ts): Prepare writes a tax year's drafts from the ledger, Issue fixes the ones that pass
// their checks with a Copy B each, Correct writes a CORRECTED form, and Copy A goes to the IRS through the IRIS portal,
// whose every step the admin records. The values below are worked out by hand from the Acme fixture, never read from
// the engine.

const ENV = { CAPTABLE_SEAL_KEY: TEST_SEAL_KEY }
const YEAR = 2026
const HEADER = IRIS_3921_COLUMNS.map(([header]) => header).join(',')
const COMPANY_ADDRESS = { line1: '100 Example Plaza', city: 'Example City', region: 'CA', postalCode: '94105', country: 'US' }
const home = (n: number) => ({ line1: `${n} Example Way`, city: 'Springfield', region: 'CA', postalCode: '94000', country: 'US' })
/** Synthetic tax ids that pass the format checks; no real person's. */
const TIN = { S04: '123-45-6701', S23: '123-45-6702', S21: '123-45-6703' } as const
const EDITOR = consoleHeaders({ userId: 'tax-editor', role: 'EDITOR', email: 'tax.editor@example.test', name: 'Editor Example' })
const HOLDER_EMAIL = 's04.home@example.test'
const HOLDER = holderIdentity(HOLDER_EMAIL)
const keyOf = (byte: number) => btoa(String.fromCharCode(...new Uint8Array(32).fill(byte)))
/** The test ring with a newer key listed first: sealing takes the highest version, whatever the order. */
const ROTATED = `v2:${keyOf(9)},${TEST_SEAL_KEY}`

// Boxes 1 to 5 of the year's ISO exercises, by hand: grant date, exercise date, price, FMV and shares.
const S23_BOXES = { grantDate: '2024-03-15', exerciseDate: '2026-02-10', exercisePrice: '0.18', fmv: '0.95', shares: '42000', box6: null }
const S04_BOXES = { grantDate: '2023-04-14', exerciseDate: '2026-03-20', exercisePrice: '0.1', fmv: '0.95', shares: '50000', box6: null }
const S04_SECOND = { grantDate: '2024-03-15', exerciseDate: '2026-10-19', exercisePrice: '0.18', fmv: '0.95', shares: '10000', box6: null }
const S21_BOXES = { grantDate: '2024-08-15', exerciseDate: '2026-10-20', exercisePrice: '0.31', fmv: '0.95', shares: '30000', box6: null }

interface Harness extends LedgerHarness {
  /** The command that recorded S21's exercise, for reversing it. */
  s21Exercise: string
}

/** Acme, with S04's second ISO exercise and S21's, both in 2026. */
async function harness(): Promise<Harness> {
  let s21Exercise = ''
  const l = await ledgerHarness({
    emails: { S04: HOLDER_EMAIL },
    extend: (acme) => {
      recordExercise(acme, 'exercise:tax-S04', 'OPT-16', 'S04', 'CS-T1', '10000', 'ISO', '0.18', '2026-10-19')
      s21Exercise = recordExercise(acme, 'exercise:tax-S21', 'OPT-20', 'S21', 'CS-T2', '30000', 'ISO', '0.31', '2026-10-20')
    },
  })
  return { ...l, s21Exercise }
}

async function call(l: LedgerHarness, method: string, path: string, identity: Identity = l.sa, body?: unknown, env: Record<string, unknown> = ENV): Promise<Response> {
  const full = path.startsWith('/api/') ? path : l.path(path)
  const response = await appRequestWithDatabase(l.db, full, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, identity, env)
  await checkContract(method, full, response)
  return response
}

async function ok<T>(response: Promise<Response>): Promise<T> {
  const answered = await response
  const text = await answered.text()
  expect(answered.status, text).toBe(200)
  return JSON.parse(text) as T
}

async function refusal(response: Promise<Response>) {
  const answered = await response
  const body = await answered.json() as { error: { code: string; reason?: string; message: string; violations?: { code: string; message: string }[] } }
  return { status: answered.status, code: body.error.code, reason: body.error.reason, message: body.error.message, violations: (body.error.violations ?? []).map((v) => v.code), details: (body.error.violations ?? []).map((v) => v.message) }
}

const forms = (l: LedgerHarness, year = YEAR) => ok<api.TaxFormsResponse>(call(l, 'GET', `/tax-forms?taxYear=${year}`))
const prepare = (l: LedgerHarness, year = YEAR) => ok<api.TaxFormsActionResponse>(call(l, 'POST', '/tax-forms/prepare', l.sa, { taxYear: year }))
const issue = (l: LedgerHarness, year = YEAR) => ok<api.IssueTaxFormsResponse>(call(l, 'POST', '/tax-forms/issue', l.sa, { taxYear: year, confirmation: String(year) }))
const exportCsv = (l: LedgerHarness, year = YEAR, header = HEADER) => call(l, 'POST', '/tax-forms/export', l.sa, { taxYear: year, confirmation: String(year), templateHeader: header })
const record = (l: LedgerHarness, upload: api.TaxFormUpload, body: Record<string, unknown>) =>
  call(l, 'POST', `/tax-form-uploads/${upload.id}/status`, l.sa, { version: upload.version, note: 'Recorded from the IRIS portal', ...body })
const correct = (l: LedgerHarness, form: api.TaxForm) => call(l, 'POST', `/tax-forms/${form.id}/correct`, l.sa, { version: form.version })

/** The company's EIN and address, and the holders' addresses: what the checks ask for. */
async function details(l: LedgerHarness, labels: readonly string[] = ['S04', 'S23', 'S21']) {
  await l.db.prepare('UPDATE orgs SET ein = ?, address = ?, version = version + 1 WHERE id = ?').bind('12-3456789', JSON.stringify(COMPANY_ADDRESS), l.orgId).run()
  for (const label of labels) {
    await l.db.prepare('UPDATE stakeholders SET address = ?, version = version + 1, updated_at = updated_at + 1 WHERE id = ?').bind(JSON.stringify(home(Number(label.slice(1)))), l.id(label)).run()
  }
}

async function setTin(l: LedgerHarness, label: keyof typeof TIN, tin: string = TIN[label]) {
  return ok<api.StakeholderTaxIdResponse>(call(l, 'PUT', `/stakeholders/${l.id(label)}/tax-id`, l.sa, { kind: 'SSN', tin }))
}

/** Every detail set and every tax id entered: all four of 2026's drafts pass their checks. */
async function readyYear(l: LedgerHarness) {
  await details(l)
  for (const label of ['S04', 'S23', 'S21'] as const) await setTin(l, label)
  await prepare(l)
}

const byHolder = (response: api.TaxFormsResponse, l: LedgerHarness, label: string) => response.forms.filter((form) => form.stakeholderId === l.id(label))
const current = (response: api.TaxFormsResponse, l: LedgerHarness, label: string, index = 0) => {
  const chains = byHolder(response, l, label).filter((form) => form.status !== 'superseded')
  return chains[index]!
}
const latestUpload = (response: api.TaxFormsResponse) => response.uploads[response.uploads.length - 1]!

async function audits(l: LedgerHarness, action: string) {
  const { results } = await l.db.prepare('SELECT target_id, details FROM audit_events WHERE org_id = ? AND action = ? ORDER BY id').bind(l.orgId, action).all<{ target_id: string; details: string }>()
  return results.map((row) => ({ target: row.target_id, details: JSON.parse(row.details) as Record<string, unknown> }))
}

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

async function documentBytes(l: LedgerHarness, id: string): Promise<Uint8Array> {
  const response = await call(l, 'GET', `/documents/${id}/download`)
  expect(response.status, await response.clone().text()).toBe(200)
  return new Uint8Array(await response.arrayBuffer())
}

describe('Form 3921 drafts', () => {
  it('are one per ISO exercise in the tax year, with the hand-worked boxes, and checks for whatever is missing', async () => {
    const l = await harness()
    expect(await prepare(l)).toEqual({ taxYear: YEAR, changed: 4 })
    const drafts = await forms(l)
    // S26's NSO exercise and S20's 2025 exercise have none.
    expect(drafts.forms.map((form) => [form.stakeholderId, form.boxes])).toEqual([
      [l.id('S23'), S23_BOXES], [l.id('S04'), S04_BOXES], [l.id('S04'), S04_SECOND], [l.id('S21'), S21_BOXES],
    ])
    expect(drafts.forms.every((form) => form.status === 'draft' && form.filing === 'not_filed' && form.copyBDocumentId === null)).toBe(true)
    expect(drafts.forms[0]!.checks).toEqual(['MISSING_TIN', 'MISSING_ADDRESS', 'MISSING_COMPANY_EIN', 'MISSING_COMPANY_ADDRESS'])
    expect(drafts.forms[0]!.stakeholderName).toBe('Synthetic Holder S23')
    // The holder with two exercises has two forms, each with its own account number: the year and 16 hex digits.
    const [first, second] = byHolder(drafts, l, 'S04')
    expect(first!.accountNumber).toMatch(/^2026[0-9A-F]{16}$/)
    expect(second!.accountNumber).toMatch(/^2026[0-9A-F]{16}$/)
    expect(first!.accountNumber).not.toBe(second!.accountNumber)
    expect(drafts.unprepared).toBe(0)
    expect(drafts.deadlines).toEqual({ copyB: '2027-02-01', copyAElectronic: '2027-03-31' })

    // Nothing passes yet: Issue issues none and holds them all.
    expect(await issue(l)).toEqual({ taxYear: YEAR, changed: 0, remaining: 0 })

    // The details come in, and S23 moves abroad: Prepare refreshes the drafts, and S23's is flagged, not left out.
    await details(l)
    await setTin(l, 'S04')
    await l.db.prepare("UPDATE stakeholders SET country_of_residence = 'CA', tax_status = 'non_us', version = version + 1, updated_at = updated_at + 1 WHERE id = ?").bind(l.id('S23')).run()
    expect((await forms(l)).unprepared).toBe(4)
    expect(await prepare(l)).toEqual({ taxYear: YEAR, changed: 4 })
    const refreshed = await forms(l)
    expect(refreshed.forms.map((form) => form.checks)).toEqual([['MISSING_TIN', 'NON_US_HOLDER'], [], [], ['MISSING_TIN']])
    expect(refreshed.forms[1]!.recipientAddress).toEqual(home(4))
    expect(refreshed.forms[1]!.tinLast4).toBe('6701')
    expect(await prepare(l)).toEqual({ taxYear: YEAR, changed: 0 })
    expect((await audits(l, 'tax_forms.prepared')).map((row) => row.details)).toEqual([
      { taxYear: YEAR, created: 4, refreshed: 0, removed: 0 },
      { taxYear: YEAR, created: 0, refreshed: 4, removed: 0 },
      { taxYear: YEAR, created: 0, refreshed: 0, removed: 0 },
    ])
  })
})

describe('Form 3921 for a split and a net exercise', () => {
  /** An exercise recorded with its portions and lots as the Exercise flow records them, each portion its own lot. */
  function exercise(acme: Acme, label: string, option: string, holder: string, date: string, strike: string, quantity: string,
    portions: { portion: 'ISO' | 'NSO'; quantity: string; reason?: 'ISO_LIMIT' }[], lots: { iso: string; nso: string }, withheld?: string) {
    const { b, id, cls, plan } = acme
    b.command(label, (c) => {
      const ids = portions.map((_, n) => c.security(`${label}:${n}`, { family: 'STOCK', subtype: 'COMMON', stakeholderId: id(holder), stockClassId: cls.CS, stockPlanId: plan, parentSecurityId: id(option) }))
      const cost = usd(engine.Dec.from(quantity).mul(strike).toString())
      c.tx('TX_EQUITY_COMPENSATION_EXERCISE', date, {
        security_id: id(option), quantity, resulting_security_ids: ids,
        x_exercise_price: usd(strike), x_exercise_cost: cost,
        x_fmv: { price_per_share: usd('0.95'), valuation_id: null, source: 'MANUAL', source_note: 'Board determination' },
        x_portions: portions.map((p, n) => ({ portion: p.portion, quantity: p.quantity, security_id: ids[n]!, ...(p.reason ? { reason: p.reason } : {}) })),
        x_lots_consumed: lots,
        ...(withheld ? { x_withheld_quantity: withheld } : { x_payment: { amount: cost, received_on: date, method: 'ACH', reference: `EX-${label}`, payer_is_holder: true } }),
        x_tax: { treatment: 'W2' },
      })
      portions.forEach((p, n) => c.tx('TX_STOCK_ISSUANCE', date, {
        security_id: ids[n]!, custom_id: `${label}-${n}`, stakeholder_id: id(holder), stock_class_id: cls.CS, stock_plan_id: plan,
        share_price: usd(strike), quantity: p.quantity, x_origin: 'EXERCISE', x_source_security_id: id(option), x_portion: p.portion,
      }))
    }, { source: 'app', type: 'exercise-option' })
  }

  it('give the split exercise its ISO portion only, and the net exercise the ISO shares the holder received', async () => {
    let built: Acme | undefined
    const l = await ledgerHarness({
      emails: { S04: HOLDER_EMAIL },
      extend: (acme) => {
        built = acme
        // 300,000 ISOs at $0.50, all exercisable at grant: $150,000 in 2024, so 200,000 are ISO lots and 100,000 NSO by
        // the $100,000 limit.
        const { b, id, cls, plan } = acme
        b.stakeholder('S42', 'employee', { countryOfResidence: 'US' })
        b.command('grant:OPT-58', (c) => {
          const lot = c.security('OPT-58', { family: 'EQUITY_COMPENSATION', subtype: 'OPTION_ISO', stakeholderId: id('S42'), stockClassId: cls.CS, stockPlanId: plan, parentSecurityId: null })
          c.tx('TX_EQUITY_COMPENSATION_ISSUANCE', '2024-01-10', {
            security_id: lot, custom_id: 'OPT-58', stakeholder_id: id('S42'), stock_plan_id: plan, stock_class_id: cls.CS,
            compensation_type: 'OPTION_ISO', quantity: '300000', exercise_price: usd('0.5'), early_exercisable: false,
            expiration_date: '2034-01-10', termination_exercise_windows: WINDOWS, board_approval_date: '2024-01-10',
            x_fmv: { price_per_share: usd('0.5'), valuation_id: null, source: 'MANUAL', source_note: 'Board determination' },
            x_iso_attestations: { employee_at_grant: true, ten_percent_holder: false },
          })
        }, { source: 'app', type: 'grant-equity-compensation' })
        // 210,000 exercised: the 200,000 ISO lots first, then 10,000 NSO over the limit.
        exercise(acme, 'exercise:split', 'OPT-58', 'S42', '2026-06-01', '0.5', '210000',
          [{ portion: 'ISO', quantity: '200000' }, { portion: 'NSO', quantity: '10000', reason: 'ISO_LIMIT' }], { iso: '200000', nso: '10000' })
        // A net exercise of 5,000 ISO lots, 1,000 of them withheld: 4,000 ISO shares received.
        exercise(acme, 'exercise:net', 'OPT-16', 'S04', '2026-09-15', '0.18', '5000', [{ portion: 'ISO', quantity: '4000' }], { iso: '5000', nso: '0' }, '1000')
      },
    })
    // The ledger takes both as recorded: no lot claimed that the grant lacks, none left unexplained.
    const replayed = engine.replay(built!.b.reference, built!.b.transactions, { asOf: '2026-12-31' })
    expect(engine.checkInvariants(replayed)).toEqual([])
    await prepare(l)
    const drafts = await forms(l)
    expect(drafts.forms.map((form) => [form.stakeholderId, form.boxes])).toEqual([
      [l.id('S23'), S23_BOXES],
      [l.id('S04'), S04_BOXES],
      [l.id('S42'), { grantDate: '2024-01-10', exerciseDate: '2026-06-01', exercisePrice: '0.5', fmv: '0.95', shares: '200000', box6: null }],
      [l.id('S04'), { grantDate: '2024-03-15', exerciseDate: '2026-09-15', exercisePrice: '0.18', fmv: '0.95', shares: '4000', box6: null }],
    ])
  })
})

describe('tax ids', () => {
  it('come three ways, are sealed with the last four digits beside them, and never show more', async () => {
    const l = await harness()
    // An app admin types one.
    expect((await setTin(l, 'S23')).taxId).toMatchObject({ kind: 'SSN', last4: '6702', source: 'admin' })
    expect((await ok<api.StakeholderTaxIdResponse>(call(l, 'GET', `/stakeholders/${l.id('S23')}/tax-id`))).taxId).toMatchObject({ kind: 'SSN', last4: '6702', source: 'admin' })
    expect((await ok<api.StakeholderTaxIdResponse>(call(l, 'GET', `/stakeholders/${l.id('S05')}/tax-id`))).taxId).toBeNull()
    expect((await refusal(call(l, 'PUT', `/stakeholders/${l.id('S23')}/tax-id`, l.sa, { kind: 'SSN', tin: '666-12-3456' })))).toMatchObject({ status: 400, code: 'validation_failed' })
    expect((await refusal(call(l, 'PUT', `/stakeholders/${l.id('S23')}/tax-id`, l.sa, { kind: 'ITIN', tin: '123-45-6789' })))).toMatchObject({ status: 400 })

    // A CSV the browser parsed, with addresses, a malformed row, an unknown e-mail and a repeated holder.
    await l.db.prepare("INSERT INTO stakeholder_emails (id, org_id, stakeholder_id, email, kind, created_at) VALUES (?, ?, ?, 's21.home@example.test', 'self', ?)")
      .bind(crypto.randomUUID(), l.orgId, l.id('S21'), l.clock.time).run()
    const imported = await ok<api.ImportTaxIdsResponse>(call(l, 'POST', '/tax-ids/import', l.sa, {
      rows: [
        { line: 2, stakeholder: 'S21.Home@example.test', kind: 'ssn', tin: TIN.S21, address: home(21) },
        { line: 3, stakeholder: l.id('S05'), kind: 'ITIN', tin: '912-70-1234' },
        { line: 4, stakeholder: 'nobody@example.test', kind: 'SSN', tin: '123-45-6704' },
        { line: 5, stakeholder: l.id('S06'), kind: 'SSN', tin: '12345' },
        { line: 6, stakeholder: l.id('S05'), kind: 'SSN', tin: '123-45-6705' },
        { line: 7, stakeholder: l.id('S07'), kind: 'EIN', tin: '123-45-6706' },
      ],
    }))
    expect(imported).toEqual({
      saved: 2, addressesSaved: 1,
      refused: [
        { line: 4, message: 'No stakeholder has this e-mail address or id' },
        { line: 5, message: 'Enter 9 digits' },
        { line: 6, message: 'This stakeholder is on an earlier line' },
        { line: 7, message: 'The kind is SSN or ITIN' },
      ],
    })
    expect(JSON.parse((await l.db.prepare('SELECT address FROM stakeholders WHERE id = ?').bind(l.id('S21')).first<{ address: string }>())!.address)).toEqual(home(21))
    expect((await audits(l, 'stakeholder.updated')).filter((row) => row.target === l.id('S21')).map((row) => row.details)).toEqual([{ fields: ['address'], source: 'tax id import' }])

    // The holder enters their own, in My portfolio.
    expect(await ok(call(l, 'PUT', `/api/portal/orgs/${l.orgId}/tax-id`, HOLDER, { kind: 'SSN', tin: TIN.S04 }))).toEqual({ taxId: { kind: 'SSN', last4: '6701' } })
    expect((await ok<api.PortalTax>(call(l, 'GET', `/api/portal/orgs/${l.orgId}/tax`, HOLDER))).taxId).toEqual({ kind: 'SSN', last4: '6701' })

    const rows = (await l.db.prepare('SELECT stakeholder_id, kind, ciphertext, key_version, last4, source FROM stakeholder_tax_ids WHERE org_id = ? ORDER BY last4').bind(l.orgId)
      .all<{ stakeholder_id: string; kind: string; ciphertext: string; key_version: number; last4: string; source: string }>()).results
    expect(rows.map((row) => [row.stakeholder_id, row.kind, row.key_version, row.last4, row.source])).toEqual([
      [l.id('S05'), 'ITIN', 1, '1234', 'csv'], [l.id('S04'), 'SSN', 1, '6701', 'holder'], [l.id('S23'), 'SSN', 1, '6702', 'admin'], [l.id('S21'), 'SSN', 1, '6703', 'csv'],
    ])
    expect((await audits(l, 'tax_id.set')).map((row) => row.details)).toEqual([
      { kind: 'SSN', last4: '6702', source: 'admin' }, { kind: 'SSN', last4: '6703', source: 'csv' }, { kind: 'ITIN', last4: '1234', source: 'csv' },
      { kind: 'SSN', last4: '6701', source: 'holder' },
    ])

    // No row of any table holds a whole number: not the sealed rows, the audit or the idempotency receipts.
    const whole = ['123456701', '123-45-6701', '123456702', '123-45-6702', '123456703', '912701234', '123456705']
    const { results: tables } = await l.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").all<{ name: string }>()
    for (const { name } of tables) {
      const dump = JSON.stringify((await l.db.prepare(`SELECT * FROM "${name}"`).all()).results)
      for (const value of whole) expect(dump.includes(value), `${name} holds a whole tax id`).toBe(false)
    }
  })

  it("go only on the holder's own record: one they sign in for as a contact gets neither their tax id nor their consent", async () => {
    const l = await harness()
    // The holder is also S21's contact, and signs in for it.
    await l.db.prepare("INSERT INTO stakeholder_emails (id, org_id, stakeholder_id, email, kind, purpose, created_at) VALUES (?, ?, ?, ?, 'contact', 'both', ?)")
      .bind(crypto.randomUUID(), l.orgId, l.id('S21'), HOLDER_EMAIL, l.clock.time).run()
    expect(await ok(call(l, 'PUT', `/api/portal/orgs/${l.orgId}/tax-id`, HOLDER, { kind: 'SSN', tin: TIN.S04 }))).toEqual({ taxId: { kind: 'SSN', last4: '6701' } })
    expect((await l.db.prepare('SELECT stakeholder_id FROM stakeholder_tax_ids WHERE org_id = ?').bind(l.orgId).all()).results).toEqual([{ stakeholder_id: l.id('S04') }])
    const settings = await ok<api.TaxSettings>(call(l, 'PUT', '/tax-settings', l.sa, { version: 0, box6: null, disclosure: { text: 'You agree to receive Form 3921 electronically.', version: '2026-1' } }))
    await ok(call(l, 'POST', `/api/portal/orgs/${l.orgId}/tax-consent`, HOLDER, { action: 'consent', disclosureSha256: settings.disclosure!.sha256 }))
    expect((await l.db.prepare('SELECT stakeholder_id FROM tax_form_consents WHERE org_id = ?').bind(l.orgId).all()).results).toEqual([{ stakeholder_id: l.id('S04') }])

    // A person who is only another holder's contact has none of their own to enter.
    await l.db.prepare("UPDATE stakeholder_emails SET removed_at = ?, removed_by = ? WHERE org_id = ? AND stakeholder_id = ? AND kind = 'self'")
      .bind(l.clock.time, l.sa['x-suger-user-id'], l.orgId, l.id('S04')).run()
    expect(await refusal(call(l, 'PUT', `/api/portal/orgs/${l.orgId}/tax-id`, HOLDER, { kind: 'SSN', tin: TIN.S21 }))).toMatchObject({ status: 403, code: 'forbidden' })
  })

  it('read for a person who signs in for more than a hundred records', async () => {
    const l = await harness()
    await ok(call(l, 'PUT', `/api/portal/orgs/${l.orgId}/tax-id`, HOLDER, { kind: 'SSN', tin: TIN.S04 }))
    // The holder is also the contact of 100 other records, each open to them: 101 matches, more than D1 binds.
    const columns = (await l.db.prepare("SELECT name FROM pragma_table_info('stakeholders')").all<{ name: string }>()).results.map((row) => row.name)
    const copied = columns.map((column) => column === 'id' ? '?1' : column === 'display_name' ? "display_name || ' ' || ?2" : column === 'portal_access' ? "'open'" : column === 'pulley_id' ? 'NULL' : column)
    for (let n = 0; n < 100; n += 1) {
      const id = crypto.randomUUID()
      await l.db.batch([
        l.db.prepare(`INSERT INTO stakeholders (${columns.join(', ')}) SELECT ${copied.join(', ')} FROM stakeholders WHERE org_id = ?3 AND id = ?4`).bind(id, n, l.orgId, l.id('S21')),
        l.db.prepare("INSERT INTO stakeholder_emails (id, org_id, stakeholder_id, email, kind, purpose, created_at) VALUES (?, ?, ?, ?, 'contact', 'both', ?)")
          .bind(crypto.randomUUID(), l.orgId, id, HOLDER_EMAIL, l.clock.time),
      ])
    }
    const portal = await ok<api.PortalTax>(call(l, 'GET', `/api/portal/orgs/${l.orgId}/tax`, HOLDER))
    expect(portal.taxId).toEqual({ kind: 'SSN', last4: '6701' })
  })

  it('open only on their own row, and refuse an admin their own record', async () => {
    const l = await harness()
    await readyYear(l)
    await issue(l)
    // S23's sealed value moved to S04's row doesn't open there, and the export says so without guessing.
    const s23 = (await l.db.prepare('SELECT ciphertext, last4 FROM stakeholder_tax_ids WHERE stakeholder_id = ?').bind(l.id('S23')).first<{ ciphertext: string }>())!
    await l.db.prepare("UPDATE stakeholder_tax_ids SET ciphertext = ?, version = version + 1 WHERE stakeholder_id = ?").bind(s23.ciphertext, l.id('S04')).run()
    const refused = await refusal(exportCsv(l))
    expect(refused).toMatchObject({ status: 422, code: 'invariant_violation', violations: ['TAX_ID_UNREADABLE', 'TAX_ID_UNREADABLE'] })
    expect(refused.details.every((message) => message.includes('Synthetic Holder S04') && message.includes("doesn't open"))).toBe(true)
    expect(await count(l.db, 'SELECT COUNT(*) AS n FROM tax_form_uploads WHERE org_id = ?', l.orgId)).toBe(0)

    await linkAdmin(l.db, l.orgId, 'admin@example.test', l.id('S23'))
    expect(await refusal(call(l, 'PUT', `/stakeholders/${l.id('S23')}/tax-id`, l.rw, { kind: 'SSN', tin: TIN.S23 }))).toMatchObject({ status: 403, code: 'self_dealing' })
    // Without the key ring nothing is sealed.
    expect(await refusal(call(l, 'PUT', `/stakeholders/${l.id('S05')}/tax-id`, l.sa, { kind: 'SSN', tin: '123-45-6705' }, {}))).toMatchObject({ status: 503, code: 'unavailable' })
  })
})

describe('the credential key and tax ids', () => {
  it('re-seals tax ids under a newer key, skips one saved meanwhile, and flags those no key opens', async () => {
    const l = await harness()
    for (const label of ['S04', 'S23', 'S21'] as const) await setTin(l, label)
    expect(await sealedValues(l.db, ROTATED)).toMatchObject({ currentVersion: 2, byVersion: [{ version: 1, count: 3 }], unreadable: 0 })
    // A tax id saved between housekeeping's read and its write stays as saved.
    const stale = (await l.db.prepare('SELECT * FROM stakeholder_tax_ids WHERE stakeholder_id = ?').bind(l.id('S21')).first<TaxIdRow>())!
    await ok(call(l, 'PUT', `/stakeholders/${l.id('S21')}/tax-id`, l.sa, { kind: 'SSN', tin: '123-45-6713' }, { CAPTABLE_SEAL_KEY: ROTATED }))
    expect(await resealTaxId(l.db, await keyRingOf(ROTATED), stale)).toBe(0)
    expect((await l.db.prepare('SELECT last4, key_version FROM stakeholder_tax_ids WHERE stakeholder_id = ?').bind(l.id('S21')).first())).toEqual({ last4: '6713', key_version: 2 })

    await runTick({ db: l.db, env: { CAPTABLE_SEAL_KEY: ROTATED }, config: l.config, now: () => l.clock.time, budget: { left: () => true } })
    expect(await sealedValues(l.db, ROTATED)).toMatchObject({ byVersion: [{ version: 2, count: 3 }], unreadable: 0 })
    expect(await resealTaxIds(l.db, ROTATED)).toBe(0)
    // The old key can go; the export still opens every tax id with the newer one alone.
    const onlyNew = `v2:${keyOf(9)}`
    await details(l)
    await prepare(l)
    await ok(call(l, 'POST', '/tax-forms/issue', l.sa, { taxYear: YEAR, confirmation: '2026' }, { CAPTABLE_SEAL_KEY: onlyNew }))
    const csv = await (await call(l, 'POST', '/tax-forms/export', l.sa, { taxYear: YEAR, confirmation: '2026', templateHeader: HEADER }, { CAPTABLE_SEAL_KEY: onlyNew })).text()
    for (const tin of ['123456701', '123456702', '123456713']) expect(csv).toContain(tin)

    // A new key under the old label: nothing opens, and nothing is read as empty or sealed again.
    const reused = `v2:${keyOf(7)}`
    expect(await resealTaxIds(l.db, `v3:${keyOf(8)},${reused}`)).toBe(0)
    const attention = async () => (await ok<api.DashboardResponse>(call(l, 'GET', '/dashboard', l.ro, undefined, { CAPTABLE_SEAL_KEY: reused }))).needsAttention
      .filter((item) => item.kind === 'TAX_IDS_UNREADABLE')
    expect(await attention()).toEqual([{ kind: 'TAX_IDS_UNREADABLE', count: 3, dueDate: null, href: '/compliance/tax-forms' }])
    await alertUnreadableTaxIds(l.db, reused, l.clock.time)
    await alertUnreadableTaxIds(l.db, reused, l.clock.time)
    const alerts = (await l.db.prepare("SELECT params FROM notifications WHERE org_id = ? AND type = 'ops.system_alert'").bind(l.orgId).all<{ params: string }>()).results
    expect(alerts.length).toBeGreaterThan(0)
    expect(new Set(alerts.map((row) => JSON.parse(row.params).kind))).toEqual(new Set(['tax_ids_unreadable']))
    const perAdmin = alerts.length
    expect(perAdmin).toBe(await count(l.db, "SELECT COUNT(DISTINCT to_email) AS n FROM notifications WHERE org_id = ? AND type = 'ops.system_alert'", l.orgId))
    expect(await refusal(call(l, 'POST', '/tax-forms/export', l.sa, { taxYear: YEAR, confirmation: '2026', templateHeader: HEADER }, { CAPTABLE_SEAL_KEY: reused })))
      .toMatchObject({ status: 422, code: 'invariant_violation' })
    expect((await l.db.prepare('SELECT COUNT(*) AS n FROM stakeholder_tax_ids WHERE org_id = ? AND key_version = 2').bind(l.orgId).first<{ n: number }>())!.n).toBe(3)

    // Entered again, as the alert asks: the same numbers change no form issued with them.
    l.clock.time += 60_000
    for (const [label, tin] of [['S04', TIN.S04], ['S21', '123-45-6713']] as const) {
      await ok(call(l, 'PUT', `/stakeholders/${l.id(label)}/tax-id`, l.sa, { kind: 'SSN', tin }, { CAPTABLE_SEAL_KEY: reused }))
    }
    const year = await forms(l)
    expect([...byHolder(year, l, 'S04'), ...byHolder(year, l, 'S21')].map((form) => form.needsCorrection)).toEqual([null, null, null])
  })
})

describe('issuing Form 3921', () => {
  it('fixes each passing draft with a frozen Copy B, on paper or by e-mail as the holder consented', async () => {
    const l = await harness()
    await readyYear(l)
    // No disclosure yet: there is nothing to consent to.
    expect(await refusal(call(l, 'POST', `/api/portal/orgs/${l.orgId}/tax-consent`, HOLDER, { action: 'consent', disclosureSha256: 'a'.repeat(64) }))).toMatchObject({ status: 409, reason: 'stale_version' })
    const settings = await ok<api.TaxSettings>(call(l, 'PUT', '/tax-settings', l.sa, { version: 0, box6: null, disclosure: { text: 'You agree to receive Form 3921 electronically. Ask for paper at any time.', version: '2026-1' } }))
    expect(settings.version).toBe(1)
    const portal = await ok<api.PortalTax>(call(l, 'GET', `/api/portal/orgs/${l.orgId}/tax`, HOLDER))
    expect(portal.disclosure).toEqual(settings.disclosure)
    expect(await ok(call(l, 'POST', `/api/portal/orgs/${l.orgId}/tax-consent`, HOLDER, { action: 'consent', disclosureSha256: settings.disclosure!.sha256 })))
      .toMatchObject({ given: true, disclosureVersion: '2026-1' })

    expect(await issue(l)).toEqual({ taxYear: YEAR, changed: 4, remaining: 0 })
    const issued = await forms(l)
    expect(issued.forms.map((form) => [form.stakeholderId, form.status, form.delivery])).toEqual([
      [l.id('S23'), 'issued', 'paper'], [l.id('S04'), 'issued', 'electronic'], [l.id('S04'), 'issued', 'electronic'], [l.id('S21'), 'issued', 'paper'],
    ])
    expect(issued.consents).toBe(1)
    const notices = (await l.db.prepare("SELECT to_email, params FROM notifications WHERE org_id = ? AND type = 'tax_form.ready'").bind(l.orgId).all<{ to_email: string; params: string }>()).results
    expect(notices.map((row) => [row.to_email, JSON.parse(row.params)])).toEqual([
      [HOLDER_EMAIL, { organization: 'Acme Robotics', taxYear: YEAR, corrected: false }], [HOLDER_EMAIL, { organization: 'Acme Robotics', taxYear: YEAR, corrected: false }],
    ])

    // Each Copy B is a frozen FORM_3921 document, linked to its holder as TAX_FORM and shown to them.
    const s04 = current(issued, l, 'S04')
    const document = (await l.db.prepare('SELECT kind, source, holder_visible, frozen_at, filename FROM documents WHERE id = ?').bind(s04.copyBDocumentId).first<Record<string, unknown>>())!
    expect(document).toMatchObject({ kind: 'FORM_3921', source: 'generated', holder_visible: 1, filename: `Form 3921 2026 ${s04.accountNumber}.pdf` })
    expect(document.frozen_at).not.toBeNull()
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM document_links WHERE document_id = ? AND role = 'TAX_FORM' AND stakeholder_id = ?", s04.copyBDocumentId, l.id('S04'))).toBe(1)
    const text = pdfText(await documentBytes(l, s04.copyBDocumentId!))
    expect(text).toContain('Form 3921 (2026)')
    expect(text).toContain('TIN: 12-3456789')
    expect(text).toContain('TIN: ***-**-6701')
    expect(text).toContain(s04.accountNumber)
    expect(text).toContain('$0.1')
    expect(text).not.toContain('123-45-6701')
    expect(text).not.toContain('CORRECTED')

    // The holder sees their forms.
    const theirs = await ok<api.PortalTax>(call(l, 'GET', `/api/portal/orgs/${l.orgId}/tax`, HOLDER))
    expect(theirs.forms.map((form) => [form.taxYear, form.corrected, form.documentId]).sort()).toEqual(byHolder(issued, l, 'S04').map((form) => [YEAR, false, form.copyBDocumentId]).sort())

    // An issued record never changes.
    await expect(l.db.prepare("UPDATE tax_form_records SET content = '{}' WHERE id = ?").bind(s04.id).run()).rejects.toThrow()
    await expect(l.db.prepare('DELETE FROM tax_form_records WHERE id = ?').bind(s04.id).run()).rejects.toThrow()

    // The print pack holds the paper forms not yet mailed, one page each; mailing is recorded once.
    const pack = await call(l, 'GET', `/tax-forms/print-pack?taxYear=${YEAR}`)
    expect(pack.status).toBe(200)
    expect(pack.headers.get('Content-Type')).toBe('application/pdf')
    expect((await PDFDocument.load(new Uint8Array(await pack.arrayBuffer()))).getPageCount()).toBe(2)
    const s23 = current(issued, l, 'S23')
    expect(await ok(call(l, 'POST', `/tax-forms/${s23.id}/mailed`, l.sa, { version: s23.version }))).toEqual({ taxYear: YEAR, changed: 1 })
    expect(await refusal(call(l, 'POST', `/tax-forms/${s23.id}/mailed`, l.sa, { version: s23.version + 1 }))).toMatchObject({ status: 409, reason: 'state_changed' })
    expect(await refusal(call(l, 'POST', `/tax-forms/${s04.id}/mailed`, l.sa, { version: s04.version }))).toMatchObject({ status: 409, reason: 'state_changed' })
    expect((await PDFDocument.load(new Uint8Array(await (await call(l, 'GET', `/tax-forms/print-pack?taxYear=${YEAR}`)).arrayBuffer()))).getPageCount()).toBe(1)

    // Issue again: nothing left.
    expect(await refusal(call(l, 'POST', '/tax-forms/issue', l.sa, { taxYear: YEAR, confirmation: String(YEAR) }))).toMatchObject({ status: 422, violations: ['TAX_FORMS_NOT_PREPARED'] })
    expect(await refusal(call(l, 'POST', '/tax-forms/issue', l.sa, { taxYear: YEAR, confirmation: '2025' }))).toMatchObject({ status: 400, code: 'validation_failed' })

    // After the withdrawal, a correction goes on paper.
    expect(await ok(call(l, 'POST', `/api/portal/orgs/${l.orgId}/tax-consent`, HOLDER, { action: 'withdraw' }))).toMatchObject({ given: false })
    await l.db.prepare("UPDATE stakeholders SET legal_name = 'Synthetic Holder S04 Renamed', version = version + 1, updated_at = updated_at + 1 WHERE id = ?").bind(l.id('S04')).run()
    await ok(correct(l, s04))
    expect(current(await forms(l), l, 'S04').delivery).toBe('paper')
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM notifications WHERE org_id = ? AND type = 'tax_form.ready'", l.orgId)).toBe(2)
    expect((await audits(l, 'tax_forms.issued')).map((row) => [row.details.count, row.details.held])).toEqual([[4, 0]])
  })

  it("doesn't count a consent given under an earlier disclosure", async () => {
    const l = await harness()
    await readyYear(l)
    const first = await ok<api.TaxSettings>(call(l, 'PUT', '/tax-settings', l.sa, { version: 0, box6: null, disclosure: { text: 'Form 3921 by e-mail, or on paper if you ask.', version: '2026-1' } }))
    await ok(call(l, 'POST', '/api/portal/orgs/' + l.orgId + '/tax-consent', HOLDER, { action: 'consent', disclosureSha256: first.disclosure!.sha256 }))
    expect((await ok<api.PortalTax>(call(l, 'GET', `/api/portal/orgs/${l.orgId}/tax`, HOLDER))).consent).toMatchObject({ given: true, disclosureVersion: '2026-1', current: true })
    const second = await ok<api.TaxSettings>(call(l, 'PUT', '/tax-settings', l.sa, { version: 1, box6: null, disclosure: { text: 'Form 3921 by e-mail through Cap Table, or on paper if you ask.', version: '2026-2' } }))
    expect(second.disclosure!.sha256).not.toBe(first.disclosure!.sha256)
    expect(await refusal(call(l, 'PUT', '/tax-settings', l.sa, { version: 1, box6: null, disclosure: null }))).toMatchObject({ status: 409, reason: 'stale_version' })
    expect(await refusal(call(l, 'POST', '/api/portal/orgs/' + l.orgId + '/tax-consent', HOLDER, { action: 'consent', disclosureSha256: first.disclosure!.sha256 }))).toMatchObject({ status: 409, reason: 'stale_version' })
    expect((await forms(l)).consents).toBe(0)
    // The portal says the consent no longer counts, so the holder can consent to the new text.
    expect((await ok<api.PortalTax>(call(l, 'GET', `/api/portal/orgs/${l.orgId}/tax`, HOLDER))).consent).toMatchObject({ given: true, disclosureVersion: '2026-1', current: false })
    await issue(l)
    expect(byHolder(await forms(l), l, 'S04').map((form) => form.delivery)).toEqual(['paper', 'paper'])
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM notifications WHERE org_id = ? AND type = 'tax_form.ready'", l.orgId)).toBe(0)
    expect((await audits(l, 'tax_settings.saved')).map((row) => row.details)).toEqual([{ box6: false, disclosureVersion: '2026-1' }, { box6: false, disclosureVersion: '2026-2' }])
  })

  it('prints Box 6 when another corporation\'s stock is transferred', async () => {
    const l = await harness()
    await readyYear(l)
    const box6 = { name: 'Example Parent Corp.', address: COMPANY_ADDRESS, ein: '98-7654321' }
    await ok(call(l, 'PUT', '/tax-settings', l.sa, { version: 0, box6, disclosure: null }))
    expect(await refusal(call(l, 'PUT', '/tax-settings', l.sa, { version: 1, box6: { ...box6, ein: '987654321' }, disclosure: null }))).toMatchObject({ status: 400 })
    expect((await forms(l)).unprepared).toBe(4)
    await issue(l)
    const s23 = current(await forms(l), l, 'S23')
    expect(s23.boxes.box6).toEqual(box6)
    const text = pdfText(await documentBytes(l, s23.copyBDocumentId!))
    expect(text).toContain('Example Parent Corp.')
    expect(text).toContain('EIN: 98-7654321')
  })

  it('leaves a draft with checks for later, and issues it once its details are in', async () => {
    const l = await harness()
    await details(l, ['S04', 'S23'])
    await setTin(l, 'S04')
    await setTin(l, 'S23')
    await prepare(l)
    expect(await issue(l)).toEqual({ taxYear: YEAR, changed: 3, remaining: 0 })
    expect((await forms(l)).forms.map((form) => form.status)).toEqual(['issued', 'issued', 'issued', 'draft'])
    // Issue refreshes the drafts first: S21's details arrive, and the next Issue takes it without a Prepare.
    await details(l, ['S21'])
    await setTin(l, 'S21')
    expect(await issue(l)).toEqual({ taxYear: YEAR, changed: 1, remaining: 0 })
    expect((await audits(l, 'tax_forms.issued')).map((row) => [row.details.count, row.details.held])).toEqual([[3, 1], [1, 0]])
  })
})

describe('correcting Form 3921', () => {
  it('writes a CORRECTED form with the same account number, and zero amounts once the exercise is reversed', async () => {
    const l = await harness()
    await readyYear(l)
    await issue(l)
    let year = await forms(l)
    const s23 = current(year, l, 'S23')
    expect(s23.needsCorrection).toBeNull()
    expect(await refusal(correct(l, s23))).toMatchObject({ status: 422, violations: ['TAX_FORM_UNCHANGED'] })

    // An address alone needs no correction.
    await l.db.prepare('UPDATE stakeholders SET address = ?, version = version + 1, updated_at = updated_at + 1 WHERE id = ?').bind(JSON.stringify(home(99)), l.id('S23')).run()
    expect(current(await forms(l), l, 'S23').needsCorrection).toBeNull()
    // A new tax id does.
    await setTin(l, 'S23', '123-45-6799')
    year = await forms(l)
    expect(current(year, l, 'S23').needsCorrection).toBe('details_changed')
    const dashboard = await ok<api.DashboardResponse>(call(l, 'GET', '/dashboard', l.ro))
    expect(dashboard.needsAttention.filter((item) => item.kind === 'TAX_FORM_CORRECTION')).toEqual([{ kind: 'TAX_FORM_CORRECTION', count: 1, dueDate: null, href: `/compliance/tax-forms?year=${YEAR}` }])

    expect(await refusal(call(l, 'POST', `/tax-forms/${s23.id}/correct`, l.sa, { version: s23.version + 1 }))).toMatchObject({ status: 409, reason: 'stale_version' })
    expect(await ok(correct(l, s23))).toEqual({ taxYear: YEAR, changed: 1 })
    year = await forms(l)
    const chain = byHolder(year, l, 'S23')
    expect(chain.map((form) => [form.status, form.correctsId, form.accountNumber, form.tinLast4])).toEqual([
      ['superseded', null, s23.accountNumber, '6702'], ['issued', s23.id, s23.accountNumber, '6799'],
    ])
    expect(chain[1]!.needsCorrection).toBeNull()
    const corrected = pdfText(await documentBytes(l, chain[1]!.copyBDocumentId!))
    expect(corrected).toContain('CORRECTED')
    expect(corrected).toContain('***-**-6799')
    // The superseded form can't be corrected again: only its chain's current record.
    expect(await refusal(correct(l, chain[0]!))).toMatchObject({ status: 409, reason: 'stale_version' })

    // S21's exercise is reversed: its form needs a CORRECTED one with zero amounts.
    const preview = await ok<api.ReversalPreview>(call(l, 'GET', `/commands/${l.s21Exercise}/reversal-preview`))
    const reversed = await call(l, 'POST', '/commands/reverse-command', l.sa, {
      commandId: l.s21Exercise, note: 'Recorded in error', expectedLedgerSeq: preview.ledgerSeq, expectedDiffSha256: preview.diffSha256, confirmation: 'OPT-20',
    })
    expect(reversed.status, await reversed.clone().text()).toBe(200)
    year = await forms(l)
    const s21 = current(year, l, 'S21')
    expect(s21.needsCorrection).toBe('exercise_reversed')
    expect(await ok(correct(l, s21))).toEqual({ taxYear: YEAR, changed: 1 })
    year = await forms(l)
    const zeroed = current(year, l, 'S21')
    expect(zeroed).toMatchObject({ zeroed: true, correctsId: s21.id, accountNumber: s21.accountNumber, needsCorrection: null })
    expect(zeroed.boxes).toEqual({ ...S21_BOXES, exercisePrice: '0', fmv: '0', shares: '0' })
    expect(await refusal(correct(l, zeroed))).toMatchObject({ status: 422, violations: ['TAX_FORM_UNCHANGED'] })
    expect((await ok<api.DashboardResponse>(call(l, 'GET', '/dashboard', l.ro))).needsAttention.some((item) => item.kind === 'TAX_FORM_CORRECTION')).toBe(false)
    expect((await audits(l, 'tax_form.corrected')).map((row) => row.details.zeroed)).toEqual([false, true])

    // A FORM_3921 uploaded by hand for the same holder isn't taken for an issued form.
    await l.db.prepare("INSERT INTO documents (id, org_id, filename, content_type, byte_size, sha256, kind, source, holder_visible, created_at, updated_at) VALUES (?, ?, 'Form 3921.pdf', 'application/pdf', 1, ?, 'FORM_3921', 'upload', 0, ?, ?)")
      .bind(crypto.randomUUID(), l.orgId, 'b'.repeat(64), l.clock.time, l.clock.time).run()
    expect((await forms(l)).forms).toHaveLength(year.forms.length)
  })

  it('refuses a correction whose new details fail their checks', async () => {
    const l = await harness()
    await readyYear(l)
    await issue(l)
    const s04 = current(await forms(l), l, 'S04')
    await l.db.prepare('UPDATE stakeholders SET address = NULL, legal_name = ?, version = version + 1 WHERE id = ?').bind('Synthetic Holder S04 Renamed', l.id('S04')).run()
    expect(await refusal(correct(l, s04))).toMatchObject({ status: 422, violations: ['TAX_FORM_CHECKS'] })
  })
})

describe('the IRIS export', () => {
  it("holds each unfiled chain's current form, with whole tax ids, and refuses a changed template", async () => {
    const l = await harness()
    await readyYear(l)
    await issue(l)
    const changed = HEADER.replace('Box 5', 'Box Five')
    const mismatch = await refusal(exportCsv(l, YEAR, changed))
    expect(mismatch).toMatchObject({ status: 422, violations: ['TAX_TEMPLATE_MISMATCH'] })
    expect(await refusal(call(l, 'POST', '/tax-forms/export', l.sa, { taxYear: YEAR, confirmation: '2025', templateHeader: HEADER }))).toMatchObject({ status: 400 })

    // A correction before filing replaces its form in the export.
    await setTin(l, 'S23', '123-45-6799')
    const s23 = current(await forms(l), l, 'S23')
    await ok(correct(l, s23))
    const response = await exportCsv(l, YEAR, `﻿${HEADER.toLowerCase()}\r\nignored,second,line`)
    expect(response.status, await response.clone().text()).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(response.headers.get('Content-Type')).toBe('text/csv')
    const csv = await response.text()
    const lines = csv.trimEnd().split('\r\n')
    expect(lines[0]).toBe(HEADER)
    expect(lines).toHaveLength(5)
    const year = await forms(l)
    const s23Now = current(year, l, 'S23')
    expect(csv).toContain(`2026,${s23Now.accountNumber},123456789,EIN,"Acme Robotics, Inc."`)
    expect(csv).toContain('123456799')
    expect(csv).not.toContain('123456702')
    for (const tin of [TIN.S04, TIN.S21]) expect(csv).toContain(tin.replace(/-/g, ''))
    const s04Row = lines.find((line) => line.includes(current(year, l, 'S04').accountNumber))!
    expect(s04Row.endsWith(',2023-04-14,2026-03-20,0.1,0.95,50000,,,,,,,,')).toBe(true)
    expect(year.forms.filter((form) => form.status === 'issued').every((form) => form.filing === 'in_upload')).toBe(true)
    expect(year.uploads.map((upload) => [upload.kind, upload.count, upload.state, upload.receiptId])).toEqual([['export', 4, 'pending', null]])
    expect((await audits(l, 'tax_forms.exported')).map((row) => row.details)).toEqual([{ taxYear: YEAR, count: 4 }])

    // A second export waits for the first's status; another year's runs.
    expect(await refusal(exportCsv(l))).toMatchObject({ status: 422, violations: ['TAX_UPLOAD_WAITING'] })
    await l.db.prepare('UPDATE stakeholders SET address = ?, version = version + 1, updated_at = updated_at + 1 WHERE id = ?').bind(JSON.stringify(home(20)), l.id('S20')).run()
    await setTin(l, 'S20' as never, '123-45-6720')
    await prepare(l, 2025)
    expect(await issue(l, 2025)).toMatchObject({ changed: 1 })
    expect((await exportCsv(l, 2025)).status).toBe(200)
  })

  it('refuses to send a form whose tax id changed after it was issued, until it is corrected', async () => {
    const l = await harness()
    await readyYear(l)
    await issue(l)
    await setTin(l, 'S23', '123-45-6799')
    const refused = await refusal(exportCsv(l))
    expect(refused).toMatchObject({ status: 422, violations: ['TAX_ID_UNREADABLE'] })
    expect(refused.details[0]).toContain('changed since it was issued')
    // A tax id deleted since is never a guess either: it is entered again first.
    await l.db.prepare('DELETE FROM stakeholder_tax_ids WHERE stakeholder_id = ?').bind(l.id('S21')).run()
    const both = await refusal(exportCsv(l))
    expect(both.violations).toEqual(['TAX_ID_UNREADABLE', 'TAX_ID_UNREADABLE'])
    expect(both.details).toContainEqual(expect.stringContaining('Synthetic Holder S21): no tax id is on file for them, so enter it again'))
    expect(await count(l.db, 'SELECT COUNT(*) AS n FROM tax_form_uploads WHERE org_id = ?', l.orgId)).toBe(0)
  })

  it('takes a tax id corrected before its last four digits as a change, and the same number entered again as none', async () => {
    const l = await harness()
    await readyYear(l)
    await issue(l)
    l.clock.time += 60_000
    await setTin(l, 'S23')
    expect((await refusal(correct(l, current(await forms(l), l, 'S23')))).violations).toEqual(['TAX_FORM_UNCHANGED'])
    l.clock.time += 60_000
    await setTin(l, 'S23', '223-45-6702')
    const refused = await refusal(exportCsv(l))
    expect(refused).toMatchObject({ status: 422, violations: ['TAX_ID_UNREADABLE'] })
    expect(refused.details[0]).toContain('changed since it was issued')
    const corrected = await correct(l, current(await forms(l), l, 'S23'))
    expect(corrected.status, await corrected.clone().text()).toBe(200)
    expect((await exportCsv(l)).status).toBe(200)
  })

  it('files only what IRIS accepted, and sends rejected and not-uploaded forms again as originals', async () => {
    const l = await harness()
    await details(l)
    for (const label of ['S04', 'S23'] as const) await setTin(l, label)
    await prepare(l)
    await issue(l)
    expect((await exportCsv(l)).status).toBe(200)
    let year = await forms(l)
    let upload = latestUpload(year)
    // "Not uploaded" before a receipt id; IRIS's statuses only after one.
    expect(await refusal(record(l, upload, { state: 'accepted' }))).toMatchObject({ status: 422, violations: ['TAX_UPLOAD_STEP'] })
    expect(await refusal(record(l, upload, { state: 'submitted' }))).toMatchObject({ status: 400 })
    expect(await ok(record(l, upload, { state: 'submitted', receiptId: 'RCPT-0001' }))).toEqual({ taxYear: YEAR, changed: 3 })
    year = await forms(l)
    upload = latestUpload(year)
    expect(await refusal(record(l, upload, { state: 'not_uploaded' }))).toMatchObject({ status: 422, violations: ['TAX_UPLOAD_STEP'] })
    expect(await ok(record(l, upload, { state: 'accepted' }))).toEqual({ taxYear: YEAR, changed: 3 })
    year = await forms(l)
    expect(year.forms.map((form) => form.filing)).toEqual(['filed', 'filed', 'filed', 'not_filed'])
    expect(await refusal(exportCsv(l))).toMatchObject({ status: 422, violations: ['TAX_EXPORT_EMPTY'] })

    // One more form issued after the export goes in the next one alone.
    await setTin(l, 'S21')
    await issue(l)
    expect((await (await exportCsv(l)).text()).trimEnd().split('\r\n')).toHaveLength(2)
    year = await forms(l)
    upload = latestUpload(year)
    await ok(record(l, upload, { state: 'submitted', receiptId: 'RCPT-0002' }))
    upload = latestUpload(await forms(l))
    await ok(record(l, upload, { state: 'rejected' }))
    year = await forms(l)
    expect(current(year, l, 'S21').filing).toBe('not_filed')
    // Rejected: exported again; then partly accepted, with that form rejected once more.
    expect((await (await exportCsv(l)).text()).trimEnd().split('\r\n')).toHaveLength(2)
    upload = latestUpload(await forms(l))
    await ok(record(l, upload, { state: 'submitted', receiptId: 'RCPT-0003' }))
    upload = latestUpload(await forms(l))
    const s21 = current(await forms(l), l, 'S21')
    expect(await refusal(record(l, upload, { state: 'partly_accepted' }))).toMatchObject({ status: 400 })
    expect(await refusal(record(l, upload, { state: 'partly_accepted', records: [{ recordId: current(year, l, 'S04').id, result: 'rejected' }] }))).toMatchObject({ status: 400 })
    await ok(record(l, upload, { state: 'partly_accepted', records: [{ recordId: s21.id, result: 'rejected' }] }))
    expect(current(await forms(l), l, 'S21').filing).toBe('not_filed')
    // Not uploaded, before any receipt id: the form is free for the next export.
    expect((await exportCsv(l)).status).toBe(200)
    upload = latestUpload(await forms(l))
    await ok(record(l, upload, { state: 'not_uploaded' }))
    year = await forms(l)
    expect(current(year, l, 'S21').filing).toBe('not_filed')
    expect(year.uploads.map((row) => [row.state, row.records.map((result) => result.result)])).toEqual([
      ['accepted', ['accepted', 'accepted', 'accepted']], ['rejected', ['rejected']], ['partly_accepted', ['rejected']], ['not_uploaded', ['not_uploaded']],
    ])
    expect((await audits(l, 'tax_form_upload.recorded')).map((row) => [row.details.from, row.details.to])).toEqual([
      ['pending', 'submitted'], ['submitted', 'accepted'], ['pending', 'submitted'], ['submitted', 'rejected'], ['pending', 'submitted'], ['submitted', 'partly_accepted'], ['pending', 'not_uploaded'],
    ])
    // The receipt id stays once it is set.
    await expect(l.db.prepare("UPDATE tax_form_uploads SET receipt_id = 'OTHER' WHERE id = ?").bind(year.uploads[0]!.id).run()).rejects.toThrow()
  })

  it("lists a filed form's correction for the IRIS portal, one submission at a time, never in an export", async () => {
    const l = await harness()
    await readyYear(l)
    await issue(l)
    await exportCsv(l)
    let upload = latestUpload(await forms(l))
    await ok(record(l, upload, { state: 'submitted', receiptId: 'RCPT-0001' }))
    upload = latestUpload(await forms(l))
    await ok(record(l, upload, { state: 'accepted' }))

    await setTin(l, 'S23', '123-45-6799')
    let year = await forms(l)
    await ok(correct(l, current(year, l, 'S23')))
    year = await forms(l)
    let s23 = current(year, l, 'S23')
    expect(year.corrections).toEqual([{ recordId: s23.id, accountNumber: s23.accountNumber, stakeholderName: 'Synthetic Holder S23', zeroed: false, state: 'to_submit', uploadId: null }])
    expect(await refusal(exportCsv(l))).toMatchObject({ status: 422, violations: ['TAX_EXPORT_EMPTY'] })
    // Not the superseded form, only the current one.
    expect(await refusal(call(l, 'POST', `/tax-forms/${s23.correctsId}/submit-correction`, l.sa, { receiptId: 'RCPT-C1', note: 'Submitted' }))).toMatchObject({ status: 422, violations: ['TAX_CORRECTION_NOT_LISTED'] })
    expect(await ok(call(l, 'POST', `/tax-forms/${s23.id}/submit-correction`, l.sa, { receiptId: 'RCPT-C1', note: 'Submitted in the IRIS portal' }))).toEqual({ taxYear: YEAR, changed: 1 })
    year = await forms(l)
    expect(year.corrections.map((row) => row.state)).toEqual(['waiting'])
    expect(await refusal(call(l, 'POST', `/tax-forms/${s23.id}/submit-correction`, l.sa, { receiptId: 'RCPT-C2', note: 'Again' }))).toMatchObject({ status: 422, violations: ['TAX_UPLOAD_WAITING'] })
    // Corrected again while it waits: the new correction can't be submitted until the first has IRIS's answer.
    await l.db.prepare("UPDATE stakeholders SET legal_name = 'Synthetic Holder S23 Renamed', version = version + 1 WHERE id = ?").bind(l.id('S23')).run()
    await ok(correct(l, s23))
    year = await forms(l)
    const again = current(year, l, 'S23')
    expect(await refusal(call(l, 'POST', `/tax-forms/${again.id}/submit-correction`, l.sa, { receiptId: 'RCPT-C3', note: 'Again' }))).toMatchObject({ status: 422, violations: ['TAX_UPLOAD_WAITING'] })
    // The first is rejected; the chain's current correction is listed, and submitted; once accepted, the list is empty.
    upload = latestUpload(year)
    expect(upload).toMatchObject({ kind: 'correction', state: 'submitted', receiptId: 'RCPT-C1', count: 1 })
    await ok(record(l, upload, { state: 'rejected' }))
    year = await forms(l)
    expect(year.corrections.map((row) => [row.recordId, row.state])).toEqual([[again.id, 'to_submit']])
    await ok(call(l, 'POST', `/tax-forms/${again.id}/submit-correction`, l.sa, { receiptId: 'RCPT-C4', note: 'Resubmitted' }))
    upload = latestUpload(await forms(l))
    await ok(record(l, upload, { state: 'accepted' }))
    year = await forms(l)
    expect(year.corrections).toEqual([])
    s23 = current(year, l, 'S23')
    expect(s23.filing).toBe('filed')
    expect((await audits(l, 'tax_form_correction.submitted')).map((row) => row.details.receiptId)).toEqual(['RCPT-C1', 'RCPT-C4'])
  })

  it('settles one IRIS error with a note and corrects the other; both forms are filed', async () => {
    const l = await harness()
    await readyYear(l)
    await issue(l)
    await exportCsv(l)
    let year = await forms(l)
    let upload = latestUpload(year)
    await ok(record(l, upload, { state: 'submitted', receiptId: 'RCPT-0001' }))
    upload = latestUpload(await forms(l))
    const [s04, s23] = [current(year, l, 'S04'), current(year, l, 'S23')]
    expect(await refusal(record(l, upload, { state: 'accepted_with_errors', records: [{ recordId: s04.id, result: 'rejected' }] }))).toMatchObject({ status: 400 })
    await ok(record(l, upload, { state: 'accepted_with_errors', records: [{ recordId: s04.id, result: 'error' }, { recordId: s23.id, result: 'error' }] }))
    year = await forms(l)
    expect([current(year, l, 'S04'), current(year, l, 'S23')].map((form) => [form.filing, form.needsCorrection])).toEqual([['filed', 'iris_errors'], ['filed', 'iris_errors']])
    expect((await ok<api.DashboardResponse>(call(l, 'GET', '/dashboard', l.ro))).needsAttention.find((item) => item.kind === 'TAX_FORM_CORRECTION')?.count).toBe(2)

    // S04's is settled: what IRIS flagged needs no new form.
    expect(await ok(call(l, 'POST', `/tax-form-uploads/${upload.id}/records/${s04.id}/settle`, l.sa, { note: 'IRIS flagged a name control the SSA confirmed' }))).toEqual({ taxYear: YEAR, changed: 1 })
    expect(await refusal(call(l, 'POST', `/tax-form-uploads/${upload.id}/records/${s04.id}/settle`, l.sa, { note: 'Again' }))).toMatchObject({ status: 422, violations: ['TAX_ERROR_NOT_OPEN'] })
    // S23's is corrected; Correct refuses while nothing changed, so its name is fixed first.
    expect(await refusal(correct(l, s23))).toMatchObject({ status: 422, violations: ['TAX_FORM_UNCHANGED'] })
    await l.db.prepare("UPDATE stakeholders SET legal_name = 'Synthetic Holder S23 Fixed', version = version + 1 WHERE id = ?").bind(l.id('S23')).run()
    await ok(correct(l, s23))
    year = await forms(l)
    expect(current(year, l, 'S04').needsCorrection).toBeNull()
    expect(current(year, l, 'S23').needsCorrection).toBeNull()
    expect(year.uploads[0]!.records.find((row) => row.recordId === s04.id)!.settledNote).toBe('IRIS flagged a name control the SSA confirmed')
    expect(year.corrections.map((row) => row.state)).toEqual(['to_submit'])
  })

  it("refuses to replace a status while a later upload holds the same forms, and otherwise unfiles them", async () => {
    const l = await harness()
    await readyYear(l)
    await issue(l)
    await exportCsv(l)
    let upload = latestUpload(await forms(l))
    await ok(record(l, upload, { state: 'submitted', receiptId: 'RCPT-0001' }))
    upload = latestUpload(await forms(l))
    await ok(record(l, upload, { state: 'accepted' }))
    const first = latestUpload(await forms(l))
    // A correction of one of its forms is submitted: replacing the export's status is refused, naming the chain.
    await setTin(l, 'S23', '123-45-6799')
    let year = await forms(l)
    const s23 = current(year, l, 'S23')
    await ok(correct(l, s23))
    await ok(call(l, 'POST', `/tax-forms/${current(await forms(l), l, 'S23').id}/submit-correction`, l.sa, { receiptId: 'RCPT-C1', note: 'Submitted' }))
    const refused = await refusal(record(l, first, { state: 'rejected' }))
    expect(refused).toMatchObject({ status: 422, violations: ['TAX_UPLOAD_LATER_HOLDS'] })
    expect(refused.details[0]).toContain(s23.accountNumber)
    // Once the correction is rejected (no longer in play), the replacement is kept and the forms are unfiled.
    upload = latestUpload(await forms(l))
    await ok(record(l, upload, { state: 'rejected' }))
    expect(await ok(record(l, first, { state: 'rejected' }))).toEqual({ taxYear: YEAR, changed: 4 })
    year = await forms(l)
    expect(year.forms.filter((form) => form.status === 'issued').map((form) => form.filing)).toEqual(['not_filed', 'not_filed', 'not_filed', 'not_filed'])
    expect(year.corrections).toEqual([])
    // The next export sends each chain's current form as an original: S23's correction among them.
    const csv = await (await exportCsv(l)).text()
    expect(csv.trimEnd().split('\r\n')).toHaveLength(5)
    expect(csv).toContain(current(year, l, 'S23').accountNumber)
    expect(csv).toContain('123456799')
    expect((await audits(l, 'tax_form_upload.recorded')).filter((row) => row.target === first.id).map((row) => row.details.to)).toEqual(['submitted', 'accepted', 'rejected'])
  })

  it("leaves a zeroed form of a chain never filed out of the export and the corrections list", async () => {
    const l = await harness()
    await readyYear(l)
    await issue(l)
    const preview = await ok<api.ReversalPreview>(call(l, 'GET', `/commands/${l.s21Exercise}/reversal-preview`))
    expect((await call(l, 'POST', '/commands/reverse-command', l.sa, {
      commandId: l.s21Exercise, note: 'Recorded in error', expectedLedgerSeq: preview.ledgerSeq, expectedDiffSha256: preview.diffSha256, confirmation: 'OPT-20',
    })).status).toBe(200)
    await ok(correct(l, current(await forms(l), l, 'S21')))
    const csv = await (await exportCsv(l)).text()
    expect(csv.trimEnd().split('\r\n')).toHaveLength(4)
    const year = await forms(l)
    expect(csv).not.toContain(current(year, l, 'S21').accountNumber)
    expect(year.corrections).toEqual([])
  })
})

describe('a tax year handled outside Cap Table', () => {
  it('keeps the ledger list, refuses Cap Table filing for it, and flags changes until the list is accepted', async () => {
    const l = await harness()
    await readyYear(l)
    await issue(l, YEAR)
    expect(await refusal(call(l, 'POST', '/tax-years/mark', l.sa, { taxYear: YEAR, confirmation: '2026', note: 'Filed by the earlier provider' }))).toMatchObject({ status: 422, violations: ['TAX_YEAR_HAS_FORMS'] })

    // 2025 has drafts only.
    await l.db.prepare('UPDATE stakeholders SET address = ?, version = version + 1, updated_at = updated_at + 1 WHERE id = ?').bind(JSON.stringify(home(20)), l.id('S20')).run()
    await prepare(l, 2025)
    expect(await ok(call(l, 'POST', '/tax-years/mark', l.sa, { taxYear: 2025, confirmation: '2025', note: 'Filed by the earlier provider' }))).toEqual({ taxYear: 2025, changed: 1 })
    let year = await forms(l, 2025)
    expect(year.forms).toEqual([])
    expect(year.mark).toMatchObject({ taxYear: 2025, note: 'Filed by the earlier provider', kept: 1, changed: false, acceptedAt: null })
    const kept = JSON.parse((await l.db.prepare('SELECT kept, named_holders FROM tax_year_marks WHERE org_id = ?').bind(l.orgId).first<{ kept: string }>())!.kept)
    expect(kept).toEqual([{ stakeholderId: l.id('S20'), exerciseTransactionId: expect.any(String), resultingSecurityId: expect.any(String), boxes: { grantDate: '2023-04-14', exerciseDate: '2025-08-20', exercisePrice: '0.1', fmv: '0.44', shares: '60000', box6: null } }])
    for (const response of [
      call(l, 'POST', '/tax-forms/prepare', l.sa, { taxYear: 2025 }),
      call(l, 'POST', '/tax-forms/issue', l.sa, { taxYear: 2025, confirmation: '2025' }),
      exportCsv(l, 2025),
    ]) {
      const refused = await refusal(response)
      expect(refused).toMatchObject({ status: 422, violations: ['TAX_YEAR_MARKED'] })
      expect(refused.details[0]).toContain('Filed by the earlier provider')
    }

    // The list changes (an FMV fixed by hand here): Needs attention names the year until the list is accepted.
    await l.db.prepare("UPDATE tax_year_marks SET kept = json_set(kept, '$[0].boxes.fmv', '0.4'), version = version + 1 WHERE org_id = ?").bind(l.orgId).run()
    year = await forms(l, 2025)
    expect(year.mark!.changed).toBe(true)
    expect((await ok<api.DashboardResponse>(call(l, 'GET', '/dashboard', l.ro))).needsAttention.filter((item) => item.kind === 'TAX_YEAR_CHANGED')).toHaveLength(1)
    expect(await ok(call(l, 'POST', '/tax-years/accept', l.sa, { taxYear: 2025, confirmation: '2025', note: 'Matches the filed forms' }))).toEqual({ taxYear: 2025, changed: 1 })
    year = await forms(l, 2025)
    expect(year.mark).toMatchObject({ changed: false, acceptedNote: 'Matches the filed forms' })
    expect((await ok<api.DashboardResponse>(call(l, 'GET', '/dashboard', l.ro))).needsAttention.some((item) => item.kind === 'TAX_YEAR_CHANGED')).toBe(false)

    expect(await refusal(call(l, 'POST', '/tax-years/clear', l.sa, { taxYear: 2025, confirmation: '2026' }))).toMatchObject({ status: 400 })
    expect(await ok(call(l, 'POST', '/tax-years/clear', l.sa, { taxYear: 2025, confirmation: '2025' }))).toEqual({ taxYear: 2025, changed: 1 })
    expect((await forms(l, 2025)).mark).toBeNull()
    expect(await refusal(call(l, 'POST', '/tax-years/clear', l.sa, { taxYear: 2025, confirmation: '2025' }))).toMatchObject({ status: 422, violations: ['TAX_YEAR_NOT_MARKED'] })
    expect((await audits(l, 'tax_year.marked')).map((row) => row.details)).toEqual([{ taxYear: 2025, kept: 1, draftsDropped: 1 }])
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM audit_events WHERE org_id = ? AND action IN ('tax_year.accepted', 'tax_year.cleared')", l.orgId)).toBe(2)
  })
})

describe('a tax year marked while it is prepared or issued', () => {
  it('stays marked: neither writes a draft for it, and nothing is issued', async () => {
    const l = await harness()
    await readyYear(l)
    const year = { taxYear: YEAR, confirmation: '2026' }
    for (const [path, body] of [['/tax-forms/issue', year], ['/tax-forms/prepare', { taxYear: YEAR }]] as const) {
      // S21's draft is written again first; another app admin marks the year just before that write.
      await l.db.prepare('DELETE FROM tax_form_records WHERE org_id = ? AND stakeholder_id = ?').bind(l.orgId, l.id('S21')).run()
      const race = batchRaceInjector(l.db)
      race.arm(async () => {
        await ok(call(l, 'POST', '/tax-years/mark', l.rw, { ...year, note: 'Filed by the earlier provider' }))
      }, (statements) => batchIncludesSql(statements, 'INSERT OR IGNORE INTO tax_form_records'))
      const raced = appRequestWithDatabase(race.binding, l.path(path), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      }, l.sa, ENV)
      expect(await refusal(raced), path).toMatchObject({ status: 422, violations: ['TAX_YEAR_MARKED'] })
      expect(race.injections()).toBe(1)
      expect(await count(l.db, 'SELECT COUNT(*) AS n FROM tax_form_records WHERE org_id = ? AND tax_year = ?', l.orgId, YEAR), path).toBe(0)
      expect(await count(l.db, "SELECT COUNT(*) AS n FROM documents WHERE org_id = ? AND kind = 'FORM_3921'", l.orgId)).toBe(0)
      expect(await count(l.db, "SELECT COUNT(*) AS n FROM notifications WHERE org_id = ? AND type = 'tax_form.ready'", l.orgId)).toBe(0)
      await ok(call(l, 'POST', '/tax-years/clear', l.sa, year))
      await prepare(l)
    }
  })
})

describe('tax id housekeeping', () => {
  it("clears a tax id four years after the last year it was on a form, not the day before, and not while a draft needs it", async () => {
    const l = await harness()
    await readyYear(l)
    await issue(l)
    // 2025's S20, named by a marked year's list, has the same clock.
    await l.db.prepare('UPDATE stakeholders SET address = ?, version = version + 1, updated_at = updated_at + 1 WHERE id = ?').bind(JSON.stringify(home(20)), l.id('S20')).run()
    await setTin(l, 'S20' as never, '123-45-6720')
    await ok(call(l, 'POST', '/tax-years/mark', l.sa, { taxYear: 2025, confirmation: '2025', note: 'Filed by the earlier provider' }))
    // S05's tax id was never on a form: it has no clock.
    await ok(call(l, 'PUT', `/stakeholders/${l.id('S05')}/tax-id`, l.sa, { kind: 'SSN', tin: '123-45-6705' }))
    const left = async () => (await l.db.prepare('SELECT stakeholder_id FROM stakeholder_tax_ids WHERE org_id = ? ORDER BY last4').bind(l.orgId).all<{ stakeholder_id: string }>()).results.map((row) => row.stakeholder_id)
    // 20:00 UTC is the same date in Acme's time zone.
    expect(await clearExpiredTaxIds(l.db, Date.UTC(2029, 11, 31, 20))).toBe(0)
    expect(await clearExpiredTaxIds(l.db, Date.UTC(2030, 0, 1, 20))).toBe(1)
    expect(await left()).toEqual([l.id('S04'), l.id('S23'), l.id('S21'), l.id('S05')])
    expect(await clearExpiredTaxIds(l.db, Date.UTC(2030, 11, 31, 20))).toBe(0)
    // A draft for S04 in a later year keeps its tax id.
    await l.db.prepare(
      `INSERT INTO tax_form_records (id, org_id, tax_year, stakeholder_id, exercise_transaction_id, command_id, option_security_id, resulting_security_id,
         account_number, status, zeroed, content, non_us, checks, created_at, version)
       VALUES (?, ?, 2031, ?, ?, ?, ?, ?, '2031ABCDEF0123456789', 'draft', 0, '{}', 0, '[]', ?, 1)`,
    ).bind(crypto.randomUUID(), l.orgId, l.id('S04'), crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID(), l.clock.time).run()
    expect(await clearExpiredTaxIds(l.db, Date.UTC(2031, 0, 1, 20))).toBe(2)
    expect((await left()).sort()).toEqual([l.id('S04'), l.id('S05')].sort())
    // The forms issued with the tax ids cleared since still say what they said: none asks for a correction.
    const year = await forms(l)
    expect([current(year, l, 'S21'), current(year, l, 'S23')].map((form) => [form.status, form.needsCorrection])).toEqual([['issued', null], ['issued', null]])
    expect((await ok<api.DashboardResponse>(call(l, 'GET', '/dashboard', l.ro))).needsAttention.some((item) => item.kind === 'TAX_FORM_CORRECTION')).toBe(false)
    expect((await audits(l, 'tax_id.cleared')).map((row) => [row.target, row.details.lastTaxYear])).toEqual([
      [l.id('S20'), 2025], ...[[l.id('S21'), YEAR], [l.id('S23'), YEAR]].sort(([a], [b]) => (a! < b! ? -1 : 1)),
    ])
    // Entered again later, as after a restore: the same number changes nothing, and the form is still sent as issued.
    l.clock.time += 60_000
    await setTin(l, 'S23')
    const again = await forms(l)
    expect(current(again, l, 'S23').needsCorrection).toBeNull()
    expect((await refusal(correct(l, current(again, l, 'S23')))).violations).toEqual(['TAX_FORM_UNCHANGED'])
    // Another number asks for a correction, and holds the export until there is one.
    await setTin(l, 'S21', '223-45-6799')
    expect(current(await forms(l), l, 'S21').needsCorrection).toBe('details_changed')
    const held = await refusal(exportCsv(l))
    expect(held.violations).toEqual(['TAX_ID_UNREADABLE'])
    expect(held.details[0]).toContain('S21')
  })
})

describe('who may file', () => {
  it("shows an issued Copy B, which carries the holder's tax id, to app admins and its holder alone", async () => {
    const l = await harness()
    await readyYear(l)
    await ok(call(l, 'PUT', '/tax-settings', l.sa, { version: 0, box6: null, disclosure: { text: 'You agree to receive Form 3921 electronically.', version: '2026-1' } }))
    await issue(l)
    const copyB = current(await forms(l), l, 'S04').copyBDocumentId!
    const listed = async (identity: Identity) => (await ok<{ items: { id: string }[] }>(call(l, 'GET', '/documents', identity))).items.map((item) => item.id)
    expect(await listed(l.sa)).toContain(copyB)
    for (const identity of [l.ro, EDITOR]) {
      expect(await listed(identity)).not.toContain(copyB)
      expect((await call(l, 'GET', `/documents/${copyB}`, identity)).status).toBe(404)
      expect((await call(l, 'GET', `/documents/${copyB}/download`, identity)).status).toBe(404)
    }
    // Nor can an editor archive it or hide it from its holder.
    expect((await call(l, 'PATCH', `/documents/${copyB}`, EDITOR, { version: 1, archived: true })).status).toBe(404)
    expect((await call(l, 'POST', `/documents/${copyB}/holder-visibility`, EDITOR, { version: 1, visible: false })).status).toBe(404)
    expect((await call(l, 'GET', `/api/portal/documents/${copyB}/download`, HOLDER)).status).toBe(200)
  })

  it('lets only app admins write, a holder only their own tax id and consent, and nobody while frozen', async () => {
    const l = await harness()
    await readyYear(l)
    for (const identity of [l.ro, EDITOR]) {
      expect((await refusal(call(l, 'POST', '/tax-forms/prepare', identity, { taxYear: YEAR }))).status).toBe(403)
      expect((await refusal(call(l, 'PUT', `/stakeholders/${l.id('S04')}/tax-id`, identity, { kind: 'SSN', tin: TIN.S04 }))).status).toBe(403)
      expect((await refusal(call(l, 'GET', `/tax-forms?taxYear=${YEAR}`, identity))).status).toBe(403)
    }
    // A holder isn't in the workspace at all.
    expect((await refusal(call(l, 'POST', '/tax-forms/prepare', HOLDER, { taxYear: YEAR }))).status).toBe(404)
    // Through an AI app, tax ids and the export stay in a browser.
    const viaAi = { ...l.sa, 'x-suger-access-via': 'mcp' }
    expect(await refusal(call(l, 'PUT', `/stakeholders/${l.id('S04')}/tax-id`, viaAi, { kind: 'SSN', tin: TIN.S04 }))).toMatchObject({ status: 403, message: api.browserOnlyReason('setStakeholderTaxId') })
    expect(await refusal(call(l, 'POST', '/tax-forms/export', viaAi, { taxYear: YEAR, confirmation: '2026', templateHeader: HEADER }))).toMatchObject({ status: 403, message: api.browserOnlyReason('exportTaxForms') })
    // So does every other Form 3921 write: preparing, issuing, correcting, filing and marking a year.
    for (const [method, path, body, id] of [
      ['POST', '/tax-forms/prepare', { taxYear: YEAR }, 'prepareTaxForms'],
      ['POST', '/tax-forms/issue', { taxYear: YEAR, confirmation: '2026' }, 'issueTaxForms'],
      ['POST', `/tax-forms/${crypto.randomUUID()}/correct`, { version: 1 }, 'correctTaxForm'],
      ['POST', '/tax-years/mark', { taxYear: YEAR, confirmation: '2026', note: 'Filed by hand' }, 'markTaxYear'],
    ] as const) {
      expect(await refusal(call(l, method, path, viaAi, body)), id).toMatchObject({ status: 403, message: api.browserOnlyReason(id) })
    }
    for (const id of ['recordTaxFormMailed', 'recordTaxFormUpload', 'submitTaxFormCorrection', 'settleTaxFormError', 'acceptTaxYear', 'clearTaxYear']) {
      expect(api.browserOnlyReason(id), id).not.toBeNull()
    }

    const org = await ok<api.Org>(call(l, 'GET', ''))
    await ok(call(l, 'POST', '/kill-switches', l.sa, { version: org.version, incidentReadOnly: true }))
    for (const response of [
      call(l, 'POST', '/tax-forms/issue', l.sa, { taxYear: YEAR, confirmation: '2026' }),
      call(l, 'PUT', `/stakeholders/${l.id('S04')}/tax-id`, l.sa, { kind: 'SSN', tin: TIN.S04 }),
      call(l, 'PUT', `/api/portal/orgs/${l.orgId}/tax-id`, HOLDER, { kind: 'SSN', tin: TIN.S04 }),
    ]) expect(await refusal(response)).toMatchObject({ status: 403, reason: 'org_read_only' })
    expect((await forms(l)).forms.every((form) => form.status === 'draft')).toBe(true)
  })
})
