import { api } from '#shared'
import { Hono, type Context } from 'hono'
import { insertAudit } from '../lib/audit.ts'
import { connectionJson, connectionRow, esignAddresses, openSecret, testClient, testRecord, type TestOutcome } from '../lib/esign/connection.ts'
import { ApiError, clientIp, log, readJson, userAgent } from '../lib/http.ts'
import { commitIdempotent, prepareIdempotency } from '../lib/idempotency.ts'
import { invariantViolation } from '../lib/ledger/errors.ts'
import { adminNotices } from '../lib/notifications/admins.ts'
import { mailOrganization, mailPerson } from '../lib/notifications/templates.ts'
import { keyRingOf, seal, SealError } from '../lib/seal.ts'
import type { AppDeps, AppEnv } from '../types.ts'

// Company › Profile & Settings › E-signature: an app admin connects the company to Esign with an OAuth client of the
// company's own Insulin organization. The secret is sealed and never returned; a new client, a new secret, or turning
// the connection on is tested against Esign before it is saved, and a client of another organization, one the platform
// refuses, or one that can't send envelopes is never saved. Every save is audited without the secret, and every app
// admin seen is told. Saving and testing stay in a browser (shared/api/browser-only.ts); reading is an app admin's.

const ROUTE = 'PUT /api/orgs/:orgId/esign/connection'

function audit(c: Context<AppEnv>, now: number, action: string, details: Record<string, unknown>, result: 'success' | 'error' = 'success') {
  const auth = c.get('auth')
  return insertAudit(c.env.DB, {
    occurredAt: now, orgId: c.req.param('orgId'), actorUserId: auth.user.id, actorEmail: auth.user.email,
    authMethod: auth.authMethod, action, targetType: 'esign_connection', targetId: c.req.param('orgId'), result,
    ip: clientIp(c), userAgent: userAgent(c), details,
  })
}

const stale = () => new ApiError('conflict', 'The e-signature connection changed since you loaded it; reload and try again', undefined, { reason: 'stale_version' })

/** Why a tested client isn't saved, by what the test found. */
function refusal(outcome: TestOutcome): Error {
  switch (outcome.error) {
    case 'client_refused':
      return invariantViolation([{ code: 'ESIGN_CLIENT_REFUSED', message: 'The platform refused this client: check its ID and secret on Esign\'s API access tab' }])
    case 'other_organization':
      return invariantViolation([{ code: 'ESIGN_OTHER_ORGANIZATION', message: 'This client belongs to another Insulin organization: create one in this company\'s organization' }])
    case 'missing_permission':
      return invariantViolation([{ code: 'ESIGN_PERMISSION_MISSING', message: 'This client can\'t send envelopes: give it a role with Send and manage envelopes in Esign' }])
    default:
      return invariantViolation([{ code: 'ESIGN_UNREACHABLE', message: 'Esign couldn\'t be reached to test the client, so nothing was saved: try again in a minute' }])
  }
}

export function esignConnectionRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>()

  routes.get('/esign/connection', async (c) => {
    return c.json(await connectionJson(c.env.DB, c.env, await connectionRow(c.env.DB, c.req.param('orgId')!)))
  })

  routes.put('/esign/connection', async (c) => {
    const input = await readJson(c, api.saveEsignConnectionRequestSchema)
    const orgId = c.req.param('orgId')!
    // The receipt's request hash never covers the secret: a retry with the same key is the same intent.
    const mutation = await prepareIdempotency(c, orgId, ROUTE, { ...input, clientSecret: input.clientSecret === undefined ? null : 'set' })
    if (mutation.replay) return mutation.replay
    const db = c.env.DB
    const auth = c.get('auth')
    const addresses = esignAddresses(c.env)
    if (!addresses) {
      throw invariantViolation([{ code: 'ESIGN_UNAVAILABLE', message: 'E-signature works only on the Insulin platform: this server has no address for Esign' }])
    }
    const current = await connectionRow(db, orgId)
    if ((current?.config_version ?? 0) !== input.version) throw stale()
    if (!current && input.clientSecret === undefined) {
      throw new ApiError('validation_failed', 'Enter the client secret', [{ path: 'clientSecret', message: 'Enter the client secret' }])
    }
    const changes = api.esignConnectionChanges(current ? { clientId: current.client_id, enabled: current.enabled === 1 } : null, input)
    if (current && changes.length === 0) {
      const body = await connectionJson(db, c.env, current)
      return await commitIdempotent(db, mutation, [], 200, body, deps.now()) ?? c.json(body)
    }
    let ring
    try {
      ring = await keyRingOf(c.env.CAPTABLE_SEAL_KEY)
    } catch (error) {
      if (!(error instanceof SealError)) throw error
      log('esign_seal_key_unusable', { orgId, reason: error.reason })
      throw invariantViolation([{ code: 'ESIGN_SEAL_KEY_MISSING', message: 'Cap Table\'s credential key isn\'t set up, so the secret can\'t be kept: ask the operator' }])
    }
    let secret = input.clientSecret
    if (secret === undefined) {
      const opened = await openSecret(c.env, current!)
      if ('problem' in opened) {
        const message = 'The saved secret can\'t be opened any more: enter it again'
        throw new ApiError('validation_failed', message, [{ path: 'clientSecret', message }])
      }
      secret = opened.secret
    }
    // A new client or secret, or turning the connection on, is tested first; turning it off alone isn't.
    const tested = changes.some((change) => change !== 'disabled')
    const outcome = tested
      ? await testClient({ ...addresses, clientId: input.clientId, clientSecret: secret }, c.env.ESIGN_FETCH ?? fetch, deps.now, auth.consoleOrganizationId)
      : null
    if (outcome && !outcome.ok) throw refusal(outcome)
    const now = deps.now()
    const version = (current?.config_version ?? 0) + 1
    const sealedSecret = input.clientSecret !== undefined ? await seal(ring, 'esign-client', orgId, input.clientSecret) : null
    const sealedToken = outcome?.token ? await seal(ring, 'esign-token', orgId, outcome.token.value) : null
    const keepToken = !tested && current !== null
    const values = {
      client_id: input.clientId,
      secret_ciphertext: sealedSecret?.ciphertext ?? current!.secret_ciphertext,
      secret_key_version: sealedSecret?.keyVersion ?? current!.secret_key_version,
      secret_key_fingerprint: sealedSecret?.keyFingerprint ?? current!.secret_key_fingerprint,
      secret_set_at: sealedSecret ? now : current!.secret_set_at,
      secret_set_by: sealedSecret ? auth.user.id : current!.secret_set_by,
      esign_organization_id: outcome?.me?.organizationId ?? current?.esign_organization_id ?? null,
      enabled: input.enabled ? 1 : 0,
      token_ciphertext: keepToken ? current!.token_ciphertext : sealedToken?.ciphertext ?? null,
      token_key_version: keepToken ? current!.token_key_version : sealedToken?.keyVersion ?? null,
      token_key_fingerprint: keepToken ? current!.token_key_fingerprint : sealedToken?.keyFingerprint ?? null,
      token_expires_at: keepToken ? current!.token_expires_at : sealedToken ? outcome!.token!.expiresAt : null,
      // A client that passed its test runs again; turning the connection off leaves a stop as it was.
      stopped_at: outcome ? null : current?.stopped_at ?? null,
      stopped_reason: outcome ? null : current?.stopped_reason ?? null,
      last_test_at: outcome ? now : current?.last_test_at ?? null,
      last_test_by: outcome ? auth.user.id : current?.last_test_by ?? null,
      last_test_version: outcome ? version : current?.last_test_version ?? null,
      last_test_ok: outcome ? 1 : current?.last_test_ok ?? null,
      last_test_result: outcome ? testRecord(outcome) : current?.last_test_result ?? null,
      config_version: version,
      updated_at: now,
      updated_by: auth.user.id,
    }
    const columns = Object.keys(values) as (keyof typeof values)[]
    const statements: D1PreparedStatement[] = current
      ? [
        db.prepare(`UPDATE esign_connections SET ${columns.map((column) => `${column} = ?`).join(', ')} WHERE org_id = ? AND config_version = ?`)
          .bind(...columns.map((column) => values[column]), orgId, current.config_version),
        // A save meanwhile moved the version: the guarded update changed nothing, so the batch stops here.
        db.prepare('INSERT INTO batch_assertions (ok) VALUES (changes() = 1)'),
      ]
      : [
        db.prepare(`INSERT INTO esign_connections (org_id, ${columns.join(', ')}, created_at, created_by) VALUES (?, ${columns.map(() => '?').join(', ')}, ?, ?)`)
          .bind(orgId, ...columns.map((column) => values[column]), now, auth.user.id),
      ]
    statements.push(audit(c, now, 'esign.connection_saved', { changes, version, summary: 'E-signature connection saved' }))
    const notices = await adminNotices(db, now, orgId, 'ops.esign_changed', {
      organization: mailOrganization(c.get('org').displayName),
      changedBy: mailPerson(auth.user.displayName, auth.user.email),
      changes,
    }, `esign-changed:${version}`, { type: 'esign_connection', id: orgId })
    statements.push(...notices.statements)
    const saved = { ...(current ?? { org_id: orgId, created_at: now, created_by: auth.user.id }), ...values }
    const body = await connectionJson(db, c.env, saved)
    try {
      const replay = await commitIdempotent(db, mutation, statements, 200, body, now)
      if (replay) return replay
    } catch (error) {
      if (/batch assertion failed|UNIQUE constraint failed: esign_connections/.test(String((error as Error)?.message))) throw stale()
      throw error
    }
    return c.json(body)
  })

  routes.post('/esign/connection/test', async (c) => {
    const orgId = c.req.param('orgId')!
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/esign/connection/test', {})
    if (mutation.replay) return mutation.replay
    const db = c.env.DB
    const auth = c.get('auth')
    const addresses = esignAddresses(c.env)
    if (!addresses) {
      throw invariantViolation([{ code: 'ESIGN_UNAVAILABLE', message: 'E-signature works only on the Insulin platform: this server has no address for Esign' }])
    }
    const row = await connectionRow(db, orgId)
    if (!row) throw invariantViolation([{ code: 'ESIGN_NOT_SET_UP', message: 'Save the Esign client first' }])
    const opened = await openSecret(c.env, row)
    if ('problem' in opened) {
      throw invariantViolation([{ code: 'ESIGN_SECRET_UNREADABLE', message: 'The saved secret can\'t be opened any more: enter it again' }])
    }
    const outcome = await testClient({ ...addresses, clientId: row.client_id, clientSecret: opened.secret }, c.env.ESIGN_FETCH ?? fetch, deps.now, auth.consoleOrganizationId)
    const now = deps.now()
    const ring = await keyRingOf(c.env.CAPTABLE_SEAL_KEY)
    const sealedToken = outcome.token ? await seal(ring, 'esign-token', orgId, outcome.token.value) : null
    const tested = {
      ...row,
      last_test_at: now, last_test_by: auth.user.id, last_test_version: row.config_version, last_test_ok: outcome.ok ? 1 : 0, last_test_result: testRecord(outcome),
      // A test that passes restarts a stopped connection and keeps its token.
      ...(outcome.ok ? {
        stopped_at: null, stopped_reason: null, esign_organization_id: outcome.me?.organizationId ?? row.esign_organization_id,
        token_ciphertext: sealedToken?.ciphertext ?? null, token_key_version: sealedToken?.keyVersion ?? null,
        token_key_fingerprint: sealedToken?.keyFingerprint ?? null, token_expires_at: sealedToken ? outcome.token!.expiresAt : null,
      } : {}),
    }
    const body = await connectionJson(db, c.env, tested)
    const replay = await commitIdempotent(db, mutation, [
      db.prepare(
        `UPDATE esign_connections SET last_test_at = ?, last_test_by = ?, last_test_version = ?, last_test_ok = ?, last_test_result = ?,
           stopped_at = ?, stopped_reason = ?, esign_organization_id = ?, token_ciphertext = ?, token_key_version = ?,
           token_key_fingerprint = ?, token_expires_at = ?
         WHERE org_id = ? AND config_version = ?`,
      ).bind(
        now, auth.user.id, row.config_version, outcome.ok ? 1 : 0, tested.last_test_result, tested.stopped_at, tested.stopped_reason,
        tested.esign_organization_id, tested.token_ciphertext, tested.token_key_version, tested.token_key_fingerprint,
        tested.token_expires_at, orgId, row.config_version,
      ),
      db.prepare('INSERT INTO batch_assertions (ok) VALUES (changes() = 1)'),
      audit(c, now, 'esign.connection_tested', {
        version: row.config_version, ok: outcome.ok, error: outcome.error, restarted: outcome.ok && row.stopped_at !== null,
        summary: outcome.ok ? 'E-signature connection tested' : 'E-signature connection test failed',
      }, outcome.ok ? 'success' : 'error'),
    ], 200, body, now).catch((error: unknown) => {
      if (/batch assertion failed/.test(String((error as Error)?.message))) throw stale()
      throw error
    })
    return replay ?? c.json(body)
  })

  return routes
}
