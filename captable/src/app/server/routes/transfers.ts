import { api } from '#shared'
import { Hono, type Context } from 'hono'
import { currentMember } from '../lib/access/members.ts'
import { insertAudit, type AuditEntry } from '../lib/audit.ts'
import { sha256Hex } from '../lib/crypto.ts'
import { bytesToHex } from '../lib/encoding.ts'
import { ApiError, clientIp, forbidden, log, notFound, readJson, userAgent } from '../lib/http.ts'
import type { AppDeps, AppEnv } from '../types.ts'
import { checkDownload, checkUpload } from './documents.ts'

// Files through AI apps. Connect AI's tools carry JSON only, so an AI app asks for a one-time link instead
// (`POST /api/orgs/:orgId/transfers`, through its change tool) and sends or fetches the file with its own HTTP tool, at
// `/api/transfers/<id>` with the token in X-Transfer-Token. That path is public (package.json `insulin.publicPaths`):
// the gateway sends no identity there. The link stands for one call of a route the person could make themselves, a
// download of a document, a report or a snapshot's full JSON, or an upload of a document or a new version, checked when
// it is issued and again, by the route itself, when it is used: within 15 minutes, once, while member status still
// shows the person as a member. The token is kept only as its SHA-256, cleared when the link is used.

const TRANSFER_MS = 15 * 60_000
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** The routes a link may stand for: what answers with a file, and what takes one. */
const DOWNLOADS = new Set(['downloadDocument', 'runReport', 'getSnapshotFull'])
const UPLOADS = new Set(['uploadDocument', 'uploadDocumentVersion'])
const COMPANY_ROUTE = /^\/api\/orgs\/([^/]+)\/documents\/([^/]+)/

interface TransferRow {
  id: string
  org_id: string
  user_id: string
  direction: 'download' | 'upload'
  path: string
  query: string
  headers: string
  byte_size: number | null
  permissions: string
  token_hash: string | null
  expires_at: number
}

const noStore = { 'Cache-Control': 'no-store' }

function randomToken(): string {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(32)))
}

/** Compares two hex digests of the same length without stopping at the first difference. */
function sameDigest(left: string, right: string): boolean {
  if (left.length !== right.length) return false
  let difference = 0
  for (let index = 0; index < left.length; index += 1) difference |= left.charCodeAt(index) ^ right.charCodeAt(index)
  return difference === 0
}

/** The headers the upload route reads, from what the issue request said about the file. */
function uploadHeaders(body: Extract<api.IssueTransferRequest, { direction: 'upload' }>): Record<string, string> {
  return {
    'content-type': body.contentType,
    [api.HEADERS.filename]: encodeURIComponent(body.filename),
    [api.HEADERS.documentKind]: body.kind,
    [api.HEADERS.contentSha256]: body.sha256,
    ...(body.collectionId ? { [api.HEADERS.collectionId]: body.collectionId } : {}),
    ...(body.link ? { [api.HEADERS.linkTarget]: body.link.type, [api.HEADERS.linkId]: body.link.id, [api.HEADERS.linkRole]: body.link.role } : {}),
  }
}

function search(query: Record<string, string>): string {
  const params = new URLSearchParams(query).toString()
  return params ? `?${params}` : ''
}

export function transferRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>()

  routes.post('/transfers', async (c) => {
    const auth = c.get('auth')
    const orgId = c.req.param('orgId')!
    // API clients reach the routes themselves, with the file as the body or the answer.
    if (auth.accessVia !== 'mcp') throw forbidden('Only an AI app needs a one-time link: call the route itself')
    const body = await readJson(c, api.issueTransferRequestSchema)
    const method = body.direction === 'upload' ? 'POST' : 'GET'
    const route = api.routeFor(method, body.path)
    const allowed = body.direction === 'upload' ? UPLOADS : DOWNLOADS
    if (!route || !allowed.has(route.id)) {
      throw new ApiError('validation_failed', body.direction === 'upload'
        ? 'An upload link is for /api/orgs/<orgId>/documents or /api/orgs/<orgId>/documents/<id>/versions'
        : 'A download link is for a document, a report or a snapshot’s full JSON')
    }
    if (!body.path.startsWith(`/api/orgs/${orgId}/`)) throw new ApiError('validation_failed', 'The path names another company')
    const query = body.direction === 'download' ? body.query ?? {} : {}
    if (route.query) {
      const checked = route.query.safeParse(query)
      if (!checked.success) throw new ApiError('validation_failed', 'The query is invalid', checked.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })))
    } else if (Object.keys(query).length > 0) throw new ApiError('validation_failed', 'This route takes no query')
    // What stays in a browser stays there through a link too, and the route's own rules hold before any link exists.
    if (route.adminOnly && !auth.appAdmin) throw forbidden('Only an app admin can do this')
    const reason = api.browserOnlyReason(route.id)
    if (reason) throw forbidden(reason)
    const target = COMPANY_ROUTE.exec(body.path)?.[2] ?? null
    let headers: Record<string, string> = {}
    if (body.direction === 'upload') {
      headers = uploadHeaders(body)
      await checkUpload(c, deps, orgId, (name) => headers[name.toLowerCase()], route.id === 'uploadDocumentVersion' ? target : null)
    } else if (route.id === 'downloadDocument' && target) {
      await checkDownload(c, deps, orgId, target)
    }

    const now = deps.now()
    const id = crypto.randomUUID()
    const token = randomToken()
    const expiresAt = now + TRANSFER_MS
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO file_transfers (id, org_id, user_id, direction, path, query, headers, byte_size, permissions, token_hash, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(id, orgId, auth.user.id, body.direction, body.path, JSON.stringify(query), JSON.stringify(headers),
        body.direction === 'upload' ? body.byteSize : null, [...auth.permissions].join(' '), await sha256Hex(token), now, expiresAt),
      insertAudit(c.env.DB, {
        occurredAt: now, orgId, actorUserId: auth.user.id, actorEmail: auth.user.email, authMethod: auth.authMethod,
        action: 'transfer.issued', targetType: 'file_transfer', targetId: id, result: 'success', ip: clientIp(c), userAgent: userAgent(c),
        details: { direction: body.direction, route: route.id },
      }),
    ])
    const url = `${c.get('config').origin}/api/transfers/${id}`
    const answer: api.Transfer = {
      id, url, method: body.direction === 'upload' ? 'PUT' : 'GET', token, expiresAt,
      headers: { 'X-Transfer-Token': token },
      curl: body.direction === 'upload'
        ? `curl --fail-with-body -sS -T <file> -H 'X-Transfer-Token: ${token}' '${url}'`
        // --fail, not --fail-with-body: a refusal mustn't be written over a file fetched before.
        : `curl --fail -sS -o <file> -H 'X-Transfer-Token: ${token}' '${url}'`,
    }
    return c.json(api.transferSchema.parse(answer), 201, noStore)
  })

  return routes
}

/** One answer for a link that doesn't exist, was used, has lapsed, or isn't this token's: it says nothing about which. */
const invalid = () => new ApiError('unauthenticated', 'This link isn’t valid: ask the AI app for a new one.').toResponse(noStore)

function refusal(code: api.ApiErrorCode, message: string): Response {
  return new ApiError(code, message).toResponse(noStore)
}

/**
 * `GET` or `PUT /api/transfers/:id`, from the AI app's HTTP tool: no identity, only the link's token. The link is
 * claimed before any bytes move, and its call goes through the whole app as the person who asked for it, as an AI app
 * (`x-suger-access-via: mcp`), with their role from member status and no more than the permissions they had then. So
 * the route's own checks, the freeze and the download limits all apply, and the route audits what it does.
 */
export async function useTransfer(c: Context<AppEnv>, deps: AppDeps, app: Hono<AppEnv>): Promise<Response> {
  const id = c.req.param('id') ?? ''
  const token = c.req.header(api.TRANSFER_TOKEN_HEADER) ?? ''
  const appId = c.req.header('x-suger-app-id')
  const now = deps.now()
  const row = ID.test(id)
    ? await c.env.DB.prepare('SELECT * FROM file_transfers WHERE id = ?').bind(id).first<TransferRow>()
    : null
  if (!row || row.token_hash === null || row.expires_at <= now || !token || !appId || !sameDigest(await sha256Hex(token), row.token_hash)) return invalid()
  const method = row.direction === 'upload' ? 'PUT' : 'GET'
  if (c.req.method !== method) {
    return new ApiError('validation_failed', row.direction === 'upload' ? 'Send this link a PUT with the file as its body' : 'Send this link a GET')
      .toResponse({ ...noStore, Allow: method })
  }
  const length = c.req.header('Content-Length')
  if (row.direction === 'upload' && length !== String(row.byte_size)) {
    return refusal('validation_failed', `Send the file with Content-Length ${row.byte_size}, the length the link was asked for`)
  }

  const company = await c.env.DB.prepare('SELECT console_organization_id FROM orgs WHERE id = ?').bind(row.org_id).first<{ console_organization_id: string }>()
  const person = await c.env.DB.prepare('SELECT email, display_name FROM users WHERE id = ?').bind(row.user_id).first<{ email: string | null; display_name: string | null }>()
  if (!company || !person) return invalid()
  const audit = (action: string, result: AuditEntry['result'], reason: string | null, details: Record<string, unknown>): AuditEntry => ({
    occurredAt: deps.now(), orgId: row.org_id, actorUserId: row.user_id, actorEmail: person.email, authMethod: 'console',
    action, targetType: 'file_transfer', targetId: row.id, result, reason, ip: clientIp(c), userAgent: userAgent(c), details,
  })
  let member
  try {
    member = await currentMember(c.env, company.console_organization_id, row.user_id)
  } catch (error) {
    log('transfer_member_status_failed', { errorClass: (error as Error).name })
    await insertAudit(c.env.DB, audit('transfer.refused', 'error', 'member_status_unavailable', {})).run()
    return refusal('unavailable', 'Cap Table couldn’t check that you are still a member; try again in a minute')
  }
  if (!member) {
    await insertAudit(c.env.DB, audit('transfer.refused', 'denied', 'not_a_member', {})).run()
    return refusal('forbidden', 'The person who asked for this link is no longer a member here')
  }

  // Used once: the token goes with the claim, whatever the call then answers.
  const claimed = await c.env.DB.prepare('UPDATE file_transfers SET used_at = ?, token_hash = NULL WHERE id = ? AND token_hash = ? AND expires_at > ?')
    .bind(now, row.id, row.token_hash, now).run()
  if (claimed.meta.changes !== 1) return invalid()

  const config = c.get('config')
  // No more than the person had when they asked, nor than they have now.
  const held = member.permissions
  const permissions = held === null ? row.permissions : row.permissions.split(' ').filter((permission) => held.includes(permission)).join(' ')
  const headers = new Headers({
    'x-suger-user-id': row.user_id,
    'x-suger-organization-id': company.console_organization_id,
    'x-suger-app-id': appId,
    'x-suger-app-role': member.appRole,
    'x-suger-app-permissions': permissions,
    'x-suger-access-via': 'mcp',
    ...(person.email ? { 'x-suger-user-email': encodeURIComponent(person.email) } : {}),
    ...(person.display_name ? { 'x-suger-user-name': encodeURIComponent(person.display_name) } : {}),
    ...(member.orgRole ? { 'x-suger-org-role': member.orgRole } : {}),
    ...(JSON.parse(row.headers) as Record<string, string>),
  })
  const ip = clientIp(c), agent = userAgent(c)
  if (ip) headers.set('CF-Connecting-IP', ip)
  if (agent) headers.set('User-Agent', agent)
  if (row.direction === 'upload') {
    headers.set('Origin', config.origin)
    headers.set(api.HEADERS.idempotencyKey, row.id)
    headers.set('Content-Length', String(row.byte_size))
  }
  const call = new Request(`${config.origin}${row.path}${search(JSON.parse(row.query) as Record<string, string>)}`, {
    method: row.direction === 'upload' ? 'POST' : 'GET',
    headers,
    ...(row.direction === 'upload' ? { body: c.req.raw.body, duplex: 'half' } : {}),
  } as RequestInit)
  let executionCtx: Context['executionCtx'] | undefined
  try { executionCtx = c.executionCtx } catch { executionCtx = undefined }
  const response = await app.fetch(call, c.env, executionCtx)

  const outcome = response.ok ? 'completed' : 'refused'
  let details: Record<string, unknown> = { direction: row.direction, status: response.status }
  if (response.ok && row.direction === 'upload') {
    const created = await response.clone().json().catch(() => null) as { id?: unknown } | null
    if (typeof created?.id === 'string') details = { ...details, documentId: created.id }
  } else if (response.ok) {
    const document = /\/documents\/([^/]+)\/download$/.exec(row.path)?.[1]
    if (document) details = { ...details, documentId: document }
  }
  let code: string | null = null
  if (!response.ok) {
    const failure = await response.clone().json().catch(() => null) as { error?: { code?: unknown } } | null
    code = typeof failure?.error?.code === 'string' ? failure.error.code : null
  }
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE file_transfers SET outcome = ? WHERE id = ?').bind(outcome, row.id),
    insertAudit(c.env.DB, audit(response.ok ? 'transfer.used' : 'transfer.refused', response.ok ? 'success' : 'denied', code, details)),
  ])
  const answer = new Response(response.body, response)
  answer.headers.set('Cache-Control', 'no-store')
  return answer
}
