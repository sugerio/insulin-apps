// Requests to an app on behalf of a bearer token (DESIGN.md §4, §5.2, §5.3): an MCP tool call, or an API call from a
// service account or from a person's own API client in a personal app (§5.3.2). Only the app's own API is reachable
// (`/api/*`, never the platform's `/api/__suger/*`). The app gets the identity headers, no cookie and no Authorization;
// the request counts as same-origin (a token isn't an ambient credential, so the app's CSRF check has nothing to guard),
// and the User-Agent names the client for the app's audit.
import type { HostedApp } from '../config.ts'
import type { Context } from '../context.ts'
import { originOf } from '../context.ts'
import { identityHeaders, type AccessVia } from '../http/forward.ts'
import { jsonResponse } from '../http/response.ts'
import { markFromApp } from '../http/secure.ts'
import { logError } from '../log.ts'
import { appUseProblem, noteAppUse } from '../members/app-use.ts'
import { allowApp, allowPersonalAgent } from '../ratelimit.ts'
import { CORS } from './http.ts'
import { PREFIX, bearerToken, isSecret, resolveBearer, resolvePersonalClientBearer, type BearerIdentity } from './tokens.ts'

/** Whether a path is in the app's own API. Checked on the parsed URL, after dot segments are resolved. */
export function isAppApiPath(pathname: string): boolean {
  return pathname.startsWith('/api/') && !pathname.toLowerCase().startsWith('/api/__suger/')
}

const BROWSER_HEADERS = /^(?:cookie|authorization|origin|referer|sec-fetch-.*|x-suger-.*|user-agent)$/i

/**
 * Who the app's audit sees as the caller, by the identity's kind, never its channel: an agent by the name it gave
 * itself, a service account by its name, a person's API client by the name they gave it. And the client id a personal
 * app receives (DESIGN.md §2.4): an agent's registration, or an API client's public id; none for an organization's app.
 */
function caller(identity: BearerIdentity): { userAgent: string; clientId: string | null } {
  switch (identity.kind) {
    case 'person':
      return { userAgent: `Insulin Apps MCP: ${identity.clientName}`, clientId: null }
    case 'personal':
      return { userAgent: `Insulin Apps MCP: ${identity.clientName}`, clientId: identity.clientId }
    case 'service':
      return { userAgent: `Insulin Apps API: ${identity.actor.name}`, clientId: null }
    case 'personal-client':
      return { userAgent: `Insulin Apps API: ${identity.clientName}`, clientId: identity.clientId }
    default:
      return unknownKind(identity)
  }
}

/** A kind bearerHeaders doesn't know is a type error here, so a new one can't fall through to another's headers. */
function unknownKind(identity: never): never {
  void identity
  // A fixed message: an identity carries a person and a client's id and name, which no log line may hold.
  throw new Error('unknown bearer identity kind')
}

/** The headers every bearer request carries to the app, besides its own content headers. */
export function bearerHeaders(ctx: Context, app: HostedApp, identity: BearerIdentity, via: AccessVia): Record<string, string> {
  const { userAgent, clientId } = caller(identity)
  const headers: Record<string, string> = {
    ...identityHeaders(identity.actor, identity.orgId, app, identity.access, via, { clientId: identity.kind === 'personal' ? clientId : null }),
    Origin: originOf(ctx, app.host),
    'Sec-Fetch-Site': 'same-origin',
    // Header values must be Latin-1 and on one line: anything else in a client's self-given name becomes "?".
    'User-Agent': userAgent.replace(/[^\x20-\x7e]/g, '?').slice(0, 200),
  }
  // A person's own API client, on `api` to a personal app only (DESIGN.md §2.4): identityHeaders, which every channel
  // shares, sends a client id on `mcp` only, so an organization's app never receives one.
  if (identity.kind === 'personal-client' && via === 'api' && app.personal && clientId) headers['x-suger-client-id'] = clientId
  return headers
}

/** The 401 that points a client at the resource's metadata (RFC 9728 §5.1). */
export function unauthorized(ctx: Context, app: HostedApp, metadataPath: string, error: 'invalid_token' | null): Response {
  const metadata = `${originOf(ctx, app.host)}${metadataPath}`
  const challenge = `Bearer resource_metadata="${metadata}"${error ? `, error="${error}"` : ''}`
  return jsonResponse({ error: error ?? 'unauthorized' }, 401, { ...CORS, 'WWW-Authenticate': challenge })
}

/**
 * A call to the app's API with `Authorization: Bearer` on an app host: a service account's token for this app, or a
 * person's own API client's for this personal app (DESIGN.md §5.3.2), whose prefix sends it to its own path before any
 * other lookup. Cookies are never looked at. The request (body streamed) goes on with the identity headers.
 */
export async function apiCall(ctx: Context, app: HostedApp): Promise<Response> {
  if (!app.service) return jsonResponse({ error: 'unavailable' }, 503)
  const path = ctx.url.pathname
  if (!isAppApiPath(path)) return jsonResponse({ error: 'invalid_request', error_description: 'Tokens reach only the app\'s API, under /api/.' }, 401)
  const token = bearerToken(ctx.request)
  if (isSecret(token, PREFIX.personalClientToken)) return personalClientCall(ctx, app, token)
  const identity = await resolveBearer(ctx, app, token)
  if ('refused' in identity) {
    return identity.refused === 'no_access' ? jsonResponse({ error: 'no_app_access' }, 403) : unauthorized(ctx, app, '/.well-known/oauth-protected-resource', 'invalid_token')
  }
  if (identity.kind !== 'service') {
    // A person's MCP token is for the MCP server only.
    return unauthorized(ctx, app, '/.well-known/oauth-protected-resource', 'invalid_token')
  }
  if (!(await allowApp(ctx, identity.serviceAccountId))) return jsonResponse({ error: 'rate_limited' }, 429, { 'Retry-After': '60' })
  if (!(await noteAppUse(ctx, app, identity.orgId))) return jsonResponse({ error: 'unavailable', message: appUseProblem(app) }, 503, { 'Retry-After': '60' })
  return forward(ctx, app, identity)
}

/**
 * A person's own API client's call (DESIGN.md §5.3.2): refused on an organization's app (401) and on a personal app
 * that doesn't let API clients in now (403), before any lookup; then the token, its client, secret and owner in one
 * statement; then the person's one rate in the app, shared with their agents. No organization notes the use.
 */
async function personalClientCall(ctx: Context, app: HostedApp, token: string): Promise<Response> {
  const identity = await resolvePersonalClientBearer(ctx, app, token)
  if ('refused' in identity) {
    return identity.refused === 'agent_access_off' ? jsonResponse({ error: 'agent_access_off' }, 403) : unauthorized(ctx, app, '/.well-known/oauth-protected-resource', 'invalid_token')
  }
  if (!(await allowPersonalAgent(ctx, app.name, identity.actor.id))) return jsonResponse({ error: 'rate_limited' }, 429, { 'Retry-After': '60' })
  return forward(ctx, app, identity)
}

/** The caller's request to the app: its own headers but the browser's and the gateway's, then the identity headers. */
async function forward(ctx: Context, app: HostedApp, identity: BearerIdentity): Promise<Response> {
  const headers = new Headers()
  for (const [name, value] of ctx.request.headers) if (!BROWSER_HEADERS.test(name)) headers.set(name, value)
  for (const [name, value] of Object.entries(bearerHeaders(ctx, app, identity, 'api'))) headers.set(name, value)
  let upstream: Response
  try {
    upstream = await app.service!.fetch(new Request(ctx.request, { headers, redirect: 'manual' }))
  } catch (error) {
    logError('app_unreachable', error, { app: app.name })
    return jsonResponse({ error: 'bad_gateway' }, 502)
  }
  // No cookie for a machine: an app's Set-Cookie would be scoped to a browser that isn't there.
  const response = new Response(upstream.body, upstream)
  response.headers.delete('Set-Cookie')
  return markFromApp(response)
}
