import type { api } from '#shared'
import type { Context } from 'hono'
import { isSelfDealing } from '../lib/access/self-dealing.ts'
import { insertAudit } from '../lib/audit.ts'
import { resolvedDocumentHolders } from '../lib/documents/visibility.ts'
import type { Party } from '../lib/esign/boxes.ts'
import { EsignError, type EsignClient } from '../lib/esign/client.ts'
import { esignReadiness } from '../lib/esign/connection.ts'
import { ApiError, clientIp, log, userAgent } from '../lib/http.ts'
import type { IdempotencyContext } from '../lib/idempotency.ts'
import { invariantViolation } from '../lib/ledger/errors.ts'
import { loadReadContext, replayed, type ReadContext } from '../lib/read/context.ts'
import { securityDetail } from '../lib/read/securities.ts'
import type { AppDeps, AppEnv } from '../types.ts'
import { viewerOf } from './reads.ts'

// What the e-signature routes share (docs/architecture.md, E-signature): the company's Esign client or why it can't be
// used, Esign's failures as answers, the self-dealing refusal, audit rows, and the grant as the ledger has it now.

export const violation = (code: string, message: string): never => {
  throw invariantViolation([{ code, message }])
}

/** Who still signs a grant waiting for signatures, holder first. */
export const MISSING_PARTIES: Partial<Record<string, readonly Party[]>> = {
  pending_holder: ['holder'],
  pending_company: ['company'],
  pending_both: ['holder', 'company'],
}

export const seedOf = (kind: string, mutation: IdempotencyContext) => `${kind}:${mutation.scope}:${mutation.actor}:${mutation.route}:${mutation.key}`

/** The company's Esign client, ready to call; or why e-signature can't be used now. */
export async function esignConnectionFor(c: Context<AppEnv>, deps: AppDeps): Promise<{ client: EsignClient; version: number; origin: string; appOrigin: string; local: boolean }> {
  const readiness = await esignReadiness(c.env.DB, c.env, c.req.param('orgId')!, deps.now)
  switch (readiness.state) {
    case 'ready':
      return { client: readiness.client, version: readiness.row.config_version, origin: readiness.origin, appOrigin: readiness.appOrigin, local: readiness.local }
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

export function audit(c: Context<AppEnv>, now: number, action: string, targetId: string, details: Record<string, unknown>, targetType = 'esign_template') {
  const auth = c.get('auth')
  return insertAudit(c.env.DB, {
    occurredAt: now, orgId: c.req.param('orgId'), actorUserId: auth.user.id, actorEmail: auth.user.email,
    authMethod: auth.authMethod, action, targetType, targetId, result: 'success',
    ip: clientIp(c), userAgent: userAgent(c), details,
  })
}

/** Nobody acts on an agreement on their own holdings (the self-dealing rule); the refusal is audited. */
export async function refuseSelfDealing(
  c: Context<AppEnv>, deps: AppDeps, detail: Pick<api.SecurityDetail, 'id' | 'stakeholderId'>,
  message = 'An administrator cannot prepare an agreement on their own holdings',
): Promise<void> {
  const auth = c.get('auth')
  const orgId = c.req.param('orgId')!
  if (!auth.user.email || !await isSelfDealing(c.env.DB, orgId, auth.user.email, [detail.stakeholderId])) return
  await insertAudit(c.env.DB, {
    occurredAt: deps.now(), orgId, actorUserId: auth.user.id, actorEmail: auth.user.email, authMethod: auth.authMethod,
    action: 'access.denied', targetType: 'security', targetId: detail.id, result: 'denied', reason: 'self_dealing',
    ip: clientIp(c), userAgent: userAgent(c), details: { method: c.req.method, path: c.req.path },
  }).run()
  throw new ApiError('self_dealing', message)
}

/** Nobody takes a document about their own holdings away either, as the documents routes refuse it; audited. */
export async function refuseOwnDocument(c: Context<AppEnv>, deps: AppDeps, documentId: string): Promise<void> {
  const auth = c.get('auth')
  const orgId = c.req.param('orgId')!
  const holders = [...await resolvedDocumentHolders(c.env.DB, { org_id: orgId, id: documentId })]
  if (!auth.user.email || !await isSelfDealing(c.env.DB, orgId, auth.user.email, holders)) return
  await insertAudit(c.env.DB, {
    occurredAt: deps.now(), orgId, actorUserId: auth.user.id, actorEmail: auth.user.email, authMethod: auth.authMethod,
    action: 'access.denied', targetType: 'document', targetId: documentId, result: 'denied', reason: 'self_dealing',
    ip: clientIp(c), userAgent: userAgent(c), details: { method: c.req.method, path: c.req.path },
  }).run()
  throw new ApiError('self_dealing', 'An administrator cannot change documents about their own holdings')
}

/** The grant as the ledger is now, and the read context its values are read from. */
export async function grantOf(c: Context<AppEnv>, deps: AppDeps, securityId: string): Promise<{ ctx: ReadContext; state: ReturnType<typeof replayed>; detail: api.SecurityDetail }> {
  const ctx = await loadReadContext(c.env.DB, c.get('config'), c.req.param('orgId')!, viewerOf(c), deps.now())
  const state = replayed(ctx, { asOf: ctx.today, asKnownAt: null })
  return { ctx, state, detail: await securityDetail(ctx, state, securityId) }
}
