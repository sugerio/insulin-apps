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

function prepare(l: LedgerHarness, esign: FakeEsign, documents: { documentId: string; templateId: string | null }[], options: { identity?: typeof l.rw; key?: string; securityId?: string } = {}) {
  return call(l, esign.env(), 'POST', '/esign/packets', options.identity ?? l.rw, { securityId: options.securityId ?? l.id('OPT-2'), documents }, options.key ?? crypto.randomUUID())
}

async function prepared(l: LedgerHarness, esign: FakeEsign, documents: { documentId: string; templateId: string | null }[]) {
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
        { documentId: summary, filename: 'Plan summary.pdf', templateId: null, templateName: null, firstPage: 1, pageCount: 1 },
        { documentId: notice, filename: 'Notice of grant.pdf', templateId: template.id, templateName: 'Notice of grant', firstPage: 2, pageCount: 2 },
      ],
      pageCount: 3, byteSize: expect.any(Number),
      summary: { holder: { signatures: 1, dates: 1, titles: 0, texts: 1 }, company: { signatures: 1, dates: 1, titles: 0, texts: 0 }, prefill: ['holder.name'] },
      reviewed: false, expiresAt: l.clock.time + DAY, version: 1,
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
      securityId: l.id('OPT-2'), documentIds: [summary, notice], templateIds: [null, template.id], pages: 3, boxes: 6, summary: 'OPT-2 prepared for signature',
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

  it('takes only those who still sign, and needs a signature and a date box for each', async () => {
    const holderOnly = await packetSetup('pending_holder')
    const packet = await prepared(holderOnly.l, holderOnly.esign, [{ documentId: holderOnly.notice, templateId: holderOnly.template.id }])
    expect(packet.parties).toEqual(['holder'])
    expect(uploads(holderOnly.esign)[0]!.upload!.fields.map((field) => field.role)).toEqual(['', 'holder', 'holder', 'holder'])
    expect(uploads(holderOnly.esign)[0]!.roles).toEqual(['holder'])

    // A template with the holder's boxes only can't be sent for the company signatory's signature too.
    const { l, esign, notice } = await packetSetup()
    const holderBoxes = FIELDS.filter((field) => field.role !== 'company')
    const partial = await newTemplate(l, esign, notice, holderBoxes, 'Holder only')
    expect(await refusal(await prepare(l, esign, [{ documentId: notice, templateId: partial.id }]))).toEqual([
      422, 'invariant_violation', ['ESIGN_SIGNATURE_BOX_MISSING'], 'The documents need a signature box and a date box for the company signatory: choose a template with them, or place them',
    ])
    expect(await refusal(await prepare(l, esign, [{ documentId: notice, templateId: null }]))).toEqual([
      422, 'invariant_violation', ['ESIGN_SIGNATURE_BOX_MISSING'], 'The documents need a signature box and a date box for the holder and the company signatory: choose a template with them, or place them',
    ])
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
      'Esign refused the boxes on OPT-2\'s documents: boxes may not overlap, run off the page or sit where a signature is drawn; each signer needs a signature box',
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

  it('refuses boxes for someone who doesn\'t sign, a signer without a date box, and another editor\'s session', async () => {
    const { l, esign, notice, template } = await packetSetup('pending_holder')
    const packet = await prepared(l, esign, [{ documentId: notice, templateId: template.id }])
    const session = await openEditor(l, esign, { packetId: packet.id })
    esign.save(session.sessionId, FIELDS)
    expect(await refusal(await review(l, esign, packet.id, { version: 1, sessionId: session.sessionId }))).toEqual([
      422, 'invariant_violation', ['ESIGN_BOXES_INVALID'], 'Only the signers of this packet have boxes: remove the others',
    ])
    const second = await openEditor(l, esign, { packetId: packet.id })
    esign.save(second.sessionId, [{ type: 'Signature', role: 'holder', page: 2, required: true, rect: rect(0.5) }])
    expect(await refusal(await review(l, esign, packet.id, { version: 1, sessionId: second.sessionId }))).toEqual([
      422, 'invariant_violation', ['ESIGN_SIGNATURE_BOX_MISSING'], 'The documents need a signature box and a date box for the holder: choose a template with them, or place them',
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
