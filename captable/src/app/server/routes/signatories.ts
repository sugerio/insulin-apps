import { api } from '#shared'
import { Hono, type Context } from 'hono'
import { insertAudit } from '../lib/audit.ts'
import { ApiError, clientIp, notFound, readJson, userAgent } from '../lib/http.ts'
import { commitIdempotent, prepareIdempotency } from '../lib/idempotency.ts'
import { SIGNATORY_COLUMNS, signatoryJson, type SignatoryRow } from '../lib/read/orgs.ts'
import type { AppDeps, AppEnv } from '../types.ts'

// Company › Signatories: an app admin adds the officers who sign for the company, and gives an imported one the address
// e-signing sends the company's signing link to. Who signs is decided by these rows, never by code. Both routes are
// app-admin only and stay in a browser (shared/api/browser-only.ts).

function audit(c: Context<AppEnv>, now: number, action: string, targetId: string, details: Record<string, unknown>) {
  const auth = c.get('auth')
  return insertAudit(c.env.DB, {
    occurredAt: now, orgId: c.req.param('orgId'), actorUserId: auth.user.id, actorEmail: auth.user.email,
    authMethod: auth.authMethod, action, targetType: 'org_signatory', targetId, result: 'success',
    ip: clientIp(c), userAgent: userAgent(c), details,
  })
}

const FIELDS = ['name', 'title', 'email', 'capabilities', 'active'] as const

export function signatoryRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>()

  routes.post('/signatories', async (c) => {
    const input = await readJson(c, api.createSignatoryRequestSchema)
    const orgId = c.req.param('orgId')!
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/signatories', input)
    if (mutation.replay) return mutation.replay
    const now = deps.now()
    const row: SignatoryRow = {
      id: crypto.randomUUID(), name: input.name, title: input.title ?? null, email: input.email,
      capabilities: JSON.stringify(input.capabilities), active: 1, pulley_id: null, version: 1,
    }
    const body = signatoryJson(row, true)
    const replay = await commitIdempotent(c.env.DB, mutation, [
      c.env.DB.prepare(
        `INSERT INTO org_signatories (id, org_id, name, title, email, capabilities, active, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, ?)`,
      ).bind(row.id, orgId, row.name, row.title, row.email, row.capabilities, now, now),
      audit(c, now, 'signatory.created', row.id, { capabilities: input.capabilities, summary: 'Company signatory added' }),
    ], 201, body, now)
    return replay ?? c.json(body, 201)
  })

  routes.patch('/signatories/:id', async (c) => {
    const input = await readJson(c, api.patchSignatoryRequestSchema)
    const orgId = c.req.param('orgId')!
    const id = c.req.param('id')!
    const mutation = await prepareIdempotency(c, orgId, 'PATCH /api/orgs/:orgId/signatories/:id', input)
    if (mutation.replay) return mutation.replay
    const current = await c.env.DB.prepare(`SELECT ${SIGNATORY_COLUMNS} FROM org_signatories WHERE org_id = ? AND id = ?`)
      .bind(orgId, id).first<SignatoryRow>()
    if (!current) throw notFound('Signatory not found')
    const stale = () => new ApiError('conflict', 'The signatory changed since you loaded it; reload and try again', undefined, { reason: 'stale_version' })
    if (current.version !== input.version) throw stale()
    const now = deps.now()
    const next: SignatoryRow = {
      ...current,
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.email !== undefined ? { email: input.email } : {}),
      ...(input.capabilities !== undefined ? { capabilities: JSON.stringify(input.capabilities) } : {}),
      ...(input.active !== undefined ? { active: input.active ? 1 : 0 } : {}),
      version: current.version + 1,
    }
    const changed = FIELDS.filter((field) => next[field] !== current[field])
    const body = signatoryJson(next, true)
    try {
      const replay = await commitIdempotent(c.env.DB, mutation, [
        c.env.DB.prepare(
          `UPDATE org_signatories SET name = ?, title = ?, email = ?, capabilities = ?, active = ?, version = ?, updated_at = ?
           WHERE org_id = ? AND id = ? AND version = ?`,
        ).bind(next.name, next.title, next.email, next.capabilities, next.active, next.version, now, orgId, id, input.version),
        // A change that landed meanwhile moved the version: the guarded update changed nothing, so the batch aborts.
        c.env.DB.prepare('INSERT INTO batch_assertions (ok) VALUES (changes() = 1)'),
        audit(c, now, 'signatory.updated', id, { fields: changed, summary: 'Company signatory changed' }),
      ], 200, body, now)
      return replay ?? c.json(body)
    } catch (error) {
      if (error instanceof Error && /stale version|batch assertion failed/i.test(error.message)) throw stale()
      throw error
    }
  })

  return routes
}
