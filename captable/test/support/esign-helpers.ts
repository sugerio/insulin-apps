import { PDFDocument } from 'pdf-lib'
import { expect } from 'vitest'
import type { api } from '../../src/app/shared/index.ts'
import { DocumentStore } from '../../src/app/server/lib/documents/store.ts'
import type { EsignEnv } from '../../src/app/server/lib/esign/connection.ts'
import { appRequestWithDatabase } from './server-harness.ts'
import type { LedgerHarness } from './ledger-helpers.ts'
import { CLIENT_ID, CLIENT_SECRET, type FakeEsign, type FakeField } from './fake-esign.ts'

// What the e-signature tests share: calls to Cap Table with the fake Esign as the platform's, the company connected to
// it, PDFs and documents, and signing templates made the way a person makes them.

export const rect = (y: number) => ({ x: 0.1, y, width: 0.3, height: 0.05 })
/** Both parties' signature and date boxes on page 2, and the holder's name on page 1. */
export const FIELDS: FakeField[] = [
  { type: 'Prefill', role: '', page: 1, required: true, rect: rect(0.1), name: 'holder.name', label: 'Holder name' },
  { type: 'Signature', role: 'holder', page: 2, required: true, rect: rect(0.5) },
  { type: 'Date signed', role: 'holder', page: 2, required: true, rect: rect(0.6) },
  { type: 'Signature', role: 'company', page: 2, required: true, rect: rect(0.7) },
  { type: 'Date signed', role: 'company', page: 2, required: true, rect: rect(0.8) },
  { type: 'Text', role: 'holder', page: 2, required: true, rect: rect(0.9), label: 'Printed name' },
]

export function call(l: LedgerHarness, env: EsignEnv, method: string, path: string, identity = l.rw, body?: unknown, key?: string) {
  return appRequestWithDatabase(l.db, l.path(path), {
    method,
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(key ? { 'Idempotency-Key': key } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, identity, env)
}

export async function json<T>(response: Response, status: number): Promise<T> {
  expect(response.status, await response.clone().text()).toBe(status)
  return await response.json() as T
}

export async function refusal(response: Response): Promise<[number, string, string[], string]> {
  const body = await response.json() as { error: { code: string; message: string; violations?: { code: string; message: string }[] } }
  return [response.status, body.error.code, body.error.violations?.map((item) => item.code) ?? [], body.error.violations?.[0]?.message ?? body.error.message]
}

export async function connect(l: LedgerHarness, esign: FakeEsign) {
  const saved = await call(l, esign.env(), 'PUT', '/esign/connection', l.sa, { version: 0, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, enabled: true, confirmation: 'CONFIRM' })
  expect(saved.status, await saved.clone().text()).toBe(200)
}

export async function pdf(pages: number, options: { useObjectStreams?: boolean } = {}): Promise<Uint8Array> {
  const document = await PDFDocument.create()
  for (let page = 0; page < pages; page++) document.addPage([612, 792])
  return document.save(options)
}

/** A document of the company with its file, as an upload leaves it. */
export async function addFile(
  l: LedgerHarness, bytes: Uint8Array,
  options: { filename?: string; contentType?: string; byteSize?: number; archived?: boolean; kind?: string; source?: string; folderId?: string; uploadedBy?: string } = {},
): Promise<string> {
  const id = crypto.randomUUID()
  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)))].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  await l.db.prepare(
    `INSERT INTO documents (id, org_id, filename, content_type, byte_size, sha256, kind, source, created_at, updated_at, archived_at, collection_id, uploaded_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, l.orgId, options.filename ?? 'Notice of grant.pdf', options.contentType ?? 'application/pdf', options.byteSize ?? bytes.byteLength, digest,
    options.kind ?? 'GRANT_AGREEMENT', options.source ?? 'upload', l.clock.time, l.clock.time, options.archived ? l.clock.time : null,
    options.folderId ?? null, options.uploadedBy ?? null).run()
  await new DocumentStore(l.db).put(l.orgId, id, bytes)
  return id
}

export async function openEditor(l: LedgerHarness, esign: FakeEsign, body: Record<string, string>, identity = l.rw) {
  return json<api.EsignEditorSession>(await call(l, esign.env(), 'POST', '/esign/editor-sessions', identity, body), 201)
}

/** A template made the way a person makes one: the editor opened on a PDF, the boxes saved there, then kept. */
export async function newTemplate(l: LedgerHarness, esign: FakeEsign, documentId: string, fields = FIELDS, name = 'Notice of grant') {
  const session = await openEditor(l, esign, { documentId })
  esign.save(session.sessionId, fields)
  return json<api.EsignTemplate>(await call(l, esign.env(), 'POST', '/esign/templates', l.rw, { sessionId: session.sessionId, name }), 201)
}
