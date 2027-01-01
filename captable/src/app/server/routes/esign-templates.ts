import { api } from '#shared'
import { Hono, type Context } from 'hono'
import { sha256Hex } from '../lib/crypto.ts'
import { DocumentStore } from '../lib/documents/store.ts'
import { resolvedDocumentHolders, STAFF_HIDDEN_DOCUMENT_SQL } from '../lib/documents/visibility.ts'
import { bytesToHex } from '../lib/encoding.ts'
import {
  assertCounts, assertSignable, BoxesRefused, boxesFromEsign, esignFields, hasSignaturePage, onSignaturePage, packetBoxes, parseBoxes, signaturePageBoxes, signingParties, templateFields, type Party,
} from '../lib/esign/boxes.ts'
import { EsignError, type EsignClient } from '../lib/esign/client.ts'
import { connectionRow, esignAddresses } from '../lib/esign/connection.ts'
import { openEnvelopeOf, uuidFromSeed } from '../lib/esign/envelopes.ts'
import { addSignaturePage, mergePdfs, pdfPageCount, PdfRefused } from '../lib/esign/pdf.ts'
import { packetPrefill, prefillSource, PrefillRefused } from '../lib/esign/prefill.ts'
import {
  EDITOR_SESSION_TTL_MS, editorSessionRow, PACKET_TTL_MS, packetDocuments, packetJson, packetRow, templateList, templateRow, templatesJson,
  type EditorSessionRow, type PacketDocumentRow, type PacketRow, type TemplateRow,
} from '../lib/esign/templates.ts'
import { ApiError, notFound, readJson } from '../lib/http.ts'
import { commitIdempotent, prepareIdempotency, recoverIdempotency } from '../lib/idempotency.ts'
import type { AppDeps, AppEnv } from '../types.ts'
import { audit, esignConnectionFor, esignFailure, grantOf, MISSING_PARTIES, refuseOwnDocument, refuseSelfDealing, seedOf, violation } from './esign-common.ts'
import { viewerOf } from './reads.ts'

// Signing templates (docs/architecture.md, E-signature): someone who records changes places each signer's signature
// and date boxes on a PDF in Esign's editor, which Cap Table's page frames, and keeps them as a template to use again on
// PDFs of the same form. Esign binds each editing session to Cap Table's address; the session's row binds it to the
// company, the person who opened it and the connection as it was. The boxes are read from Esign, never from the page.
// Opening the editor and keeping what it saved stay in a browser (shared/api/browser-only.ts).
// Sending a grant for signature starts with a packet: the PDFs attached to the grant or its plan, merged in order, each
// template's boxes moved to its pages, the grant's values for the pre-filled boxes checked, uploaded to Esign as one
// template. A document may instead carry boxes placed on it for that send alone, which no template keeps. The packet's
// boxes may be reviewed in the editor until it is sent, within a day.

/** Esign's refusal of a PDF or of boxes, as the person can act on it. */
function esignRefusal(error: unknown, subject: string): never {
  if (error instanceof EsignError && error.status === 422) {
    if (error.code === 'invalid_file' || error.code === 'invalid_pdf') {
      violation('ESIGN_DOCUMENT_NOT_PDF', `Esign can't place boxes on ${subject}: it must be an unencrypted PDF of at most ${api.ESIGN_MAX_PAGES} pages without forms it can't flatten`)
    }
    if (error.code === 'invalid_pdf_or_fields' || error.code === 'invalid_signing_fields' || error.code === 'positioned_fields_not_supported') {
      violation('ESIGN_BOXES_INVALID', `Esign refused the boxes on ${subject}: boxes may not overlap, run off the page or sit where a signature is drawn; an Esign not yet updated also needs a signature box for each signer`)
    }
    if (error.code === 'invalid_origin') violation('ESIGN_EDITOR_REFUSED', 'Esign won\'t open its editor for this Cap Table\'s address')
  }
  throw esignFailure(error)
}

interface DocumentFile { id: string; filename: string; sha256: string; bytes: Uint8Array }

/**
 * A PDF of the company, not archived, small enough for Esign, with its bytes. For a packet, only one attached (and not
 * detached) to the grant or to its plan, or (`orTemplates`, boxes a person placed on it for this send) one a template in
 * use was made on, archived or not. Never one only app admins open: a template, a packet's review and the signed copies
 * show its pages to all the company's staff. Others don't learn it exists.
 * `sessionId` is the session its boxes were placed in: refused, a document the person placed them on is named.
 */
async function pdfOf(c: Context<AppEnv>, orgId: string, documentId: string, attachedTo?: { securityId: string; stockPlanId: string | null }, orTemplates = false, sessionId?: string): Promise<DocumentFile> {
  const db = c.env.DB
  const row = await db.prepare(
    `SELECT id, filename, content_type, byte_size, sha256, ${STAFF_HIDDEN_DOCUMENT_SQL} AS hidden FROM documents d WHERE org_id = ?1 AND id = ?2
     AND (archived_at IS NULL AND (?3 IS NULL OR EXISTS (SELECT 1 FROM document_links l WHERE l.org_id = d.org_id AND l.document_id = d.id AND l.revoked_at IS NULL
       AND (l.security_id = ?3 OR (?4 IS NOT NULL AND l.stock_plan_id = ?4))))
       OR (?5 = 1 AND EXISTS (SELECT 1 FROM esign_templates t WHERE t.org_id = d.org_id AND t.source_sha256 = d.sha256 AND t.archived_at IS NULL)))`,
  ).bind(orgId, documentId, attachedTo?.securityId ?? null, attachedTo?.stockPlanId ?? null, orTemplates ? 1 : 0)
    .first<{ id: string; filename: string; content_type: string; byte_size: number; sha256: string; hidden: number }>()
  if (!row) {
    const session = attachedTo && sessionId !== undefined ? await editorSessionRow(db, orgId, sessionId) : null
    const placedOn = session === null || session.created_by !== c.get('auth').user.id || session.document_id !== documentId ? null
      : await db.prepare(`SELECT filename FROM documents d WHERE org_id = ? AND id = ? AND NOT ${STAFF_HIDDEN_DOCUMENT_SQL}`).bind(orgId, documentId).first<string>('filename')
    if (placedOn !== null) {
      violation('ESIGN_DOCUMENT_NOT_LINKED', `${placedOn} can't go with this grant any more: it was detached or archived, or its template or the boxes placed on it can't be used now. Remove it, then choose it again or another document`)
    }
    if (attachedTo) violation('ESIGN_DOCUMENT_NOT_LINKED', 'Choose documents attached to the grant or to its plan')
    throw notFound('Document not found')
  }
  if (row.hidden === 1) {
    if (!c.get('auth').appAdmin) throw notFound('Document not found')
    violation('ESIGN_DOCUMENT_RESTRICTED', `${row.filename} opens for app admins only, and Esign shows its pages to everyone who reviews or signs it: choose a document all the company's staff may open`)
  }
  if (row.content_type !== 'application/pdf' || row.byte_size > api.ESIGN_MAX_PDF_BYTES) {
    violation('ESIGN_DOCUMENT_NOT_PDF', `${row.filename} isn't a PDF of at most 5 MB: Esign signs PDFs only`)
  }
  const store = new DocumentStore(db)
  if (!await store.complete(orgId, row.id, row.byte_size)) throw new ApiError('unavailable', 'The document\'s file can\'t be read right now; try again')
  const bytes = new Uint8Array(await new Response(store.stream(orgId, row.id, row.byte_size)).arrayBuffer())
  return { id: row.id, filename: row.filename, sha256: row.sha256, bytes }
}

/** A PDF Cap Table can't place boxes on, as the person can act on it: one document's own refusal, or a packet's pages. */
function pdfRefusal(error: unknown, filename: string, packet = false): never {
  if (error instanceof PdfRefused) {
    if (packet && error.reason === 'too_many_pages') violation('ESIGN_PACKET_TOO_LARGE', `Esign signs at most ${api.ESIGN_MAX_PAGES} pages in one packet`)
    violation('ESIGN_DOCUMENT_NOT_PDF', error.reason === 'too_many_pages'
      ? `${filename} has more than ${api.ESIGN_MAX_PAGES} pages: Esign signs at most ${api.ESIGN_MAX_PAGES}`
      : error.reason === 'encrypted'
        ? `${filename} is encrypted or password-protected: upload a copy without a password`
        : error.reason === 'no_pages' ? `${filename} has no pages` : `${filename} can't be read as a PDF`)
  }
  throw error
}

/** Whether the session is the person's own for `purpose` (on `target`, when given), through the connection as it is now. */
function ownSession(
  c: Context<AppEnv>, deps: AppDeps, session: EditorSessionRow | null, purpose: EditorSessionRow['purpose'], version: number, target?: string,
): session is EditorSessionRow {
  return session !== null && session.created_by === c.get('auth').user.id && session.purpose === purpose
    && session.expires_at > deps.now() && session.connection_version === version
    && (target === undefined || (purpose === 'packet' ? session.packet_id : purpose === 'template' ? session.template_id : session.document_id) === target)
}

/** That session, then the template Esign's editor saved in it, and its boxes. */
async function savedBoxes(
  c: Context<AppEnv>, deps: AppDeps, sessionId: string, purpose: EditorSessionRow['purpose'], connection: { client: EsignClient; version: number }, target?: string,
  closed = 'This editor has closed, or was opened by someone else: open it again',
): Promise<{ session: EditorSessionRow; esignTemplateId: string; boxes: api.EsignBox[] }> {
  const session = await editorSessionRow(c.env.DB, c.req.param('orgId')!, sessionId)
  if (!ownSession(c, deps, session, purpose, connection.version, target) || session.used_at !== null) return violation('ESIGN_EDITOR_SESSION_INVALID', closed)
  let esignTemplateId: string | null
  let detail: Awaited<ReturnType<EsignClient['template']>>
  try {
    esignTemplateId = await connection.client.editorResult(session.id)
    if (esignTemplateId === null) return violation('ESIGN_EDITOR_NOT_SAVED', 'The boxes aren\'t saved yet: choose Save in the editor first')
    detail = await connection.client.template(esignTemplateId)
  } catch (error) {
    if (error instanceof EsignError && error.status === 404) violation('ESIGN_EDITOR_SESSION_INVALID', closed)
    throw esignFailure(error)
  }
  try {
    const boxes = boxesFromEsign(detail.fields, detail.prefill)
    if (boxes.some((box) => box.page > session.page_count)) throw new BoxesRefused('ESIGN_BOXES_INVALID', 'A box is on a page the document doesn\'t have')
    return { session, esignTemplateId, boxes }
  } catch (error) {
    if (error instanceof BoxesRefused) violation(error.code, error.message)
    throw error
  }
}

/** Marks the session used in the same batch as what it saved: a second save with it aborts. */
function useSession(c: Context<AppEnv>, session: EditorSessionRow, now: number): D1PreparedStatement[] {
  return [
    c.env.DB.prepare('UPDATE esign_editor_sessions SET used_at = ? WHERE org_id = ? AND id = ? AND used_at IS NULL').bind(now, session.org_id, session.id),
    c.env.DB.prepare('INSERT INTO batch_assertions (ok) VALUES (changes() = 1)'),
  ]
}

const changedMeanwhile = () => new ApiError('conflict', 'It changed meanwhile; reload and try again', undefined, { reason: 'state_changed' })

/** A template in use of the company (?1) with this name (?2), whatever its ASCII case, other than ?3. */
const NAME_TAKEN_SQL = 'SELECT 1 FROM esign_templates WHERE org_id = ?1 AND archived_at IS NULL AND name = ?2 COLLATE NOCASE AND id <> ?3'

/** Refuses a name another template in use has. */
async function refuseTakenName(db: D1Database, orgId: string, name: string, id: string): Promise<void> {
  if (await db.prepare(NAME_TAKEN_SQL).bind(orgId, name, id).first()) {
    violation('ESIGN_TEMPLATE_NAME_TAKEN', `Another signing template is named ${name}: choose another name`)
  }
}

/** Still free as the batch runs: of two people saving one name at once, the second aborts. */
const nameStillFree = (db: D1Database, orgId: string, name: string, id: string): D1PreparedStatement =>
  db.prepare(`INSERT INTO batch_assertions (ok) SELECT NOT EXISTS (${NAME_TAKEN_SQL})`).bind(orgId, name, id)

const staleTemplate = () => new ApiError('conflict', 'The template changed since you loaded it; reload and try again', undefined, { reason: 'stale_version' })

/** A document (?2) of the company (?1) that a template's save may archive: uploaded by the person saving it (?3). */
const ONLY_TEMPLATE_SQL = `d.org_id = ?1 AND d.id = ?2 AND d.uploaded_by = ?3 AND d.archived_at IS NULL
  AND d.frozen_at IS NULL AND d.holder_published_at IS NULL
  AND (SELECT COUNT(*) FROM document_links l WHERE l.org_id = d.org_id AND l.document_id = d.id AND l.revoked_at IS NULL) <= 1
  AND NOT EXISTS (SELECT 1 FROM esign_packet_documents pd JOIN esign_packets p ON p.org_id = pd.org_id AND p.id = pd.packet_id
    WHERE pd.org_id = d.org_id AND pd.document_id = d.id AND p.esign_envelope_id IS NOT NULL)`

function conflictOn(error: unknown): never {
  if (error instanceof Error && /batch assertion failed|stale version|an editing session is used once|a sent packet is final/i.test(error.message)) throw changedMeanwhile()
  throw error
}

/** A packet that can still be sent or reviewed: not sent, not past its day, through the connection as it is now. */
function openPacket(row: PacketRow | null, now: number, version: number): PacketRow {
  if (!row || row.esign_envelope_id !== null || row.expires_at <= now || row.connection_version !== version) {
    return violation('ESIGN_PACKET_NOT_OPEN', 'This packet was sent, or is over a day old, or the company\'s Esign client changed: prepare it again')
  }
  return row
}

/** Pre-filled boxes this grant can't fill, and boxes Cap Table can't use, as refusals. */
function boxesRefusal(error: unknown): never {
  if (error instanceof BoxesRefused) violation(error.code, error.message)
  if (error instanceof PrefillRefused) violation('ESIGN_PREFILL_REFUSED', error.message)
  throw error
}

export function esignTemplateRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>()

  routes.get('/esign/templates', async (c) => {
    const orgId = c.req.param('orgId')!
    const query = api.esignTemplateQuerySchema.safeParse(c.req.query())
    if (!query.success) throw new ApiError('validation_failed', 'includeArchived must be true or false')
    const includeArchived = query.data.includeArchived === true
    const row = await connectionRow(c.env.DB, orgId)
    const esignReady = esignAddresses(c.env) !== null && row !== null && row.enabled === 1 && row.stopped_at === null
    const items = await templateList(c.env.DB, orgId, { includeArchived, pii: c.get('org').pii })
    return c.json(api.esignTemplateListSchema.parse({ esignReady, items }))
  })

  // Esign's editor, for the page to frame: on a PDF for a new template, on a template to move its boxes, or on a packet
  // not yet sent to review its boxes.
  routes.post('/esign/editor-sessions', async (c) => {
    const input = await readJson(c, api.openEsignEditorRequestSchema)
    const orgId = c.req.param('orgId')!
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/esign/editor-sessions', input)
    if (mutation.replay) return mutation.replay
    const connection = await esignConnectionFor(c, deps)
    const db = c.env.DB
    const metadata = { 'captable.org': orgId }
    // The editor offers only the pre-filled values Cap Table fills from the grant when it sends.
    const prefill = api.ESIGN_PREFILLS
    let opened: { sessionId: string; url: string }
    let source: api.EsignEditorSession['document']
    let target: Pick<EditorSessionRow, 'purpose' | 'document_id' | 'template_id' | 'packet_id' | 'source_sha256' | 'page_count'>
    if (input.documentId !== undefined) {
      // For one send: the document is the grant's or its plan's. Both parties can have boxes, whoever the grant still waits
      // for: Esign keeps a template's roles for good, and these boxes may be saved as one. The packet leaves out the boxes
      // of whoever it doesn't go to.
      let attachedTo: { securityId: string; stockPlanId: string | null } | undefined
      if (input.securityId !== undefined) {
        const { detail } = await grantOf(c, deps, input.securityId)
        await refuseSelfDealing(c, deps, detail)
        if (!MISSING_PARTIES[detail.executionStatus]) violation('NOT_EXECUTION_PENDING', `${detail.displayId} is not waiting for signatures`)
        attachedTo = { securityId: detail.id, stockPlanId: detail.stockPlanId }
      }
      // The boxes the caller placed on it before, to move: also on a document a template was made on, which a send with
      // boxes placed on it takes too (POST …/esign/packets).
      const before = input.sessionId === undefined ? null : await editorSessionRow(db, orgId, input.sessionId)
      const own = ownSession(c, deps, before, 'new_template', connection.version, input.documentId) && before.used_at === null ? before : null
      const document = await pdfOf(c, orgId, input.documentId, attachedTo, own !== null, input.sessionId)
      let pageCount: number
      try {
        pageCount = await pdfPageCount(document.bytes)
      } catch (error) {
        return pdfRefusal(error, document.filename)
      }
      try {
        // A session used or that can't be read any more opens the document without boxes.
        const placed = own !== null
          ? await connection.client.editorResult(own.id).catch((error: unknown) => {
            if (error instanceof EsignError && error.status === 404) return null
            throw error
          })
          : null
        const named = { allowedParentOrigin: connection.appOrigin, name: document.filename.slice(0, 200), metadata: { ...metadata, 'captable.document': document.id }, prefill }
        if (placed !== null) {
          opened = await connection.client.openEditor({ ...named, sourceTemplateId: placed })
        } else {
          opened = await connection.client.openEditor({ ...named, roles: api.ESIGN_PARTIES })
          await connection.client.stageEditorSource(opened.sessionId, document.bytes)
        }
      } catch (error) {
        return esignRefusal(error, document.filename)
      }
      target = { purpose: 'new_template', document_id: document.id, template_id: null, packet_id: null, source_sha256: document.sha256, page_count: pageCount }
    } else if (input.packetId !== undefined) {
      const packet = openPacket(await packetRow(db, orgId, input.packetId), deps.now(), connection.version)
      const { detail } = await grantOf(c, deps, packet.security_id)
      await refuseSelfDealing(c, deps, detail)
      try {
        opened = await connection.client.openEditor({
          allowedParentOrigin: connection.appOrigin, sourceTemplateId: packet.esign_template_id, metadata: { ...metadata, 'captable.packet': packet.id }, prefill,
        })
      } catch (error) {
        return esignRefusal(error, `${detail.displayId}'s packet`)
      }
      target = { purpose: 'packet', document_id: null, template_id: null, packet_id: packet.id, source_sha256: packet.sha256, page_count: packet.page_count }
    } else {
      const template = await templateRow(db, orgId, input.templateId!)
      if (!template) throw notFound('Template not found')
      const notEditable = () => violation('ESIGN_TEMPLATE_NOT_EDITABLE', 'Esign no longer has this template\'s PDF: make a new template from the document')
      if (template.archived_at !== null || template.esign_template_id === null) notEditable()
      // For one send: its boxes on the document it was made on, which goes to this grant's signers. The template stays.
      let document: DocumentFile | null = null
      if (input.securityId !== undefined) {
        const { detail } = await grantOf(c, deps, input.securityId)
        await refuseSelfDealing(c, deps, detail)
        if (!MISSING_PARTIES[detail.executionStatus]) violation('NOT_EXECUTION_PENDING', `${detail.displayId} is not waiting for signatures`)
        const attachedTo = { securityId: detail.id, stockPlanId: detail.stockPlanId }
        // The same file may have been uploaded more than once: the grant's own copy first.
        const made = await db.prepare(
          `SELECT d.id FROM documents d WHERE d.org_id = ?1 AND d.sha256 = ?2
           ORDER BY ${STAFF_HIDDEN_DOCUMENT_SQL}, EXISTS (SELECT 1 FROM document_links l WHERE l.org_id = d.org_id AND l.document_id = d.id AND l.revoked_at IS NULL
             AND (l.security_id = ?3 OR (?4 IS NOT NULL AND l.stock_plan_id = ?4))) DESC, d.archived_at IS NOT NULL, d.created_at DESC, d.id LIMIT 1`,
        ).bind(orgId, template.source_sha256, attachedTo.securityId, attachedTo.stockPlanId).first<{ id: string }>()
        if (!made) return violation('ESIGN_TEMPLATE_NOT_EDITABLE', `The document ${template.name} was made on is no longer kept: upload the document to send`)
        document = await pdfOf(c, orgId, made.id, attachedTo, true)
        const holders = await resolvedDocumentHolders(db, { org_id: orgId, id: document.id })
        source = { id: document.id, filename: document.filename, otherHolder: [...holders].some((holder) => holder !== detail.stakeholderId) }
      }
      try {
        opened = await connection.client.openEditor({
          allowedParentOrigin: connection.appOrigin, sourceTemplateId: template.esign_template_id!, metadata: { ...metadata, 'captable.template': template.id }, prefill,
        })
      } catch (error) {
        if (error instanceof EsignError && error.status === 404) notEditable()
        return esignRefusal(error, template.name)
      }
      target = document === null
        ? { purpose: 'template', document_id: null, template_id: template.id, packet_id: null, source_sha256: template.source_sha256, page_count: template.page_count }
        : { purpose: 'new_template', document_id: document.id, template_id: null, packet_id: null, source_sha256: document.sha256, page_count: template.page_count }
    }
    const now = deps.now()
    const expiresAt = now + EDITOR_SESSION_TTL_MS
    const body = api.esignEditorSessionSchema.parse({ sessionId: opened.sessionId, url: opened.url, origin: connection.origin, expiresAt, ...(source ? { document: source } : {}) })
    const replay = await commitIdempotent(db, mutation, [
      db.prepare(
        `INSERT INTO esign_editor_sessions
         (org_id, id, purpose, document_id, template_id, packet_id, source_sha256, page_count, connection_version, created_by, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(orgId, opened.sessionId, target.purpose, target.document_id, target.template_id, target.packet_id, target.source_sha256, target.page_count,
        connection.version, c.get('auth').user.id, now, expiresAt),
    ], 201, body, now)
    return replay ?? c.json(body, 201)
  })

  // A new template: the boxes saved in an editor opened on a document. It may take the place of the template with its
  // name: that one is archived in the same batch, so its boxes can be restored and what was sent with it still names it.
  routes.post('/esign/templates', async (c) => {
    const input = await readJson(c, api.createEsignTemplateRequestSchema)
    const orgId = c.req.param('orgId')!
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/esign/templates', input)
    if (mutation.replay) return mutation.replay
    // A same-key save that landed while this one waited for Esign answers it: its name is taken by its own template.
    return recoverIdempotency(c.env.DB, mutation, async () => {
      const connection = await esignConnectionFor(c, deps)
      const db = c.env.DB
      const { session, esignTemplateId, boxes } = await savedBoxes(c, deps, input.sessionId, 'new_template', connection)
      const now = deps.now()
      const userId = c.get('auth').user.id
      let replaced: TemplateRow | null = null
      if (input.replace) {
        replaced = await templateRow(db, orgId, input.replace.id)
        if (!replaced) throw notFound('Template not found')
        if (replaced.version !== input.replace.version || replaced.archived_at !== null) throw staleTemplate()
        if (api.templateNameKey(replaced.name) !== api.templateNameKey(input.name)) throw new ApiError('validation_failed', 'A template replaces only the one with its name')
      }
      const row: TemplateRow = {
        id: crypto.randomUUID(), org_id: orgId, name: input.name, fields: templateFields(boxes), page_count: session.page_count,
        source_sha256: session.source_sha256, esign_template_id: esignTemplateId, created_by: userId, created_at: now,
        updated_by: userId, updated_at: now, archived_at: null, version: 1,
      }
      if (!replaced) await refuseTakenName(db, orgId, row.name, row.id)
      // Uploaded only to make this template: it leaves the grant's documents, and the template finds it archived. Only the
      // person's own upload, on one record at most, and never one relied on, published or sent.
      const onlyHere = input.onlyTemplate !== true ? null : await db.prepare(`SELECT d.id, d.version FROM documents d WHERE ${ONLY_TEMPLATE_SQL}`)
        .bind(orgId, session.document_id, userId).first<{ id: string; version: number }>()
      if (onlyHere) await refuseOwnDocument(c, deps, onlyHere.id)
      const [body] = await templatesJson(db, [row], c.get('org').pii)
      try {
        const replay = await commitIdempotent(db, mutation, [
          ...useSession(c, session, now),
          ...(onlyHere ? [
            // Still so: a link or a send since doesn't bump the document's version.
            db.prepare(`INSERT INTO batch_assertions (ok) SELECT EXISTS (SELECT 1 FROM documents d WHERE ${ONLY_TEMPLATE_SQL})`).bind(orgId, onlyHere.id, userId),
            db.prepare('UPDATE documents SET archived_at = ?1, updated_at = ?1, version = ?2 + 1 WHERE org_id = ?3 AND id = ?4').bind(now, onlyHere.version, orgId, onlyHere.id),
            audit(c, now, 'document.update', onlyHere.id, { changedFields: ['archived'], summary: 'Kept only as a signing template' }, 'document'),
          ] : []),
          ...(replaced ? [
            db.prepare('UPDATE esign_templates SET archived_at = ?1, updated_by = ?2, updated_at = ?1, version = version + 1 WHERE org_id = ?3 AND id = ?4 AND version = ?5 AND archived_at IS NULL')
              .bind(now, userId, orgId, replaced.id, replaced.version),
            db.prepare('INSERT INTO batch_assertions (ok) VALUES (changes() = 1)'),
            audit(c, now, 'esign.template_replaced', replaced.id, { replacedBy: row.id, archived: true, summary: 'Signing template replaced by one with its name' }),
          ] : [nameStillFree(db, orgId, row.name, row.id)]),
          db.prepare(
            `INSERT INTO esign_templates
             (id, org_id, name, fields, page_count, source_sha256, esign_template_id, created_by, created_at, updated_by, updated_at, version)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
          ).bind(row.id, orgId, row.name, row.fields, row.page_count, row.source_sha256, row.esign_template_id, userId, now, userId, now),
          audit(c, now, 'esign.template_saved', row.id, {
            documentId: session.document_id, pages: row.page_count, boxes: boxes.length, summary: 'Signing template saved', ...(replaced ? { replaces: replaced.id } : {}),
          }),
        ], 201, body, now)
        return replay ?? c.json(body, 201)
      } catch (error) {
        return conflictOn(error)
      }
    })
  })

  // Rename a template, keep the boxes moved in an editor opened on it, or archive (or restore) it.
  routes.patch('/esign/templates/:id', async (c) => {
    const input = await readJson(c, api.updateEsignTemplateRequestSchema)
    const orgId = c.req.param('orgId')!
    const mutation = await prepareIdempotency(c, orgId, 'PATCH /api/orgs/:orgId/esign/templates/:id', input)
    if (mutation.replay) return mutation.replay
    const db = c.env.DB
    const row = await templateRow(db, orgId, c.req.param('id')!)
    if (!row) throw notFound('Template not found')
    if (row.version !== input.version) throw staleTemplate()
    const statements: D1PreparedStatement[] = []
    const next: TemplateRow = { ...row, updated_by: c.get('auth').user.id, version: row.version + 1 }
    if (input.name !== undefined) next.name = input.name
    // Only a name it takes now: two that had one name before names were checked can still be updated or archived.
    const takesName = (input.archived === undefined ? row.archived_at === null : !input.archived) && (next.name !== row.name || row.archived_at !== null)
    if (takesName) await refuseTakenName(db, orgId, next.name, row.id)
    if (input.sessionId !== undefined) {
      const saved = await savedBoxes(c, deps, input.sessionId, 'template', await esignConnectionFor(c, deps), row.id)
      next.fields = templateFields(saved.boxes)
      next.esign_template_id = saved.esignTemplateId
      statements.push(...useSession(c, saved.session, deps.now()))
    }
    const now = deps.now()
    next.updated_at = now
    if (input.archived !== undefined) next.archived_at = input.archived ? row.archived_at ?? now : null
    // A name given to a template neither archived nor restored by this change is a rename, whatever `archived` says.
    const moved = input.archived !== undefined && (input.name === undefined || input.archived !== (row.archived_at !== null))
    const action = input.sessionId !== undefined || !moved ? 'esign.template_saved'
      : next.archived_at !== null ? 'esign.template_archived' : 'esign.template_restored'
    if (takesName) statements.push(nameStillFree(db, orgId, next.name, row.id))
    statements.push(
      db.prepare(
        `UPDATE esign_templates SET name = ?, fields = ?, esign_template_id = ?, archived_at = ?, updated_by = ?, updated_at = ?, version = ?
         WHERE org_id = ? AND id = ? AND version = ?`,
      ).bind(next.name, next.fields, next.esign_template_id, next.archived_at, next.updated_by, now, next.version, orgId, row.id, row.version),
      // A change that landed meanwhile moved the version: the guarded update changed nothing, so the batch aborts.
      db.prepare('INSERT INTO batch_assertions (ok) VALUES (changes() = 1)'),
      audit(c, now, action, row.id, {
        renamed: next.name !== row.name, boxesReplaced: input.sessionId !== undefined, archived: next.archived_at !== null,
      }),
    )
    const [body] = await templatesJson(db, [next], c.get('org').pii)
    try {
      const replay = await commitIdempotent(db, mutation, statements, 200, body, now)
      return replay ?? c.json(body)
    } catch (error) {
      return conflictOn(error)
    }
  })

  // Prepare a packet: the PDFs in order, merged, with each template's boxes on its pages, uploaded to Esign.
  routes.post('/esign/packets', async (c) => {
    const input = await readJson(c, api.prepareEsignPacketRequestSchema)
    const orgId = c.req.param('orgId')!
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/esign/packets', input)
    if (mutation.replay) return mutation.replay
    const connection = await esignConnectionFor(c, deps)
    const db = c.env.DB
    const { ctx, state, detail } = await grantOf(c, deps, input.securityId)
    await refuseSelfDealing(c, deps, detail)
    if (detail.status !== 'OUTSTANDING' || (detail.numbers?.outstanding ?? '0') === '0') violation('SECURITY_NOT_OUTSTANDING', `${detail.displayId} is not outstanding`)
    const missing = MISSING_PARTIES[detail.executionStatus]
    if (!missing) return violation('NOT_EXECUTION_PENDING', `${detail.displayId} is not waiting for signatures`)
    if (await openEnvelopeOf(db, orgId, detail.id)) {
      violation('ESIGN_ENVELOPE_OPEN', `${detail.displayId} already has an agreement out for signature: void it first, or wait for it`)
    }

    // The documents: PDFs attached to the grant or to its plan (or, with boxes placed for this send, one a template was
    // made on), each with a template of this company or none.
    const chosen: DocumentFile[] = []
    for (const entry of input.documents) chosen.push(await pdfOf(c, orgId, entry.documentId, { securityId: detail.id, stockPlanId: detail.stockPlanId }, entry.sessionId !== undefined, entry.sessionId))
    const templateIds = input.documents.map((entry) => entry.templateId).filter((id): id is string => id !== null)
    const templates = new Map(templateIds.length === 0 ? [] : (await db.prepare(
      'SELECT * FROM esign_templates WHERE org_id = ? AND archived_at IS NULL AND id IN (SELECT value FROM json_each(?))',
    ).bind(orgId, JSON.stringify(templateIds)).all<TemplateRow>()).results.map((template) => [template.id, template]))
    for (const id of templateIds) if (!templates.has(id)) violation('ESIGN_TEMPLATE_NOT_FOUND', 'A chosen template doesn\'t exist or was archived: choose another')

    let merged: Awaited<ReturnType<typeof mergePdfs>>
    try {
      merged = await mergePdfs(chosen.map((document) => document.bytes))
    } catch (error) {
      return pdfRefusal(error, chosen.length === 1 ? chosen[0]!.filename : 'A document', true)
    }
    if (merged.bytes.byteLength > api.ESIGN_MAX_PDF_BYTES) {
      violation('ESIGN_PACKET_TOO_LARGE', `Together the documents are over 5 MB (${(merged.bytes.byteLength / 1048576).toFixed(1)} MB): Esign takes at most 5 MB`)
    }
    const docs = input.documents.map((entry, index) => {
      const template = entry.templateId === null ? null : templates.get(entry.templateId)!
      if (template && template.page_count !== merged.pageCounts[index]) {
        violation('ESIGN_TEMPLATE_PAGES', `${chosen[index]!.filename} has ${merged.pageCounts[index]} pages, and the template ${template.name} was placed on ${template.page_count}: place its boxes again`)
      }
      return { entry, template, firstPage: merged.firstPages[index]!, pageCount: merged.pageCounts[index]! }
    })
    // Boxes placed for this send are read from Esign, and their session stays open: changing the documents prepares again.
    const placed: api.EsignBox[][] = []
    for (const [index, entry] of input.documents.entries()) {
      placed.push(entry.sessionId === undefined ? [] : (await savedBoxes(c, deps, entry.sessionId, 'new_template', connection, entry.documentId,
        `The boxes on ${chosen[index]!.filename} were placed too long ago, or by someone else: place them again`)).boxes)
    }
    const boxed = docs.map((doc, index) => ({ boxes: doc.template ? parseBoxes(doc.template.fields) : placed[index]!, firstPage: doc.firstPage }))
    // A signer without a box isn't asked; with no box for anyone, everyone signs on a page added at the
    // end, which goes with the last document. The packet answered says which, for the sender to confirm.
    const { parties, signaturePage } = signingParties(boxed, missing)
    let boxes: api.EsignBox[]
    try {
      boxes = packetBoxes(boxed, parties)
      if (signaturePage) {
        boxes.push(...signaturePageBoxes(parties, merged.pageCount + 1))
        const bytes = await addSignaturePage(merged.bytes, `${detail.displayId}: signed by`, parties.map((party) => (party === 'holder' ? 'Holder' : 'Company signatory')))
        if (bytes.byteLength > api.ESIGN_MAX_PDF_BYTES) violation('ESIGN_PACKET_TOO_LARGE', 'With the signature page Cap Table adds, the documents are over 5 MB: place the signature boxes on them instead')
        merged = { ...merged, bytes, pageCount: merged.pageCount + 1 }
        docs.at(-1)!.pageCount += 1
      }
      assertCounts(boxes, 'this packet')
      // Cap Table fills the pre-filled boxes when it sends; one it couldn't fill for this grant refuses the packet now.
      await packetPrefill(boxes, () => prefillSource(ctx, state, detail))
    } catch (error) {
      if (error instanceof PdfRefused) violation('ESIGN_PACKET_TOO_LARGE', `The documents have no box for a signer, and with the signature page Cap Table adds they'd have more than ${api.ESIGN_MAX_PAGES} pages: place the boxes on them instead`)
      return boxesRefusal(error)
    }

    // The packet's id follows the request, so a retry finds the Esign template it made, but only one holding this very
    // packet: a retry after a failed write may bring other documents under the same key.
    const id = await uuidFromSeed(seedOf('esign-packet', mutation))
    const sha256 = bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(merged.bytes))))
    const fields = esignFields(boxes)
    const content = await sha256Hex(JSON.stringify({ sha256, parties, fields }))
    const metadata = { 'captable.org': orgId, 'captable.security': detail.id, 'captable.packet': id, 'captable.content': content }
    let esignTemplateId: string
    try {
      if (!await connection.client.signingEnabled()) violation('ESIGN_SIGNING_DISABLED', 'Esign can\'t sign yet: its seal key, mail relay or code pepper isn\'t set up on the platform')
      esignTemplateId = await connection.client.findTemplate(metadata) ?? await connection.client.uploadTemplate({
        pdf: merged.bytes, filename: `${detail.displayId}.pdf`, roles: parties, name: `${detail.displayId} for signature`.slice(0, 200), metadata, fields,
      })
    } catch (error) {
      return esignRefusal(error, `${detail.displayId}'s documents`)
    }
    const now = deps.now()
    const packet: PacketRow = {
      id, org_id: orgId, security_id: detail.id, parties: parties.join(','), page_count: merged.pageCount, byte_size: merged.bytes.byteLength, sha256,
      fields: JSON.stringify(boxes), esign_template_id: esignTemplateId, connection_version: connection.version, created_by: c.get('auth').user.id,
      created_at: now, expires_at: now + PACKET_TTL_MS, esign_envelope_id: null, sent_via: null, version: 1,
    }
    const rows: PacketDocumentRow[] = docs.map((doc, position) => ({
      packet_id: id, position, org_id: orgId, document_id: doc.entry.documentId, template_id: doc.template?.id ?? null,
      first_page: doc.firstPage, page_count: doc.pageCount, signed_document_id: null,
    }))
    const body = await packetJson(db, packet, rows, missing)
    try {
      const replay = await commitIdempotent(db, mutation, [
        // The client the template was uploaded with is still the company's.
        db.prepare('INSERT INTO batch_assertions (ok) VALUES ((SELECT config_version FROM esign_connections WHERE org_id = ?) IS ?)').bind(orgId, connection.version),
        // The ledger is still the one read before Esign's calls: a signature reversed meanwhile would otherwise look known to
        // whoever prepared it, and its signer be left out without a word. The audit row keeps that head (`newlyAwaited`).
        db.prepare('INSERT INTO batch_assertions (ok) SELECT (SELECT seq FROM ledger_heads WHERE org_id = ?) IS ?').bind(orgId, ctx.ledger.seq),
        db.prepare(
          `INSERT INTO esign_packets
           (id, org_id, security_id, parties, page_count, byte_size, sha256, fields, esign_template_id, connection_version, created_by, created_at, expires_at, version)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        ).bind(id, orgId, detail.id, packet.parties, packet.page_count, packet.byte_size, sha256, packet.fields, esignTemplateId,
          connection.version, packet.created_by, now, packet.expires_at),
        ...rows.map((row) => db.prepare(
          `INSERT INTO esign_packet_documents (packet_id, position, org_id, document_id, template_id, first_page, page_count)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).bind(id, row.position, orgId, row.document_id, row.template_id, row.first_page, row.page_count)),
        audit(c, now, 'esign.packet_prepared', id, {
          securityId: detail.id, documentIds: rows.map((row) => row.document_id), templateIds: rows.map((row) => row.template_id), pages: packet.page_count,
          ...(input.documents.some((entry) => entry.sessionId !== undefined) ? { boxesPlacedOn: input.documents.filter((entry) => entry.sessionId !== undefined).map((entry) => entry.documentId) } : {}),
          boxes: boxes.length, ledgerSeq: ctx.ledger.seq, summary: `${detail.displayId} prepared for signature`,
        }, 'esign_packet'),
      ], 201, body, now)
      return replay ?? c.json(body, 201)
    } catch (error) {
      if (error instanceof Error && /batch assertion failed/i.test(error.message)) {
        throw new ApiError('conflict', 'The company\'s records or its Esign client changed meanwhile; prepare it again', undefined, { reason: 'state_changed' })
      }
      throw error
    }
  })

  // Keep the boxes moved in an editor opened on a packet not yet sent.
  routes.post('/esign/packets/:id/boxes', async (c) => {
    const input = await readJson(c, api.reviewEsignPacketRequestSchema)
    const orgId = c.req.param('orgId')!
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/esign/packets/:id/boxes', input)
    if (mutation.replay) return mutation.replay
    const connection = await esignConnectionFor(c, deps)
    const db = c.env.DB
    const found = await packetRow(db, orgId, c.req.param('id')!)
    if (!found) throw notFound('Packet not found')
    const packet = openPacket(found, deps.now(), connection.version)
    if (packet.version !== input.version) {
      throw new ApiError('conflict', 'The packet changed since you loaded it; reload and try again', undefined, { reason: 'stale_version' })
    }
    const { ctx, state, detail } = await grantOf(c, deps, packet.security_id)
    await refuseSelfDealing(c, deps, detail)
    const saved = await savedBoxes(c, deps, input.sessionId, 'packet', connection, packet.id)
    const parties = packet.parties.split(',') as Party[]
    const kept = saved.boxes.filter((box) => box.party === null || parties.includes(box.party))
    const boxes = hasSignaturePage(parseBoxes(packet.fields)) ? onSignaturePage(kept, packet.page_count) : kept
    try {
      if (boxes.length !== saved.boxes.length) throw new BoxesRefused('ESIGN_BOXES_INVALID', 'Only the signers of this packet have boxes: remove the others')
      assertSignable(boxes, parties)
      // The editor offers every pre-filled value: one this grant can't fill refuses the review, as it refuses preparing.
      await packetPrefill(boxes, () => prefillSource(ctx, state, detail))
    } catch (error) {
      return boxesRefusal(error)
    }
    const now = deps.now()
    const next: PacketRow = { ...packet, fields: JSON.stringify(boxes), esign_template_id: saved.esignTemplateId, version: packet.version + 1 }
    const body = await packetJson(db, next, await packetDocuments(db, orgId, packet.id), MISSING_PARTIES[detail.executionStatus] ?? [])
    try {
      const replay = await commitIdempotent(db, mutation, [
        ...useSession(c, saved.session, now),
        db.prepare(
          `UPDATE esign_packets SET fields = ?, esign_template_id = ?, version = ?
           WHERE org_id = ? AND id = ? AND version = ? AND esign_envelope_id IS NULL`,
        ).bind(next.fields, next.esign_template_id, next.version, orgId, packet.id, packet.version),
        db.prepare('INSERT INTO batch_assertions (ok) VALUES (changes() = 1)'),
        audit(c, now, 'esign.packet_reviewed', packet.id, { securityId: detail.id, boxes: boxes.length }, 'esign_packet'),
      ], 200, body, now)
      return replay ?? c.json(body)
    } catch (error) {
      return conflictOn(error)
    }
  })

  return routes
}
