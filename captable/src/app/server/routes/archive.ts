import { api, archive, engine } from '#shared'
import { Hono, type Context } from 'hono'
import { companyCounts, companyRowsPage, exportSnapshot, movedSince } from '../lib/archive/rows.ts'
import { insertAudit, type AuditEntry } from '../lib/audit.ts'
import { sha256Hex } from '../lib/crypto.ts'
import { digestHeader } from '../lib/documents/model.ts'
import { DocumentStore, MAX_DOCUMENT_BYTES } from '../lib/documents/store.ts'
import { bytesToBase64Url, bytesToHex } from '../lib/encoding.ts'
import { ApiError, BodyTooLargeError, clientIp, notFound, readJson, userAgent } from '../lib/http.ts'
import { invariantViolation } from '../lib/ledger/errors.ts'
import { uuidv7 } from '../lib/ledger/ids.ts'
import { verifyOrgLedger } from '../lib/ledger/verify.ts'
import type { AppDeps, AppEnv } from '../types.ts'

// The company archive (docs/architecture.md, The company archive). An export takes a lease that freezes the company,
// reads its tables in pages and its documents, and ends by checking that nothing moved. An import creates an
// `importing` company, writes the plan's steps one D1 batch at a time under fixed rules, takes the documents' bytes,
// and Finish checks the company slice by slice against what the archive says before it arrives, frozen until an app
// admin releases it. The browser builds and reads the zip; the server never sees it whole.

const violation = (code: string, message: string) => invariantViolation([{ code, message }])
const changedOne = (db: D1Database) => db.prepare('INSERT INTO batch_assertions (ok) VALUES (changes() = 1)')
const leaseEnded = () => new ApiError('conflict', 'The export lease ended: start the export again', undefined, { reason: 'state_changed' })

function audit(c: Context<AppEnv>, now: number, orgId: string | null, action: string, targetType: string, targetId: string, details: Record<string, unknown>, result: AuditEntry['result'] = 'success'): D1PreparedStatement {
  const auth = c.get('auth')
  return insertAudit(c.env.DB, {
    occurredAt: now, consoleOrganizationId: auth.consoleOrganizationId, orgId, actorUserId: auth.user.id, actorEmail: auth.user.email,
    authMethod: auth.authMethod, action, targetType, targetId, result, ip: clientIp(c), userAgent: userAgent(c), details,
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// Export

interface LeaseRow { org_id: string; lease_id: string; token_sha256: string; user_id: string; snapshot: string; started_at: number; expires_at: number }

/** The live lease the caller holds with this token, or 409. */
async function heldLease(c: Context<AppEnv>, deps: AppDeps, orgId: string, leaseId: string, token: string): Promise<LeaseRow> {
  const row = await c.env.DB.prepare(
    'SELECT * FROM export_leases WHERE org_id = ? AND lease_id = ? AND token_sha256 = ? AND user_id = ? AND expires_at > ?',
  ).bind(orgId, leaseId, await sha256Hex(token), c.get('auth').user.id, deps.now()).first<LeaseRow>()
  if (!row) throw leaseEnded()
  return row
}

export function archiveExportRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>()

  app.get('/archive', async (c) => {
    const orgId = c.req.param('orgId')!
    const db = c.env.DB
    const now = deps.now()
    const row = await db.prepare(
      `SELECT o.created_at,
         (SELECT MAX(occurred_at) FROM audit_events WHERE org_id = o.id AND action = 'company.exported') AS last_export_at
       FROM orgs o WHERE o.id = ?`,
    ).bind(orgId).first<{ created_at: number; last_export_at: number | null }>()
    if (!row) throw notFound('Company not found')
    const lease = await db.prepare(
      `SELECT l.lease_id, l.user_id, l.started_at, l.expires_at, u.email, u.display_name
       FROM export_leases l LEFT JOIN users u ON u.id = l.user_id WHERE l.org_id = ? AND l.expires_at > ?`,
    ).bind(orgId, now).first<{ lease_id: string; user_id: string; started_at: number; expires_at: number; email: string | null; display_name: string | null }>()
    const arrival = await db.prepare(
      "SELECT id, status, arrived_at, version FROM archive_imports WHERE org_id = ? AND status IN ('arrived', 'released')",
    ).bind(orgId).first<{ id: string; status: api.ArchiveImportStatus; arrived_at: number | null; version: number }>()
    const since = row.last_export_at ?? row.created_at
    return c.json(api.archiveStatusSchema.parse({
      lease: lease
        ? {
          leaseId: lease.lease_id, holder: { userId: lease.user_id, email: lease.email, name: lease.display_name },
          startedAt: lease.started_at, expiresAt: lease.expires_at, mine: lease.user_id === c.get('auth').user.id,
        }
        : null,
      lastExportAt: row.last_export_at,
      exportDue: now - since > api.ARCHIVE_LIMITS.exportDueMs,
      arrival: arrival ? { importId: arrival.id, status: arrival.status, arrivedAt: arrival.arrived_at, version: arrival.version } : null,
    }))
  })

  app.post('/archive/export', async (c) => {
    const orgId = c.req.param('orgId')!
    const db = c.env.DB
    const now = deps.now()
    const leaseId = crypto.randomUUID()
    const token = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)))
    const expiresAt = now + api.ARCHIVE_LIMITS.leaseMs
    try {
      await db.batch([
        // Taken only when no lease lives: a lapsed one is replaced.
        db.prepare(
          `INSERT INTO export_leases (org_id, lease_id, token_sha256, user_id, snapshot, started_at, expires_at)
           VALUES (?1, ?2, ?3, ?4, '{}', ?5, ?6)
           ON CONFLICT (org_id) DO UPDATE SET lease_id = excluded.lease_id, token_sha256 = excluded.token_sha256,
             user_id = excluded.user_id, snapshot = '{}', started_at = excluded.started_at, expires_at = excluded.expires_at
           WHERE export_leases.expires_at <= ?5`,
        ).bind(orgId, leaseId, await sha256Hex(token), c.get('auth').user.id, now, expiresAt),
        changedOne(db),
        audit(c, now, orgId, 'company.export_started', 'export_lease', leaseId, { leaseId, expiresAt }),
      ])
    } catch (error) {
      if (error instanceof Error && /batch assertion/i.test(error.message)) {
        throw new ApiError('conflict', 'Another app admin is exporting this company: wait for it to end, or end it', undefined, { reason: 'state_changed' })
      }
      throw error
    }
    // Read once the lease freezes the company, so its end compares with what the export reads.
    const snapshot = await exportSnapshot(db, orgId)
    await db.prepare('UPDATE export_leases SET snapshot = ? WHERE org_id = ? AND lease_id = ?').bind(JSON.stringify(snapshot), orgId, leaseId).run()
    return c.json(api.startExportResponseSchema.parse({ leaseId, token, expiresAt, snapshot }), 201)
  })

  app.post('/archive/export/renew', async (c) => {
    const orgId = c.req.param('orgId')!
    const body = await readJson(c, api.exportLeaseRequestSchema)
    const lease = await heldLease(c, deps, orgId, body.leaseId, body.token)
    const expiresAt = deps.now() + api.ARCHIVE_LIMITS.leaseMs
    const result = await c.env.DB.prepare('UPDATE export_leases SET expires_at = ? WHERE org_id = ? AND lease_id = ? AND expires_at = ?')
      .bind(expiresAt, orgId, lease.lease_id, lease.expires_at).run()
    if (result.meta.changes !== 1) throw leaseEnded()
    return c.json(api.renewExportResponseSchema.parse({ expiresAt }))
  })

  app.post('/archive/export/end', async (c) => {
    const orgId = c.req.param('orgId')!
    const body = await readJson(c, api.endExportRequestSchema)
    const db = c.env.DB
    const now = deps.now()
    try {
      await db.batch([
        db.prepare('INSERT INTO batch_assertions (ok) SELECT EXISTS (SELECT 1 FROM export_leases WHERE org_id = ? AND lease_id = ? AND expires_at > ?)').bind(orgId, body.leaseId, now),
        db.prepare('DELETE FROM export_leases WHERE org_id = ? AND lease_id = ?').bind(orgId, body.leaseId),
        audit(c, now, orgId, 'company.export_ended', 'export_lease', body.leaseId, { leaseId: body.leaseId }),
      ])
    } catch (error) {
      // Already over: nothing to end.
      if (!(error instanceof Error && /batch assertion/i.test(error.message))) throw error
    }
    return c.body(null, 204)
  })

  app.post('/archive/export/rows', async (c) => {
    const orgId = c.req.param('orgId')!
    const body = await readJson(c, api.exportRowsRequestSchema)
    await heldLease(c, deps, orgId, body.leaseId, body.token)
    const table = archive.archiveTable(body.table)
    if (!table) throw new ApiError('validation_failed', 'The archive holds no such table')
    if (body.after && body.after.length !== table.sortKey.length) throw new ApiError('validation_failed', 'Send the last row\'s whole key to continue')
    return c.json(api.exportRowsResponseSchema.parse(await companyRowsPage(c.env.DB, orgId, table, body.after)))
  })

  app.post('/archive/export/documents/:id', async (c) => {
    const orgId = c.req.param('orgId')!
    const body = await readJson(c, api.exportLeaseRequestSchema)
    await heldLease(c, deps, orgId, body.leaseId, body.token)
    const row = await c.env.DB.prepare('SELECT id, sha256, byte_size, content_type FROM documents WHERE org_id = ? AND id = ?')
      .bind(orgId, c.req.param('id')).first<{ id: string; sha256: string; byte_size: number; content_type: string }>()
    if (!row) throw notFound('Document not found')
    const store = new DocumentStore(c.env.DB)
    if (!await store.complete(orgId, row.id, row.byte_size)) throw notFound('Document bytes are unavailable')
    return new Response(store.stream(orgId, row.id, row.byte_size), {
      headers: {
        'Content-Type': row.content_type, 'Content-Length': String(row.byte_size),
        'Content-Disposition': `attachment; filename*=UTF-8''${row.sha256}`, 'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store', 'Content-Security-Policy': "sandbox; default-src 'none'", 'Digest': digestHeader(row.sha256),
      },
    })
  })

  app.post('/archive/export/finish', async (c) => {
    const orgId = c.req.param('orgId')!
    const body = await readJson(c, api.finishExportRequestSchema)
    const db = c.env.DB
    const lease = await heldLease(c, deps, orgId, body.leaseId, body.token)
    const snapshot = api.exportSnapshotSchema.parse(JSON.parse(lease.snapshot))
    const moved = await movedSince(db, orgId, snapshot)
    const now = deps.now()
    const end = [
      db.prepare('INSERT INTO batch_assertions (ok) SELECT EXISTS (SELECT 1 FROM export_leases WHERE org_id = ? AND lease_id = ? AND expires_at > ?)').bind(orgId, lease.lease_id, now),
      db.prepare('DELETE FROM export_leases WHERE org_id = ? AND lease_id = ?').bind(orgId, lease.lease_id),
    ]
    if (moved) {
      await db.batch([...end, audit(c, now, orgId, 'company.export_ended', 'export_lease', lease.lease_id, { leaseId: lease.lease_id, moved }, 'error')])
      throw new ApiError('conflict', `Records changed while exporting (${moved}): export again`, undefined, { reason: 'state_changed' })
    }
    await db.batch([...end, audit(c, now, orgId, 'company.exported', 'export_lease', lease.lease_id, {
      leaseId: lease.lease_id, manifestSha256: body.manifestSha256, ledgerSeq: snapshot.ledger.seq, counts: snapshot.counts,
    })])
    return c.json(api.finishExportResponseSchema.parse({ exportedAt: now }))
  })

  return app
}

// ---------------------------------------------------------------------------------------------------------------------
// Import

interface ImportRow {
  id: string; console_organization_id: string; org_id: string; source_org_id: string; source: 'export' | 'converter'
  id_mode: 'keep' | 'remap'; status: api.ArchiveImportStatus; manifest_sha256: string; expected: string; plan_sha256: string
  step_count: number; steps_done: number; last_step_sha256: string | null; finish: string | null; report: string | null
  created_by: string; created_at: number; updated_at: number; arrived_at: number | null; released_at: number | null
  abandoned_at: number | null; version: number; display_name: string; org_status: string
}

interface FinishState {
  phase: (typeof api.FINISH_PHASES)[number]
  problems: string[]
  /** Where a phase that runs in slices stopped. */
  table?: number
  after?: (string | number)[] | null
  digest?: string
  document?: string | null
}

const OPEN = "('writing', 'finishing', 'arrived')"

async function loadImport(c: Context<AppEnv>, importId: string): Promise<ImportRow> {
  const row = await c.env.DB.prepare(
    `SELECT a.*, o.display_name, o.status AS org_status FROM archive_imports a JOIN orgs o ON o.id = a.org_id
     WHERE a.id = ? AND a.console_organization_id = ?`,
  ).bind(importId, c.get('auth').consoleOrganizationId).first<ImportRow>()
  if (!row) throw notFound('Import not found')
  return row
}

async function missingDocuments(db: D1Database, orgId: string): Promise<string[]> {
  const { results } = await db.prepare(
    `SELECT d.id FROM documents d WHERE d.org_id = ?
       AND NOT EXISTS (SELECT 1 FROM document_blobs b WHERE b.org_id = d.org_id AND b.document_id = d.id)
     ORDER BY d.id LIMIT 1000`,
  ).bind(orgId).all<{ id: string }>()
  return results.map((row) => row.id)
}

async function importJson(c: Context<AppEnv>, row: ImportRow): Promise<api.ArchiveImport> {
  const finish = row.finish ? JSON.parse(row.finish) as FinishState : null
  return api.archiveImportSchema.parse({
    id: row.id, orgId: row.org_id, displayName: row.display_name, status: row.status, idMode: row.id_mode,
    manifestSha256: row.manifest_sha256, stepCount: row.step_count, stepsDone: row.steps_done,
    missingDocuments: row.status === 'writing' || row.status === 'finishing' ? await missingDocuments(c.env.DB, row.org_id) : [],
    finish: finish ? { phase: finish.phase, problems: finish.problems } : null,
    createdAt: row.created_at, arrivedAt: row.arrived_at, version: row.version,
  })
}

/** An active company of the organization that holds records refuses an import; an empty one is replaced at arrival. */
const RECORDS_SQL = ['stakeholders', 'transactions', 'documents', 'document_collections', 'payment_instruction_proposals', 'org_signatories', 'legends', 'valuations']
  .map((table) => `NOT EXISTS (SELECT 1 FROM ${table} WHERE org_id = orgs.id)`).join(' AND ')

/** The SQL one op runs, checked against the import's rules: its table and columns, its company, D1's limits. */
function opStatements(db: D1Database, row: ImportRow, op: api.ArchiveOp, consoleOrganizationId: string): D1PreparedStatement[] {
  const refuse = (message: string) => violation('ARCHIVE_STEP_REFUSED', message)
  const table = archive.IMPORTED_TABLES.find((candidate) => candidate.name === op.table)
  const columns = archive.archiveColumns(op.table)
  if (!table || !columns) throw refuse(`An import doesn't write ${op.table}`)
  const problem = archive.opProblem(op)
  if (problem) throw refuse(problem)
  const checkValues = (values: api.ArchiveRow, what: string) => {
    for (const [column, value] of Object.entries(values)) {
      const type = columns.get(column)
      if (!type || column === table.generatedKey || (archive.FORCED_COLUMNS as readonly string[]).includes(column)) {
        throw refuse(`${op.table} has no ${column} an import may write (${what})`)
      }
      if (value === null) continue
      if (type === 't' ? typeof value !== 'string' : typeof value !== 'number' || (type === 'i' && !Number.isSafeInteger(value))) {
        throw refuse(`${op.table}.${column} holds a value of the wrong type`)
      }
    }
  }
  const scoped = columns.has('org_id')
  const forced = columns.has('console_organization_id')
  if (op.op === 'insert') {
    checkValues(op.row, 'insert')
    if (scoped && op.row.org_id !== row.org_id) throw refuse(`A ${op.table} row belongs to another company`)
    if (op.table === 'idempotency_keys' && op.row.scope !== row.org_id) throw refuse('A receipt belongs to another company')
    const names = Object.keys(op.row)
    const values = Object.values(op.row)
    if (forced) {
      names.push('console_organization_id')
      values.push(consoleOrganizationId)
    }
    return [db.prepare(`INSERT INTO ${op.table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).bind(...values)]
  }
  if (!scoped) throw refuse(`An import only adds ${op.table} rows`)
  checkValues(op.set, 'update')
  checkValues(op.expect, 'update')
  checkValues(op.key, 'update')
  const key = Object.keys(op.key)
  if (key.length !== table.sortKey.length || !table.sortKey.every((column) => key.includes(column))) throw refuse(`A ${op.table} change names its row by its whole key`)
  if (Object.keys(op.set).some((column) => key.includes(column) || column === 'org_id')) throw refuse(`A ${op.table} change keeps its key and company`)
  if (Object.keys(op.expect).length === 0) throw refuse(`A ${op.table} change names the state it changes`)
  const where = [...key.map((column) => `${column} = ?`), 'org_id = ?', ...Object.keys(op.expect).map((column) => `${column} IS ?`)]
  return [
    db.prepare(`UPDATE ${op.table} SET ${Object.keys(op.set).map((column) => `${column} = ?`).join(', ')} WHERE ${where.join(' AND ')}`)
      .bind(...Object.values(op.set), ...Object.values(op.key), row.org_id, ...Object.values(op.expect)),
    changedOne(db),
  ]
}

/** People rows: an id that exists already is taken as it is in a Cap Table restore, and only as an identical imported row from the converter. */
async function peopleToWrite(db: D1Database, row: ImportRow, step: api.ArchiveStep): Promise<Set<api.ArchiveOp>> {
  const people = step.ops.filter((op): op is Extract<api.ArchiveOp, { op: 'insert' }> => op.op === 'insert' && op.table === 'users')
  const skip = new Set<api.ArchiveOp>()
  if (people.length === 0) return skip
  const { results } = await db.prepare(
    'SELECT id, email, display_name, imported_at FROM users WHERE id IN (SELECT value FROM json_each(?))',
  ).bind(JSON.stringify(people.map((op) => op.row.id))).all<{ id: string; email: string | null; display_name: string | null; imported_at: number | null }>()
  const existing = new Map(results.map((person) => [person.id, person]))
  for (const op of people) {
    if (row.source === 'converter' && typeof op.row.imported_at !== 'number') {
      throw violation('ARCHIVE_STEP_REFUSED', 'A person from the earlier Cap Table is marked imported')
    }
    const found = existing.get(String(op.row.id))
    if (!found) continue
    const same = found.imported_at !== null && found.email === op.row.email && found.display_name === op.row.display_name
    if (row.source === 'converter' && !same) throw violation('ARCHIVE_STEP_REFUSED', 'A person\'s id in the archive already belongs to someone else')
    skip.add(op)
  }
  return skip
}

/**
 * The references that name another row by its id alone: a merged holder's survivor and the command that merged it, a
 * command's receipt, and a delivery attempt's message. The database's foreign keys only ask that such a row exists, in
 * any company; an import also asks that it is the importing company's, written by an earlier step or this one.
 */
const ID_REFERENCES = archive.FOREIGN_KEYS.filter(([, columns, target]) => columns.length === 1 && target !== 'users')

async function checkReferences(db: D1Database, row: ImportRow, step: api.ArchiveStep): Promise<void> {
  const named = new Map<string, Set<string>>()
  const written = new Map<string, Set<string>>()
  const add = (map: Map<string, Set<string>>, table: string, id: string) => map.set(table, (map.get(table) ?? new Set()).add(id))
  for (const op of step.ops) {
    if (op.op === 'insert' && typeof op.row.id === 'string') add(written, op.table, op.row.id)
    const values = op.op === 'insert' ? op.row : op.set
    for (const [table, [column], target] of ID_REFERENCES) {
      const value = table === op.table ? values[column!] : null
      if (value !== null && value !== undefined) add(named, target, String(value))
    }
  }
  for (const [target, ids] of named) {
    const elsewhere = [...ids].filter((id) => !written.get(target)?.has(id))
    if (elsewhere.length === 0) continue
    const company = target === 'idempotency_keys' ? 'scope' : 'org_id'
    const found = await db.prepare(`SELECT COUNT(*) AS n FROM ${target} WHERE ${company} = ? AND id IN (SELECT value FROM json_each(?))`)
      .bind(row.org_id, JSON.stringify(elsewhere)).first<{ n: number }>()
    if ((found?.n ?? 0) !== elsewhere.length) throw violation('ARCHIVE_STEP_REFUSED', `A row names a ${target} row that isn't this company's`)
  }
}

/** Reads a document's bytes, up to 10 MiB. */
async function readBytes(request: Request): Promise<Uint8Array<ArrayBuffer>> {
  if (!request.body) return new Uint8Array()
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_DOCUMENT_BYTES) {
      await reader.cancel()
      throw new BodyTooLargeError()
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

/** Rows Finish digests per call, and document bytes it reads per call. */
const FINISH_ROWS = 20_000
const FINISH_DOCUMENT_BYTES = 40 * 1024 * 1024

/** One slice of Finish: the next phase's work, or as much of it as fits. */
async function finishSlice(c: Context<AppEnv>, deps: AppDeps, row: ImportRow, state: FinishState): Promise<FinishState> {
  const db = c.env.DB
  const expected = api.archiveExpectedSchema.parse(JSON.parse(row.expected))
  const problems = [...state.problems]
  if (state.phase === 'counts') {
    const counts = await companyCounts(db, row.org_id)
    for (const table of archive.IMPORTED_TABLES) {
      const want = expected.tables[table.name]?.rows ?? 0
      if ((counts[table.name] ?? 0) !== want) problems.push(`${table.name}: ${counts[table.name] ?? 0} rows written, the archive has ${want}`)
    }
    return { phase: 'digests', problems, table: 0, after: null, digest: archive.digestStart(archive.IMPORTED_TABLES[0]!.name) }
  }
  if (state.phase === 'digests') {
    let index = state.table ?? 0
    let after = state.after ?? null
    let digest = state.digest ?? archive.digestStart(archive.IMPORTED_TABLES[index]!.name)
    let read = 0
    while (index < archive.IMPORTED_TABLES.length && read < FINISH_ROWS) {
      const table = archive.IMPORTED_TABLES[index]!
      // People already in the database are taken as they are, so only their count is compared.
      const page = table.name === 'users' ? { rows: [], next: null } : await companyRowsPage(db, row.org_id, table, after)
      for (const line of page.rows) digest = archive.digestNext(digest, archive.archiveLine(table, line))
      read += page.rows.length
      if (page.next) {
        after = page.next
        continue
      }
      const want = expected.tables[table.name]?.sha256
      if (table.name !== 'users' && want !== undefined && want !== digest) problems.push(`${table.name}: the rows written differ from the archive's`)
      index += 1
      after = null
      digest = index < archive.IMPORTED_TABLES.length ? archive.digestStart(archive.IMPORTED_TABLES[index]!.name) : digest
    }
    return index < archive.IMPORTED_TABLES.length ? { phase: 'digests', problems, table: index, after, digest } : { phase: 'ledger', problems }
  }
  if (state.phase === 'ledger') {
    const { report } = await verifyOrgLedger(db, row.org_id, deps.now())
    if (!report.ok) problems.push(...report.checks.filter((check) => !check.ok).map((check) => `Ledger check ${check.name} failed`))
    if (report.ledgerSeq !== expected.ledger.seq || report.ledgerHeadHash !== expected.ledger.headHash) problems.push('The ledger head differs from the archive\'s')
    return { phase: 'documents', problems, document: null }
  }
  if (state.phase === 'documents') {
    const byId = new Map(expected.documents.map((document) => [document.id, document]))
    const { results } = await db.prepare('SELECT id, sha256, byte_size FROM documents WHERE org_id = ? AND id > ? ORDER BY id LIMIT 200')
      .bind(row.org_id, state.document ?? '').all<{ id: string; sha256: string; byte_size: number }>()
    const store = new DocumentStore(db)
    let bytes = 0
    let last: string | null = state.document ?? null
    for (const document of results) {
      if (bytes > 0 && bytes + document.byte_size > FINISH_DOCUMENT_BYTES) break
      const want = byId.get(document.id)
      const read = await new Response(store.stream(row.org_id, document.id, document.byte_size)).arrayBuffer().catch(() => null)
      const hash = read ? bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', read))) : null
      if (!want || want.sha256 !== document.sha256 || hash !== document.sha256 || read?.byteLength !== document.byte_size) {
        problems.push(`Document ${document.id}: its bytes differ from the archive's`)
      }
      bytes += document.byte_size
      last = document.id
    }
    const done = results.length === 0 || (last === results.at(-1)!.id && results.length < 200)
    if (!done) return { phase: 'documents', problems, document: last }
    if (expected.documents.length !== (await db.prepare('SELECT COUNT(*) AS n FROM documents WHERE org_id = ?').bind(row.org_id).first<number>('n'))) {
      problems.push('The documents written differ from the archive\'s')
    }
    return { phase: 'arrive', problems }
  }
  return state
}

export function archiveImportRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>()

  app.post('/preflight', async (c) => {
    const body = await readJson(c, api.archivePreflightRequestSchema)
    // Keys unique across the whole database: a table's own id. People are left out (an existing one is taken as it is).
    const table = archive.archiveTable(body.table)
    if (!table || table.name === 'users' || table.sortKey.length !== 1 || table.sortKey[0] !== 'id') {
      throw new ApiError('validation_failed', 'Preflight checks the ids of a table the archive holds')
    }
    const collisions = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table.name} WHERE id IN (SELECT value FROM json_each(?))`)
      .bind(JSON.stringify(body.ids)).first<number>('n')
    return c.json(api.archivePreflightResponseSchema.parse({ collisions: collisions ?? 0 }))
  })

  app.get('/open', async (c) => {
    const row = await c.env.DB.prepare(
      `SELECT a.*, o.display_name, o.status AS org_status FROM archive_imports a JOIN orgs o ON o.id = a.org_id
       WHERE a.console_organization_id = ? AND a.status IN ('writing', 'finishing')`,
    ).bind(c.get('auth').consoleOrganizationId).first<ImportRow>()
    return c.json(api.openArchiveImportResponseSchema.parse({ import: row ? await importJson(c, row) : null }))
  })

  app.post('/', async (c) => {
    const body = await readJson(c, api.createArchiveImportRequestSchema, 2 * 1024 * 1024)
    const db = c.env.DB
    const auth = c.get('auth')
    const consoleOrganizationId = auth.consoleOrganizationId
    const now = deps.now()
    const company = body.company
    const open = await db.prepare(`SELECT id FROM archive_imports WHERE console_organization_id = ? AND status IN ${OPEN}`).bind(consoleOrganizationId).first()
    if (open) throw new ApiError('conflict', 'An archive import is open in this organization: continue it, release it or abandon it first', undefined, { reason: 'state_changed' })
    const importing = await db.prepare("SELECT id FROM orgs WHERE console_organization_id = ? AND status = 'importing'").bind(consoleOrganizationId).first()
    if (importing) throw new ApiError('conflict', 'Another import is in progress in this organization', undefined, { reason: 'state_changed' })
    const active = await db.prepare(`SELECT id, org_key, slug, ${RECORDS_SQL} AS empty FROM orgs WHERE console_organization_id = ? AND status = 'active'`)
      .bind(consoleOrganizationId).first<{ id: string; org_key: string; slug: string; empty: number }>()
    if (active && !active.empty) throw violation('ARCHIVE_COMPANY_HAS_RECORDS', 'This organization\'s company already holds records: an archive restores only into an empty one')
    if (await db.prepare('SELECT 1 FROM orgs WHERE id = ?').bind(company.id).first()) {
      throw violation('ARCHIVE_IDS_TAKEN', 'The archive\'s company id is taken in this database: restore it with new ids')
    }
    const suffix = company.id.replaceAll('-', '').slice(-12)
    const slugTaken = await db.prepare("SELECT 1 FROM orgs WHERE console_organization_id = ? AND slug = ? AND status <> 'archived'").bind(consoleOrganizationId, company.slug).first()
    const slug = active ? `${active.slug.slice(0, 47)}-${suffix}` : slugTaken ? `${company.slug.slice(0, 47)}-${suffix}` : company.slug
    const importId = uuidv7(now)
    try {
      await db.batch([
        db.prepare(
          `INSERT INTO orgs
           (id, console_organization_id, org_key, slug, status, legal_name, display_name, entity_type, jurisdiction, incorporation_date,
            timezone, currency, fiscal_year_end, ein, address, share_unit, settings, version, created_at, updated_at, pulley_id)
           VALUES (?, ?, ?, ?, 'importing', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
        ).bind(
          company.id, consoleOrganizationId, active?.org_key ?? company.org_key, slug, company.legal_name, company.display_name,
          company.entity_type, company.jurisdiction, company.incorporation_date, company.timezone, company.currency,
          company.fiscal_year_end, company.ein, company.address, company.share_unit, company.settings, company.created_at, now,
          company.pulley_id,
        ),
        db.prepare('INSERT INTO ledger_heads (org_id, seq, genesis_hash, head_hash, updated_at) VALUES (?, 0, ?, NULL, ?)')
          .bind(company.id, engine.genesisHash(company.id), now),
        db.prepare(
          `INSERT INTO archive_imports (id, console_organization_id, org_id, source_org_id, source, id_mode, status, manifest_sha256,
             expected, plan_sha256, step_count, steps_done, created_by, created_at, updated_at, version)
           VALUES (?, ?, ?, ?, ?, ?, 'writing', ?, ?, ?, ?, 0, ?, ?, ?, 1)`,
        ).bind(importId, consoleOrganizationId, company.id, body.sourceOrgId, body.source, body.idMode, body.manifestSha256,
          JSON.stringify(body.expected), body.plan.sha256, body.plan.steps, auth.user.id, now, now),
        // While it writes, the company isn't one yet: the audit row is the organization's.
        audit(c, now, null, 'company.import_started', 'archive_import', importId, {
          orgId: company.id, source: body.source, idMode: body.idMode, steps: body.plan.steps, manifestSha256: body.manifestSha256,
        }),
      ])
    } catch (error) {
      if (error instanceof Error && /UNIQUE/i.test(error.message)) throw new ApiError('conflict', 'An import started meanwhile in this organization', undefined, { reason: 'state_changed' })
      throw error
    }
    return c.json(await importJson(c, await loadImport(c, importId)), 201)
  })

  app.post('/:importId/steps', async (c) => {
    const row = await loadImport(c, c.req.param('importId'))
    const step = await readJson(c, api.archiveStepSchema, api.ARCHIVE_LIMITS.stepBytes + 1024)
    const db = c.env.DB
    const sha = await sha256Hex(engine.canonicalJson(step))
    if (row.status !== 'writing') throw new ApiError('conflict', 'This import isn\'t writing any more', undefined, { reason: 'state_changed' })
    if (step.n === row.steps_done && sha === row.last_step_sha256) return c.json(api.archiveStepResponseSchema.parse({ stepsDone: row.steps_done }))
    if (step.n !== row.steps_done + 1 || step.n > row.step_count) {
      throw new ApiError('conflict', `Send step ${row.steps_done + 1} next`, undefined, { reason: 'state_changed' })
    }
    const statementsNeeded = step.ops.reduce((sum, op) => sum + archive.opStatements(op), 0)
    if (statementsNeeded + archive.STEP_BOOKKEEPING_STATEMENTS > api.ARCHIVE_LIMITS.statements) {
      throw violation('ARCHIVE_STEP_REFUSED', `Step ${step.n} needs more than ${api.ARCHIVE_LIMITS.statements} statements, the limit for one step`)
    }
    const consoleOrganizationId = c.get('auth').consoleOrganizationId
    const skip = await peopleToWrite(db, row, step)
    await checkReferences(db, row, step)
    const statements = step.ops.flatMap((op) => (skip.has(op) ? [] : opStatements(db, row, op, consoleOrganizationId)))
    const now = deps.now()
    try {
      await db.batch([
        db.prepare("INSERT INTO batch_assertions (ok) SELECT status = 'writing' AND steps_done = ? FROM archive_imports WHERE id = ?").bind(step.n - 1, row.id),
        ...statements,
        db.prepare('UPDATE archive_imports SET steps_done = ?, last_step_sha256 = ?, updated_at = ?, version = version + 1 WHERE id = ? AND steps_done = ?')
          .bind(step.n, sha, now, row.id, step.n - 1),
        changedOne(db),
      ])
    } catch (error) {
      const message = error instanceof Error ? error.message.replace(/^D1_ERROR:\s*/, '').replace(/: SQLITE_CONSTRAINT.*$/, '').slice(0, 300) : 'failed'
      throw violation('ARCHIVE_STEP_REFUSED', `Step ${step.n} was refused: ${message}`)
    }
    return c.json(api.archiveStepResponseSchema.parse({ stepsDone: step.n }))
  })

  app.put('/:importId/documents/:id', async (c) => {
    const row = await loadImport(c, c.req.param('importId'))
    const documentId = c.req.param('id')
    const db = c.env.DB
    if (row.status !== 'writing' && row.status !== 'finishing') throw new ApiError('conflict', 'This import takes no more documents', undefined, { reason: 'state_changed' })
    if (!/^application\/octet-stream(\s*;|$)/i.test(c.req.header('Content-Type') ?? '')) throw new ApiError('unsupported_media_type', 'Send the bytes as application/octet-stream')
    const document = await db.prepare('SELECT id, sha256, byte_size FROM documents WHERE org_id = ? AND id = ?').bind(row.org_id, documentId)
      .first<{ id: string; sha256: string; byte_size: number }>()
    if (!document) throw notFound('That document isn\'t written yet: write the plan\'s steps first')
    if (c.req.header(api.HEADERS.contentSha256) !== document.sha256) throw new ApiError('digest_mismatch', 'These aren\'t the bytes the archive names')
    const store = new DocumentStore(db)
    if (!await store.complete(row.org_id, document.id, document.byte_size)) {
      let bytes: Uint8Array<ArrayBuffer>
      try {
        bytes = await readBytes(c.req.raw)
      } catch (error) {
        if (error instanceof BodyTooLargeError) throw new ApiError('payload_too_large', 'Documents cannot exceed 10 MiB')
        throw error
      }
      const hash = bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
      if (hash !== document.sha256 || bytes.byteLength !== document.byte_size) throw new ApiError('digest_mismatch', 'These aren\'t the bytes the archive names')
      const consoleOrganizationId = c.get('auth').consoleOrganizationId
      const now = deps.now()
      // What an interrupted earlier request left goes first.
      await db.prepare('DELETE FROM document_upload_chunks WHERE console_organization_id = ? AND org_id = ? AND document_id = ?')
        .bind(consoleOrganizationId, row.org_id, document.id).run()
      await store.stage(consoleOrganizationId, row.org_id, document.id, bytes, now)
      await db.batch(store.finalizeStatements(consoleOrganizationId, row.org_id, document.id, document.byte_size, now))
    }
    return c.json(api.archiveDocumentResponseSchema.parse({ missingDocuments: (await missingDocuments(db, row.org_id)).length }))
  })

  app.post('/:importId/finish', async (c) => {
    let row = await loadImport(c, c.req.param('importId'))
    const db = c.env.DB
    const now = deps.now()
    if (row.status === 'writing') {
      if (row.steps_done < row.step_count) throw new ApiError('conflict', `Write the plan's ${row.step_count - row.steps_done} remaining steps first`, undefined, { reason: 'state_changed' })
      const missing = await missingDocuments(db, row.org_id)
      if (missing.length > 0) throw new ApiError('conflict', `Send the ${missing.length} documents still missing first`, undefined, { reason: 'state_changed' })
      const start: FinishState = { phase: 'counts', problems: [] }
      const result = await db.prepare(
        "UPDATE archive_imports SET status = 'finishing', finish = ?, updated_at = ?, version = version + 1 WHERE id = ? AND version = ? AND status = 'writing'",
      ).bind(JSON.stringify(start), now, row.id, row.version).run()
      if (result.meta.changes !== 1) throw new ApiError('conflict', 'The import changed meanwhile', undefined, { reason: 'state_changed' })
      row = await loadImport(c, row.id)
    }
    if (row.status !== 'finishing') return c.json(await importJson(c, row))
    const state = JSON.parse(row.finish ?? '{"phase":"counts","problems":[]}') as FinishState
    if (state.problems.length > 0) {
      throw violation('ARCHIVE_MISMATCH', `Finish found the company unlike the archive: ${state.problems.slice(0, 5).join('; ')}`)
    }
    if (state.phase !== 'arrive') {
      const next = await finishSlice(c, deps, row, state)
      const result = await db.prepare('UPDATE archive_imports SET finish = ?, updated_at = ?, version = version + 1 WHERE id = ? AND version = ?')
        .bind(JSON.stringify(next), now, row.id, row.version).run()
      if (result.meta.changes !== 1) throw new ApiError('conflict', 'The import changed meanwhile', undefined, { reason: 'state_changed' })
      return c.json(await importJson(c, await loadImport(c, row.id)))
    }
    // The last step: the company arrives, frozen with the hold on and due work on, and replaces an empty company.
    const consoleOrganizationId = c.get('auth').consoleOrganizationId
    const active = await db.prepare("SELECT id FROM orgs WHERE console_organization_id = ? AND status = 'active'").bind(consoleOrganizationId).first<{ id: string }>()
    const statements: D1PreparedStatement[] = [
      db.prepare("INSERT INTO batch_assertions (ok) SELECT status = 'finishing' AND version = ? FROM archive_imports WHERE id = ?").bind(row.version, row.id),
    ]
    if (active) {
      statements.push(
        db.prepare(`UPDATE orgs SET status = 'archived', version = version + 1, updated_at = ? WHERE id = ? AND status = 'active' AND ${RECORDS_SQL}`).bind(now, active.id),
        changedOne(db),
      )
    }
    statements.push(
      db.prepare(
        `UPDATE orgs SET status = 'active', settings = json_set(settings, '$.notifications.hold', json('true'), '$.dueWork.onTick', json('true')),
           version = version + 1, updated_at = ? WHERE id = ? AND console_organization_id = ? AND status = 'importing'`,
      ).bind(now, row.org_id, consoleOrganizationId),
      changedOne(db),
      db.prepare("INSERT INTO batch_assertions (ok) SELECT COUNT(*) = 1 FROM orgs WHERE console_organization_id = ? AND status = 'active'").bind(consoleOrganizationId),
      db.prepare(
        "UPDATE archive_imports SET status = 'arrived', arrived_at = ?, updated_at = ?, version = version + 1 WHERE id = ? AND version = ?",
      ).bind(now, now, row.id, row.version),
      changedOne(db),
      // People the company knows are checked with the platform on the next tick: it may have missed what changed.
      db.prepare(
        `UPDATE job_cursors SET cursor = json_set(cursor, '$.resync', json_object('org', ?1, 'after', '')), updated_at = ?2
         WHERE job = 'member-events' AND org_id = '' AND json_valid(cursor)
           AND (json_extract(cursor, '$.resync') IS NULL OR json_extract(cursor, '$.resync.org') > ?1)`,
      ).bind(row.org_id, now),
      audit(c, now, row.org_id, 'company.arrived', 'archive_import', row.id, { importId: row.id, idMode: row.id_mode, steps: row.step_count }),
    )
    try {
      await db.batch(statements)
    } catch (error) {
      if (error instanceof Error && /batch assertion/i.test(error.message)) {
        throw violation('ARCHIVE_COMPANY_HAS_RECORDS', 'The organization\'s company changed meanwhile: it holds records now, or the import moved')
      }
      throw error
    }
    return c.json(await importJson(c, await loadImport(c, row.id)))
  })

  const typedName = async (c: Context<AppEnv>, row: ImportRow) => {
    const body = await readJson(c, api.typedCompanyNameRequestSchema)
    if (body.version !== row.version) throw new ApiError('conflict', 'The import changed meanwhile: reload it', undefined, { reason: 'stale_version' })
    if (body.confirmation.trim() !== row.display_name.trim()) {
      throw new ApiError('validation_failed', 'Type the company\'s name to confirm', [{ path: 'confirmation', message: `Type ${row.display_name}` }])
    }
  }

  app.post('/:importId/abandon', async (c) => {
    const row = await loadImport(c, c.req.param('importId'))
    if (!['writing', 'finishing', 'arrived'].includes(row.status)) throw new ApiError('conflict', 'A released or abandoned import can\'t be abandoned', undefined, { reason: 'state_changed' })
    await typedName(c, row)
    const db = c.env.DB
    const now = deps.now()
    await db.batch([
      db.prepare("UPDATE orgs SET status = 'archived', version = version + 1, updated_at = ? WHERE id = ? AND status IN ('importing', 'active')").bind(now, row.org_id),
      changedOne(db),
      db.prepare("UPDATE archive_imports SET status = 'abandoned', abandoned_at = ?, updated_at = ?, version = version + 1 WHERE id = ? AND version = ?")
        .bind(now, now, row.id, row.version),
      changedOne(db),
      audit(c, now, row.status === 'arrived' ? row.org_id : null, 'company.import_abandoned', 'archive_import', row.id, { orgId: row.org_id, status: row.status }),
    ])
    return c.json(await importJson(c, await loadImport(c, row.id)))
  })

  app.post('/:importId/release', async (c) => {
    const row = await loadImport(c, c.req.param('importId'))
    if (row.status !== 'arrived') throw new ApiError('conflict', 'Only an arrived company is released', undefined, { reason: 'state_changed' })
    await typedName(c, row)
    const db = c.env.DB
    const now = deps.now()
    await db.batch([
      db.prepare("UPDATE archive_imports SET status = 'released', released_at = ?, updated_at = ?, version = version + 1 WHERE id = ? AND version = ? AND status = 'arrived'")
        .bind(now, now, row.id, row.version),
      changedOne(db),
      audit(c, now, row.org_id, 'company.arrival_released', 'archive_import', row.id, { importId: row.id }),
    ])
    return c.json(await importJson(c, await loadImport(c, row.id)))
  })

  return app
}
