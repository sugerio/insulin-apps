import { api, engine } from '#shared'
import { Hono, type Context } from 'hono'
import { RECEIVES_NOTICES_SQL } from '../lib/access/stakeholder-email.ts'
import { insertAudit, type AuditEntry } from '../lib/audit.ts'
import { freezeStatements } from '../lib/documents/freeze.ts'
import { DocumentStore } from '../lib/documents/store.ts'
import type { DocumentLinkRow, DocumentRow } from '../lib/documents/types.ts'
import { bytesToHex } from '../lib/encoding.ts'
import { uuidFromSeed } from '../lib/esign/envelopes.ts'
import { ApiError, clientIp, notFound, readJson, userAgent } from '../lib/http.ts'
import { commitIdempotent, prepareIdempotency } from '../lib/idempotency.ts'
import { invariantViolation } from '../lib/ledger/errors.ts'
import { prepareNotification } from '../lib/notifications/queue.ts'
import { mailOrganization } from '../lib/notifications/templates.ts'
import { userActorLabels } from '../lib/read/context.ts'
import { loadLedger } from '../lib/read/ledger.ts'
import { getOrgRow, orgLocalDate, type OrgRow } from '../lib/read/org.ts'
import { copyBPdf, printPack, type CopyBContent } from '../lib/tax/copy-b.ts'
import {
  accountNumber, chainViews, contentOf, correctionState, exportable, filed, freshForms, keptList, loadYear, needsCorrection,
  sameForm, stateToday, taxInputs, tinChangedSince, zeroedContent,
  type ChainView, type FormContent, type FreshForm, type RecordRow, type UploadRow, type YearData,
} from '../lib/tax/forms.ts'
import { headerMismatch, irisCsv, type IrisRow } from '../lib/tax/iris.ts'
import { openTaxId, taxIdRing, type TaxIdRow } from '../lib/tax/tax-ids.ts'
import { taxSettings } from './tax-ids.ts'
import type { AppDeps, AppEnv } from '../types.ts'

// The Tax forms page (docs/architecture.md, Form 3921), app admins only. Prepare writes a tax year's drafts from the
// ledger; Issue fixes the drafts that pass their checks, each with its Copy B (a frozen FORM_3921 document the holder
// sees), delivered electronically to holders who consented or on paper; Correct writes a CORRECTED form. Copy A goes
// to the IRS through the IRIS portal: the export makes the CSV of a year's originals, and the admin records each IRIS
// step, for exports and for corrections. A year handled outside Cap Table is marked, which keeps the ledger's list.

interface YearContext {
  org: OrgRow
  taxYear: number
  now: number
  today: string
  data: YearData
  views: ChainView[]
  fresh: Map<string, FreshForm>
  names: Map<string, string>
}

const CHANGED = 'The tax forms changed meanwhile; reload them and try again'

async function yearContext(c: Context<AppEnv>, deps: AppDeps, taxYear: number): Promise<YearContext> {
  const orgId = c.req.param('orgId')!
  const org = await getOrgRow(c.env.DB, orgId)
  if (!org) throw notFound()
  const now = deps.now()
  const today = orgLocalDate(org.timezone, now)
  const [ledger, inputs, data] = await Promise.all([loadLedger(c.env.DB, orgId), taxInputs(c.env.DB, org), loadYear(c.env.DB, orgId, taxYear)])
  const fresh = ledger ? freshForms(stateToday(ledger, today), taxYear, inputs) : []
  return {
    org, taxYear, now, today, data, views: chainViews(data),
    fresh: new Map(fresh.map((form) => [form.key, form])),
    names: new Map([...inputs.stakeholders].map(([id, person]) => [id, person.name])),
  }
}

function audit(c: Context<AppEnv>, now: number, orgId: string, action: string, targetType: string, targetId: string, details: Record<string, unknown>): AuditEntry {
  const auth = c.get('auth')
  return {
    occurredAt: now, orgId, actorUserId: auth.user.id, actorEmail: auth.user.email, authMethod: auth.authMethod, action,
    targetType, targetId, result: 'success', ip: clientIp(c), userAgent: userAgent(c), details,
  }
}

const activeOrg = (db: D1Database, orgId: string) =>
  db.prepare("INSERT INTO batch_assertions (ok) SELECT EXISTS (SELECT 1 FROM orgs WHERE id = ? AND status = 'active')").bind(orgId)
const changedOne = (db: D1Database) => db.prepare('INSERT INTO batch_assertions (ok) VALUES (changes() = 1)')

const violation = (code: string, message: string) => invariantViolation([{ code, message }])

function refuseMarked(ctx: YearContext) {
  if (ctx.data.mark) {
    throw violation('TAX_YEAR_MARKED', `Tax year ${ctx.taxYear} is marked as handled outside Cap Table (${ctx.data.mark.note}): clear the mark first`)
  }
}

/** Drafts are written only while their year is unmarked: a mark made meanwhile dropped them, and stands. */
const unmarked = (db: D1Database, orgId: string, taxYear: number) =>
  db.prepare('INSERT INTO batch_assertions (ok) SELECT NOT EXISTS (SELECT 1 FROM tax_year_marks WHERE org_id = ? AND tax_year = ?)').bind(orgId, taxYear)

/** A write the year's mark raced is refused as the mark's; any other failure is thrown as it is. */
async function refuseIfMarkedMeanwhile(c: Context<AppEnv>, deps: AppDeps, taxYear: number, error: unknown): Promise<never> {
  refuseMarked(await yearContext(c, deps, taxYear))
  throw error
}

const checksOf = (row: RecordRow) => JSON.parse(row.checks) as (typeof api.TAX_FORM_CHECKS)[number][]

// ---------------------------------------------------------------------------------------------------------------------
// Reading a year

async function latestConsents(db: D1Database, orgId: string): Promise<Map<string, { action: string; sha256: string | null }>> {
  const { results } = await db.prepare(
    `SELECT c.stakeholder_id, c.action, c.disclosure_sha256 FROM tax_form_consents c
     WHERE c.org_id = ?1 AND c.rowid = (SELECT MAX(rowid) FROM tax_form_consents l WHERE l.org_id = ?1 AND l.stakeholder_id = c.stakeholder_id)`,
  ).bind(orgId).all<{ stakeholder_id: string; action: string; disclosure_sha256: string | null }>()
  return new Map(results.map((row) => [row.stakeholder_id, { action: row.action, sha256: row.disclosure_sha256 }]))
}

function filingOf(view: ChainView): (typeof api.TAX_FORM_FILING)[number] {
  return filed(view) ? 'filed' : view.waiting ? 'in_upload' : 'not_filed'
}

async function yearResponse(c: Context<AppEnv>, ctx: YearContext): Promise<api.TaxFormsResponse> {
  const db = c.env.DB
  const settings = await taxSettings(db, ctx.org.id)
  const consents = await latestConsents(db, ctx.org.id)
  const byId = new Map(ctx.data.records.map((row) => [row.id, row]))
  const labels = await userActorLabels(db, [
    ...ctx.data.uploads.flatMap((row) => [row.created_by, row.updated_by]), ctx.data.mark?.marked_by ?? null,
  ], true)
  const forms: api.TaxForm[] = []
  for (const view of ctx.views) {
    for (const row of view.chain) {
      const content = contentOf(row)
      forms.push({
        id: row.id, taxYear: row.tax_year, status: row.status, stakeholderId: row.stakeholder_id,
        stakeholderName: content.recipient.name, exerciseTransactionId: row.exercise_transaction_id,
        accountNumber: row.account_number, correctsId: row.corrects_id, zeroed: row.zeroed === 1,
        boxes: content.boxes, recipientAddress: content.recipient.address, tinLast4: row.tin_last4, checks: checksOf(row),
        copyBDocumentId: row.copy_b_document_id, delivery: row.delivery, notifiedAt: row.notified_at, mailedAt: row.mailed_at,
        issuedAt: row.issued_at, filing: filingOf(view),
        needsCorrection: row.id === view.current.id ? needsCorrection(view, ctx.fresh.get(view.key)) : null,
        version: row.version,
      })
    }
  }
  const keys = new Set(ctx.views.map((view) => view.key))
  const drafts = new Map(ctx.views.filter((view) => view.head.status === 'draft').map((view) => [view.key, view.head]))
  const unprepared = [...ctx.fresh.values()].filter((form) => !keys.has(form.key) || (drafts.has(form.key) && !sameDraft(drafts.get(form.key)!, form))).length
    + [...drafts.keys()].filter((key) => !ctx.fresh.has(key)).length
  const mark = ctx.data.mark
  return api.taxFormsResponseSchema.parse({
    taxYear: ctx.taxYear,
    deadlines: engine.form3921Deadlines(ctx.taxYear),
    mark: mark ? {
      taxYear: mark.tax_year, note: mark.note, markedBy: mark.marked_by ? labels.get(mark.marked_by) ?? null : null,
      markedAt: mark.marked_at, acceptedAt: mark.accepted_at, acceptedNote: mark.accepted_note,
      kept: (JSON.parse(mark.kept) as unknown[]).length, changed: JSON.stringify(keptList([...ctx.fresh.values()])) !== mark.kept,
    } : null,
    unprepared: mark ? 0 : unprepared,
    forms,
    uploads: ctx.data.uploads.map((upload) => ({
      id: upload.id, taxYear: upload.tax_year, kind: upload.kind, count: upload.record_count, state: upload.state,
      receiptId: upload.receipt_id, note: upload.note,
      createdBy: upload.created_by ? labels.get(upload.created_by) ?? null : null, createdAt: upload.created_at,
      updatedBy: upload.updated_by ? labels.get(upload.updated_by) ?? null : null, updatedAt: upload.updated_at,
      records: ctx.data.results.filter((result) => result.upload_id === upload.id).map((result) => {
        const record = byId.get(result.record_id)!
        return {
          recordId: result.record_id, accountNumber: record.account_number, stakeholderName: contentOf(record).recipient.name,
          result: result.result, settledNote: result.settled_note,
        }
      }),
      version: upload.version,
    })),
    corrections: ctx.views.flatMap((view) => {
      const state = correctionState(view)
      return state === null ? [] : [{
        recordId: view.current.id, accountNumber: view.current.account_number, stakeholderName: contentOf(view.current).recipient.name,
        zeroed: view.current.zeroed === 1, state, uploadId: view.currentResult?.upload_id ?? null,
      }]
    }),
    settings,
    consents: settings.disclosure
      ? [...consents.values()].filter((answer) => answer.action === 'consent' && answer.sha256 === settings.disclosure!.sha256).length
      : 0,
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// Drafts

/** Whether a draft already says what the engine says now. */
function sameDraft(row: RecordRow, form: FreshForm): boolean {
  return row.content === JSON.stringify(form.content) && row.checks === JSON.stringify(form.checks) && row.tin_last4 === form.tinLast4
    && row.non_us === (form.nonUs ? 1 : 0) && row.stakeholder_id === form.stakeholderId && row.command_id === form.commandId
    && row.option_security_id === form.optionSecurityId
}

/** The statements that bring the year's drafts in line with the engine: new ones, refreshed ones, and gone ones. */
async function draftStatements(db: D1Database, ctx: YearContext): Promise<{ statements: D1PreparedStatement[]; created: number; refreshed: number; removed: number }> {
  const byKey = new Map(ctx.views.map((view) => [view.key, view]))
  const statements: D1PreparedStatement[] = []
  let created = 0, refreshed = 0, removed = 0
  for (const form of ctx.fresh.values()) {
    const view = byKey.get(form.key)
    if (!view) {
      // A Prepare running at the same moment may write the same draft: the chain's unique index keeps one.
      statements.push(db.prepare(
        `INSERT OR IGNORE INTO tax_form_records (id, org_id, tax_year, stakeholder_id, exercise_transaction_id, command_id,
           option_security_id, resulting_security_id, account_number, status, corrects_id, zeroed, content, tin_last4, non_us,
           checks, created_at, version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', NULL, 0, ?, ?, ?, ?, ?, 1)`,
      ).bind(crypto.randomUUID(), ctx.org.id, ctx.taxYear, form.stakeholderId, form.exerciseTransactionId, form.commandId,
        form.optionSecurityId, form.resultingSecurityId, await accountNumber(ctx.taxYear, form.exerciseTransactionId, form.resultingSecurityId),
        JSON.stringify(form.content), form.tinLast4, form.nonUs ? 1 : 0, JSON.stringify(form.checks), ctx.now))
      created += 1
    } else if (view.head.status === 'draft' && !sameDraft(view.head, form)) {
      statements.push(db.prepare(
        `UPDATE tax_form_records SET stakeholder_id = ?, command_id = ?, option_security_id = ?, content = ?, tin_last4 = ?,
           non_us = ?, checks = ?, version = version + 1
         WHERE org_id = ? AND id = ? AND status = 'draft' AND version = ?`,
      ).bind(form.stakeholderId, form.commandId, form.optionSecurityId, JSON.stringify(form.content), form.tinLast4, form.nonUs ? 1 : 0,
        JSON.stringify(form.checks), ctx.org.id, view.head.id, view.head.version))
      refreshed += 1
    }
  }
  for (const view of ctx.views) {
    if (view.head.status === 'draft' && !ctx.fresh.has(view.key)) {
      statements.push(db.prepare("DELETE FROM tax_form_records WHERE org_id = ? AND id = ? AND status = 'draft'").bind(ctx.org.id, view.head.id))
      removed += 1
    }
  }
  return { statements, created, refreshed, removed }
}

// ---------------------------------------------------------------------------------------------------------------------
// Issuing a form: its Copy B, delivery and record

interface Delivery {
  disclosureSha256: string | null
  consents: Map<string, { action: string; sha256: string | null }>
}

async function noticeAddresses(db: D1Database, orgId: string, stakeholderId: string): Promise<string[]> {
  const { results } = await db.prepare(
    `SELECT se.email FROM stakeholder_emails se
     WHERE se.org_id = ? AND se.stakeholder_id = ? AND se.removed_at IS NULL AND ${RECEIVES_NOTICES_SQL}
     ORDER BY se.created_at, se.id`,
  ).bind(orgId, stakeholderId).all<{ email: string }>()
  return [...new Set(results.map((row) => row.email.toLowerCase()))]
}

/**
 * The statements that issue one form: its Copy B (staged first, under an id that follows from the record, so a retry
 * stages it again), the document frozen with its TAX_FORM link to the holder, the record, and the holder's e-mail when
 * they consented to electronic statements under the disclosure now set and have an address for notices.
 */
async function issueStatements(
  c: Context<AppEnv>, ctx: YearContext, delivery: Delivery,
  record: { id: string; stakeholderId: string; accountNumber: string; content: FormContent; tinLast4: string | null; corrected: boolean },
): Promise<{ statements: D1PreparedStatement[]; documentId: string; delivery: 'electronic' | 'paper' }> {
  const db = c.env.DB
  const copyB: CopyBContent = {
    taxYear: ctx.taxYear, corrected: record.corrected, accountNumber: record.accountNumber,
    transferor: record.content.transferor,
    employee: { name: record.content.recipient.name, address: record.content.recipient.address, tinLast4: record.tinLast4 },
    boxes: record.content.boxes,
  }
  const pdf = await copyBPdf(copyB)
  const documentId = await uuidFromSeed(`tax-form-copy-b:${ctx.org.id}:${record.id}`)
  const linkId = await uuidFromSeed(`tax-form-copy-b-link:${ctx.org.id}:${record.id}`)
  const sha256 = bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', pdf)))
  const consoleOrganizationId = ctx.org.console_organization_id ?? ctx.org.id
  const store = new DocumentStore(db)
  await db.prepare('DELETE FROM document_upload_chunks WHERE org_id = ? AND document_id = ?').bind(ctx.org.id, documentId).run()
  await store.stage(consoleOrganizationId, ctx.org.id, documentId, pdf, ctx.now)
  const filename = `Form 3921 ${ctx.taxYear} ${record.accountNumber}${record.corrected ? ' (corrected)' : ''}.pdf`
  const description = `Form 3921 Copy B for tax year ${ctx.taxYear}, account number ${record.accountNumber}${record.corrected ? ', CORRECTED' : ''}, issued by Cap Table.`
  const document: DocumentRow = {
    id: documentId, org_id: ctx.org.id, filename, content_type: 'application/pdf', byte_size: pdf.byteLength, sha256,
    kind: 'FORM_3921', source: 'generated', holder_visible: 1, holder_published_at: null, holder_published_by: null,
    collection_id: null, version_label: null, supersedes_document_id: null, description, source_created_at: null,
    uploaded_by: null, created_at: ctx.now, updated_at: ctx.now, archived_at: null, version: 1, pulley_id: null,
    frozen_at: null, frozen_manifest_sha256: null, import_batch_id: null,
  }
  const link: DocumentLinkRow = {
    id: linkId, role: 'TAX_FORM', security_id: null, stakeholder_id: record.stakeholderId, stock_plan_id: null, stock_class_id: null,
    valuation_id: null, exercise_request_id: null, transaction_id: null, created_by: null, created_at: ctx.now,
    revoked_at: null, revoke_reason: null,
  }
  const freeze = await freezeStatements(db, document, [link], [], ctx.now)
  const answer = delivery.consents.get(record.stakeholderId)
  const addresses = await noticeAddresses(db, ctx.org.id, record.stakeholderId)
  const electronic = delivery.disclosureSha256 !== null && answer?.action === 'consent' && answer.sha256 === delivery.disclosureSha256 && addresses.length > 0
  const statements = [
    db.prepare(
      `INSERT INTO documents (id, org_id, filename, content_type, byte_size, sha256, kind, source, holder_visible, description, created_at, updated_at)
       VALUES (?, ?, ?, 'application/pdf', ?, ?, 'FORM_3921', 'generated', 1, ?, ?, ?)`,
    ).bind(documentId, ctx.org.id, filename, pdf.byteLength, sha256, description, ctx.now, ctx.now),
    ...store.finalizeStatements(consoleOrganizationId, ctx.org.id, documentId, pdf.byteLength, ctx.now),
    db.prepare(
      "INSERT INTO document_links (id, org_id, document_id, role, stakeholder_id, created_by, created_at) VALUES (?, ?, ?, 'TAX_FORM', ?, NULL, ?)",
    ).bind(linkId, ctx.org.id, documentId, record.stakeholderId, ctx.now),
    ...freeze.statements,
  ]
  if (electronic) {
    for (const email of addresses) {
      statements.push(prepareNotification(db, ctx.now, {
        orgId: ctx.org.id, type: 'tax_form.ready', toEmail: email,
        params: { organization: mailOrganization(ctx.org.display_name), taxYear: ctx.taxYear, corrected: record.corrected },
        dedupeKey: `tax-form-ready:${record.id}:${email}`, relatedType: 'tax_form', relatedId: record.id, stillAddressOf: record.stakeholderId,
      }).statement)
    }
  }
  return { statements, documentId, delivery: electronic ? 'electronic' : 'paper' }
}

async function deliveryOf(db: D1Database, orgId: string): Promise<Delivery> {
  const settings = await taxSettings(db, orgId)
  return { disclosureSha256: settings.disclosure?.sha256 ?? null, consents: await latestConsents(db, orgId) }
}

// ---------------------------------------------------------------------------------------------------------------------
// IRIS uploads

const IRIS_STATES = new Set<string>(['accepted', 'accepted_with_errors', 'partly_accepted', 'rejected'])

/** Each record's result when an upload is recorded in a state; `marked` names the records in error or rejected. */
function resultFor(state: api.TaxFormUpload['state'], marked: Map<string, 'error' | 'rejected'>, recordId: string): (typeof api.TAX_FORM_RECORD_RESULTS)[number] {
  if (state === 'not_uploaded') return 'not_uploaded'
  if (state === 'submitted' || state === 'pending') return 'pending'
  if (state === 'rejected') return 'rejected'
  if (state === 'accepted') return 'accepted'
  return marked.get(recordId) ?? 'accepted'
}

/** The account numbers of later uploads' records of the same chains, still in play (neither not uploaded nor rejected). */
function laterHolders(ctx: YearContext, upload: UploadRow): string[] {
  const chainOf = new Map(ctx.views.flatMap((view) => view.chain.map((row) => [row.id, view] as const)))
  const mine = new Set(ctx.data.results.filter((row) => row.upload_id === upload.id).map((row) => chainOf.get(row.record_id)!.key))
  const later = new Map(ctx.data.uploads.filter((row) => row.seq > upload.seq && row.state !== 'not_uploaded' && row.state !== 'rejected').map((row) => [row.id, row]))
  const accounts = new Set<string>()
  for (const result of ctx.data.results) {
    const view = chainOf.get(result.record_id)!
    if (later.has(result.upload_id) && mine.has(view.key)) accounts.add(view.head.account_number)
  }
  return [...accounts].sort()
}

function contentDisposition(filename: string): string {
  const encoded = encodeURIComponent(filename).replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)
  return `attachment; filename*=UTF-8''${encoded}`
}

function fileHeaders(type: string, filename: string): HeadersInit {
  return {
    'Content-Type': type,
    'Content-Disposition': contentDisposition(filename),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "sandbox; default-src 'none'",
  }
}

async function documentBytes(db: D1Database, orgId: string, documentId: string): Promise<Uint8Array> {
  const row = await db.prepare('SELECT byte_size FROM documents WHERE org_id = ? AND id = ?').bind(orgId, documentId).first<{ byte_size: number }>()
  if (!row) throw new ApiError('internal', 'A Copy B is missing')
  return new Uint8Array(await new Response(new DocumentStore(db).stream(orgId, documentId, row.byte_size)).arrayBuffer())
}

async function recordOf(db: D1Database, orgId: string, id: string): Promise<RecordRow> {
  if (!api.uuidSchema.safeParse(id).success) throw notFound('Form not found')
  const row = await db.prepare('SELECT * FROM tax_form_records WHERE org_id = ? AND id = ?').bind(orgId, id).first<RecordRow>()
  if (!row) throw notFound('Form not found')
  return row
}

// ---------------------------------------------------------------------------------------------------------------------
// The routes

export function taxFormRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>()
  const answer = (taxYear: number, changed: number): api.TaxFormsActionResponse => ({ taxYear, changed })

  routes.get('/tax-forms', async (c) => {
    const query = api.taxFormsQuerySchema.safeParse(c.req.query())
    if (!query.success) throw new ApiError('validation_failed', 'Choose a tax year', [{ path: 'taxYear', message: 'Use a year from 2000 to 2100' }])
    return c.json(await yearResponse(c, await yearContext(c, deps, query.data.taxYear)), 200, { 'Cache-Control': 'no-store' })
  })

  routes.post('/tax-forms/prepare', async (c) => {
    const orgId = c.req.param('orgId')!
    const body = await readJson(c, api.taxYearRequestSchema)
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/tax-forms/prepare', body)
    if (mutation.replay) return mutation.replay
    const ctx = await yearContext(c, deps, body.taxYear)
    refuseMarked(ctx)
    const drafts = await draftStatements(c.env.DB, ctx)
    const result = answer(body.taxYear, drafts.created + drafts.refreshed + drafts.removed)
    const replay = await commitIdempotent(c.env.DB, mutation, [
      activeOrg(c.env.DB, orgId),
      unmarked(c.env.DB, orgId, body.taxYear),
      ...drafts.statements,
      insertAudit(c.env.DB, audit(c, ctx.now, orgId, 'tax_forms.prepared', 'org', orgId, {
        taxYear: body.taxYear, created: drafts.created, refreshed: drafts.refreshed, removed: drafts.removed,
      })),
    ], 200, result, ctx.now).catch((error: unknown) => refuseIfMarkedMeanwhile(c, deps, body.taxYear, error))
    return replay ?? c.json(result)
  })

  routes.post('/tax-forms/issue', async (c) => {
    const orgId = c.req.param('orgId')!
    const db = c.env.DB
    const body = await readJson(c, api.confirmedTaxYearRequestSchema)
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/tax-forms/issue', body)
    if (mutation.replay) return mutation.replay
    let ctx = await yearContext(c, deps, body.taxYear)
    refuseMarked(ctx)
    // What is issued is what the ledger says now: the drafts are refreshed first.
    const drafts = await draftStatements(db, ctx)
    if (drafts.statements.length > 0) {
      await db.batch([activeOrg(db, orgId), unmarked(db, orgId, body.taxYear), ...drafts.statements])
        .catch((error: unknown) => refuseIfMarkedMeanwhile(c, deps, body.taxYear, error))
      ctx = await yearContext(c, deps, body.taxYear)
    }
    const pending = ctx.views.filter((view) => view.head.status === 'draft')
    if (pending.length === 0) throw violation('TAX_FORMS_NOT_PREPARED', `There are no drafts to issue for ${body.taxYear}`)
    const ready = pending.filter((view) => checksOf(view.head).length === 0)
    const slice = ready.slice(0, api.TAX_FORMS_ISSUED_PER_CALL)
    const delivery = await deliveryOf(db, orgId)
    const actor = c.get('auth').user.id
    for (const view of slice) {
      const record = view.head
      const issued = await issueStatements(c, ctx, delivery, {
        id: record.id, stakeholderId: record.stakeholder_id, accountNumber: record.account_number, content: contentOf(record),
        tinLast4: record.tin_last4, corrected: false,
      })
      await db.batch([
        activeOrg(db, orgId),
        ...issued.statements,
        db.prepare(
          `UPDATE tax_form_records SET status = 'issued', issued_at = ?, issued_by = ?, copy_b_document_id = ?, delivery = ?,
             notified_at = ?, version = version + 1
           WHERE org_id = ? AND id = ? AND status = 'draft' AND version = ?`,
        ).bind(ctx.now, actor, issued.documentId, issued.delivery, issued.delivery === 'electronic' ? ctx.now : null, orgId, record.id, record.version),
        changedOne(db),
      ])
    }
    const result: api.IssueTaxFormsResponse = { taxYear: body.taxYear, changed: slice.length, remaining: ready.length - slice.length }
    const replay = await commitIdempotent(db, mutation, [
      activeOrg(db, orgId),
      insertAudit(db, audit(c, ctx.now, orgId, 'tax_forms.issued', 'org', orgId, {
        taxYear: body.taxYear, count: slice.length, recordIds: slice.map((view) => view.head.id), held: pending.length - ready.length,
      })),
    ], 200, result, ctx.now)
    return replay ?? c.json(result)
  })

  routes.post('/tax-forms/:id/correct', async (c) => {
    const orgId = c.req.param('orgId')!
    const db = c.env.DB
    const target = await recordOf(db, orgId, c.req.param('id')!)
    const body = await readJson(c, api.taxFormVersionRequestSchema)
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/tax-forms/:id/correct', { id: target.id, ...body })
    if (mutation.replay) return mutation.replay
    const ctx = await yearContext(c, deps, target.tax_year)
    refuseMarked(ctx)
    const view = ctx.views.find((candidate) => candidate.chain.some((row) => row.id === target.id))!
    const current = view.current
    if (current.id !== target.id || current.status !== 'issued' || current.version !== body.version) {
      throw new ApiError('conflict', CHANGED, undefined, { reason: 'stale_version' })
    }
    const fresh = ctx.fresh.get(view.key)
    let content: FormContent, tinLast4: string | null, zeroed: boolean
    if (fresh === undefined) {
      // Its exercise is gone (reversed): the IRS's remedy is a CORRECTED form with zero amounts.
      if (current.zeroed === 1) throw violation('TAX_FORM_UNCHANGED', 'This form already has zero amounts')
      content = zeroedContent(contentOf(current))
      tinLast4 = current.tin_last4
      zeroed = true
    } else {
      if (current.zeroed === 0 && sameForm(current, fresh)) {
        throw violation('TAX_FORM_UNCHANGED', 'Nothing on this form changed: settle an IRIS error with a note instead')
      }
      const checks = fresh.checks
      if (checks.length > 0) throw violation('TAX_FORM_CHECKS', `Fix this first: ${checks.map((check) => api.TAX_FORM_CHECK_LABELS[check]).join('; ')}`)
      content = fresh.content
      tinLast4 = fresh.tinLast4
      zeroed = false
    }
    const id = crypto.randomUUID()
    const issued = await issueStatements(c, ctx, await deliveryOf(db, orgId), {
      id, stakeholderId: current.stakeholder_id, accountNumber: current.account_number, content, tinLast4, corrected: true,
    })
    const result = answer(target.tax_year, 1)
    const actor = c.get('auth').user.id
    const replay = await commitIdempotent(db, mutation, [
      activeOrg(db, orgId),
      ...issued.statements,
      // The correction first: it may correct only an issued form, which the next statement then supersedes.
      db.prepare(
        `INSERT INTO tax_form_records (id, org_id, tax_year, stakeholder_id, exercise_transaction_id, command_id, option_security_id,
           resulting_security_id, account_number, status, corrects_id, zeroed, content, tin_last4, non_us, checks, copy_b_document_id,
           delivery, notified_at, created_at, issued_at, issued_by, version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'issued', ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?, ?, 1)`,
      ).bind(id, orgId, current.tax_year, current.stakeholder_id, current.exercise_transaction_id, fresh?.commandId ?? current.command_id,
        fresh?.optionSecurityId ?? current.option_security_id, current.resulting_security_id, current.account_number, current.id,
        zeroed ? 1 : 0, JSON.stringify(content), tinLast4, fresh ? (fresh.nonUs ? 1 : 0) : current.non_us, issued.documentId,
        issued.delivery, issued.delivery === 'electronic' ? ctx.now : null, ctx.now, ctx.now, actor),
      db.prepare("UPDATE tax_form_records SET status = 'superseded', version = version + 1 WHERE org_id = ? AND id = ? AND status = 'issued' AND version = ?")
        .bind(orgId, current.id, current.version),
      changedOne(db),
      insertAudit(db, audit(c, ctx.now, orgId, 'tax_form.corrected', 'tax_form', id, { correctsId: current.id, zeroed, taxYear: current.tax_year })),
    ], 200, result, ctx.now)
    return replay ?? c.json(result)
  })

  routes.post('/tax-forms/:id/mailed', async (c) => {
    const orgId = c.req.param('orgId')!
    const db = c.env.DB
    const record = await recordOf(db, orgId, c.req.param('id')!)
    const body = await readJson(c, api.taxFormVersionRequestSchema)
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/tax-forms/:id/mailed', { id: record.id, ...body })
    if (mutation.replay) return mutation.replay
    if (record.version !== body.version) throw new ApiError('conflict', CHANGED, undefined, { reason: 'stale_version' })
    if (record.delivery !== 'paper' || record.mailed_at !== null) {
      throw new ApiError('conflict', record.mailed_at !== null ? 'Its mailing is already recorded' : 'Only a paper Copy B is mailed', undefined, { reason: 'state_changed' })
    }
    const now = deps.now()
    const result = answer(record.tax_year, 1)
    const replay = await commitIdempotent(db, mutation, [
      activeOrg(db, orgId),
      db.prepare('UPDATE tax_form_records SET mailed_at = ?, mailed_by = ?, version = version + 1 WHERE org_id = ? AND id = ? AND version = ? AND mailed_at IS NULL')
        .bind(now, c.get('auth').user.id, orgId, record.id, record.version),
      changedOne(db),
      insertAudit(db, audit(c, now, orgId, 'tax_form.mailed', 'tax_form', record.id, { taxYear: record.tax_year })),
    ], 200, result, now)
    return replay ?? c.json(result)
  })

  routes.get('/tax-forms/print-pack', async (c) => {
    const orgId = c.req.param('orgId')!
    const db = c.env.DB
    const query = api.taxFormPrintPackQuerySchema.safeParse(c.req.query())
    if (!query.success) throw new ApiError('validation_failed', 'Choose a tax year', [{ path: 'taxYear', message: 'Use a year from 2000 to 2100' }])
    const ids = query.data.ids?.split(',').map((id) => id.trim()).filter(Boolean)
    if (ids?.some((id) => !api.uuidSchema.safeParse(id).success)) throw new ApiError('validation_failed', 'Name forms by their ids')
    const { results } = await db.prepare(
      ids
        ? `SELECT * FROM tax_form_records WHERE org_id = ? AND tax_year = ? AND copy_b_document_id IS NOT NULL AND id IN (SELECT value FROM json_each(?))
           ORDER BY json_extract(content, '$.recipient.name'), account_number, created_at`
        : `SELECT * FROM tax_form_records WHERE org_id = ? AND tax_year = ? AND status = 'issued' AND delivery = 'paper' AND mailed_at IS NULL
           ORDER BY json_extract(content, '$.recipient.name'), account_number, created_at`,
    ).bind(...(ids ? [orgId, query.data.taxYear, JSON.stringify(ids)] : [orgId, query.data.taxYear])).all<RecordRow>()
    if (results.length === 0) throw notFound(`No paper forms to print for ${query.data.taxYear}`)
    const parts: Uint8Array[] = []
    for (const row of results) parts.push(await documentBytes(db, orgId, row.copy_b_document_id!))
    const pdf = await printPack(parts)
    return new Response(pdf, { status: 200, headers: fileHeaders('application/pdf', `Form 3921 ${query.data.taxYear} print pack.pdf`) })
  })

  routes.post('/tax-forms/export', async (c) => {
    const orgId = c.req.param('orgId')!
    const db = c.env.DB
    const body = await readJson(c, api.exportTaxFormsRequestSchema)
    const ctx = await yearContext(c, deps, body.taxYear)
    refuseMarked(ctx)
    const mismatch = headerMismatch(body.templateHeader)
    if (mismatch) throw violation('TAX_TEMPLATE_MISMATCH', `The IRS template doesn't match the export: ${mismatch}. The export's columns need updating first`)
    if (ctx.data.uploads.some((upload) => upload.kind === 'export' && (upload.state === 'pending' || upload.state === 'submitted'))) {
      throw violation('TAX_UPLOAD_WAITING', `An earlier export for ${body.taxYear} has no IRIS status yet: record it (or mark it not uploaded) first`)
    }
    const originals = ctx.views.filter(exportable).map((view) => view.current)
    if (originals.length === 0) throw violation('TAX_EXPORT_EMPTY', `No form for ${body.taxYear} is waiting to be filed`)
    const ring = await taxIdRing(c.env.CAPTABLE_SEAL_KEY)
    const { results: tins } = await db.prepare('SELECT * FROM stakeholder_tax_ids WHERE org_id = ? AND stakeholder_id IN (SELECT value FROM json_each(?))')
      .bind(orgId, JSON.stringify([...new Set(originals.map((row) => row.stakeholder_id))])).all<TaxIdRow>()
    const byStakeholder = new Map(tins.map((row) => [row.stakeholder_id, row]))
    const rows: IrisRow[] = []
    const problems: string[] = []
    for (const record of originals) {
      const tin = byStakeholder.get(record.stakeholder_id)
      const name = contentOf(record).recipient.name
      // The form went out with the tax id it names: a changed one needs a correction first, a missing one entering again;
      // never a guess.
      if (!tin) {
        problems.push(`${record.account_number} (${name}): no tax id is on file for them, so enter it again`)
        continue
      }
      if (tin.last4 !== record.tin_last4 || tinChangedSince(record, tin.replaced_at)) {
        problems.push(`${record.account_number} (${name}): its tax id changed since it was issued, so correct it first`)
        continue
      }
      try {
        rows.push({ taxYear: record.tax_year, accountNumber: record.account_number, content: contentOf(record), tin: await openTaxId(ring, tin), tinKind: tin.kind })
      } catch {
        problems.push(`${record.account_number} (${name}): its tax id doesn't open with Cap Table's credential key`)
      }
    }
    if (problems.length > 0) throw invariantViolation(problems.slice(0, 20).map((message) => ({ code: 'TAX_ID_UNREADABLE', message })))
    const uploadId = crypto.randomUUID()
    const actor = c.get('auth').user.id
    await db.batch([
      activeOrg(db, orgId),
      // Two exports at once: the second finds the first waiting and writes nothing.
      db.prepare(
        `INSERT INTO tax_form_uploads (id, org_id, tax_year, kind, record_count, state, receipt_id, note, created_by, created_at, updated_by, updated_at, version)
         SELECT ?, ?, ?, 'export', ?, 'pending', NULL, NULL, ?, ?, ?, ?, 1
         WHERE NOT EXISTS (SELECT 1 FROM tax_form_uploads WHERE org_id = ? AND tax_year = ? AND kind = 'export' AND state IN ('pending', 'submitted'))`,
      ).bind(uploadId, orgId, body.taxYear, originals.length, actor, ctx.now, actor, ctx.now, orgId, body.taxYear),
      changedOne(db),
      ...originals.map((record) => db.prepare(
        "INSERT INTO tax_form_upload_records (org_id, upload_id, record_id, result) VALUES (?, ?, ?, 'pending')",
      ).bind(orgId, uploadId, record.id)),
      insertAudit(db, audit(c, ctx.now, orgId, 'tax_forms.exported', 'tax_form_upload', uploadId, { taxYear: body.taxYear, count: originals.length })),
    ])
    return new Response(irisCsv(rows), { status: 200, headers: fileHeaders('text/csv', `Form 3921 ${body.taxYear} IRIS.csv`) })
  })

  routes.post('/tax-form-uploads/:id/status', async (c) => {
    const orgId = c.req.param('orgId')!
    const db = c.env.DB
    const id = c.req.param('id')!
    if (!api.uuidSchema.safeParse(id).success) throw notFound('Upload not found')
    const upload = await db.prepare('SELECT *, rowid AS seq FROM tax_form_uploads WHERE org_id = ? AND id = ?').bind(orgId, id).first<UploadRow>()
    if (!upload) throw notFound('Upload not found')
    const body = await readJson(c, api.recordUploadRequestSchema)
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/tax-form-uploads/:id/status', { id, ...body })
    if (mutation.replay) return mutation.replay
    if (upload.version !== body.version) throw new ApiError('conflict', CHANGED, undefined, { reason: 'stale_version' })
    const ctx = await yearContext(c, deps, upload.tax_year)
    const from = upload.state
    const to = body.state
    const step = (message: string) => violation('TAX_UPLOAD_STEP', message)
    if (to === from) throw step(`It is already recorded as ${api.TAX_FORM_UPLOAD_STATE_LABELS[to].toLowerCase()}`)
    if (to === 'not_uploaded' && upload.receipt_id !== null) throw step('An upload with an IRIS receipt id was uploaded: record IRIS\'s status instead')
    if (to === 'submitted') {
      if (from !== 'pending' && from !== 'not_uploaded') throw step('It already has IRIS\'s answer: record a later status instead')
      if (!body.receiptId) throw new ApiError('validation_failed', 'Enter the receipt id IRIS gave', [{ path: 'receiptId', message: 'Enter the receipt id IRIS gave' }])
    } else if (body.receiptId !== undefined) {
      throw new ApiError('validation_failed', 'A receipt id goes with "submitted" only', [{ path: 'receiptId', message: 'A receipt id goes with "submitted" only' }])
    }
    if (IRIS_STATES.has(to) && upload.receipt_id === null) throw step('Record it as submitted, with the receipt id IRIS gave, first')
    const held = new Set(ctx.data.results.filter((row) => row.upload_id === upload.id).map((row) => row.record_id))
    const marked = new Map((body.records ?? []).map((row) => [row.recordId, row.result]))
    if (to === 'accepted_with_errors' || to === 'partly_accepted') {
      if ([...marked.keys()].some((recordId) => !held.has(recordId))) throw new ApiError('validation_failed', 'Mark only forms this upload held')
      const wanted = to === 'accepted_with_errors' ? 'error' : 'rejected'
      if (![...marked.values()].includes(wanted)) {
        throw new ApiError('validation_failed', to === 'accepted_with_errors' ? 'Mark the forms IRIS found errors in' : 'Mark the forms IRIS rejected')
      }
    } else if (marked.size > 0) {
      throw new ApiError('validation_failed', 'Forms are marked only for "accepted with errors" or "partly accepted"')
    }
    // Replacing a recorded answer: refused while a later upload still holds one of the same chains.
    if (from !== 'pending' && from !== 'submitted') {
      const holders = laterHolders(ctx, upload)
      if (holders.length > 0) {
        throw violation('TAX_UPLOAD_LATER_HOLDS', `A later upload holds the forms with account numbers ${holders.join(', ')}: settle it first`)
      }
    }
    const now = ctx.now
    const actor = c.get('auth').user.id
    const result = answer(upload.tax_year, held.size)
    const replay = await commitIdempotent(db, mutation, [
      activeOrg(db, orgId),
      db.prepare(
        `UPDATE tax_form_uploads SET state = ?, receipt_id = COALESCE(receipt_id, ?), note = ?, updated_by = ?, updated_at = ?, version = version + 1
         WHERE org_id = ? AND id = ? AND version = ?`,
      ).bind(to, body.receiptId ?? null, body.note, actor, now, orgId, upload.id, upload.version),
      changedOne(db),
      ...[...held].map((recordId) => db.prepare(
        `UPDATE tax_form_upload_records SET result = ?, settled_note = NULL, settled_by = NULL, settled_at = NULL
         WHERE org_id = ? AND upload_id = ? AND record_id = ?`,
      ).bind(resultFor(to, marked, recordId), orgId, upload.id, recordId)),
      insertAudit(db, audit(c, now, orgId, 'tax_form_upload.recorded', 'tax_form_upload', upload.id, {
        taxYear: upload.tax_year, kind: upload.kind, from, to, ...(body.receiptId ? { receiptId: body.receiptId } : {}),
        errors: [...marked.values()].filter((value) => value === 'error').length,
        rejected: to === 'rejected' ? held.size : [...marked.values()].filter((value) => value === 'rejected').length,
      })),
    ], 200, result, now)
    return replay ?? c.json(result)
  })

  routes.post('/tax-forms/:id/submit-correction', async (c) => {
    const orgId = c.req.param('orgId')!
    const db = c.env.DB
    const record = await recordOf(db, orgId, c.req.param('id')!)
    const body = await readJson(c, api.submitCorrectionRequestSchema)
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/tax-forms/:id/submit-correction', { id: record.id, ...body })
    if (mutation.replay) return mutation.replay
    const ctx = await yearContext(c, deps, record.tax_year)
    const view = ctx.views.find((candidate) => candidate.chain.some((row) => row.id === record.id))!
    const state = correctionState(view)
    if (state === null || view.current.id !== record.id) {
      throw violation('TAX_CORRECTION_NOT_LISTED', 'Only a filed form\'s current correction is submitted to IRIS: an unfiled one goes in the next export')
    }
    if (view.waiting) throw violation('TAX_UPLOAD_WAITING', 'An earlier submission of this form waits for IRIS\'s status: record it first')
    const uploadId = crypto.randomUUID()
    const actor = c.get('auth').user.id
    const result = answer(record.tax_year, 1)
    const replay = await commitIdempotent(db, mutation, [
      activeOrg(db, orgId),
      db.prepare(
        `INSERT INTO tax_form_uploads (id, org_id, tax_year, kind, record_count, state, receipt_id, note, created_by, created_at, updated_by, updated_at, version)
         VALUES (?, ?, ?, 'correction', 1, 'submitted', ?, ?, ?, ?, ?, ?, 1)`,
      ).bind(uploadId, orgId, record.tax_year, body.receiptId, body.note, actor, ctx.now, actor, ctx.now),
      // No other submission of the chain may be waiting by now.
      db.prepare(
        `INSERT INTO batch_assertions (ok) SELECT NOT EXISTS (
           SELECT 1 FROM tax_form_upload_records r WHERE r.org_id = ? AND r.result = 'pending' AND r.record_id IN (SELECT value FROM json_each(?)))`,
      ).bind(orgId, JSON.stringify(view.chain.map((row) => row.id))),
      db.prepare("INSERT INTO tax_form_upload_records (org_id, upload_id, record_id, result) VALUES (?, ?, ?, 'pending')").bind(orgId, uploadId, record.id),
      insertAudit(db, audit(c, ctx.now, orgId, 'tax_form_correction.submitted', 'tax_form_upload', uploadId, {
        taxYear: record.tax_year, recordId: record.id, receiptId: body.receiptId, zeroed: record.zeroed === 1,
      })),
    ], 200, result, ctx.now)
    return replay ?? c.json(result)
  })

  routes.post('/tax-form-uploads/:uploadId/records/:id/settle', async (c) => {
    const orgId = c.req.param('orgId')!
    const db = c.env.DB
    const uploadId = c.req.param('uploadId')!
    const recordId = c.req.param('id')!
    if (!api.uuidSchema.safeParse(uploadId).success || !api.uuidSchema.safeParse(recordId).success) throw notFound()
    const body = await readJson(c, api.settleRecordRequestSchema)
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/tax-form-uploads/:uploadId/records/:id/settle', { uploadId, recordId, ...body })
    if (mutation.replay) return mutation.replay
    const row = await db.prepare(
      `SELECT r.result, r.settled_at, u.tax_year FROM tax_form_upload_records r JOIN tax_form_uploads u ON u.org_id = r.org_id AND u.id = r.upload_id
       WHERE r.org_id = ? AND r.upload_id = ? AND r.record_id = ?`,
    ).bind(orgId, uploadId, recordId).first<{ result: string; settled_at: number | null; tax_year: number }>()
    if (!row) throw notFound('Form not found in this upload')
    if (row.result !== 'error' || row.settled_at !== null) throw violation('TAX_ERROR_NOT_OPEN', 'Only an open IRIS error is settled')
    const now = deps.now()
    const result = answer(row.tax_year, 1)
    const replay = await commitIdempotent(db, mutation, [
      activeOrg(db, orgId),
      db.prepare(
        `UPDATE tax_form_upload_records SET settled_note = ?, settled_by = ?, settled_at = ?
         WHERE org_id = ? AND upload_id = ? AND record_id = ? AND result = 'error' AND settled_at IS NULL`,
      ).bind(body.note, c.get('auth').user.id, now, orgId, uploadId, recordId),
      changedOne(db),
      insertAudit(db, audit(c, now, orgId, 'tax_form_error.settled', 'tax_form', recordId, { taxYear: row.tax_year, uploadId })),
    ], 200, result, now)
    return replay ?? c.json(result)
  })

  routes.post('/tax-years/mark', async (c) => {
    const orgId = c.req.param('orgId')!
    const db = c.env.DB
    const body = await readJson(c, api.markTaxYearRequestSchema)
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/tax-years/mark', body)
    if (mutation.replay) return mutation.replay
    const ctx = await yearContext(c, deps, body.taxYear)
    refuseMarked(ctx)
    if (ctx.data.records.some((row) => row.status !== 'draft') || ctx.data.uploads.length > 0) {
      throw violation('TAX_YEAR_HAS_FORMS', `Forms for ${body.taxYear} were issued here: correct them here instead`)
    }
    const fresh = [...ctx.fresh.values()]
    const kept = JSON.stringify(keptList(fresh))
    const drafts = ctx.data.records.length
    const result = answer(body.taxYear, drafts)
    const replay = await commitIdempotent(db, mutation, [
      activeOrg(db, orgId),
      db.prepare("DELETE FROM tax_form_records WHERE org_id = ? AND tax_year = ? AND status = 'draft'").bind(orgId, body.taxYear),
      db.prepare(
        `INSERT INTO tax_year_marks (org_id, tax_year, note, kept, named_holders, marked_by, marked_at, version)
         SELECT ?, ?, ?, ?, ?, ?, ?, 1
         WHERE NOT EXISTS (SELECT 1 FROM tax_form_records WHERE org_id = ? AND tax_year = ? AND status <> 'draft')
           AND NOT EXISTS (SELECT 1 FROM tax_form_uploads WHERE org_id = ? AND tax_year = ?)`,
      ).bind(orgId, body.taxYear, body.note, kept, JSON.stringify([...new Set(fresh.map((form) => form.stakeholderId))].sort()),
        c.get('auth').user.id, ctx.now, orgId, body.taxYear, orgId, body.taxYear),
      changedOne(db),
      insertAudit(db, audit(c, ctx.now, orgId, 'tax_year.marked', 'org', orgId, { taxYear: body.taxYear, kept: fresh.length, draftsDropped: drafts })),
    ], 200, result, ctx.now)
    return replay ?? c.json(result)
  })

  routes.post('/tax-years/accept', async (c) => {
    const orgId = c.req.param('orgId')!
    const db = c.env.DB
    const body = await readJson(c, api.markTaxYearRequestSchema)
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/tax-years/accept', body)
    if (mutation.replay) return mutation.replay
    const ctx = await yearContext(c, deps, body.taxYear)
    const mark = ctx.data.mark
    if (!mark) throw violation('TAX_YEAR_NOT_MARKED', `Tax year ${body.taxYear} isn't marked as handled outside Cap Table`)
    const fresh = [...ctx.fresh.values()]
    // The mark keeps every holder an earlier list named: their tax ids' clock runs from this year too.
    const named = [...new Set([...(JSON.parse(mark.named_holders) as string[]), ...fresh.map((form) => form.stakeholderId)])].sort()
    const result = answer(body.taxYear, fresh.length)
    const replay = await commitIdempotent(db, mutation, [
      activeOrg(db, orgId),
      db.prepare(
        `UPDATE tax_year_marks SET kept = ?, named_holders = ?, accepted_by = ?, accepted_at = ?, accepted_note = ?, version = version + 1
         WHERE org_id = ? AND tax_year = ? AND version = ?`,
      ).bind(JSON.stringify(keptList(fresh)), JSON.stringify(named), c.get('auth').user.id, ctx.now, body.note, orgId, body.taxYear, mark.version),
      changedOne(db),
      insertAudit(db, audit(c, ctx.now, orgId, 'tax_year.accepted', 'org', orgId, { taxYear: body.taxYear, kept: fresh.length })),
    ], 200, result, ctx.now)
    return replay ?? c.json(result)
  })

  routes.post('/tax-years/clear', async (c) => {
    const orgId = c.req.param('orgId')!
    const db = c.env.DB
    const body = await readJson(c, api.confirmedTaxYearRequestSchema)
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/tax-years/clear', body)
    if (mutation.replay) return mutation.replay
    const mark = await db.prepare('SELECT version FROM tax_year_marks WHERE org_id = ? AND tax_year = ?').bind(orgId, body.taxYear).first<{ version: number }>()
    if (!mark) throw violation('TAX_YEAR_NOT_MARKED', `Tax year ${body.taxYear} isn't marked as handled outside Cap Table`)
    const now = deps.now()
    const result = answer(body.taxYear, 1)
    const replay = await commitIdempotent(db, mutation, [
      activeOrg(db, orgId),
      db.prepare('DELETE FROM tax_year_marks WHERE org_id = ? AND tax_year = ? AND version = ?').bind(orgId, body.taxYear, mark.version),
      changedOne(db),
      insertAudit(db, audit(c, now, orgId, 'tax_year.cleared', 'org', orgId, { taxYear: body.taxYear })),
    ], 200, result, now)
    return replay ?? c.json(result)
  })

  return routes
}
