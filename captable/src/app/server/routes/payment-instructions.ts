import { api } from '#shared'
import { Hono, type Context } from 'hono'
import { insertAudit, type AuditEntry } from '../lib/audit.ts'
import { ApiError, clientIp, forbidden, log, notFound, readJson, userAgent } from '../lib/http.ts'
import { commitIdempotent, prepareIdempotency } from '../lib/idempotency.ts'
import { classifyBatchFailure, invariantViolation } from '../lib/ledger/errors.ts'
import { adminNotices } from '../lib/notifications/admins.ts'
import { mailOrganization, mailPerson } from '../lib/notifications/templates.ts'
import { maskPaymentInstructionDetails, parsePaymentInstructionDetails } from '../lib/payment-instructions.ts'
import { userActorLabels } from '../lib/read/context.ts'
import type { AppDeps, AppEnv } from '../types.ts'

// Company › Payment instructions: the bank details holders pay to. Every version is a row of
// payment_instruction_proposals. An app admin proposes one (one pending at a time); any app admin confirms it, the
// proposer included, by typing CONFIRM; another app admin rejects it, with a note; its proposer withdraws it. Only a
// confirmation writes payment_instructions, the active copy How to exercise reads (a trigger refuses any other
// write), and it tells every app admin seen (no bank details). All of it stays in a browser (shared/api/browser-only.ts).
// Account numbers and IBANs are masked for everyone but app admins.

interface ProposalRow {
  id: string
  org_id: string
  details: string
  status: api.PaymentInstruction['status']
  proposed_by: string
  proposed_at: number
  decided_by: string | null
  decided_at: number | null
  decision_note: string | null
  version: number
}

const CHANGED = 'The payment instruction proposal changed meanwhile; reload it and try again'

function proposalJson(row: ProposalRow, labels: Map<string, string>, masked: boolean): api.PaymentInstruction {
  const details = parsePaymentInstructionDetails(row.details)
  if (!details) throw new ApiError('internal', 'Stored payment instructions are invalid')
  return api.paymentInstructionSchema.parse({
    id: row.id,
    status: row.status,
    details: masked ? maskPaymentInstructionDetails(details) : details,
    proposedById: row.proposed_by,
    proposedBy: labels.get(row.proposed_by) ?? null,
    proposedAt: row.proposed_at,
    decidedBy: row.decided_by === null ? null : labels.get(row.decided_by) ?? null,
    decidedAt: row.decided_at,
    decisionNote: row.decision_note,
    version: row.version,
  })
}

async function proposalRow(db: D1Database, orgId: string, id: string): Promise<ProposalRow> {
  if (!api.uuidSchema.safeParse(id).success) throw notFound('Payment instruction proposal not found')
  const row = await db.prepare('SELECT * FROM payment_instruction_proposals WHERE org_id = ? AND id = ?')
    .bind(orgId, id).first<ProposalRow>()
  if (!row) throw notFound('Payment instruction proposal not found')
  return row
}

function audit(c: Context<AppEnv>, now: number, action: string, targetId: string, details: Record<string, unknown>): AuditEntry {
  const auth = c.get('auth')
  return {
    occurredAt: now, orgId: c.req.param('orgId'), actorUserId: auth.user.id, actorEmail: auth.user.email,
    authMethod: auth.authMethod, action, targetType: 'payment_instruction', targetId, result: 'success',
    ip: clientIp(c), userAgent: userAgent(c), details,
  }
}

/** A refused transition, audited as denied before the 403. */
async function deny(c: Context<AppEnv>, now: number, reason: 'four_eyes_required' | 'proposer_only', message: string, id: string): Promise<never> {
  await insertAudit(c.env.DB, { ...audit(c, now, 'access.denied', id, { method: c.req.method, path: c.req.path }), result: 'denied', reason })
    .run().catch((failure: unknown) => log('audit_write_failed', { action: 'access.denied', errorClass: (failure as Error).name }))
  throw new ApiError('forbidden', message, undefined, { reason })
}

/** Still PROPOSED at the version the person reviewed. */
function requirePending(row: ProposalRow, version: number): void {
  if (row.status !== 'PROPOSED' || row.version !== version) {
    throw new ApiError('conflict', CHANGED, undefined, { reason: 'state_changed' })
  }
}

const activeOrg = (db: D1Database, orgId: string) =>
  db.prepare("INSERT INTO batch_assertions (ok) SELECT EXISTS (SELECT 1 FROM orgs WHERE id = ? AND status = 'active')").bind(orgId)

function orgNotActive(): ApiError {
  return invariantViolation([{ code: 'ORG_NOT_ACTIVE', message: 'Payment instructions can only be changed in an active company' }])
}

async function requireActiveOrg(db: D1Database, orgId: string): Promise<void> {
  const status = await db.prepare('SELECT status FROM orgs WHERE id = ?').bind(orgId).first<string>('status')
  if (status !== 'active') throw orgNotActive()
}

/** A failed batch: the company no longer active, a concurrent decision or proposal (409), or anything else rethrown. */
async function rethrow(error: unknown, db: D1Database, orgId: string, message: string): Promise<never> {
  const failure = classifyBatchFailure(error)
  if (!failure) throw error
  if (failure.kind === 'unavailable') throw new ApiError('unavailable', failure.message)
  if (failure.kind === 'violation') throw invariantViolation([{ code: failure.code, message: failure.message }])
  if (failure.kind === 'conflict') {
    await requireActiveOrg(db, orgId)
    throw new ApiError('conflict', message, undefined, { reason: 'state_changed' })
  }
  throw error
}

/** The decided row as the answer gives it: the caller decided it now. */
function decided(row: ProposalRow, status: api.PaymentInstruction['status'], userId: string, now: number, note: string | null): ProposalRow {
  return { ...row, status, decided_by: userId, decided_at: now, decision_note: note, version: row.version + 1 }
}

/** Decides the proposal still pending at the reviewed version; `who` also requires the caller (not) to be its proposer. */
function decide(db: D1Database, row: ProposalRow, status: string, userId: string, now: number, note: string | null, who?: 'proposer' | 'not_proposer') {
  const actor = who === 'proposer' ? ' AND proposed_by = ?' : who === 'not_proposer' ? ' AND proposed_by <> ?' : ''
  return db.prepare(
    `UPDATE payment_instruction_proposals SET status = ?, decided_by = ?, decided_at = ?, decision_note = ?, version = version + 1
     WHERE org_id = ? AND id = ? AND status = 'PROPOSED' AND version = ?${actor}`,
  ).bind(status, userId, now, note, row.org_id, row.id, row.version, ...(who ? [userId] : []))
}

const changedOne = (db: D1Database) => db.prepare('INSERT INTO batch_assertions (ok) VALUES (changes() = 1)')

export function paymentInstructionRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>()

  async function labelsFor(c: Context<AppEnv>, ids: (string | null)[]) {
    return userActorLabels(c.env.DB, ids, c.get('org').pii)
  }

  routes.get('/payment-instructions', async (c) => {
    const orgId = c.req.param('orgId')!
    const { results } = await c.env.DB.prepare(
      'SELECT * FROM payment_instruction_proposals WHERE org_id = ? ORDER BY proposed_at DESC, rowid DESC',
    ).bind(orgId).all<ProposalRow>()
    const labels = await labelsFor(c, results.flatMap((row) => [row.proposed_by, row.decided_by]))
    const rows = results.map((row) => proposalJson(row, labels, !c.get('auth').appAdmin))
    return c.json(api.paymentInstructionsResponseSchema.parse({
      active: rows.find((row) => row.status === 'ACTIVE') ?? null,
      proposed: rows.find((row) => row.status === 'PROPOSED') ?? null,
      history: rows.filter((row) => row.status !== 'ACTIVE' && row.status !== 'PROPOSED'),
    }))
  })

  routes.post('/payment-instructions', async (c) => {
    const input = await readJson(c, api.proposePaymentInstructionsRequestSchema)
    const orgId = c.req.param('orgId')!
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/payment-instructions', input)
    if (mutation.replay) return mutation.replay
    await requireActiveOrg(c.env.DB, orgId)
    const auth = c.get('auth')
    const now = deps.now()
    const row: ProposalRow = {
      id: crypto.randomUUID(), org_id: orgId, details: JSON.stringify(input.details), status: 'PROPOSED',
      proposed_by: auth.user.id, proposed_at: now, decided_by: null, decided_at: null, decision_note: null, version: 1,
    }
    const body = proposalJson(row, await labelsFor(c, [auth.user.id]), false)
    try {
      const replay = await commitIdempotent(c.env.DB, mutation, [
        activeOrg(c.env.DB, orgId),
        c.env.DB.prepare(
          `INSERT INTO payment_instruction_proposals (org_id, id, details, status, proposed_by, proposed_at, version)
           VALUES (?, ?, ?, 'PROPOSED', ?, ?, 1)`,
        ).bind(orgId, row.id, row.details, auth.user.id, now),
        insertAudit(c.env.DB, audit(c, now, 'payment_instructions.proposed', row.id, {
          status: 'PROPOSED', version: 1, fields: Object.keys(input.details).sort(),
        })),
      ], 201, body, now)
      return replay ?? c.json(body, 201)
    } catch (error) {
      return rethrow(error, c.env.DB, orgId, 'Another change to the payment instructions is already pending')
    }
  })

  routes.post('/payment-instructions/:id/confirm', async (c) => {
    const input = await readJson(c, api.confirmPaymentInstructionsRequestSchema)
    const orgId = c.req.param('orgId')!
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/payment-instructions/:id/confirm', input)
    if (mutation.replay) return mutation.replay
    await requireActiveOrg(c.env.DB, orgId)
    const db = c.env.DB
    const auth = c.get('auth')
    const row = await proposalRow(db, orgId, c.req.param('id')!)
    requirePending(row, input.version)
    const active = await db.prepare("SELECT id, version FROM payment_instruction_proposals WHERE org_id = ? AND status = 'ACTIVE'")
      .bind(orgId).first<{ id: string; version: number }>()
    const now = deps.now()
    const labels = await labelsFor(c, [row.proposed_by, auth.user.id])
    const body = proposalJson(decided(row, 'ACTIVE', auth.user.id, now, null), labels, false)
    const proposer = await db.prepare('SELECT display_name, email FROM users WHERE id = ?').bind(row.proposed_by)
      .first<{ display_name: string | null; email: string | null }>()
    const notices = await adminNotices(db, now, orgId, 'payment_instructions.changed', {
      organization: mailOrganization(c.get('org').displayName),
      proposedBy: mailPerson(proposer?.display_name, proposer?.email),
      confirmedBy: mailPerson(auth.user.displayName, auth.user.email),
    }, `payment-instructions:${row.id}:confirmed`, { type: 'payment_instruction', id: row.id })
    try {
      const replay = await commitIdempotent(db, mutation, [
        activeOrg(db, orgId),
        ...(active ? [
          db.prepare(
            `UPDATE payment_instruction_proposals SET status = 'SUPERSEDED', version = version + 1
             WHERE org_id = ? AND id = ? AND status = 'ACTIVE' AND version = ?`,
          ).bind(orgId, active.id, active.version),
          changedOne(db),
          insertAudit(db, audit(c, now, 'payment_instructions.superseded', active.id, {
            status: 'SUPERSEDED', version: active.version + 1, supersededBy: row.id,
          })),
        ] : []),
        decide(db, row, 'ACTIVE', auth.user.id, now, null),
        changedOne(db),
        // The active copy How to exercise reads, written from the proposal just confirmed.
        db.prepare(
          `INSERT INTO payment_instructions (org_id, details, updated_by, updated_at, version) VALUES (?, ?, ?, ?, 1)
           ON CONFLICT (org_id) DO UPDATE SET details = excluded.details, updated_by = excluded.updated_by,
             updated_at = excluded.updated_at, version = payment_instructions.version + 1`,
        ).bind(orgId, row.details, auth.user.id, now),
        insertAudit(db, audit(c, now, 'payment_instructions.confirmed', row.id, {
          status: 'ACTIVE', version: row.version + 1, supersededId: active?.id ?? null, notices: notices.ids.length,
        })),
        ...notices.statements,
      ], 200, body, now)
      return replay ?? c.json(body)
    } catch (error) {
      return rethrow(error, db, orgId, CHANGED)
    }
  })

  routes.post('/payment-instructions/:id/reject', async (c) => {
    const input = await readJson(c, api.rejectPaymentInstructionsRequestSchema)
    const orgId = c.req.param('orgId')!
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/payment-instructions/:id/reject', input)
    if (mutation.replay) return mutation.replay
    await requireActiveOrg(c.env.DB, orgId)
    const db = c.env.DB
    const auth = c.get('auth')
    const row = await proposalRow(db, orgId, c.req.param('id')!)
    requirePending(row, input.version)
    const now = deps.now()
    if (row.proposed_by === auth.user.id) {
      await deny(c, now, 'four_eyes_required', 'Another app admin rejects a proposal; withdraw your own instead', row.id)
    }
    const body = proposalJson(decided(row, 'REJECTED', auth.user.id, now, input.note), await labelsFor(c, [row.proposed_by, auth.user.id]), false)
    try {
      const replay = await commitIdempotent(db, mutation, [
        activeOrg(db, orgId),
        decide(db, row, 'REJECTED', auth.user.id, now, input.note, 'not_proposer'),
        changedOne(db),
        insertAudit(db, audit(c, now, 'payment_instructions.rejected', row.id, { status: 'REJECTED', version: row.version + 1 })),
      ], 200, body, now)
      return replay ?? c.json(body)
    } catch (error) {
      return rethrow(error, db, orgId, CHANGED)
    }
  })

  routes.post('/payment-instructions/:id/withdraw', async (c) => {
    const input = await readJson(c, api.withdrawPaymentInstructionsRequestSchema)
    const orgId = c.req.param('orgId')!
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/payment-instructions/:id/withdraw', input)
    if (mutation.replay) return mutation.replay
    await requireActiveOrg(c.env.DB, orgId)
    const db = c.env.DB
    const auth = c.get('auth')
    const row = await proposalRow(db, orgId, c.req.param('id')!)
    requirePending(row, input.version)
    const now = deps.now()
    if (row.proposed_by !== auth.user.id) {
      await deny(c, now, 'proposer_only', 'Only the app admin who proposed this change can withdraw it', row.id)
    }
    const body = proposalJson(decided(row, 'WITHDRAWN', auth.user.id, now, null), await labelsFor(c, [row.proposed_by]), false)
    try {
      const replay = await commitIdempotent(db, mutation, [
        activeOrg(db, orgId),
        decide(db, row, 'WITHDRAWN', auth.user.id, now, null, 'proposer'),
        changedOne(db),
        insertAudit(db, audit(c, now, 'payment_instructions.withdrawn', row.id, { status: 'WITHDRAWN', version: row.version + 1 })),
      ], 200, body, now)
      return replay ?? c.json(body)
    } catch (error) {
      return rethrow(error, db, orgId, CHANGED)
    }
  })

  return routes
}
