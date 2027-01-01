import { PDFDocument, PDFName } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { api, engine } from '../../src/app/shared/index.ts'
import { longDate, prefillValues, printable, type PrefillSource } from '../../src/app/server/lib/esign/prefill.ts'
import { consoleHeaders } from '../support/server-harness.ts'
import { ledgerHarness, type LedgerHarness } from '../support/ledger-helpers.ts'
import { CLIENT_ID, CLIENT_SECRET, FakeEsign, type FakeField } from '../support/fake-esign.ts'
import { addFile, call, connect, FIELDS, json, newTemplate, openEditor, pdf, rect, refusal } from '../support/esign-helpers.ts'

// Packets (routes/esign-templates.ts): sending a grant for signature starts with the PDFs attached to it or to its plan,
// merged in order, each template's boxes moved to its pages, the grant's values for the pre-filled boxes checked, and
// uploaded to Esign as one template. Its boxes may be reviewed in Esign's editor until it is sent, within a day.

const ADMIN_MCP = consoleHeaders({ userId: '10000000-0000-4000-8000-00000000a003', role: 'ADMIN', email: 'admin@example.test', name: 'Admin Example', via: 'mcp' })
const EDITOR = consoleHeaders({ userId: 'packet-editor', role: 'EDITOR', email: 'packet.editor@example.test', name: 'Editor Example' })
const DAY = 24 * 3_600_000

/** Acme with OPT-2 waiting for `status`'s signatures. */
async function pendingGrant(status: 'pending_holder' | 'pending_company' | 'pending_both' = 'pending_both', emails: Record<string, string> = {}) {
  return ledgerHarness({
    emails,
    extend: (acme) => {
      acme.b.command('pending:OPT-2', (c) => { c.tx('X_EXECUTION_STATUS', '2026-10-01', { security_id: acme.id('OPT-2'), status }) })
    },
  })
}

/** Attaches a document to the grant (or to its plan), as recording it does. */
async function attach(l: LedgerHarness, documentId: string, target: { securityId?: string; stockPlanId?: string }, revoked = false) {
  await l.db.prepare(
    `INSERT INTO document_links (id, org_id, document_id, role, security_id, stock_plan_id, created_at, revoked_at, revoked_by, revoke_reason)
     VALUES (?, ?, ?, 'AGREEMENT', ?, ?, ?, ?, ?, ?)`,
  ).bind(crypto.randomUUID(), l.orgId, documentId, target.securityId ?? null, target.stockPlanId ?? null, l.clock.time,
    revoked ? l.clock.time : null, revoked ? '10000000-0000-4000-8000-00000000a002' : null, revoked ? 'Replaced' : null).run()
}

async function planOf(l: LedgerHarness, securityId: string): Promise<string> {
  return (await json<api.SecurityDetail>(await call(l, new FakeEsign().env(), 'GET', `/securities/${securityId}`, l.sa), 200)).stockPlanId!
}

/** OPT-2's notice (2 pages, with a template of both parties' boxes) and its plan's summary (1 page, no boxes). */
async function packetSetup(status?: Parameters<typeof pendingGrant>[0], fields = FIELDS) {
  const l = await pendingGrant(status)
  const esign = new FakeEsign()
  await connect(l, esign)
  const notice = await addFile(l, await pdf(2), { filename: 'Notice of grant.pdf' })
  const summary = await addFile(l, await pdf(1), { filename: 'Plan summary.pdf' })
  await attach(l, notice, { securityId: l.id('OPT-2') })
  await attach(l, summary, { stockPlanId: await planOf(l, l.id('OPT-2')) })
  const template = await newTemplate(l, esign, notice, fields)
  return { l, esign, notice, summary, template }
}

function prepare(l: LedgerHarness, esign: FakeEsign, documents: { documentId: string; templateId: string | null; sessionId?: string }[], options: { identity?: typeof l.rw; key?: string; securityId?: string } = {}) {
  return call(l, esign.env(), 'POST', '/esign/packets', options.identity ?? l.rw, { securityId: options.securityId ?? l.id('OPT-2'), documents }, options.key ?? crypto.randomUUID())
}

async function prepared(l: LedgerHarness, esign: FakeEsign, documents: { documentId: string; templateId: string | null; sessionId?: string }[]) {
  return json<api.EsignPacket>(await prepare(l, esign, documents), 201)
}

const uploads = (esign: FakeEsign) => [...esign.templates.values()].filter((template) => template.upload !== undefined)

describe('preparing a packet', () => {
  it('merges the grant\'s documents in order, moves each template\'s boxes to its pages, and uploads them to Esign once', async () => {
    const { l, esign, notice, summary, template } = await packetSetup()
    const documents = [{ documentId: summary, templateId: null }, { documentId: notice, templateId: template.id }]
    const key = crypto.randomUUID()
    const packet = await json<api.EsignPacket>(await prepare(l, esign, documents, { key }), 201)
    expect(packet).toEqual({
      id: expect.any(String), securityId: l.id('OPT-2'), parties: ['holder', 'company'],
      documents: [
        { documentId: summary, filename: 'Plan summary.pdf', templateId: null, templateName: null, boxed: false, summary: { holder: { signatures: 0, dates: 0, titles: 0, texts: 0 }, company: { signatures: 0, dates: 0, titles: 0, texts: 0 }, prefill: [] }, firstPage: 1, pageCount: 1 },
        { documentId: notice, filename: 'Notice of grant.pdf', templateId: template.id, templateName: 'Notice of grant', boxed: true, summary: { holder: { signatures: 1, dates: 1, titles: 0, texts: 1 }, company: { signatures: 1, dates: 1, titles: 0, texts: 0 }, prefill: ['holder.name'] }, firstPage: 2, pageCount: 2 },
      ],
      pageCount: 3, byteSize: expect.any(Number),
      summary: { holder: { signatures: 1, dates: 1, titles: 0, texts: 1 }, company: { signatures: 1, dates: 1, titles: 0, texts: 0 }, prefill: ['holder.name'] },
      waiting: ['holder', 'company'], signaturePage: false, reviewed: false, expiresAt: l.clock.time + DAY, version: 1,
    })

    // One Esign template: the merged PDF, signed by both parties in the boxes moved one page down.
    const [upload] = uploads(esign)
    expect(uploads(esign)).toHaveLength(1)
    expect(upload!.roles).toEqual(['holder', 'company'])
    expect([upload!.upload!.filename, upload!.upload!.name]).toEqual(['OPT-2.pdf', 'OPT-2 for signature'])
    expect(upload!.metadata).toEqual({
      'captable.org': l.orgId, 'captable.security': l.id('OPT-2'), 'captable.packet': packet.id, 'captable.content': expect.stringMatching(/^[0-9a-f]{64}$/),
    })
    expect((await PDFDocument.load(upload!.upload!.pdf)).getPageCount()).toBe(3)
    expect(upload!.upload!.pdf.byteLength).toBe(packet.byteSize)
    expect(upload!.upload!.fields.map((field) => [field.id, field.role, field.type, field.page, field.name ?? null, field.label ?? null])).toEqual([
      ['d2-prefill-1', '', 'Prefill', 2, 'holder.name', 'Holder name'],
      ['d2-holder-signature-1', 'holder', 'Signature', 3, null, null],
      ['d2-holder-date-1', 'holder', 'Date signed', 3, null, null],
      ['d2-company-signature-1', 'company', 'Signature', 3, null, null],
      ['d2-company-date-1', 'company', 'Date signed', 3, null, null],
      ['d2-holder-text-1', 'holder', 'Text', 3, null, 'Printed name'],
    ])

    const row = await l.db.prepare('SELECT * FROM esign_packets WHERE id = ?').bind(packet.id).first<Record<string, unknown>>()
    expect(row).toMatchObject({
      org_id: l.orgId, security_id: l.id('OPT-2'), parties: 'holder,company', page_count: 3, esign_template_id: upload!.id, connection_version: 1,
      created_by: '10000000-0000-4000-8000-00000000a003', expires_at: l.clock.time + DAY, esign_envelope_id: null, sent_via: null, version: 1,
    })
    const { results: rows } = await l.db.prepare('SELECT position, document_id, template_id, first_page, page_count FROM esign_packet_documents WHERE packet_id = ? ORDER BY position')
      .bind(packet.id).all()
    expect(rows).toEqual([
      { position: 0, document_id: summary, template_id: null, first_page: 1, page_count: 1 },
      { position: 1, document_id: notice, template_id: template.id, first_page: 2, page_count: 2 },
    ])
    const audit = await l.db.prepare("SELECT target_type, target_id, details FROM audit_events WHERE action = 'esign.packet_prepared'").first<{ target_type: string; target_id: string; details: string }>()
    expect([audit!.target_type, audit!.target_id, JSON.parse(audit!.details)]).toEqual(['esign_packet', packet.id, {
      securityId: l.id('OPT-2'), documentIds: [summary, notice], templateIds: [null, template.id], pages: 3, boxes: 6,
      ledgerSeq: (await l.db.prepare('SELECT seq FROM ledger_heads WHERE org_id = ?').bind(l.orgId).first<{ seq: number }>())!.seq,
      summary: 'OPT-2 prepared for signature',
    }])

    // The same request again is answered as before, and uploads nothing more.
    expect(await json(await prepare(l, esign, documents, { key }), 201)).toEqual(packet)
    expect(uploads(esign)).toHaveLength(1)
  })

  it('finds the Esign template a failed attempt uploaded when the same request is sent again', async () => {
    const { l, esign, notice, template } = await packetSetup()
    const documents = [{ documentId: notice, templateId: template.id }]
    const key = crypto.randomUUID()
    // The upload succeeds, and keeping the packet then fails.
    await l.db.prepare("CREATE TRIGGER test_outage BEFORE INSERT ON esign_packets BEGIN SELECT RAISE(ABORT, 'test outage'); END").run()
    expect((await prepare(l, esign, documents, { key })).status).toBe(500)
    expect(uploads(esign)).toHaveLength(1)
    await l.db.prepare('DROP TRIGGER test_outage').run()
    const packet = await json<api.EsignPacket>(await prepare(l, esign, documents, { key }), 201)
    expect(uploads(esign)).toHaveLength(1)
    expect((await l.db.prepare('SELECT esign_template_id FROM esign_packets WHERE id = ?').bind(packet.id).first<{ esign_template_id: string }>())!.esign_template_id)
      .toBe(uploads(esign)[0]!.id)
    // A packet of one document sends the very bytes uploaded.
    expect(uploads(esign)[0]!.upload!.pdf).toEqual(await pdf(2))
  })

  it('takes only those who still sign, and of those only the ones with a box', async () => {
    const holderOnly = await packetSetup('pending_holder')
    const packet = await prepared(holderOnly.l, holderOnly.esign, [{ documentId: holderOnly.notice, templateId: holderOnly.template.id }])
    expect(packet.parties).toEqual(['holder'])
    expect(uploads(holderOnly.esign)[0]!.upload!.fields.map((field) => field.role)).toEqual(['', 'holder', 'holder', 'holder'])
    expect(uploads(holderOnly.esign)[0]!.roles).toEqual(['holder'])

    // A template with the holder's boxes only goes to the holder alone.
    const { l, esign, notice } = await packetSetup()
    const partial = await newTemplate(l, esign, notice, FIELDS.filter((field) => field.role !== 'company'), 'Holder only')
    const alone = await prepared(l, esign, [{ documentId: notice, templateId: partial.id }])
    expect([alone.parties, alone.signaturePage]).toEqual([['holder'], false])
    expect(uploads(esign).at(-1)!.roles).toEqual(['holder'])
  })

  it('adds a signature page for everyone when no document has a box, and keeps it through a review', async () => {
    const { l, esign, notice, summary } = await packetSetup()
    const packet = await prepared(l, esign, [{ documentId: summary, templateId: null }, { documentId: notice, templateId: null }])
    expect([packet.parties, packet.signaturePage, packet.pageCount]).toEqual([['holder', 'company'], true, 4])
    expect(packet.documents.map((document) => [document.firstPage, document.pageCount, document.boxed])).toEqual([[1, 1, false], [2, 3, true]])
    const upload = uploads(esign).at(-1)!
    expect(upload.roles).toEqual(['holder', 'company'])
    expect((await PDFDocument.load(upload.upload!.pdf)).getPageCount()).toBe(4)
    expect(upload.upload!.fields.map((field) => [field.role, field.type, field.page])).toEqual([
      ['holder', 'Signature', 4], ['holder', 'Date signed', 4], ['company', 'Signature', 4], ['company', 'Date signed', 4],
    ])
    const session = await openEditor(l, esign, { packetId: packet.id })
    esign.save(session.sessionId, upload.upload!.fields.map(({ id: _id, ...field }) => field))
    const reviewed = await json<api.EsignPacket>(await call(l, esign.env(), 'POST', `/esign/packets/${packet.id}/boxes`, l.rw, { version: 1, sessionId: session.sessionId }, crypto.randomUUID()), 200)
    expect([reviewed.reviewed, reviewed.signaturePage]).toEqual([true, true])
  })

  it('has no room for a signature page after 100 pages', async () => {
    const { l, esign } = await packetSetup()
    const long = await addFile(l, await pdf(100), { filename: 'Long.pdf' })
    await attach(l, long, { securityId: l.id('OPT-2') })
    expect((await refusal(await prepare(l, esign, [{ documentId: long, templateId: null }])))[2]).toEqual(['ESIGN_PACKET_TOO_LARGE'])
  })

  it('has no room for a signature page that would take the documents over 5 MB', async () => {
    const { l, esign } = await packetSetup()
    // One page carrying bytes that don't compress, sized to leave less room than a signature page takes.
    const sized = async (size: number) => {
      const document = await PDFDocument.create()
      const filler = new Uint8Array(size)
      for (let offset = 0; offset < size; offset += 65536) crypto.getRandomValues(filler.subarray(offset, offset + 65536))
      document.addPage([612, 792]).node.set(PDFName.of('Filler'), document.context.register(document.context.stream(filler)))
      return document.save()
    }
    const around = (await sized(1_000_000)).byteLength - 1_000_000
    const bytes = await sized(api.ESIGN_MAX_PDF_BYTES - around - 200)
    expect(bytes.byteLength).toBeLessThanOrEqual(api.ESIGN_MAX_PDF_BYTES)
    expect(bytes.byteLength).toBeGreaterThan(api.ESIGN_MAX_PDF_BYTES - 500)
    const full = await addFile(l, bytes, { filename: 'Full.pdf' })
    await attach(l, full, { securityId: l.id('OPT-2') })
    const [status, , codes, message] = await refusal(await prepare(l, esign, [{ documentId: full, templateId: null }]))
    expect([status, codes]).toEqual([422, ['ESIGN_PACKET_TOO_LARGE']])
    expect(message).toMatch(/^With the signature page Cap Table adds/)
    expect(uploads(esign)).toEqual([])
  })

  it('refuses documents whose boxes are few enough each, but more than Esign signs together', async () => {
    const { l, esign, notice } = await packetSetup()
    const second = await addFile(l, await pdf(3), { filename: 'Second.pdf' })
    await attach(l, second, { securityId: l.id('OPT-2') })
    const half = api.ESIGN_MAX_BOXES / 2 + 1
    const fields: FakeField[] = Array.from({ length: half }, (_, index) => ({ type: 'Signature', role: 'holder', page: 2, required: true, rect: { x: 0.1, y: 0.05 + index * 0.08, width: 0.3, height: 0.04 } }))
    const one = await newTemplate(l, esign, notice, fields, 'One')
    const two = await newTemplate(l, esign, second, fields, 'Two')
    expect(await refusal(await prepare(l, esign, [{ documentId: notice, templateId: one.id }, { documentId: second, templateId: two.id }]))).toEqual([
      422, 'invariant_violation', ['ESIGN_BOXES_INVALID'], `Esign signs at most ${api.ESIGN_MAX_BOXES} boxes that signers fill in; this packet has ${half * 2}`,
    ])
    expect(uploads(esign)).toEqual([])
  })

  it('refuses documents not attached to the grant, templates archived or placed on other pages, and a grant not waiting for signatures', async () => {
    const { l, esign, notice, summary, template } = await packetSetup()
    const loose = await addFile(l, await pdf(2), { filename: 'Loose.pdf' })
    const detached = await addFile(l, await pdf(2), { filename: 'Detached.pdf' })
    await attach(l, detached, { securityId: l.id('OPT-2') }, true)
    const other = await addFile(l, await pdf(2), { filename: 'Other grant.pdf' })
    await attach(l, other, { securityId: l.id('OPT-1') })
    for (const documentId of [loose, detached, other]) {
      expect(await refusal(await prepare(l, esign, [{ documentId, templateId: template.id }]))).toEqual([
        422, 'invariant_violation', ['ESIGN_DOCUMENT_NOT_LINKED'], 'Choose documents attached to the grant or to its plan',
      ])
    }
    // Placed on 2 pages, it can't be put on a 1-page document.
    expect(await refusal(await prepare(l, esign, [{ documentId: summary, templateId: template.id }]))).toEqual([
      422, 'invariant_violation', ['ESIGN_TEMPLATE_PAGES'], 'Plan summary.pdf has 1 pages, and the template Notice of grant was placed on 2: place its boxes again',
    ])
    await call(l, esign.env(), 'PATCH', `/esign/templates/${template.id}`, l.rw, { version: 1, archived: true }, crypto.randomUUID())
    for (const templateId of [template.id, crypto.randomUUID()]) {
      expect(await refusal(await prepare(l, esign, [{ documentId: notice, templateId }]))).toEqual([
        422, 'invariant_violation', ['ESIGN_TEMPLATE_NOT_FOUND'], 'A chosen template doesn\'t exist or was archived: choose another',
      ])
    }
    expect(await refusal(await prepare(l, esign, [{ documentId: notice, templateId: null }], { securityId: l.id('OPT-1') }))).toEqual([
      422, 'invariant_violation', ['NOT_EXECUTION_PENDING'], 'OPT-1 is not waiting for signatures',
    ])
    expect((await prepare(l, esign, [{ documentId: notice, templateId: null }, { documentId: notice, templateId: null }])).status).toBe(400)
    expect(uploads(esign)).toEqual([])
  })

  it('sends no PDF attached to the grant that only app admins open: its review and signed copies are open to all staff', async () => {
    const { l, esign, notice, template } = await packetSetup()
    const folder = crypto.randomUUID()
    await l.db.prepare(
      "INSERT INTO document_collections (id, org_id, kind, name, source, created_at, updated_at, restricted_to_admins) VALUES (?, ?, 'FOLDER', 'Board only', 'app', 1, 1, 1)",
    ).bind(folder, l.orgId).run()
    const restricted = await addFile(l, await pdf(1), { filename: 'Board consent.pdf', folderId: folder })
    await attach(l, restricted, { securityId: l.id('OPT-2') })
    const documents = [{ documentId: notice, templateId: template.id }, { documentId: restricted, templateId: null }]
    expect((await prepare(l, esign, documents, { identity: EDITOR })).status).toBe(404)
    expect((await refusal(await prepare(l, esign, documents))).slice(0, 3)).toEqual([422, 'invariant_violation', ['ESIGN_DOCUMENT_RESTRICTED']])
    expect(uploads(esign)).toEqual([])
    expect(await l.db.prepare('SELECT COUNT(*) AS n FROM esign_packets').first('n')).toBe(0)
  })

  it('refuses a packet over Esign\'s pages or size, boxes Esign refuses, and Esign that can\'t sign yet', async () => {
    const { l, esign, notice, template } = await packetSetup()
    const plan = await planOf(l, l.id('OPT-2'))
    const long = await addFile(l, await pdf(60), { filename: 'Long.pdf' })
    const longer = await addFile(l, await pdf(60), { filename: 'Longer.pdf' })
    await attach(l, long, { stockPlanId: plan })
    await attach(l, longer, { stockPlanId: plan })
    expect(await refusal(await prepare(l, esign, [{ documentId: notice, templateId: template.id }, { documentId: long, templateId: null }, { documentId: longer, templateId: null }])))
      .toEqual([422, 'invariant_violation', ['ESIGN_PACKET_TOO_LARGE'], 'Esign signs at most 100 pages in one packet'])

    const heavy = async () => {
      const document = await PDFDocument.create()
      const page = document.addPage([612, 792])
      // Random bytes don't compress: a page that carries 3 MB of them.
      const bytes = new Uint8Array(3 * 1024 * 1024)
      for (let offset = 0; offset < bytes.length; offset += 65536) crypto.getRandomValues(bytes.subarray(offset, offset + 65536))
      page.node.set(PDFName.of('Filler'), document.context.register(document.context.stream(bytes)))
      return document.save()
    }
    const first = await addFile(l, await heavy(), { filename: 'Exhibit A.pdf' })
    const second = await addFile(l, await heavy(), { filename: 'Exhibit B.pdf' })
    await attach(l, first, { stockPlanId: plan })
    await attach(l, second, { stockPlanId: plan })
    const [status, code, codes, message] = await refusal(await prepare(l, esign, [{ documentId: notice, templateId: template.id }, { documentId: first, templateId: null }, { documentId: second, templateId: null }]))
    expect([status, code, codes]).toEqual([422, 'invariant_violation', ['ESIGN_PACKET_TOO_LARGE']])
    expect(message).toMatch(/^Together the documents are over 5 MB \(6\.\d MB\): Esign takes at most 5 MB$/)

    esign.uploadRefusal = 'invalid_pdf_or_fields'
    expect(await refusal(await prepare(l, esign, [{ documentId: notice, templateId: template.id }]))).toEqual([
      422, 'invariant_violation', ['ESIGN_BOXES_INVALID'],
      'Esign refused the boxes on OPT-2\'s documents: boxes may not overlap, run off the page or sit where a signature is drawn; an Esign not yet updated also needs a signature box for each signer',
    ])
    esign.uploadRefusal = null
    esign.signingEnabled = false
    expect(await refusal(await prepare(l, esign, [{ documentId: notice, templateId: template.id }]))).toEqual([
      422, 'invariant_violation', ['ESIGN_SIGNING_DISABLED'], 'Esign can\'t sign yet: its seal key, mail relay or code pepper isn\'t set up on the platform',
    ])
    expect(uploads(esign)).toEqual([])
  })

  it('refuses a grant whose values Esign couldn\'t print in its pre-filled boxes', async () => {
    const { l, esign, notice, template } = await packetSetup()
    await l.db.prepare('UPDATE stakeholders SET legal_name = ?, version = version + 1 WHERE id = ?').bind('Zoë Example', l.id('S05')).run()
    expect(await refusal(await prepare(l, esign, [{ documentId: notice, templateId: template.id }]))).toEqual([
      422, 'invariant_violation', ['ESIGN_PREFILL_REFUSED'],
      'Cap Table can\'t fill the pre-filled box Holder name: Esign prints pre-filled values only in plain letters without accents, digits and punctuation, at most 128 characters, and can\'t print OPT-2\'s Holder name. Remove that box from the template, or send this agreement another way',
    ])
  })

  it('never prepares an agreement on the preparer\'s own holdings, and lets an AI app prepare one but not a reader', async () => {
    const l = await pendingGrant('pending_both', { S05: 'admin@example.test' })
    const esign = new FakeEsign()
    await connect(l, esign)
    const notice = await addFile(l, await pdf(2))
    await attach(l, notice, { securityId: l.id('OPT-2') })
    const own = await prepare(l, esign, [{ documentId: notice, templateId: null }])
    expect([own.status, ((await own.json()) as { error: { code: string } }).error.code]).toEqual([403, 'self_dealing'])
    expect(await l.db.prepare("SELECT reason, target_id FROM audit_events WHERE action = 'access.denied' AND reason = 'self_dealing'").first()).toEqual({ reason: 'self_dealing', target_id: l.id('OPT-2') })

    const { l: other, esign: otherEsign, notice: otherNotice, template } = await packetSetup()
    expect((await prepare(other, otherEsign, [{ documentId: otherNotice, templateId: template.id }], { identity: other.ro })).status).toBe(403)
    expect((await prepare(other, otherEsign, [{ documentId: otherNotice, templateId: template.id }], { identity: ADMIN_MCP })).status).toBe(201)
  })

  it('keeps no packet when the company\'s Esign client changes while it is uploaded', async () => {
    const { l, esign, notice, template } = await packetSetup()
    const upload = esign.fetch
    const env = esign.env({
      ESIGN_FETCH: async (input, init) => {
        if (init?.method === 'POST' && new URL(input).pathname === '/api/templates') {
          await l.db.prepare('UPDATE esign_connections SET config_version = config_version + 1 WHERE org_id = ?').bind(l.orgId).run()
        }
        return upload(input, init)
      },
    })
    const answer = await call(l, env, 'POST', '/esign/packets', l.rw, { securityId: l.id('OPT-2'), documents: [{ documentId: notice, templateId: template.id }] }, crypto.randomUUID())
    expect(answer.status).toBe(409)
    expect(await l.db.prepare('SELECT COUNT(*) AS n FROM esign_packets').first()).toEqual({ n: 0 })
  })
})

describe('boxes placed for one send', () => {
  /** OPT-2 waiting for `status`, with an uploaded notice and no template. */
  async function uploaded(status?: Parameters<typeof pendingGrant>[0]) {
    const l = await pendingGrant(status)
    const esign = new FakeEsign()
    await connect(l, esign)
    const notice = await addFile(l, await pdf(2), { filename: 'Uploaded notice.pdf' })
    await attach(l, notice, { securityId: l.id('OPT-2') })
    const place = async (fields: FakeField[], sessionId?: string) => {
      const session = await openEditor(l, esign, { documentId: notice, securityId: l.id('OPT-2'), ...(sessionId === undefined ? {} : { sessionId }) })
      const saved = esign.save(session.sessionId, fields)
      return { sessionId: session.sessionId, saved }
    }
    return { l, esign, notice, place }
  }

  it('puts them on the packet without making a template, again when the documents change, and moves them', async () => {
    const { l, esign, notice, place } = await uploaded()
    const { sessionId, saved } = await place(FIELDS)
    const packet = await prepared(l, esign, [{ documentId: notice, templateId: null, sessionId }])
    expect(packet.documents).toEqual([{ documentId: notice, filename: 'Uploaded notice.pdf', templateId: null, templateName: null, boxed: true, summary: packet.summary, firstPage: 1, pageCount: 2 }])
    expect(packet.summary).toEqual({ holder: { signatures: 1, dates: 1, titles: 0, texts: 1 }, company: { signatures: 1, dates: 1, titles: 0, texts: 0 }, prefill: ['holder.name'] })
    expect(await l.db.prepare('SELECT COUNT(*) AS n FROM esign_templates').first('n')).toBe(0)
    const audit = await l.db.prepare("SELECT details FROM audit_events WHERE action = 'esign.packet_prepared'").first<{ details: string }>()
    expect(JSON.parse(audit!.details)).toMatchObject({ templateIds: [null], boxesPlacedOn: [notice] })

    // Another document before it: the same boxes, one page further on.
    const summary = await addFile(l, await pdf(1), { filename: 'Plan summary.pdf' })
    await attach(l, summary, { securityId: l.id('OPT-2') })
    const both = await prepared(l, esign, [{ documentId: summary, templateId: null }, { documentId: notice, templateId: null, sessionId }])
    expect(both.documents.map((document) => [document.filename, document.boxed, document.firstPage])).toEqual([['Plan summary.pdf', false, 1], ['Uploaded notice.pdf', true, 2]])
    expect(uploads(esign).at(-1)!.upload!.fields.filter((field) => field.type === 'Signature').map((field) => field.page)).toEqual([3, 3])

    // Moving them opens Esign's editor on the boxes placed before; a session Esign lost opens the PDF afresh.
    const again = await place(FIELDS, sessionId)
    expect(esign.sessions.get(again.sessionId)!.request).toMatchObject({ sourceTemplateId: saved })
    esign.sessions.delete(again.sessionId)
    const afresh = await place(FIELDS, again.sessionId)
    expect(esign.sessions.get(afresh.sessionId)!.request).toMatchObject({ roles: ['holder', 'company'] })
    expect(esign.sessions.get(afresh.sessionId)!.source).not.toBeNull()
  })

  it.each([
    ['no box at all', []],
    ['pre-filled boxes only', [FIELDS[0]!]],
    ['boxes for one signer only', FIELDS.filter((field) => field.role === 'company')],
  ] as [string, FakeField[]][])('keeps a template with %s, moves its boxes, and prepares a packet with it', async (_what, fields) => {
    const { l, esign, notice: documentId } = await packetSetup()
    const session = await openEditor(l, esign, { documentId })
    esign.save(session.sessionId, fields)
    const template = await json<api.EsignTemplate>(await call(l, esign.env(), 'POST', '/esign/templates', l.rw, { sessionId: session.sessionId, name: 'Notice' }), 201)
    expect(template.boxes).toHaveLength(fields.length)
    const packet = await json<api.EsignPacket>(await call(l, esign.env(), 'POST', '/esign/packets', l.rw, { securityId: l.id('OPT-2'), documents: [{ documentId, templateId: template.id }] }), 201)
    const company = fields.some((field) => field.role === 'company')
    expect([packet.parties, packet.signaturePage]).toEqual(company ? [['company'], false] : [['holder', 'company'], true])
    // Its boxes can all be taken away later too.
    const again = await openEditor(l, esign, { templateId: template.id })
    esign.save(again.sessionId, [])
    const emptied = await json<api.EsignTemplate>(await call(l, esign.env(), 'PATCH', `/esign/templates/${template.id}`, l.rw, { sessionId: again.sessionId, version: template.version }), 200)
    expect(emptied.boxes).toEqual([])
  })

  it('goes only to whoever has a box, needs no date box, and none placed is a signature page', async () => {
    const { l, esign, notice, place } = await uploaded()
    const packetWith = async (fields: FakeField[]) => prepared(l, esign, [{ documentId: notice, templateId: null, sessionId: (await place(fields)).sessionId }])
    // A date box alone is a box to fill in: its party is asked.
    const dated = await packetWith(FIELDS.filter((field) => field.role === 'company' || field.type === 'Date signed'))
    expect([dated.parties, dated.signaturePage, dated.summary.holder]).toEqual([['holder', 'company'], false, { signatures: 0, dates: 1, titles: 0, texts: 0 }])
    expect(uploads(esign).at(-1)!.roles).toEqual(['holder', 'company'])
    const company = await packetWith(FIELDS.filter((field) => field.role === 'company'))
    expect([company.parties, company.signaturePage]).toEqual([['company'], false])
    expect(company.summary.holder).toEqual({ signatures: 0, dates: 0, titles: 0, texts: 0 })
    expect(uploads(esign).at(-1)!.roles).toEqual(['company'])
    expect((await packetWith(FIELDS.filter((field) => field.role === 'holder'))).parties).toEqual(['holder'])

    const undated = await packetWith(FIELDS.filter((field) => field.type !== 'Date signed'))
    expect([undated.parties, undated.signaturePage, undated.summary.holder.dates]).toEqual([['holder', 'company'], false, 0])
    const nothing = await packetWith([])
    expect([nothing.parties, nothing.signaturePage, nothing.pageCount]).toEqual([['holder', 'company'], true, 3])
  })

  it('opens a template on the document it was made on, for one send, leaving the template as it is', async () => {
    const { l, esign } = await uploaded()
    // Made on a document of another holder's grant, which isn't attached to this one.
    const form = await addFile(l, await pdf(3), { filename: 'Standard notice.pdf' })
    const template = await newTemplate(l, esign, form)
    const open = (id = template.id) => call(l, esign.env(), 'POST', '/esign/editor-sessions', l.rw, { templateId: id, securityId: l.id('OPT-2') })
    const first = await json<api.EsignEditorSession>(await open(), 201)
    expect(first.document).toEqual({ id: form, filename: 'Standard notice.pdf', otherHolder: false })
    expect(esign.sessions.get(first.sessionId)!.request.sourceTemplateId).toBeTruthy()
    await attach(l, form, { securityId: l.id('OPT-1') })
    const session = await json<api.EsignEditorSession>(await open(), 201)
    expect(session.document!.otherHolder).toBe(true)

    // Only with the boxes a person placed: never the document alone, nor one no template was made on.
    expect((await refusal(await prepare(l, esign, [{ documentId: form, templateId: null }])))[2]).toEqual(['ESIGN_DOCUMENT_NOT_LINKED'])
    expect((await refusal(await prepare(l, esign, [{ documentId: form, templateId: template.id }])))[2]).toEqual(['ESIGN_DOCUMENT_NOT_LINKED'])
    const other = await addFile(l, await pdf(4), { filename: 'Other.pdf' })
    expect((await refusal(await prepare(l, esign, [{ documentId: other, templateId: null, sessionId: session.sessionId }])))[2]).toEqual(['ESIGN_DOCUMENT_NOT_LINKED'])

    esign.save(session.sessionId, FIELDS.filter((field) => field.role === 'company'))
    const packet = await prepared(l, esign, [{ documentId: form, templateId: null, sessionId: session.sessionId }])
    expect([packet.parties, packet.documents[0]!.filename, packet.pageCount]).toEqual([['company'], 'Standard notice.pdf', 3])
    // Those boxes open again on that document, to change; without the caller's own session on it, it isn't the grant's.
    const edit = (documentId: string, sessionId?: string) => call(l, esign.env(), 'POST', '/esign/editor-sessions', l.rw, { documentId, securityId: l.id('OPT-2'), ...(sessionId ? { sessionId } : {}) })
    const again = await json<api.EsignEditorSession>(await edit(form, session.sessionId), 201)
    expect(esign.sessions.get(again.sessionId)!.request.sourceTemplateId).toBeTruthy()
    for (const refused of [await edit(form), await edit(form, 'no-such-session'), await edit(other, session.sessionId)]) {
      expect((await refusal(refused))[2]).toEqual(['ESIGN_DOCUMENT_NOT_LINKED'])
    }
    const kept = await l.db.prepare('SELECT version, json_array_length(fields) AS boxes FROM esign_templates WHERE id = ?').bind(template.id).first()
    expect(kept).toEqual({ version: 1, boxes: template.boxes.length })

    // Its boxes too old to open again, the document is named, to be added again; another person's session names nothing.
    const said = async (response: Response) => (await response.json() as { error: { violations: { message: string }[] } }).error.violations[0]!.message
    const theirs = () => call(l, esign.env(), 'POST', '/esign/editor-sessions', l.sa, { documentId: form, securityId: l.id('OPT-2'), sessionId: session.sessionId })
    expect(await said(await theirs())).toBe('Choose documents attached to the grant or to its plan')
    const start = l.clock.time
    l.clock.time += 2 * 3_600_000 + 1
    expect(await said(await edit(form, session.sessionId))).toMatch(/^Standard notice\.pdf can't go with this grant any more: .* Remove it, then choose it again or another document$/)
    expect(await said(await edit(form, 'no-such-session'))).toBe('Choose documents attached to the grant or to its plan')
    l.clock.time = start

    // Its document archived, the template still opens on it; the template archived, neither does.
    await l.db.prepare('UPDATE documents SET archived_at = ?, version = version + 1 WHERE id = ?').bind(l.clock.time, form).run()
    const later = await json<api.EsignEditorSession>(await open(), 201)
    expect(later.document!.id).toBe(form)
    esign.save(later.sessionId, FIELDS)
    await prepared(l, esign, [{ documentId: form, templateId: null, sessionId: later.sessionId }])
    await json(await call(l, esign.env(), 'PATCH', `/esign/templates/${template.id}`, l.rw, { version: 1, archived: true }), 200)
    expect((await refusal(await open()))[2]).toEqual(['ESIGN_TEMPLATE_NOT_EDITABLE'])
    expect((await refusal(await prepare(l, esign, [{ documentId: form, templateId: null, sessionId: later.sessionId }])))[2]).toEqual(['ESIGN_DOCUMENT_NOT_LINKED'])
    expect(await said(await prepare(l, esign, [{ documentId: form, templateId: null, sessionId: later.sessionId }]))).toContain('Standard notice.pdf')
  })

  it('opens a template for one send only while the grant waits for signatures, never on one\'s own holdings, and on the grant\'s own copy', async () => {
    const { l, esign } = await uploaded()
    const bytes = await pdf(3)
    const own = await addFile(l, bytes, { filename: 'Own copy.pdf' })
    await attach(l, own, { securityId: l.id('OPT-2') })
    const template = await newTemplate(l, esign, own)
    const open = (on: LedgerHarness, templateId: string, securityId: string) => call(on, esign.env(), 'POST', '/esign/editor-sessions', on.rw, { templateId, securityId })
    // The same file uploaded again later, for another grant: the newer one isn't taken.
    l.clock.time += DAY
    const again = await addFile(l, bytes, { filename: 'Another copy.pdf' })
    await attach(l, again, { securityId: l.id('OPT-1') })
    expect((await json<api.EsignEditorSession>(await open(l, template.id, l.id('OPT-2')), 201)).document).toEqual({ id: own, filename: 'Own copy.pdf', otherHolder: false })
    expect((await refusal(await open(l, template.id, l.id('OPT-1'))))[2]).toEqual(['NOT_EXECUTION_PENDING'])

    const mine = await pendingGrant('pending_both', { S05: 'admin@example.test' })
    await connect(mine, esign)
    const form = await newTemplate(mine, esign, await addFile(mine, await pdf(1)), [{ type: 'Signature', role: 'holder', page: 1, required: true, rect: rect(0.5) }])
    expect((await refusal(await open(mine, form.id, mine.id('OPT-2')))).slice(0, 2)).toEqual([403, 'self_dealing'])
  })

  it('takes no document because another company made a template on the same file', async () => {
    const { l, esign } = await uploaded()
    const loose = await addFile(l, await pdf(4), { filename: 'Loose.pdf' })
    const session = await openEditor(l, esign, { documentId: loose })
    esign.save(session.sessionId, FIELDS)
    const other = crypto.randomUUID()
    await l.db.prepare(
      `INSERT INTO orgs (id, console_organization_id, org_key, slug, status, legal_name, display_name, created_at, updated_at)
       VALUES (?, 'console-org-other', 'other', 'other', 'active', 'Bluefin Labs, Inc.', 'Bluefin Labs', ?, ?)`,
    ).bind(other, l.clock.time, l.clock.time).run()
    await l.db.prepare(
      `INSERT INTO esign_templates (id, org_id, name, fields, page_count, source_sha256, esign_template_id, created_by, created_at, updated_by, updated_at, version)
       SELECT ?1, ?2, 'Theirs', '[null]', 4, d.sha256, 'theirs', s.created_by, 1, s.created_by, 1, 1 FROM documents d, esign_editor_sessions s WHERE d.id = ?3 AND s.id = ?4`,
    ).bind(crypto.randomUUID(), other, loose, session.sessionId).run()
    expect(await l.db.prepare('SELECT COUNT(*) AS n FROM esign_templates WHERE org_id = ?').bind(other).first('n')).toBe(1)
    expect((await refusal(await prepare(l, esign, [{ documentId: loose, templateId: null, sessionId: session.sessionId }])))[2]).toEqual(['ESIGN_DOCUMENT_NOT_LINKED'])
  })

  it('keeps a document uploaded only for a template as the template alone, and one used elsewhere as both', async () => {
    const { l, esign, notice, place } = await uploaded()
    const uploader = l.db.prepare('SELECT created_by AS id FROM esign_editor_sessions WHERE id = ?')
    const archived = async () => (await l.db.prepare('SELECT archived_at FROM documents WHERE id = ?').bind(notice).first<{ archived_at: number | null }>())!.archived_at !== null
    const listed = async () => (await json<api.SecurityDetail>(await call(l, esign.env(), 'GET', `/securities/${l.id('OPT-2')}`, l.rw), 200)).documents.some((document) => document.id === notice)
    const keep = async (body: object = { onlyTemplate: true }) => {
      const { sessionId } = await place(FIELDS)
      const template = await json<api.EsignTemplate>(await call(l, esign.env(), 'POST', '/esign/templates', l.rw, { sessionId, name: `Notice ${sessionId}`, ...body }, crypto.randomUUID()), 201)
      return { template, user: (await uploader.bind(sessionId).first<{ id: string }>())!.id }
    }
    // Someone else's upload stays, as does one kept without asking.
    const { user } = await keep()
    expect(await archived()).toBe(false)
    // uploaded_by is part of a document's identity, so the person's own is another one, on the same grant.
    await keep({})
    expect(await archived()).toBe(false)
    const own = await addFile(l, await pdf(5), { filename: 'Own.pdf', uploadedBy: user })
    await attach(l, own, { securityId: l.id('OPT-2') })
    const session = await openEditor(l, esign, { documentId: own, securityId: l.id('OPT-2') })
    esign.save(session.sessionId, FIELDS)
    const template = await json<api.EsignTemplate>(await call(l, esign.env(), 'POST', '/esign/templates', l.rw, { sessionId: session.sessionId, name: 'Own', onlyTemplate: true }, crypto.randomUUID()), 201)
    const detail = await json<api.SecurityDetail>(await call(l, esign.env(), 'GET', `/securities/${l.id('OPT-2')}`, l.rw), 200)
    expect(detail.documents.map((document) => document.id)).toEqual([notice])
    expect(await listed()).toBe(true)
    expect((await openEditor(l, esign, { templateId: template.id, securityId: l.id('OPT-2') })).document!.id).toBe(own)
    // On two records, it stays on both.
    const shared = await addFile(l, await pdf(6), { filename: 'Shared.pdf', uploadedBy: user })
    await attach(l, shared, { securityId: l.id('OPT-2') })
    await attach(l, shared, { stockPlanId: await planOf(l, l.id('OPT-2')) })
    const both = await openEditor(l, esign, { documentId: shared, securityId: l.id('OPT-2') })
    esign.save(both.sessionId, FIELDS)
    await json(await call(l, esign.env(), 'POST', '/esign/templates', l.rw, { sessionId: both.sessionId, name: 'Shared', onlyTemplate: true }, crypto.randomUUID()), 201)
    expect(await l.db.prepare('SELECT archived_at FROM documents WHERE id = ?').bind(shared).first('archived_at')).toBeNull()
  })

  it('leaves a document a second record takes up while its boxes are saved as a template where it is', async () => {
    const { l, esign, place } = await uploaded()
    const user = (await l.db.prepare('SELECT created_by AS id FROM esign_editor_sessions WHERE id = ?').bind((await place(FIELDS)).sessionId).first<{ id: string }>())!.id
    const own = await addFile(l, await pdf(5), { filename: 'Own.pdf', uploadedBy: user })
    await attach(l, own, { securityId: l.id('OPT-2') })
    const session = await openEditor(l, esign, { documentId: own, securityId: l.id('OPT-2') })
    esign.save(session.sessionId, FIELDS)
    // A link added by another request once the save has found the document used nowhere else, before its write.
    const plan = await planOf(l, l.id('OPT-2'))
    const prepare = l.db.prepare.bind(l.db)
    l.db.prepare = (query: string) => {
      const statement = prepare(query)
      if (!query.includes('d.uploaded_by = ?3')) return statement
      const bind = statement.bind.bind(statement)
      statement.bind = (...values: unknown[]) => {
        const bound = bind(...values)
        const first = bound.first.bind(bound) as () => Promise<unknown>
        bound.first = (async () => {
          const row = await first()
          await attach(l, own, { stockPlanId: plan })
          return row
        }) as typeof bound.first
        return bound
      }
      return statement
    }
    const raced = await call(l, esign.env(), 'POST', '/esign/templates', l.rw, { sessionId: session.sessionId, name: 'Own', onlyTemplate: true }, crypto.randomUUID())
    l.db.prepare = prepare
    expect([raced.status, (await raced.json() as { error?: { reason?: string } }).error?.reason]).toEqual([409, 'state_changed'])
    expect(await l.db.prepare('SELECT archived_at FROM documents WHERE id = ?').bind(own).first('archived_at')).toBeNull()
    // Tried again, the template is saved and the document stays on both records.
    const again = await openEditor(l, esign, { documentId: own, securityId: l.id('OPT-2') })
    esign.save(again.sessionId, FIELDS)
    await json(await call(l, esign.env(), 'POST', '/esign/templates', l.rw, { sessionId: again.sessionId, name: 'Own', onlyTemplate: true }, crypto.randomUUID()), 201)
    expect(await l.db.prepare('SELECT archived_at FROM documents WHERE id = ?').bind(own).first('archived_at')).toBeNull()
  })

  it.each([
    ['frozen', "frozen_at = 2000, frozen_manifest_sha256 = '" + 'cd'.repeat(32) + "'"],
    ['published to every holder', 'holder_visible = 1, holder_published_by = uploaded_by, holder_published_at = 2000'],
  ])('leaves a document %s where it is when its boxes are saved as a template', async (_what, change) => {
    const { l, esign, place } = await uploaded()
    const user = (await l.db.prepare('SELECT created_by AS id FROM esign_editor_sessions WHERE id = ?').bind((await place(FIELDS)).sessionId).first<{ id: string }>())!.id
    const own = await addFile(l, await pdf(5), { filename: 'Own.pdf', uploadedBy: user })
    const session = await openEditor(l, esign, { documentId: own })
    esign.save(session.sessionId, FIELDS)
    await l.db.prepare(`UPDATE documents SET ${change}, version = version + 1 WHERE id = ?`).bind(own).run()
    await json(await call(l, esign.env(), 'POST', '/esign/templates', l.rw, { sessionId: session.sessionId, name: 'Own', onlyTemplate: true }, crypto.randomUUID()), 201)
    expect(await l.db.prepare('SELECT archived_at, version FROM documents WHERE id = ?').bind(own).first()).toEqual({ archived_at: null, version: 2 })
  })

  it('asks only for those who still sign, while a template saved from the same boxes keeps both signers', async () => {
    const { l, esign, notice, place } = await uploaded('pending_company')
    const { sessionId } = await place(FIELDS)
    // Esign keeps a template's roles for good, so the editor has both, whoever the grant waits for.
    expect(esign.sessions.get(sessionId)!.request.roles).toEqual(['holder', 'company'])
    const packet = await prepared(l, esign, [{ documentId: notice, templateId: null, sessionId }])
    expect([packet.parties, packet.summary.holder]).toEqual([['company'], { signatures: 0, dates: 0, titles: 0, texts: 0 }])
    expect(uploads(esign).at(-1)!.roles).toEqual(['company'])
    const template = await json<api.EsignTemplate>(await call(l, esign.env(), 'POST', '/esign/templates', l.rw, { sessionId, name: 'Notice' }), 201)
    expect([...new Set(template.boxes.map((box) => box.party))].sort()).toEqual(['company', 'holder', null])
  })

  it('takes no document about the person\'s own holdings away as a template', async () => {
    const l = await pendingGrant('pending_both', { S05: 'admin@example.test' })
    const esign = new FakeEsign()
    await connect(l, esign)
    const probe = await openEditor(l, esign, { documentId: await addFile(l, await pdf(1)) })
    const user = (await l.db.prepare('SELECT created_by AS id FROM esign_editor_sessions WHERE id = ?').bind(probe.sessionId).first<{ id: string }>())!.id
    const mine = await addFile(l, await pdf(2), { filename: 'Mine.pdf', uploadedBy: user })
    await attach(l, mine, { securityId: l.id('OPT-2') })
    const session = await openEditor(l, esign, { documentId: mine })
    esign.save(session.sessionId, FIELDS)
    const save = (body: object) => call(l, esign.env(), 'POST', '/esign/templates', l.rw, { sessionId: session.sessionId, name: 'Mine', ...body }, crypto.randomUUID())
    expect((await refusal(await save({ onlyTemplate: true }))).slice(0, 2)).toEqual([403, 'self_dealing'])
    expect(await l.db.prepare('SELECT archived_at FROM documents WHERE id = ?').bind(mine).first('archived_at')).toBeNull()
    expect(await l.db.prepare("SELECT target_id FROM audit_events WHERE action = 'access.denied' AND reason = 'self_dealing'").first('target_id')).toBe(mine)
    // As a template of a document that stays, it is fine.
    await json(await save({}), 201)
  })

  it('refuses unsaved boxes, another document\'s or person\'s, and ones placed over two hours ago', async () => {
    const { l, esign, notice, place } = await uploaded()
    const open = await openEditor(l, esign, { documentId: notice, securityId: l.id('OPT-2') })
    expect((await refusal(await prepare(l, esign, [{ documentId: notice, templateId: null, sessionId: open.sessionId }])))[2]).toEqual(['ESIGN_EDITOR_NOT_SAVED'])

    const { sessionId } = await place(FIELDS)
    const other = await addFile(l, await pdf(2), { filename: 'Other.pdf' })
    await attach(l, other, { securityId: l.id('OPT-2') })
    const again = (filename: string) => [422, 'invariant_violation', ['ESIGN_EDITOR_SESSION_INVALID'], `The boxes on ${filename} were placed too long ago, or by someone else: place them again`]
    expect(await refusal(await prepare(l, esign, [{ documentId: other, templateId: null, sessionId }]))).toEqual(again('Other.pdf'))
    expect(await refusal(await prepare(l, esign, [{ documentId: notice, templateId: null, sessionId }], { identity: EDITOR }))).toEqual(again('Uploaded notice.pdf'))
    l.clock.time += 2 * 3_600_000 + 1
    expect(await refusal(await prepare(l, esign, [{ documentId: notice, templateId: null, sessionId }]))).toEqual(again('Uploaded notice.pdf'))
  })

  it('opens the editor only on the grant\'s documents, while it waits for signatures, and never on one\'s own holdings', async () => {
    const { l, esign, notice } = await uploaded()
    const open = (documentId: string, securityId: string, on = l) => call(on, esign.env(), 'POST', '/esign/editor-sessions', on.rw, { documentId, securityId })
    const loose = await addFile(l, await pdf(1), { filename: 'Loose.pdf' })
    expect((await refusal(await open(loose, l.id('OPT-2'))))[2]).toEqual(['ESIGN_DOCUMENT_NOT_LINKED'])
    expect((await refusal(await open(notice, l.id('OPT-1'))))[2]).toEqual(['NOT_EXECUTION_PENDING'])

    const own = await pendingGrant('pending_both', { S05: 'admin@example.test' })
    await connect(own, esign)
    const mine = await addFile(own, await pdf(1))
    await attach(own, mine, { securityId: own.id('OPT-2') })
    expect((await refusal(await open(mine, own.id('OPT-2'), own))).slice(0, 2)).toEqual([403, 'self_dealing'])
  })
})

describe('reviewing a packet\'s boxes', () => {
  async function review(l: LedgerHarness, esign: FakeEsign, packetId: string, body: { version: number; sessionId: string }, identity = l.rw) {
    return call(l, esign.env(), 'POST', `/esign/packets/${packetId}/boxes`, identity, body, crypto.randomUUID())
  }

  it('opens Esign\'s editor on the packet\'s template, and keeps the boxes moved there', async () => {
    const { l, esign, notice, summary, template } = await packetSetup()
    const packet = await prepared(l, esign, [{ documentId: summary, templateId: null }, { documentId: notice, templateId: template.id }])
    const packetTemplate = uploads(esign)[0]!.id
    const session = await openEditor(l, esign, { packetId: packet.id })
    expect(esign.sessions.get(session.sessionId)!.request).toEqual({
      allowedParentOrigin: 'https://captable.apps.example.test', sourceTemplateId: packetTemplate,
      metadata: { 'captable.org': l.orgId, 'captable.packet': packet.id }, prefill: api.ESIGN_PREFILLS,
    })
    expect(await l.db.prepare('SELECT purpose, packet_id, page_count FROM esign_editor_sessions WHERE id = ?').bind(session.sessionId).first())
      .toEqual({ purpose: 'packet', packet_id: packet.id, page_count: 3 })

    // The holder's boxes moved to the plan summary's page; the text box removed.
    const moved: FakeField[] = [
      { type: 'Signature', role: 'holder', page: 1, required: true, rect: rect(0.5) },
      { type: 'Date signed', role: 'holder', page: 1, required: true, rect: rect(0.6) },
      { type: 'Signature', role: 'company', page: 3, required: true, rect: rect(0.7) },
      { type: 'Date signed', role: 'company', page: 3, required: true, rect: rect(0.8) },
    ]
    const reviewedTemplate = esign.save(session.sessionId, moved)
    const reviewed = await json<api.EsignPacket>(await review(l, esign, packet.id, { version: 1, sessionId: session.sessionId }), 200)
    expect(reviewed).toEqual({
      ...packet, reviewed: true, version: 2,
      // Each document counts the boxes now on its own pages.
      documents: packet.documents.map((document, index) => {
        const [none, one] = [{ signatures: 0, dates: 0, titles: 0, texts: 0 }, { signatures: 1, dates: 1, titles: 0, texts: 0 }]
        return { ...document, boxed: true, summary: index === 0 ? { holder: one, company: none, prefill: [] } : { holder: none, company: one, prefill: [] } }
      }),
      summary: { holder: { signatures: 1, dates: 1, titles: 0, texts: 0 }, company: { signatures: 1, dates: 1, titles: 0, texts: 0 }, prefill: [] },
    })
    expect(await l.db.prepare('SELECT esign_template_id FROM esign_packets WHERE id = ?').bind(packet.id).first()).toEqual({ esign_template_id: reviewedTemplate })
    expect(await l.db.prepare("SELECT details FROM audit_events WHERE action = 'esign.packet_reviewed'").first<{ details: string }>().then((row) => JSON.parse(row!.details)))
      .toEqual({ securityId: l.id('OPT-2'), boxes: 4 })
    // A session keeps once; a stale version is refused.
    expect((await review(l, esign, packet.id, { version: 2, sessionId: session.sessionId })).status).toBe(422)
    const again = await openEditor(l, esign, { packetId: packet.id })
    esign.save(again.sessionId, moved)
    const stale = await review(l, esign, packet.id, { version: 1, sessionId: again.sessionId })
    expect([stale.status, ((await stale.json()) as { error: { reason?: string } }).error.reason]).toEqual([409, 'stale_version'])
  })

  it('takes a signer whose only box is a date, and refuses one left without any', async () => {
    const { l, esign, notice, template } = await packetSetup()
    const packet = await prepared(l, esign, [{ documentId: notice, templateId: template.id }])
    const none = await openEditor(l, esign, { packetId: packet.id })
    esign.save(none.sessionId, FIELDS.filter((field) => field.role === 'company'))
    expect(await refusal(await review(l, esign, packet.id, { version: 1, sessionId: none.sessionId }))).toEqual([
      422, 'invariant_violation', ['ESIGN_SIGNATURE_BOX_MISSING'], 'This packet goes to the holder, who needs a box to fill in: place one',
    ])
    const dated = await openEditor(l, esign, { packetId: packet.id })
    esign.save(dated.sessionId, FIELDS.filter((field) => field.role === 'company' || field.type === 'Date signed'))
    expect((await review(l, esign, packet.id, { version: 1, sessionId: dated.sessionId })).status).toBe(200)
  })

  it('refuses boxes for someone who doesn\'t sign, a signer without a box, and another editor\'s session', async () => {
    const { l, esign, notice, template } = await packetSetup('pending_holder')
    const packet = await prepared(l, esign, [{ documentId: notice, templateId: template.id }])
    const session = await openEditor(l, esign, { packetId: packet.id })
    esign.save(session.sessionId, FIELDS)
    expect(await refusal(await review(l, esign, packet.id, { version: 1, sessionId: session.sessionId }))).toEqual([
      422, 'invariant_violation', ['ESIGN_BOXES_INVALID'], 'Only the signers of this packet have boxes: remove the others',
    ])
    const second = await openEditor(l, esign, { packetId: packet.id })
    esign.save(second.sessionId, [])
    expect(await refusal(await review(l, esign, packet.id, { version: 1, sessionId: second.sessionId }))).toEqual([
      422, 'invariant_violation', ['ESIGN_SIGNATURE_BOX_MISSING'], 'This packet goes to the holder, who needs a box to fill in: place one',
    ])
    // A session opened on a template, on another packet, or by someone else, doesn't review the packet.
    const onTemplate = await openEditor(l, esign, { templateId: template.id })
    esign.save(onTemplate.sessionId, FIELDS)
    const otherPacket = await prepared(l, esign, [{ documentId: notice, templateId: template.id }])
    const onOther = await openEditor(l, esign, { packetId: otherPacket.id })
    esign.save(onOther.sessionId, FIELDS.filter((field) => field.role !== 'company'))
    const third = await openEditor(l, esign, { packetId: packet.id }, l.sa)
    esign.save(third.sessionId, FIELDS.filter((field) => field.role !== 'company'))
    for (const sessionId of [onTemplate.sessionId, onOther.sessionId, third.sessionId]) {
      expect(await refusal(await review(l, esign, packet.id, { version: 1, sessionId }))).toEqual([
        422, 'invariant_violation', ['ESIGN_EDITOR_SESSION_INVALID'], 'This editor has closed, or was opened by someone else: open it again',
      ])
    }
    // Reviewing stays in a browser.
    expect((await review(l, esign, packet.id, { version: 1, sessionId: third.sessionId }, ADMIN_MCP)).status).toBe(403)
    expect((await call(l, esign.env(), 'POST', '/esign/editor-sessions', ADMIN_MCP, { packetId: packet.id }, crypto.randomUUID())).status).toBe(403)
  })

  it('is closed once the packet is a day old, or the company\'s Esign client changed', async () => {
    const { l, esign, notice, template } = await packetSetup()
    const packet = await prepared(l, esign, [{ documentId: notice, templateId: template.id }])
    const session = await openEditor(l, esign, { packetId: packet.id })
    esign.save(session.sessionId, FIELDS)
    const notOpen = [422, 'invariant_violation', ['ESIGN_PACKET_NOT_OPEN'], 'This packet was sent, or is over a day old, or the company\'s Esign client changed: prepare it again']
    l.clock.time += DAY
    expect(await refusal(await review(l, esign, packet.id, { version: 1, sessionId: session.sessionId }))).toEqual(notOpen)
    expect(await refusal(await call(l, esign.env(), 'POST', '/esign/editor-sessions', l.rw, { packetId: packet.id }, crypto.randomUUID()))).toEqual(notOpen)

    const fresh = await packetSetup()
    const second = await prepared(fresh.l, fresh.esign, [{ documentId: fresh.notice, templateId: fresh.template.id }])
    await json(await call(fresh.l, fresh.esign.env(), 'PUT', '/esign/connection', fresh.l.sa, { version: 1, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, enabled: true, confirmation: 'CONFIRM' }), 200)
    expect(await refusal(await call(fresh.l, fresh.esign.env(), 'POST', '/esign/editor-sessions', fresh.l.rw, { packetId: second.id }, crypto.randomUUID()))).toEqual(notOpen)
  })
})

describe('the packet tables', () => {
  it('keep a packet as prepared, final once sent and never deleted, and give each document its signed copy once', async () => {
    const { l, esign, notice, template } = await packetSetup()
    const packet = await prepared(l, esign, [{ documentId: notice, templateId: template.id }])
    const run = (sql: string, ...values: unknown[]) => l.db.prepare(sql).bind(...values).run()
    await expect(run('UPDATE esign_packets SET version = version + 2 WHERE id = ?', packet.id)).rejects.toThrow(/stale version/)
    await expect(run('UPDATE esign_packets SET sha256 = ?, version = version + 1 WHERE id = ?', 'f'.repeat(64), packet.id)).rejects.toThrow(/a packet keeps its identity/)
    await expect(run('UPDATE esign_packets SET sent_via = ?, version = version + 1 WHERE id = ?', 'browser', packet.id)).rejects.toThrow(/CHECK constraint failed/)
    const envelope = crypto.randomUUID()
    await run(
      `INSERT INTO esign_envelopes (id, org_id, security_id, envelope_id, template_id, document_id, parties, status, tasks, expires_on, requested_by, sent_at, version)
       SELECT ?, org_id, security_id, 'env-1', esign_template_id, ?, 'holder', 'IN_PROGRESS', '[]', '2026-11-20', created_by, ?, 1 FROM esign_packets WHERE id = ?`,
      envelope, notice, l.clock.time, packet.id,
    )
    await run("UPDATE esign_packets SET esign_envelope_id = ?, sent_via = 'browser', version = version + 1 WHERE id = ?", envelope, packet.id)
    await expect(run("UPDATE esign_packets SET fields = '[]', version = version + 1 WHERE id = ?", packet.id)).rejects.toThrow(/a sent packet is final/)
    await expect(run('DELETE FROM esign_packets WHERE id = ?', packet.id)).rejects.toThrow(/packets are never deleted/)

    const signed = await addFile(l, await pdf(2), { filename: 'Notice of grant (signed).pdf' })
    await run('UPDATE esign_packet_documents SET signed_document_id = ? WHERE packet_id = ?', signed, packet.id)
    await expect(run('UPDATE esign_packet_documents SET signed_document_id = ? WHERE packet_id = ?', notice, packet.id)).rejects.toThrow(/only gains its signed copy, once/)
    await expect(run('DELETE FROM esign_packet_documents WHERE packet_id = ?', packet.id)).rejects.toThrow(/packet documents are never deleted/)
  })
})

describe('pre-filled values', () => {
  const security = (overrides: Partial<Record<string, unknown>> = {}) => ({
    identity: { displayId: 'OPT-9', stockPlanId: 'plan-1', subtype: 'OPTION_NSO' },
    issueDate: '2026-03-01', issuedQuantity: engine.dec('12500'), exercisePrice: engine.ratio('0.25'), currency: 'USD',
    vestingStartDate: '2026-02-15', expirationDate: null, ...overrides,
  }) as unknown as engine.SecurityState
  const source = (overrides: Partial<Record<string, unknown>> = {}, holderName = 'Sam Example'): PrefillSource => ({
    state: { plans: new Map([['plan-1', { ref: { name: '2026 Stock Plan' } }]]) } as unknown as engine.LedgerState,
    security: security(overrides), holderName, companyLegalName: 'Example Robotics, Inc.',
  })

  it('reads each value from the grant, exactly, in plain ASCII', () => {
    expect(prefillValues(api.ESIGN_PREFILL_NAMES.filter((name) => name !== 'grant.expirationDate'), source())).toEqual({
      'holder.name': 'Sam Example', 'company.legalName': 'Example Robotics, Inc.', 'grant.id': 'OPT-9', 'grant.date': 'March 1, 2026',
      'grant.quantity': '12,500', 'grant.exercisePrice': '$0.25', 'grant.vestingStartDate': 'February 15, 2026', 'plan.name': '2026 Stock Plan',
      'grant.optionType': 'NSO',
    })
    expect(prefillValues(['grant.exercisePrice'], source({ exercisePrice: engine.ratio('0.0001'), currency: 'CAD' }))).toEqual({ 'grant.exercisePrice': 'CAD 0.0001' })
    expect(longDate('2026-12-31')).toBe('December 31, 2026')
    expect([printable('Sam Example'), printable(' Sam'), printable('Zoë'), printable('x'.repeat(129)), printable('')]).toEqual([true, false, false, false, false])
  })

  it('refuses, naming every box at once, a value the grant hasn\'t, one with no exact decimal form, and one Esign can\'t print', () => {
    expect(() => prefillValues(['grant.expirationDate', 'grant.exercisePrice', 'holder.name'], source({ exercisePrice: engine.Rational.of(1, 3) }, 'Zoë Example'))).toThrow(
      'Cap Table can\'t fill the pre-filled boxes Expiration date, Exercise price per share and Holder name: OPT-9 has no Expiration date; OPT-9\'s Exercise price per share has no exact decimal form, and won\'t be printed rounded; Esign prints pre-filled values only in plain letters without accents, digits and punctuation, at most 128 characters, and can\'t print OPT-9\'s Holder name. Remove those boxes from the template, or send this agreement another way',
    )
  })
})
