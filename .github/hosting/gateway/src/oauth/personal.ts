// A person's own AI agents in a personal app that opts in (DESIGN.md §2.6, §5.2): the authorization server's side.
// Consent as the person, with the access they choose (Viewer or Editor) and a fresh sign-in, a personal grant in tables
// of its own, codes and tokens with prefixes of their own, refresh and revocation. `agentAccess` is read from the
// configuration at every step, before any state changes, so turning it off refuses every agent and consumes nothing,
// and turning it on again resumes. Nothing here reads or writes an organization's grants, codes or tokens.
import { confirmHref, FRESH_LEFT_MS, RETURN_MAX } from '../auth/confirm.ts'
import { requireSession } from '../auth/guard.ts'
import { isFresh, type Session } from '../auth/session.ts'
import { unavailable } from '../auth/standing.ts'
import type { HostedApp } from '../config.ts'
import type { Context } from '../context.ts'
import { apexUrl, appSettingsPath } from '../context.ts'
import { newId } from '../crypto.ts'
import { findClient, insertRequest, takeRequest, type ClientRow } from '../db/oauth.ts'
import {
  PERSONAL_GRANT_LIMIT, countLivePersonalGrants, deletePersonalGrant, deletePersonalToken, findOpenRequest, findPersonalTokenOwner,
  insertPersonalGrantWithCode, issuePersonalTokens, personalAppOf, redeemPersonalCode, redeemPersonalRefresh, usedPersonalCodeGrant,
  usedPersonalRefreshGrant, type OpenRequest,
} from '../db/personal.ts'
import { findUserById } from '../db/users.ts'
import { field } from '../http/request.ts'
import { htmlResponse, redirect } from '../http/response.ts'
import { log } from '../log.ts'
import { agentConnectedMail } from '../mail/templates.ts'
import { sendMail } from '../mail/transport.ts'
import { oauthContinuePage, oauthProblemPage, personalConsentPage } from '../pages/oauth.tsx'
import { credentialsChangedPage } from '../pages/status.tsx'
import { corsJson, oauthError, withParams } from './http.ts'
import { isLoopback } from './redirects.ts'
import {
  ACCESS_TTL_MS, CODE_TTL_MS, GRANT_TTL_MS, PREFIX, REQUEST_TTL_MS, hashSecret, isSecret, issuer, mcpResource, newSecret, pkceMatches,
} from './tokens.ts'

/** The 403 page for a personal app that doesn't let AI agents in (now). */
export function agentsOffPage(ctx: Context, app: HostedApp, session?: Session): Response {
  return oauthProblemPage(ctx, 403, `AI agents aren't turned on for ${app.title}`,
    `${app.title} is a personal app, and it doesn't let AI agents connect. Use ${app.title} in your browser.`, session)
}

/**
 * GET /oauth/authorize for a personal app that opts in, after the client, redirect URI, PKCE and resource checks: the
 * person signed in and confirmed, with at least five minutes of a fresh sign-in left (else Confirm it's you first,
 * coming back to this same URL), then the request stored for ten minutes, bound to this session, and the consent page.
 */
export async function authorizePersonal(ctx: Context, app: HostedApp, client: ClientRow, request: { redirectUri: string; challenge: string; state: string | null }, back: (error: string, description: string) => Response): Promise<Response> {
  // Confirm it's you returns here by this URL: one it couldn't hold is refused before anything is stored.
  const own = `${ctx.url.pathname}${ctx.url.search}`
  if (own.length > RETURN_MAX) return back('invalid_request', 'The authorization request is too long.')
  const session = await requireSession(ctx)
  if (session instanceof Response) return session
  if (!isFresh(session, ctx.now, FRESH_LEFT_MS)) return redirect(confirmHref(own), 303)
  const requestToken = newSecret(PREFIX.request)
  await insertRequest(ctx.config.db, {
    id_hash: await hashSecret(requestToken), session_hash: session.idHash, client_id: client.id, app: app.name, redirect_uri: request.redirectUri,
    code_challenge: request.challenge, state: request.state, now: ctx.now, expiresAt: ctx.now + REQUEST_TTL_MS,
  })
  return htmlResponse(personalConsentPage(ctx, session, { requestToken, clientName: client.name, app, redirectUri: request.redirectUri, loopback: isLoopback(request.redirectUri) }))
}

/** The authorize URL a stored request was made from (all of it public), for a new request after Confirm it's you. */
function rebuiltAuthorize(ctx: Context, app: HostedApp, request: OpenRequest): string {
  const params = new URLSearchParams({
    response_type: 'code', client_id: request.client_id, redirect_uri: request.redirect_uri, code_challenge: request.code_challenge,
    code_challenge_method: 'S256', ...(request.state !== null ? { state: request.state } : {}), resource: mcpResource(ctx, app),
  })
  return `/oauth/authorize?${params}`
}

/**
 * POST /oauth/authorize/decision for a personal app (the request read, not consumed): the app must still opt in, else
 * 403 and the request stays open; Deny consumes it; Allow, with Viewer or Editor, makes the grant, its code and the
 * request's end in one batch, or leaves the request open and says why (a stale sign-in goes through Confirm it's you to
 * a new request, with the same client, redirect URI, challenge and state; twenty live agents, 409).
 */
export async function decidePersonal(ctx: Context, session: Session, app: HostedApp, request: OpenRequest, requestHash: string): Promise<Response> {
  const db = ctx.config.db
  const expired = 'This request has expired or was already answered. Go back to the app you came from and connect it again.'
  const client = await findClient(db, request.client_id)
  if (!client) return oauthProblemPage(ctx, 400, 'This request is no longer open', expired, session)
  if (!app.agentAccess) return agentsOffPage(ctx, app, session)
  const back = (params: Record<string, string>) => oauthContinuePage(ctx, withParams(request.redirect_uri, { ...params, state: request.state, iss: issuer(ctx) }), client.name)
  if (field(ctx.form, 'decision') !== 'allow') {
    if (!(await takeRequest(db, requestHash, session.idHash, ctx.now))) return oauthProblemPage(ctx, 400, 'This request is no longer open', expired, session)
    log('oauth_denied', { client: client.id, app: app.name, user: session.user.id })
    return back({ error: 'access_denied', error_description: 'The person declined.' })
  }
  const access = field(ctx.form, 'access')
  if (access !== 'VIEWER' && access !== 'EDITOR') {
    return oauthProblemPage(ctx, 400, 'Choose what the agent may do', 'Go back and choose Viewer or Editor, then Allow again.', session)
  }
  if (!isFresh(session, ctx.now)) return redirect(confirmHref(rebuiltAuthorize(ctx, app, request)), 303)
  const code = newSecret(PREFIX.personalCode)
  const grantId = newId()
  const created = await insertPersonalGrantWithCode(db, {
    id: grantId, requestHash, sessionHash: session.idHash, access, now: ctx.now, expiresAt: ctx.now + GRANT_TTL_MS,
    codeHash: await hashSecret(code), codeExpiresAt: ctx.now + CODE_TTL_MS,
  })
  if (!created) {
    // Nothing was created: say why, as it is now. The request stays open in each case but the first.
    if (!(await findOpenRequest(db, requestHash, session.idHash, ctx.now))) return oauthProblemPage(ctx, 400, 'This request is no longer open', expired, session)
    const user = await findUserById(db, session.user.id)
    const refused = unavailable(ctx, user)
    if (refused) return refused
    if (!user || user.credential_version !== session.credentialVersion) return credentialsChangedPage(ctx)
    if (await countLivePersonalGrants(db, session.user.id, app.name, ctx.now) >= PERSONAL_GRANT_LIMIT) {
      return oauthProblemPage(ctx, 409, 'Too many AI agents', `You have ${PERSONAL_GRANT_LIMIT} AI agents connected to ${app.title}. Disconnect one on ${app.title}'s Connect AI page, then try again.`, session)
    }
    return redirect(confirmHref(rebuiltAuthorize(ctx, app, request)), 303)
  }
  log('personal_grant_created', { grant: grantId, client: client.id, app: app.name, user: session.user.id, access })
  await notify(ctx, session, app, client.name, access)
  return back({ code })
}

/**
 * The e-mail that an agent connected (best effort, DESIGN.md §12): the grant stands whatever happens to it, since the
 * Connect AI page and Account → AI agents list it; a failed or capped send is logged by kind only.
 */
async function notify(ctx: Context, session: Session, app: HostedApp, clientName: string, access: 'VIEWER' | 'EDITOR'): Promise<void> {
  try {
    await sendMail(ctx, 'agent_connected', session.user.email, agentConnectedMail({
      name: session.user.name, clientName, appTitle: app.title, at: ctx.now, access, connectAiUrl: apexUrl(ctx, appSettingsPath(app, 'connect-ai')),
    }))
  } catch {
    log('mail_failed', { kind: 'agent_connected' })
  }
}

/** The personal app a code or token's grant is for, if it is one that lets agents in now; else the refusal. */
async function optedIn(ctx: Context, table: 'code' | 'token', hash: string): Promise<HostedApp | string> {
  const name = await personalAppOf(ctx.config.db, table, hash)
  const app = name ? ctx.config.apps.find((candidate) => candidate.name === name) : null
  if (!name) return table === 'code' ? 'The code is not valid, has expired, or was already used.' : 'The refresh token is not valid, has expired, or was already used.'
  if (!app || !app.personal || !app.agentAccess) return `${app?.title ?? 'The app'} no longer accepts AI agents.`
  return app
}

/** Access and refresh tokens for a live personal grant, or invalid_grant when it ended between the redemption and here. */
async function personalTokens(ctx: Context, grantId: string): Promise<Response> {
  const access = newSecret(PREFIX.personalAccess)
  const refresh = newSecret(PREFIX.personalRefresh)
  const accessExpiresAt = await issuePersonalTokens(ctx.config.db, {
    accessHash: await hashSecret(access), refreshHash: await hashSecret(refresh), grantId, now: ctx.now, accessExpiresAt: ctx.now + ACCESS_TTL_MS,
  })
  if (accessExpiresAt === null) return oauthError('invalid_grant', 'The connection ended. Connect the agent again.')
  return corsJson({ access_token: access, token_type: 'Bearer', expires_in: Math.floor((accessExpiresAt - ctx.now) / 1000), refresh_token: refresh, scope: 'mcp' })
}

/**
 * POST /oauth/token with a personal code (`ia_pac_`): the app's opt-in first (nothing used while it's off), then the
 * code once, for this client, with its grant live; the redirect URI, PKCE and resource as for every code. A replay ends
 * the grant. `failed` counts a failure against the client, as the organization's path does.
 */
export async function exchangePersonalCode(ctx: Context, params: Record<string, string>, appForResource: (resource: string) => HostedApp | null, failed: (clientId: string, error: Response) => Promise<Response>): Promise<Response> {
  const clientId = params.client_id ?? ''
  const hash = await hashSecret(params.code!)
  const app = await optedIn(ctx, 'code', hash)
  if (typeof app === 'string') return failed(clientId, oauthError('invalid_grant', app))
  const redeemed = await redeemPersonalCode(ctx.config.db, hash, ctx.now, clientId, app.name)
  if (!redeemed) {
    const replayed = await usedPersonalCodeGrant(ctx.config.db, hash)
    if (replayed) {
      await deletePersonalGrant(ctx.config.db, replayed)
      log('oauth_code_replayed', { grant: replayed, personal: true })
    }
    return failed(clientId, oauthError('invalid_grant', 'The code is not valid, has expired, or was already used.'))
  }
  if (params.redirect_uri !== redeemed.redirect_uri) return oauthError('invalid_grant', 'The redirect URI doesn\'t match the authorization request.')
  if (!(await pkceMatches(params.code_verifier ?? '', redeemed.code_challenge))) return oauthError('invalid_grant', 'The code verifier doesn\'t match the challenge.')
  if (params.resource && appForResource(params.resource) !== app) return oauthError('invalid_target', 'The resource doesn\'t match the authorization.')
  log('oauth_code_exchanged', { grant: redeemed.grant_id, client: clientId, personal: true })
  return personalTokens(ctx, redeemed.grant_id)
}

/** POST /oauth/token with a personal refresh token (`ia_prt_`): the opt-in first, then once (it rotates); a reuse ends the grant. */
export async function refreshPersonal(ctx: Context, params: Record<string, string>, failed: (clientId: string, error: Response) => Promise<Response>): Promise<Response> {
  const clientId = params.client_id ?? ''
  const hash = await hashSecret(params.refresh_token!)
  const app = await optedIn(ctx, 'token', hash)
  if (typeof app === 'string') return failed(clientId, oauthError('invalid_grant', app))
  const grantId = await redeemPersonalRefresh(ctx.config.db, hash, ctx.now, clientId, app.name)
  if (!grantId) {
    const reused = await usedPersonalRefreshGrant(ctx.config.db, hash)
    if (reused) {
      await deletePersonalGrant(ctx.config.db, reused)
      log('oauth_refresh_reused', { grant: reused, personal: true })
    }
    return failed(clientId, oauthError('invalid_grant', 'The refresh token is not valid, has expired, or was already used.'))
  }
  return personalTokens(ctx, grantId)
}

/**
 * POST /oauth/revoke with a personal token: looked up in the personal tables only, the presenting client the grant's; a
 * refresh token ends its grant, an access token only itself. Whether or not the app opts in now. The caller answers 200.
 */
export async function revokePersonal(ctx: Context, presented: string, clientId: string): Promise<void> {
  const hash = await hashSecret(presented)
  const owner = await findPersonalTokenOwner(ctx.config.db, hash)
  if (!owner || owner.client_id !== clientId) return
  if (owner.kind === 'refresh') await deletePersonalGrant(ctx.config.db, owner.grant_id)
  else await deletePersonalToken(ctx.config.db, hash)
  log('oauth_revoked', { grant: owner.grant_id, kind: owner.kind, personal: true })
}

/** Whether a value is a personal credential of this kind (the prefix picks the personal tables). */
export function isPersonal(value: unknown, kind: 'code' | 'refresh' | 'token'): value is string {
  if (kind === 'code') return isSecret(value, PREFIX.personalCode)
  if (kind === 'refresh') return isSecret(value, PREFIX.personalRefresh)
  return isSecret(value, PREFIX.personalAccess) || isSecret(value, PREFIX.personalRefresh)
}
