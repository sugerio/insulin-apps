import { describe, expect, it } from 'vitest'
import type { api } from '../../src/app/shared/index.ts'
import { verifyManifest } from '../../src/app/server/lib/documents/freeze.ts'
import { getLinks } from '../../src/app/server/lib/documents/model.ts'
import type { DocumentRow } from '../../src/app/server/lib/documents/types.ts'
import { ESIGN_ENVELOPES_PER_TICK, ESIGN_TICK_TIMEOUT_MS, esignTick } from '../../src/app/server/lib/esign/tick.ts'
import { runTick, TICK_BUDGET_MS } from '../../src/app/server/lib/jobs/tick.ts'
import { renderNotification } from '../../src/app/server/lib/notifications/templates.ts'
import { appRequestWithDatabase, consoleHeaders } from '../support/server-harness.ts'
import { ledgerHarness, type LedgerHarness } from '../support/ledger-helpers.ts'
import { holderIdentity } from '../support/read-helpers.ts'
import { ESIGN_ORIGIN, FakeEsign } from '../support/fake-esign.ts'
import { addFile, call, connect, json, newTemplate, pdf, refusal } from '../support/esign-helpers.ts'

// Sending a grant for signature (routes/esign-envelopes.ts): a prepared packet goes to everyone the grant waits for, the
// holder first, each signing inside Cap Table (routes/signing.ts). Cap Table follows the envelope ("Check now", and the
// tick), keeps the signed copy, and marks the grant executed; it can void the envelope too.

const HOLDER = 'avery.holder@example.test'
const SIGNER = 'sam.signatory@example.test'
const SIGNATORY_ID = '00000000-0000-4000-8000-0000000000c1'
const ADMIN_MCP = consoleHeaders({ userId: '10000000-0000-4000-8000-00000000a003', role: 'ADMIN', email: 'admin@example.test', name: 'Admin Example', via: 'mcp' })
const APP_ORIGIN = 'https://captable.apps.example.test'
const HOUR = 3_600_000
const DAY = 24 * HOUR

interface Setup { l: LedgerHarness; esign: FakeEsign; notice: string; packet: api.EsignPacket }

async function attach(l: LedgerHarness, documentId: string) {
  await l.db.prepare(
    `INSERT INTO document_links (id, org_id, document_id, role, security_id, created_at) VALUES (?, ?, ?, 'AGREEMENT', ?, ?)`,
  ).bind(crypto.randomUUID(), l.orgId, documentId, l.id('OPT-2'), l.clock.time).run()
}

async function addSignatory(l: LedgerHarness, email: string | null = SIGNER, id = SIGNATORY_ID, name = 'Sam Signatory') {
  await l.db.prepare(
    `INSERT INTO org_signatories (id, org_id, name, title, capabilities, active, created_at, updated_at, email) VALUES (?, ?, ?, ?, '[]', 1, ?, ?, ?)`,
  ).bind(id, l.orgId, name, 'Chief Executive Officer', l.clock.time, l.clock.time, email).run()
}

async function preparePacket(l: LedgerHarness, esign: FakeEsign, notice: string, templateId: string, identity = l.rw) {
  return json<api.EsignPacket>(await call(l, esign.env(), 'POST', '/esign/packets', identity, { securityId: l.id('OPT-2'), documents: [{ documentId: notice, templateId }] }), 201)
}

/** OPT-2 waiting for both signatures, its notice with a template of both parties' boxes, a signatory, and a packet. */
async function setup(options: { emails?: Record<string, string>; hold?: boolean; status?: 'pending_both' | 'pending_holder' | 'pending_company'; preparer?: 'sa' | 'rw' } = {}): Promise<Setup> {
  const status = options.status ?? 'pending_both'
  const l = await ledgerHarness({
    emails: options.emails ?? { S05: HOLDER },
    settings: { notifications: { hold: options.hold ?? false } },
    extend: (acme) => {
      acme.b.command('pending:OPT-2', (c) => { c.tx('X_EXECUTION_STATUS', '2026-10-01', { security_id: acme.id('OPT-2'), status }) })
    },
  })
  const esign = new FakeEsign()
  await connect(l, esign)
  const notice = await addFile(l, await pdf(2), { filename: 'Notice of grant.pdf' })
  await attach(l, notice)
  await addSignatory(l)
  const template = await newTemplate(l, esign, notice)
  const packet = await preparePacket(l, esign, notice, template.id, options.preparer === 'sa' ? l.sa : l.rw)
  return { l, esign, notice, packet }
}

function send(s: Setup, body: Record<string, unknown> = {}, options: { identity?: Record<string, string>; key?: string } = {}) {
  return call(s.l, s.esign.env(), 'POST', '/esign/envelopes', options.identity ?? s.l.rw,
    { packetId: s.packet.id, holderEmail: HOLDER, companySignatoryId: SIGNATORY_ID, ...body }, options.key ?? crypto.randomUUID())
}

async function sent(s: Setup, body: Record<string, unknown> = {}, options: { identity?: Record<string, string>; key?: string } = {}) {
  return json<api.EsignEnvelope>(await send(s, body, options), 201)
}

function refresh(s: Setup, id: string, identity = s.l.rw) {
  return call(s.l, s.esign.env(), 'POST', `/esign/envelopes/${id}/refresh`, identity)
}

async function refreshed(s: Setup, id: string) {
  return json<api.EsignEnvelope>(await refresh(s, id), 200)
}

function tick(s: Setup) {
  return runTick({ db: s.l.db, env: s.esign.env(), config: s.l.config, now: () => s.l.clock.time, budget: { left: () => true } })
}

async function securitiesRow(s: Setup) {
  const status = await json<api.SecuritiesStatus>(await call(s.l, s.esign.env(), 'GET', '/securities-status', s.l.rw), 200)
  return status.executionPending.find((row) => row.securityId === s.l.id('OPT-2'))!
}

async function attention(s: Setup): Promise<string[]> {
  return (await json<api.DashboardResponse>(await call(s.l, s.esign.env(), 'GET', '/dashboard', s.l.rw), 200)).needsAttention.map((item) => item.kind)
}

async function executionStatus(s: Setup): Promise<string> {
  return (await json<api.SecurityDetail>(await call(s.l, s.esign.env(), 'GET', `/securities/${s.l.id('OPT-2')}`, s.l.rw), 200)).executionStatus
}

describe('sending a packet for signature', () => {
  it('sends to the holder first, under a key of the envelope\'s, with the default sign-by date, and tells the holder', async () => {
    const s = await setup()
    const key = crypto.randomUUID()
    const envelope = await sent(s, {}, { key })
    expect(envelope).toMatchObject({
      securityId: s.l.id('OPT-2'), documentId: s.notice, signing: 'boxes', status: 'IN_PROGRESS', expiresOn: '2026-11-20', sentVia: 'browser',
      documents: [{ documentId: s.notice, filename: 'Notice of grant.pdf', firstPage: 1, pageCount: 2, boxed: true, signedDocumentId: null }],
      signers: [
        { party: 'holder', name: 'Synthetic Holder S05', email: HOLDER, status: 'ACTIVE', linkStatus: 'queued', member: false },
        { party: 'company', name: 'Sam Signatory', email: SIGNER, status: 'PENDING', linkStatus: null, member: false },
      ],
      checkError: null, execution: null, version: 1,
    })

    const request = s.esign.only()
    expect(request.key).toBe(`captable-${envelope.id}`)
    expect(envelope.envelopeId).toBe(request.id)
    expect(request.request).toMatchObject({
      templateId: expect.any(String),
      recipients: [
        { role: 'holder', name: 'Synthetic Holder S05', email: HOLDER, expiresAt: '2026-11-21T07:59:59.000Z', namedBy: 'Admin Example in Cap Table' },
        { role: 'company', name: 'Sam Signatory', email: SIGNER, title: 'Chief Executive Officer', expiresAt: '2026-11-21T07:59:59.000Z' },
      ],
      metadata: { 'captable.org': s.l.orgId, 'captable.security': s.l.id('OPT-2'), 'captable.envelope': envelope.id, 'captable.packet': s.packet.id },
    })
    expect(request.request).not.toHaveProperty('recipients.0.delivery')

    const { results: requests } = await s.l.db.prepare(
      'SELECT signer_role, signer_email, status, method, esign_envelope_id FROM signature_requests WHERE org_id = ? AND esign_envelope_id = ? ORDER BY signer_role DESC',
    ).bind(s.l.orgId, envelope.id).all()
    expect(requests).toEqual([
      { signer_role: 'HOLDER', signer_email: HOLDER, status: 'PENDING', method: 'esign', esign_envelope_id: envelope.id },
      { signer_role: 'COMPANY_SIGNATORY', signer_email: SIGNER, status: 'PENDING', method: 'esign', esign_envelope_id: envelope.id },
    ])
    expect(await s.l.db.prepare('SELECT esign_envelope_id, sent_via FROM esign_packets WHERE id = ?').bind(s.packet.id).first()).toEqual({ esign_envelope_id: envelope.id, sent_via: 'browser' })
    const mail = await s.l.db.prepare("SELECT to_email, status, params, dedupe_key FROM notifications WHERE type = 'esign.signing_link'").all<{ to_email: string; status: string; params: string; dedupe_key: string }>()
    expect(mail.results.map((row) => [row.to_email, JSON.parse(row.params)])).toEqual([[HOLDER, { organization: expect.any(String), agreement: 'OPT-2', signBy: '2026-11-20' }]])
    // The e-mail sends the signer to Cap Table's signing page, to sign signed in; it carries no link of Esign's.
    const rendered = renderNotification('esign.signing_link', mail.results[0]!.params, { link: (path) => `https://captable.example.test${path}`, contact: null })
    expect(rendered.subject).toMatch(/: please sign the agreement for OPT-2$/)
    expect(rendered.text).toContain('electronically, by 2026-11-20.')
    expect(rendered.text).toContain('Review and sign: https://captable.example.test/signing')
    expect(rendered.text).not.toContain('esign.')
    expect(await s.l.db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action = 'esign.envelope_sent' AND target_id = ?").bind(envelope.id).first()).toEqual({ n: 1 })
    expect(await s.l.db.prepare('SELECT COUNT(*) AS n FROM esign_send_attempts').first()).toEqual({ n: 0 })

    // The same request again answers as before, and sends nothing more.
    expect(await json(await send(s, {}, { key }), 201)).toEqual(envelope)
    expect(s.esign.envelopes.size).toBe(1)
  })

  it('holds the signing e-mail while the holder-mail hold is on', async () => {
    const s = await setup({ hold: true })
    const envelope = await sent(s)
    expect(envelope.signers[0]).toMatchObject({ party: 'holder', linkStatus: 'held' })
    expect(await s.l.db.prepare("SELECT status FROM notifications WHERE type = 'esign.signing_link'").first()).toEqual({ status: 'held' })
  })

  it('says who was never seen as a member, and lists who may sign', async () => {
    const s = await setup()
    const signers = await json<api.EsignSigners>(await call(s.l, s.esign.env(), 'GET', `/esign/signers?securityId=${s.l.id('OPT-2')}`, s.l.rw), 200)
    expect(signers).toEqual({
      holder: { name: 'Synthetic Holder S05', emails: [{ email: HOLDER, member: false }] },
      signatories: [{ id: SIGNATORY_ID, name: 'Sam Signatory', title: 'Chief Executive Officer', email: SIGNER, member: false }],
      defaultExpiresOn: '2026-11-20',
      latestExpiresOn: '2027-11-24',
    })
    await s.l.db.prepare('INSERT INTO portal_visits (org_id, user_id, email, first_visit_at) VALUES (?, ?, ?, ?)').bind(s.l.orgId, 'holder-user', HOLDER, s.l.clock.time).run()
    const seen = await json<api.EsignSigners>(await call(s.l, s.esign.env(), 'GET', `/esign/signers?securityId=${s.l.id('OPT-2')}`, s.l.rw), 200)
    expect(seen.holder.emails).toEqual([{ email: HOLDER, member: true }])
    expect((await sent(s)).signers.map((signer) => signer.member)).toEqual([true, false])
    // A reader doesn't see whom the sender may choose.
    expect((await call(s.l, s.esign.env(), 'GET', `/esign/signers?securityId=${s.l.id('OPT-2')}`, s.l.ro)).status).toBe(403)
  })

  it('sends Esign the first attempt\'s request again when the answer was lost, and records Esign\'s envelope', async () => {
    const s = await setup()
    const key = crypto.randomUUID()
    s.esign.answerLost = true
    expect(await refusal(await send(s, {}, { key }))).toEqual([503, 'unavailable', [], 'Esign can\'t be reached right now; try again in a few minutes'])
    expect(await s.l.db.prepare('SELECT COUNT(*) AS n FROM esign_send_attempts').first()).toEqual({ n: 1 })
    const first = s.esign.only()

    // Meanwhile the signatory's name changes: the retry still sends the same bytes, so Esign answers its envelope.
    await s.l.db.prepare('UPDATE org_signatories SET name = ?, version = version + 1 WHERE id = ?').bind('Samantha Signatory', SIGNATORY_ID).run()
    s.esign.answerLost = false
    const envelope = await sent(s, {}, { key })
    expect(s.esign.envelopes.size).toBe(1)
    expect(envelope.envelopeId).toBe(first.id)
    expect(envelope.signers[1]!.name).toBe('Sam Signatory')
    expect(await s.l.db.prepare('SELECT COUNT(*) AS n FROM esign_send_attempts').first()).toEqual({ n: 0 })
  })

  it('asks afresh after Esign refused the request itself, naming the boxes by their labels', async () => {
    const s = await setup()
    const key = crypto.randomUUID()
    s.esign.sendRefusal = { status: 422, error: 'prefill_too_long', fields: ['holder.name'] }
    expect(await refusal(await send(s, {}, { key }))).toEqual([
      422, 'invariant_violation', ['ESIGN_PREFILL_REFUSED'],
      'Esign can\'t fit the value of Holder name in its box: widen the box in the template\'s editor, then prepare the packet again',
    ])
    expect(await s.l.db.prepare('SELECT COUNT(*) AS n FROM esign_send_attempts').first()).toEqual({ n: 0 })
    s.esign.sendRefusal = { status: 422, error: 'invalid_recipient' }
    expect((await refusal(await send(s)))[2]).toEqual(['ESIGN_RECIPIENT_REFUSED'])
  })

  it('withdraws in Esign an envelope it couldn\'t record', async () => {
    const s = await setup()
    // The connection is saved again while Esign makes the envelope: Cap Table never records it, and voids it.
    s.esign.onSend = async () => { await s.l.db.prepare('UPDATE esign_connections SET config_version = config_version + 1 WHERE org_id = ?').bind(s.l.orgId).run() }
    const response = await send(s)
    expect(response.status).toBe(409)
    expect(((await response.json()) as { error: { reason: string } }).error.reason).toBe('state_changed')
    const envelope = s.esign.only()
    expect([envelope.status, envelope.voidReason]).toEqual(['VOIDED', 'The Esign client changed while this was sent; it will be sent again'])
    expect(await s.l.db.prepare('SELECT COUNT(*) AS n FROM esign_envelopes').first()).toEqual({ n: 0 })
    expect(await s.l.db.prepare('SELECT COUNT(*) AS n FROM signature_requests WHERE esign_envelope_id IS NOT NULL').first()).toEqual({ n: 0 })
    const audit = await s.l.db.prepare("SELECT details FROM audit_events WHERE action = 'esign.envelope_withdrawn'").first<{ details: string }>()
    expect(JSON.parse(audit!.details)).toMatchObject({ envelopeId: envelope.id, reason: 'connection_changed' })
  })

  it('refuses what internal refused', async () => {
    const s = await setup({ emails: { S05: HOLDER } })
    expect(await refusal(await send(s, { holderEmail: 'someone.else@example.test' }))).toEqual([
      422, 'invariant_violation', ['ESIGN_HOLDER_EMAIL_UNKNOWN'], 'Choose one of Synthetic Holder S05\'s e-mail addresses',
    ])
    expect((await refusal(await send(s, { companySignatoryId: undefined })))[2]).toEqual(['ESIGN_SIGNATORY_REQUIRED'])
    await addSignatory(s.l, HOLDER, '00000000-0000-4000-8000-0000000000c2', 'Avery Holder')
    expect((await refusal(await send(s, { companySignatoryId: '00000000-0000-4000-8000-0000000000c2' })))[2]).toEqual(['ESIGN_SIGNATORY_IS_HOLDER'])
    expect((await refusal(await send(s, { expiresOn: '2026-10-21' })))[2]).toEqual(['ESIGN_EXPIRY_INVALID'])
    expect((await refusal(await send(s, { expiresOn: '2027-11-25' })))[2]).toEqual(['ESIGN_EXPIRY_INVALID'])
    s.esign.signingEnabled = false
    expect((await refusal(await send(s)))[2]).toEqual(['ESIGN_SIGNING_DISABLED'])
    s.esign.signingEnabled = true
    // A packet older than a day, or one whose connection was saved again since, is prepared again.
    await s.l.db.prepare('UPDATE esign_connections SET config_version = config_version + 1 WHERE org_id = ?').bind(s.l.orgId).run()
    expect((await refusal(await send(s)))[2]).toEqual(['ESIGN_PACKET_STALE'])
    await s.l.db.prepare('UPDATE esign_connections SET config_version = config_version - 1 WHERE org_id = ?').bind(s.l.orgId).run()
    const envelope = await sent(s)
    // Sent once: the packet isn't open any more, and no other packet is prepared while the envelope is out.
    expect((await refusal(await send(s)))[2]).toEqual(['ESIGN_PACKET_NOT_OPEN'])
    const again = await call(s.l, s.esign.env(), 'POST', '/esign/packets', s.l.rw, { securityId: s.l.id('OPT-2'), documents: [{ documentId: s.notice, templateId: null }] })
    expect(await refusal(again)).toEqual([422, 'invariant_violation', ['ESIGN_ENVELOPE_OPEN'], 'OPT-2 already has an agreement out for signature: void it first, or wait for it'])
    expect(envelope.status).toBe('IN_PROGRESS')
  })

  it('sends one agreement for a security at a time, whichever packet comes first', async () => {
    const s = await setup()
    const template = (await s.l.db.prepare('SELECT id FROM esign_templates LIMIT 1').first<{ id: string }>())!.id
    const second = await preparePacket(s.l, s.esign, s.notice, template)
    await sent(s)
    expect(await refusal(await send({ ...s, packet: second }))).toEqual([
      422, 'invariant_violation', ['ESIGN_ENVELOPE_OPEN'], 'OPT-2 already has an agreement out for signature: void it first, or wait for it',
    ])
    expect(s.esign.envelopes.size).toBe(1)
  })

  it('asks which address when the holder has several', async () => {
    const s = await setup({ emails: { S05: HOLDER } })
    await s.l.db.prepare(`INSERT INTO stakeholder_emails (id, org_id, stakeholder_id, email, kind, created_at) VALUES (?, ?, ?, ?, 'self', ?)`)
      .bind(crypto.randomUUID(), s.l.orgId, s.l.id('S05'), 'avery.personal@example.test', s.l.clock.time).run()
    expect((await refusal(await send(s, { holderEmail: undefined })))[2]).toEqual(['ESIGN_HOLDER_EMAIL_UNKNOWN'])
    expect((await sent(s, { holderEmail: 'Avery.Personal@Example.Test' })).signers[0]!.email).toBe('avery.personal@example.test')
  })

  it('never sends an agreement on the sender\'s own holdings', async () => {
    const s = await setup({ emails: { S05: 'admin@example.test' }, preparer: 'sa' })
    const response = await send(s, { holderEmail: 'admin@example.test' })
    expect([response.status, ((await response.json()) as { error: { code: string } }).error.code]).toEqual([403, 'self_dealing'])
    expect(s.esign.envelopes.size).toBe(0)
  })
})

describe('following an envelope', () => {
  it('tells each signer when their turn comes, keeps the signed copy, and marks the grant executed', async () => {
    const s = await setup()
    const envelope = await sent(s)
    const holderSigned = s.l.clock.time + HOUR
    s.esign.sign(envelope.envelopeId, 'holder', holderSigned)
    const halfway = await refreshed(s, envelope.id)
    expect(halfway.signers.map((signer) => [signer.party, signer.status, signer.signedAt, signer.linkStatus])).toEqual([
      ['holder', 'SIGNED', holderSigned, 'queued'], ['company', 'ACTIVE', null, 'queued'],
    ])
    expect((await s.l.db.prepare("SELECT to_email FROM notifications WHERE type = 'esign.signing_link' ORDER BY to_email").all()).results).toEqual([{ to_email: HOLDER }, { to_email: SIGNER }])

    const companySigned = s.l.clock.time + 2 * HOUR
    await s.esign.complete(envelope.envelopeId, companySigned)
    const done = await refreshed(s, envelope.id)
    expect(done).toMatchObject({ status: 'COMPLETED', signed: null, execution: { status: 'executed', refusal: null } })
    expect(done.signedDocumentId).not.toBeNull()
    expect(done.documents[0]!.signedDocumentId).not.toBeNull()
    expect(await executionStatus(s)).toBe('executed')

    const { results: documents } = await s.l.db.prepare(
      `SELECT d.id, d.filename, d.source, d.kind, d.holder_visible, l.role FROM documents d JOIN document_links l ON l.document_id = d.id
       WHERE d.org_id = ? AND d.id IN (?, ?) ORDER BY d.filename, l.role DESC`,
    ).bind(s.l.orgId, done.signedDocumentId, done.documents[0]!.signedDocumentId).all()
    expect(documents).toEqual([
      { id: done.documents[0]!.signedDocumentId, filename: 'Notice of grant (signed).pdf', source: 'generated', kind: 'GRANT_AGREEMENT', holder_visible: 1, role: 'EVIDENCE' },
      { id: done.signedDocumentId, filename: 'OPT-2 agreement signed in Esign.pdf', source: 'generated', kind: 'GRANT_AGREEMENT', holder_visible: 1, role: 'EVIDENCE' },
      // Mark executed recorded the signed copy as the grant's agreement.
      { id: done.signedDocumentId, filename: 'OPT-2 agreement signed in Esign.pdf', source: 'generated', kind: 'GRANT_AGREEMENT', holder_visible: 1, role: 'AGREEMENT' },
    ])
    // Each signed copy is frozen with its envelope link captured; the agreement link comes after the freeze.
    for (const id of [done.signedDocumentId!, done.documents[0]!.signedDocumentId!]) {
      const row = await s.l.db.prepare('SELECT * FROM documents WHERE id = ?').bind(id).first<DocumentRow>()
      expect(row!.frozen_at, id).not.toBeNull()
      const links = await getLinks(s.l.db, s.l.orgId, id)
      expect(links.map((item) => [item.role, item.created_at <= row!.frozen_at!]).sort()).toEqual(
        id === done.signedDocumentId ? [['AGREEMENT', false], ['EVIDENCE', true]] : [['EVIDENCE', true]],
      )
      expect(await verifyManifest(row!, links)).toBe(true)
    }
    const { results: requests } = await s.l.db.prepare('SELECT signer_role, status, signed_at FROM signature_requests WHERE esign_envelope_id = ? ORDER BY signer_role DESC').bind(envelope.id).all()
    expect(requests).toEqual([
      { signer_role: 'HOLDER', status: 'SIGNED', signed_at: holderSigned },
      { signer_role: 'COMPANY_SIGNATORY', status: 'SIGNED', signed_at: companySigned },
    ])
    // Mark executed, by the system, with each signer's date and the signed copy.
    const transaction = await s.l.db.prepare(
      "SELECT payload, source FROM transactions WHERE org_id = ? AND type = 'X_EXECUTION_STATUS' ORDER BY seq DESC LIMIT 1",
    ).bind(s.l.orgId).first<{ payload: string; source: string }>()
    expect(JSON.parse(transaction!.payload)).toMatchObject({
      status: 'executed', signature_dates: { holder: '2026-10-21', company: '2026-10-21' }, document: { id: done.signedDocumentId },
    })
    // Checking again changes nothing.
    expect((await refreshed(s, envelope.id)).version).toBe(done.version)
    // Executed: nothing waits on the dashboard or in Securities Status.
    expect(await securitiesRow(s)).toBeUndefined()
    expect(await attention(s)).not.toContain('ESIGN_SIGNED')
  })

  it('leaves an envelope an AI app sent for a person to mark executed', async () => {
    const s = await setup()
    const envelope = await sent(s, {}, { identity: ADMIN_MCP })
    expect(envelope.sentVia).toBe('ai_app')
    // Out for signature: Securities Status shows the envelope, not its requests as more signers waiting.
    const pending = await securitiesRow(s)
    expect(pending.esign).toEqual({ id: envelope.id, status: 'IN_PROGRESS', sentAt: envelope.sentAt, expiresOn: envelope.expiresOn })
    expect(pending.pendingSigners).toEqual([{ role: 'company', name: null, lastReminderAt: null }, { role: 'holder', name: null, lastReminderAt: null }])
    expect(await attention(s)).not.toContain('ESIGN_SIGNED')
    await s.esign.complete(envelope.envelopeId, s.l.clock.time + HOUR)
    const done = await refreshed(s, envelope.id)
    expect(done.execution).toMatchObject({ status: 'refused', refusal: { code: 'ESIGN_SENT_BY_AI_APP' } })
    expect(done.signed).toBe('both')
    expect(await executionStatus(s)).toBe('pending_both')
    // Signed, and waiting for a person: the dashboard says so.
    expect((await securitiesRow(s)).esign?.status).toBe('COMPLETED')
    expect(await attention(s)).toContain('ESIGN_SIGNED')
  })

  it('refuses a signed copy without Esign\'s managed seal', async () => {
    const s = await setup()
    const envelope = await sent(s)
    await s.esign.complete(envelope.envelopeId, s.l.clock.time + HOUR, { mode: 'LOCAL_TEST' })
    const checked = await refreshed(s, envelope.id)
    expect([checked.status, checked.checkError, checked.signedDocumentId]).toEqual(['IN_PROGRESS', 'certificate_not_sealed', null])
  })

  it('cancels the signature requests of an envelope declined or expired in Esign', async () => {
    const s = await setup()
    const envelope = await sent(s)
    s.esign.finish(envelope.envelopeId, 'DECLINED', 'The number of shares is wrong')
    const declined = await refreshed(s, envelope.id)
    expect([declined.status, declined.resolutionNote]).toEqual(['DECLINED', 'Declined in Esign: The number of shares is wrong'])
    expect((await s.l.db.prepare('SELECT DISTINCT status FROM signature_requests WHERE esign_envelope_id = ?').bind(envelope.id).all()).results).toEqual([{ status: 'CANCELLED' }])
    // A finished envelope frees the security for another packet.
    const template = (await s.l.db.prepare('SELECT id FROM esign_templates LIMIT 1').first<{ id: string }>())!.id
    await preparePacket(s.l, s.esign, s.notice, template)
  })

  it('records a check that couldn\'t reach Esign, and answers 503', async () => {
    const s = await setup()
    const envelope = await sent(s)
    s.esign.readRefusals.set(envelope.envelopeId, { status: 503, error: 'unavailable' })
    expect((await refresh(s, envelope.id)).status).toBe(503)
    expect(await s.l.db.prepare('SELECT check_error FROM esign_envelopes WHERE id = ?').bind(envelope.id).first()).toEqual({ check_error: 'unavailable (503)' })
  })

  it('never checks an envelope on the administrator\'s own holdings', async () => {
    const s = await setup({ emails: { S05: 'admin@example.test' }, preparer: 'sa' })
    const envelope = await sent(s, { holderEmail: 'admin@example.test' }, { identity: s.l.sa })
    expect((await refresh(s, envelope.id)).status).toBe(403)
    expect((await call(s.l, s.esign.env(), 'POST', `/esign/envelopes/${envelope.id}/void`, s.l.rw, { version: 1, reason: 'Mine' })).status).toBe(403)
  })
})

describe('voiding an envelope', () => {
  it('voids it in Esign and cancels its signature requests', async () => {
    const s = await setup()
    const envelope = await sent(s)
    const stale = await call(s.l, s.esign.env(), 'POST', `/esign/envelopes/${envelope.id}/void`, s.l.rw, { version: 2, reason: 'Wrong plan summary' })
    expect(stale.status).toBe(409)
    const voided = await json<api.EsignEnvelope>(await call(s.l, s.esign.env(), 'POST', `/esign/envelopes/${envelope.id}/void`, s.l.rw, { version: 1, reason: 'Wrong plan summary' }), 200)
    expect([voided.status, voided.resolutionNote, voided.version]).toEqual(['VOIDED', 'Voided in Cap Table: Wrong plan summary', 2])
    expect([s.esign.only().status, s.esign.only().voidReason]).toEqual(['VOIDED', 'Wrong plan summary'])
    expect((await s.l.db.prepare('SELECT DISTINCT status FROM signature_requests WHERE esign_envelope_id = ?').bind(envelope.id).all()).results).toEqual([{ status: 'CANCELLED' }])
    expect((await refusal(await call(s.l, s.esign.env(), 'POST', `/esign/envelopes/${envelope.id}/void`, s.l.rw, { version: 2, reason: 'Again' })))[2]).toEqual(['ESIGN_ENVELOPE_NOT_OPEN'])
  })

  it('records what Esign finished instead of voiding it', async () => {
    const s = await setup()
    const envelope = await sent(s)
    await s.esign.complete(envelope.envelopeId, s.l.clock.time + HOUR)
    expect((await refusal(await call(s.l, s.esign.env(), 'POST', `/esign/envelopes/${envelope.id}/void`, s.l.rw, { version: 1, reason: 'Too late' })))[2]).toEqual(['ESIGN_ENVELOPE_NOT_OPEN'])
    expect(await s.l.db.prepare('SELECT status FROM esign_envelopes WHERE id = ?').bind(envelope.id).first()).toEqual({ status: 'COMPLETED' })
  })
})

describe('the tick', () => {
  it('checks open envelopes and marks signed grants executed, but not while the company is frozen', async () => {
    const s = await setup()
    const envelope = await sent(s)
    await s.esign.complete(envelope.envelopeId, s.l.clock.time + HOUR)
    await s.l.db.prepare("UPDATE orgs SET settings = json_set(settings, '$.incident.readOnly', json('true')), version = version + 1 WHERE id = ?").bind(s.l.orgId).run()
    expect((await tick(s)).jobs.esign).toEqual({ status: 'ok' })
    expect(await s.l.db.prepare('SELECT status FROM esign_envelopes WHERE id = ?').bind(envelope.id).first()).toEqual({ status: 'IN_PROGRESS' })
    await s.l.db.prepare("UPDATE orgs SET settings = json_set(settings, '$.incident.readOnly', json('false')), version = version + 1 WHERE id = ?").bind(s.l.orgId).run()
    await tick(s)
    expect(await s.l.db.prepare('SELECT status FROM esign_envelopes WHERE id = ?').bind(envelope.id).first()).toEqual({ status: 'COMPLETED' })
    expect(await executionStatus(s)).toBe('executed')
  })

  it("checks other companies' envelopes while one company's saved secret doesn't open", async () => {
    const s = await setup()
    const envelope = await sent(s)
    await s.esign.complete(envelope.envelopeId, s.l.clock.time + HOUR)
    // Another company of the database, its connection copied from this one's, so its secret (sealed for this company)
    // doesn't open there; it has more open envelopes than a tick checks, each first in the tick's order.
    const owner = consoleHeaders({ userId: 'console-user-2', organizationId: 'console-org-2', email: 'second.owner@example.test', name: 'Second Owner' })
    const created = await appRequestWithDatabase(s.l.db, '/api/orgs', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgKey: 'second-example', legalName: 'Second Example, Inc.', displayName: 'Second Example', timezone: 'UTC' }),
    }, owner)
    expect(created.status, await created.clone().text()).toBe(201)
    const other = (await created.json() as { id: string }).id
    const copy = async (table: string, where: string, values: unknown[], change: Record<string, unknown>) => {
      const row = { ...(await s.l.db.prepare(`SELECT * FROM ${table} WHERE ${where}`).bind(...values).first<Record<string, unknown>>())!, ...change }
      const names = Object.keys(row)
      await s.l.db.prepare(`INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).bind(...Object.values(row)).run()
    }
    await copy('esign_connections', 'org_id = ?', [s.l.orgId], { org_id: other })
    // The copies name grants and documents the other company lacks: nothing reads them, since its secret never opens.
    await s.l.db.exec('PRAGMA foreign_keys = OFF')
    for (let n = 0; n <= ESIGN_ENVELOPES_PER_TICK; n += 1) {
      await copy('esign_envelopes', 'id = ?', [envelope.id], {
        id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, org_id: other, security_id: crypto.randomUUID(), envelope_id: `other-envelope-${n}`, checked_at: null,
      })
    }
    await s.l.db.exec('PRAGMA foreign_keys = ON')
    await tick(s)
    expect(await s.l.db.prepare('SELECT status FROM esign_envelopes WHERE id = ?').bind(envelope.id).first()).toEqual({ status: 'COMPLETED' })
    expect(await executionStatus(s)).toBe('executed')
  })

  it("checks each envelope once a tick while it passes over a company whose secret doesn't open", async () => {
    const s = await setup()
    const envelope = await sent(s)
    await s.l.db.prepare('UPDATE esign_envelopes SET checked_at = NULL, version = version + 1 WHERE id = ?').bind(envelope.id).run()
    const owner = consoleHeaders({ userId: 'console-user-2', organizationId: 'console-org-2', email: 'second.owner@example.test', name: 'Second Owner' })
    const created = await appRequestWithDatabase(s.l.db, '/api/orgs', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgKey: 'second-example', legalName: 'Second Example, Inc.', displayName: 'Second Example', timezone: 'UTC' }),
    }, owner)
    const other = (await created.json() as { id: string }).id
    const copy = async (table: string, where: string, values: unknown[], change: Record<string, unknown>) => {
      const row = { ...(await s.l.db.prepare(`SELECT * FROM ${table} WHERE ${where}`).bind(...values).first<Record<string, unknown>>())!, ...change }
      const names = Object.keys(row)
      await s.l.db.prepare(`INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).bind(...Object.values(row)).run()
    }
    // The other company's envelopes come after this one in the tick's order, in the same first slice.
    await copy('esign_connections', 'org_id = ?', [s.l.orgId], { org_id: other })
    await s.l.db.exec('PRAGMA foreign_keys = OFF')
    for (let n = 0; n < 2; n += 1) {
      await copy('esign_envelopes', 'id = ?', [envelope.id], { id: crypto.randomUUID(), org_id: other, security_id: crypto.randomUUID(), envelope_id: `other-envelope-${n}`, checked_at: 1 })
    }
    await s.l.db.exec('PRAGMA foreign_keys = ON')
    const before = s.esign.calls.length
    await tick(s)
    expect(s.esign.calls.slice(before).filter((call) => call.method === 'GET' && call.path.includes(envelope.envelopeId))).toHaveLength(1)
  })

  it("stops checking envelopes for the tick at the first call Esign doesn't answer in time", async () => {
    const s = await setup()
    const envelope = await sent(s)
    await s.l.db.exec('PRAGMA foreign_keys = OFF')
    const row = (await s.l.db.prepare('SELECT * FROM esign_envelopes WHERE id = ?').bind(envelope.id).first<Record<string, unknown>>())!
    const second = { ...row, id: crypto.randomUUID(), security_id: crypto.randomUUID(), envelope_id: 'second-envelope' }
    await s.l.db.prepare(`INSERT INTO esign_envelopes (${Object.keys(second).join(', ')}) VALUES (${Object.keys(second).map(() => '?').join(', ')})`).bind(...Object.values(second)).run()
    await s.l.db.exec('PRAGMA foreign_keys = ON')
    // Esign takes the request and never answers: each call waits for its timeout.
    let calls = 0
    const hanging = (_input: string, init: RequestInit = {}) => {
      calls += 1
      return new Promise<Response>((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(init.signal!.reason)))
    }
    // The test clock stands still; performance.now() doesn't.
    const started = performance.now()
    const outcome = await esignTick({ db: s.l.db, env: { ...s.esign.env(), ESIGN_FETCH: hanging }, config: s.l.config, now: () => s.l.clock.time, left: () => true, timeoutMs: 50 })
    expect(calls).toBe(1)
    expect(outcome).toMatchObject({ ran: 1, failed: true, cutOff: false })
    expect(performance.now() - started).toBeLessThan(5_000)
    // The tick's own timeout leaves most of its budget to the jobs after this one.
    expect(ESIGN_TICK_TIMEOUT_MS).toBeLessThanOrEqual(TICK_BUDGET_MS / 2)
  })

  it('executes a signed envelope that waited for a freeze to end', async () => {
    const s = await setup()
    const envelope = await sent(s)
    await s.esign.complete(envelope.envelopeId, s.l.clock.time + HOUR)
    await tick(s)
    expect(await executionStatus(s)).toBe('executed')
    expect(await s.l.db.prepare('SELECT status FROM esign_executions WHERE esign_envelope_id = ?').bind(envelope.id).first()).toEqual({ status: 'executed' })
  })

  it('drops send attempts never recorded after two days', async () => {
    const s = await setup()
    s.esign.answerLost = true
    await send(s)
    expect(await s.l.db.prepare('SELECT COUNT(*) AS n FROM esign_send_attempts').first()).toEqual({ n: 1 })
    await tick(s)
    expect(await s.l.db.prepare('SELECT COUNT(*) AS n FROM esign_send_attempts').first()).toEqual({ n: 1 })
    s.l.clock.time += 2 * DAY + 1
    await tick(s)
    expect(await s.l.db.prepare('SELECT COUNT(*) AS n FROM esign_send_attempts').first()).toEqual({ n: 0 })
  })
})

describe('signing inside Cap Table', () => {
  const holder = holderIdentity(HOLDER)
  const signer = consoleHeaders({ userId: 'signer-user', role: 'VIEWER', email: SIGNER, name: 'Sam Signatory' })

  /** The signing routes are outside the company's path. */
  const atRoot = (s: Setup) => ({ ...s.l, path: (suffix: string) => suffix })

  it('lists each signer\'s agreements by the address they sign in with, and opens Esign\'s page on their turn', async () => {
    const s = await setup()
    const envelope = await sent(s)
    const list = async (identity: Record<string, string>) => json<api.SigningTaskList>(await call(atRoot(s), s.esign.env(), 'GET', '/api/signing', identity), 200)
    const holderRequest = envelope.signers[0]!.signatureRequestId
    expect(await list(holder)).toEqual({
      items: [{
        signatureRequestId: holderRequest, organization: expect.any(String), agreement: 'OPT-2', documentName: 'Notice of grant.pdf',
        party: 'holder', turn: 'yours', signBy: '2026-11-20', sentAt: envelope.sentAt,
      }],
    })
    expect((await list(signer)).items.map((item) => [item.party, item.turn])).toEqual([['company', 'waiting']])
    expect(await list(consoleHeaders({ userId: 'someone', role: 'VIEWER', email: 'someone@example.test', name: 'Someone' }))).toEqual({ items: [] })

    const open = (id: string, identity: Record<string, string>) => call(atRoot(s), s.esign.env(), 'POST', `/api/signing/${id}/view`, identity)
    const view = await json<api.SigningView>(await open(holderRequest, holder), 200)
    expect(view.origin).toBe(ESIGN_ORIGIN)
    expect(view.url).toMatch(new RegExp(`^${ESIGN_ORIGIN}/sign\\?host=${encodeURIComponent(APP_ORIGIN).replace(/\./g, '\\.')}#code=`))
    expect(s.esign.views.at(-1)!.body).toEqual({ signedInEmail: HOLDER, allowedParentOrigin: APP_ORIGIN })
    expect(await s.l.db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action = 'esign.signing_opened'").first()).toEqual({ n: 1 })

    // Not yet the signatory's turn; never through an AI app; never someone else's request.
    expect((await refusal(await open(envelope.signers[1]!.signatureRequestId, signer)))[2]).toEqual(['ESIGN_NOT_YOUR_TURN'])
    expect((await open(holderRequest, holderIdentity(HOLDER, { via: 'mcp' }))).status).toBe(403)
    expect((await open(holderRequest, signer)).status).toBe(404)

    // The holder's address removed from their record: they are no longer its signer.
    await s.l.db.prepare('UPDATE stakeholder_emails SET removed_at = ?, removed_by = ? WHERE org_id = ? AND email = ?')
      .bind(s.l.clock.time, '10000000-0000-4000-8000-00000000a002', s.l.orgId, HOLDER).run()
    expect(await list(holder)).toEqual({ items: [] })
    expect((await refusal(await open(holderRequest, holder)))[2]).toEqual(['ESIGN_SIGNING_ENDED'])
  })

  it('lets a holder whose portal access is closed sign', async () => {
    const s = await setup()
    const envelope = await sent(s)
    await s.l.db.prepare("UPDATE stakeholders SET portal_access = 'closed', version = version + 1 WHERE id = ?").bind(s.l.id('S05')).run()
    const opened = await call(atRoot(s), s.esign.env(), 'POST', `/api/signing/${envelope.signers[0]!.signatureRequestId}/view`, holder)
    expect(opened.status, await opened.clone().text()).toBe(200)
  })
})
