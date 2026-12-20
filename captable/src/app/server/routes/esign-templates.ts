import { api } from '#shared'
import { Hono, type Context } from 'hono'
import { insertAudit } from '../lib/audit.ts'
import { DocumentStore } from '../lib/documents/store.ts'
import { BoxesRefused, boxesFromEsign } from '../lib/esign/boxes.ts'
import { EsignError, type EsignClient } from '../lib/esign/client.ts'
import { connectionRow, esignAddresses, esignReadiness } from '../lib/esign/connection.ts'
import { pdfPageCount, PdfRefused } from '../lib/esign/pdf.ts'
import {
  EDITOR_SESSION_TTL_MS, editorSessionRow, templateList, templateRow, templatesJson, type EditorSessionRow, type TemplateRow,
} from '../lib/esign/templates.ts'
import { ApiError, clientIp, log, notFound, readJson, userAgent } from '../lib/http.ts'
import { commitIdempotent, prepareIdempotency } from '../lib/idempotency.ts'
import { invariantViolation } from '../lib/ledger/errors.ts'
import type { AppDeps, AppEnv } from '../types.ts'

// Signing templates (docs/architecture.md, E-signature): someone who records changes places each signer's signature
// and date boxes on a PDF in Esign's editor, which Cap Table's page frames, and keeps them as a template to use again on
// PDFs of the same form. Esign binds each editing session to Cap Table's address; the session's row binds it to the
// company, the person who opened it and the connection as it was. The boxes are read from Esign, never from the page.
// Opening the editor and keeping what it saved stay in a browser (shared/api/browser-only.ts).

const violation = (code: string, message: string): never => {
  throw invariantViolation([{ code, message }])
}

/** The company's Esign client, ready to call; or why e-signature can't be used now. */
export async function esignConnectionFor(c: Context<AppEnv>, deps: AppDeps): Promise<{ client: EsignClient; version: number; origin: string; appOrigin: string }> {
  const readiness = await esignReadiness(c.env.DB, c.env, c.req.param('orgId')!, deps.now)
  switch (readiness.state) {
    case 'ready':
      return { client: readiness.client, version: readiness.row.config_version, origin: readiness.origin, appOrigin: readiness.appOrigin }
    case 'unavailable':
      return violation('ESIGN_UNAVAILABLE', 'E-signature works only on the Insulin platform: this server has no address for Esign')
    case 'stopped':
      return violation('ESIGN_STOPPED', 'The platform refused the company\'s Esign client, so e-signature is stopped: an app admin enters the client again, or tests it, on Company › Profile & Settings')
    case 'secret_unreadable':
      return violation('ESIGN_SECRET_UNREADABLE', 'The Esign client\'s secret can\'t be opened: an app admin enters it again on Company › Profile & Settings')
    default:
      return violation('ESIGN_NOT_SET_UP', 'E-signature isn\'t on for this company: an app admin connects it on Company › Profile & Settings')
  }
}

/** Esign failing or out of reach, as a 503 the person can try again after; nothing was kept. */
export function esignFailure(error: unknown): ApiError {
  if (error instanceof ApiError) return error
  if (error instanceof EsignError) {
    if (error.code === 'client_refused') {
      return new ApiError('unavailable', 'The platform refused the company\'s Esign client, so e-signature stopped: an app admin enters it again on Company › Profile & Settings')
    }
    if (error.transient) return new ApiError('unavailable', 'Esign can\'t be reached right now; try again in a few minutes')
    log('esign_unexpected', { status: error.status, code: error.code })
    return new ApiError('unavailable', 'Esign answered something unexpected; nothing was saved')
  }
  throw error
}

/** Esign's refusal of a PDF or of boxes, as the person can act on it. */
function esignRefusal(error: unknown, subject: string): never {
  if (error instanceof EsignError && error.status === 422) {
    if (error.code === 'invalid_file' || error.code === 'invalid_pdf') {
      violation('ESIGN_DOCUMENT_NOT_PDF', `Esign can't place boxes on ${subject}: it must be an unencrypted PDF of at most ${api.ESIGN_MAX_PAGES} pages without forms it can't flatten`)
    }
    if (error.code === 'invalid_origin') violation('ESIGN_EDITOR_REFUSED', 'Esign won\'t open its editor for this Cap Table\'s address')
  }
  throw esignFailure(error)
}

function audit(c: Context<AppEnv>, now: number, action: string, targetId: string, details: Record<string, unknown>) {
  const auth = c.get('auth')
  return insertAudit(c.env.DB, {
    occurredAt: now, orgId: c.req.param('orgId'), actorUserId: auth.user.id, actorEmail: auth.user.email,
    authMethod: auth.authMethod, action, targetType: 'esign_template', targetId, result: 'success',
    ip: clientIp(c), userAgent: userAgent(c), details,
  })
}

interface DocumentFile { id: string; filename: string; sha256: string; bytes: Uint8Array }

/** A PDF of the company, not archived, small enough for Esign, with its bytes. */
async function pdfOf(c: Context<AppEnv>, orgId: string, documentId: string): Promise<DocumentFile> {
  const db = c.env.DB
  const row = await db.prepare(
    'SELECT id, filename, content_type, byte_size, sha256 FROM documents WHERE org_id = ? AND id = ? AND archived_at IS NULL',
  ).bind(orgId, documentId).first<{ id: string; filename: string; content_type: string; byte_size: number; sha256: string }>()
  if (!row) throw notFound('Document not found')
  if (row.content_type !== 'application/pdf' || row.byte_size > api.ESIGN_MAX_PDF_BYTES) {
    violation('ESIGN_DOCUMENT_NOT_PDF', `${row.filename} isn't a PDF of at most 5 MB: Esign signs PDFs only`)
  }
  const store = new DocumentStore(db)
  if (!await store.complete(orgId, row.id, row.byte_size)) throw new ApiError('unavailable', 'The document\'s file can\'t be read right now; try again')
  const bytes = new Uint8Array(await new Response(store.stream(orgId, row.id, row.byte_size)).arrayBuffer())
  return { id: row.id, filename: row.filename, sha256: row.sha256, bytes }
}

/** A PDF Cap Table can't place boxes on, as the person can act on it. */
function pdfRefusal(error: unknown, filename: string): never {
  if (error instanceof PdfRefused) {
    violation('ESIGN_DOCUMENT_NOT_PDF', error.reason === 'too_many_pages'
      ? `${filename} has more than ${api.ESIGN_MAX_PAGES} pages: Esign signs at most ${api.ESIGN_MAX_PAGES}`
      : error.reason === 'encrypted'
        ? `${filename} is encrypted or password-protected: upload a copy without a password`
        : error.reason === 'no_pages' ? `${filename} has no pages` : `${filename} can't be read as a PDF`)
  }
  throw error
}

/**
 * The editing session the person opened for `purpose` in this company, still to be used, through the connection as it
 * is now; then the template Esign's editor saved in it, and its boxes.
 */
async function savedBoxes(
  c: Context<AppEnv>, deps: AppDeps, sessionId: string, purpose: EditorSessionRow['purpose'], connection: { client: EsignClient; version: number }, templateId?: string,
): Promise<{ session: EditorSessionRow; esignTemplateId: string; boxes: api.EsignBox[] }> {
  const session = await editorSessionRow(c.env.DB, c.req.param('orgId')!, sessionId)
  const owned = session !== null && session.created_by === c.get('auth').user.id && session.purpose === purpose && session.used_at === null
    && session.expires_at > deps.now() && session.connection_version === connection.version
    && (templateId === undefined || session.template_id === templateId)
  if (!owned) return violation('ESIGN_EDITOR_SESSION_INVALID', 'This editor has closed, or was opened by someone else: open it again')
  let esignTemplateId: string | null
  let detail: Awaited<ReturnType<EsignClient['template']>>
  try {
    esignTemplateId = await connection.client.editorResult(session.id)
    if (esignTemplateId === null) return violation('ESIGN_EDITOR_NOT_SAVED', 'The boxes aren\'t saved yet: choose Save in the editor first')
    detail = await connection.client.template(esignTemplateId)
  } catch (error) {
    if (error instanceof EsignError && error.status === 404) violation('ESIGN_EDITOR_SESSION_INVALID', 'Esign no longer has this editor: open it again')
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

function conflictOn(error: unknown): never {
  if (error instanceof Error && /batch assertion failed|stale version|an editing session is used once/i.test(error.message)) throw changedMeanwhile()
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

  // Esign's editor, for the page to frame: on a PDF for a new template, or on a template to move its boxes.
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
    let target: Pick<EditorSessionRow, 'purpose' | 'document_id' | 'template_id' | 'source_sha256' | 'page_count'>
    if (input.documentId !== undefined) {
      const document = await pdfOf(c, orgId, input.documentId)
      let pageCount: number
      try {
        pageCount = await pdfPageCount(document.bytes)
      } catch (error) {
        return pdfRefusal(error, document.filename)
      }
      try {
        opened = await connection.client.openEditor({
          allowedParentOrigin: connection.appOrigin, roles: api.ESIGN_PARTIES, name: document.filename.slice(0, 200),
          metadata: { ...metadata, 'captable.document': document.id }, prefill,
        })
        await connection.client.stageEditorSource(opened.sessionId, document.bytes)
      } catch (error) {
        return esignRefusal(error, document.filename)
      }
      target = { purpose: 'new_template', document_id: document.id, template_id: null, source_sha256: document.sha256, page_count: pageCount }
    } else {
      const template = await templateRow(db, orgId, input.templateId!)
      if (!template) throw notFound('Template not found')
      const notEditable = () => violation('ESIGN_TEMPLATE_NOT_EDITABLE', 'Esign no longer has this template\'s PDF: make a new template from the document')
      if (template.archived_at !== null || template.esign_template_id === null) notEditable()
      try {
        opened = await connection.client.openEditor({
          allowedParentOrigin: connection.appOrigin, sourceTemplateId: template.esign_template_id!, metadata: { ...metadata, 'captable.template': template.id }, prefill,
        })
      } catch (error) {
        if (error instanceof EsignError && error.status === 404) notEditable()
        return esignRefusal(error, template.name)
      }
      target = { purpose: 'template', document_id: null, template_id: template.id, source_sha256: template.source_sha256, page_count: template.page_count }
    }
    const now = deps.now()
    const expiresAt = now + EDITOR_SESSION_TTL_MS
    const body = api.esignEditorSessionSchema.parse({ sessionId: opened.sessionId, url: opened.url, origin: connection.origin, expiresAt })
    const replay = await commitIdempotent(db, mutation, [
      db.prepare(
        `INSERT INTO esign_editor_sessions
         (org_id, id, purpose, document_id, template_id, source_sha256, page_count, connection_version, created_by, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(orgId, opened.sessionId, target.purpose, target.document_id, target.template_id, target.source_sha256, target.page_count,
        connection.version, c.get('auth').user.id, now, expiresAt),
    ], 201, body, now)
    return replay ?? c.json(body, 201)
  })

  // A new template: the boxes saved in an editor opened on a document.
  routes.post('/esign/templates', async (c) => {
    const input = await readJson(c, api.createEsignTemplateRequestSchema)
    const orgId = c.req.param('orgId')!
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/esign/templates', input)
    if (mutation.replay) return mutation.replay
    const connection = await esignConnectionFor(c, deps)
    const db = c.env.DB
    const { session, esignTemplateId, boxes } = await savedBoxes(c, deps, input.sessionId, 'new_template', connection)
    const now = deps.now()
    const userId = c.get('auth').user.id
    const row: TemplateRow = {
      id: crypto.randomUUID(), org_id: orgId, name: input.name, fields: JSON.stringify(boxes), page_count: session.page_count,
      source_sha256: session.source_sha256, esign_template_id: esignTemplateId, created_by: userId, created_at: now,
      updated_by: userId, updated_at: now, archived_at: null, version: 1,
    }
    const [body] = await templatesJson(db, [row], c.get('org').pii)
    try {
      const replay = await commitIdempotent(db, mutation, [
        ...useSession(c, session, now),
        db.prepare(
          `INSERT INTO esign_templates
           (id, org_id, name, fields, page_count, source_sha256, esign_template_id, created_by, created_at, updated_by, updated_at, version)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        ).bind(row.id, orgId, row.name, row.fields, row.page_count, row.source_sha256, row.esign_template_id, userId, now, userId, now),
        audit(c, now, 'esign.template_saved', row.id, {
          documentId: session.document_id, pages: row.page_count, boxes: boxes.length, summary: 'Signing template saved',
        }),
      ], 201, body, now)
      return replay ?? c.json(body, 201)
    } catch (error) {
      return conflictOn(error)
    }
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
    if (row.version !== input.version) {
      throw new ApiError('conflict', 'The template changed since you loaded it; reload and try again', undefined, { reason: 'stale_version' })
    }
    const statements: D1PreparedStatement[] = []
    const next: TemplateRow = { ...row, updated_by: c.get('auth').user.id, version: row.version + 1 }
    if (input.name !== undefined) next.name = input.name
    if (input.sessionId !== undefined) {
      const saved = await savedBoxes(c, deps, input.sessionId, 'template', await esignConnectionFor(c, deps), row.id)
      next.fields = JSON.stringify(saved.boxes)
      next.esign_template_id = saved.esignTemplateId
      statements.push(...useSession(c, saved.session, deps.now()))
    }
    const now = deps.now()
    next.updated_at = now
    if (input.archived !== undefined) next.archived_at = input.archived ? row.archived_at ?? now : null
    const action = input.sessionId !== undefined || input.name !== undefined ? 'esign.template_saved'
      : next.archived_at !== null ? 'esign.template_archived' : 'esign.template_restored'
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

  return routes
}
