// Google sign-in: OpenID Connect authorization code flow with PKCE (S256), state and nonce.
import type { Context } from '../context.ts'
import { apexUrl } from '../context.ts'
import {
  base64url, constantTimeEqual, fromBase64url, isToken, newId, randomToken, sha256, sha256Hex, utf8,
} from '../crypto.ts'
import { findUserByGoogleSub, findUserById, insertUser, keyReady, linkGoogle, resolveAddress, type UserRow } from '../db/users.ts'
import { cookieValues, serializeCookie } from '../http/cookies.ts'
import { redirect } from '../http/response.ts'
import { safeReturnTo } from '../http/return-to.ts'
import { log } from '../log.ts'
import { googleFailedPage, home, notFoundPage, rateLimitedPage, tryAgainSoonPage } from '../pages/status.tsx'
import { allowAuth } from '../ratelimit.ts'
import { checkIdToken, decodeJwtPayload, type GoogleIdentity } from './id-token.ts'
import { ssoRequired, ssoRequiredResponse } from '../sso/required.ts'
import { finishSignIn } from './sign-in.ts'
import { googleConfirmFailed, googleConfirmed } from './confirm.ts'

const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const FLOW_TTL_SECONDS = 600

/** `__Host-` in production (host-only, Secure, Path=/); the prefix needs Secure, so it is dropped on http://*.localhost. */
export function flowCookieName(ctx: Context): string {
  return ctx.relaxed ? 'insulin_oauth' : '__Host-insulin_oauth'
}

function flowCookie(ctx: Context, value: string, maxAge: number): string {
  return serializeCookie(flowCookieName(ctx), value, { path: '/', maxAge, secure: !ctx.relaxed, httpOnly: true, sameSite: 'Lax' })
}

export function redirectUri(ctx: Context): string {
  return apexUrl(ctx, '/auth/google/callback')
}

export async function googleStart(ctx: Context): Promise<Response> {
  const google = ctx.config.google
  if (!google) return notFoundPage(ctx)
  if (!(await allowAuth(ctx, 'google'))) return rateLimitedPage(ctx)
  const state = randomToken()
  const verifier = randomToken()
  const nonce = randomToken()
  const returnTo = safeReturnTo(ctx, ctx.url.searchParams.get('return_to')) ?? ''
  ctx.setCookies.push(flowCookie(ctx, [state, verifier, nonce, base64url(utf8(returnTo))].join('.'), FLOW_TTL_SECONDS))
  const url = new URL(AUTHORIZE_URL)
  url.search = new URLSearchParams({
    client_id: google.clientId,
    redirect_uri: redirectUri(ctx),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    nonce,
    code_challenge: base64url(await sha256(verifier)),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString()
  return redirect(url.href, 302)
}

/**
 * Confirm it's you through Google (auth/confirm.ts, DESIGN.md §5.1): the flow cookie (the caller sets it once the
 * confirmation is stored) and Google's address, asking for the account's own Google identity (`login_hint`) and, unless
 * the two-step code will prove the person, when they last signed in there (`auth_time`, which Google reports only with
 * its "Session age claims" setting on). The cookie's fifth part, `confirm`, marks it: its callback never becomes a
 * sign-in. Its fourth part, the return, stays empty: the confirmation keeps it server-side, since it may be longer than
 * a browser keeps in a cookie. The redirect URI is the sign-in's, so nothing new is registered with Google.
 */
export async function googleConfirmTarget(ctx: Context, google: { clientId: string }, confirm: { email: string; askAuthTime: boolean }): Promise<{ state: string; target: string; cookie: string }> {
  const state = randomToken()
  const verifier = randomToken()
  const nonce = randomToken()
  const url = new URL(AUTHORIZE_URL)
  url.search = new URLSearchParams({
    client_id: google.clientId,
    redirect_uri: redirectUri(ctx),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    nonce,
    code_challenge: base64url(await sha256(verifier)),
    code_challenge_method: 'S256',
    prompt: 'select_account',
    login_hint: confirm.email,
    ...(confirm.askAuthTime ? { claims: JSON.stringify({ id_token: { auth_time: { essential: true } } }) } : {}),
  }).toString()
  const cookie = flowCookie(ctx, [state, verifier, nonce, '', 'confirm'].join('.'), FLOW_TTL_SECONDS)
  return { state, target: url.href, cookie }
}

interface Flow {
  state: string
  verifier: string
  nonce: string
  returnTo: string
  /** Confirm it's you (a fifth part, `confirm`), not a sign-in. */
  confirm: boolean
}

/** The flow cookie: four parts for a sign-in, five for a confirmation; anything else (a fifth part of another kind) is none. */
function readFlow(ctx: Context): Flow | null {
  const [value] = cookieValues(ctx.request.headers.get('Cookie'), flowCookieName(ctx))
  const [state, verifier, nonce, encoded, purpose, ...rest] = (value ?? '').split('.')
  if (rest.length || (purpose !== undefined && purpose !== 'confirm') || !isToken(state) || !isToken(verifier) || !isToken(nonce) || encoded === undefined) return null
  const bytes = fromBase64url(encoded)
  return bytes ? { state, verifier, nonce, returnTo: new TextDecoder().decode(bytes), confirm: purpose === 'confirm' } : null
}

async function exchangeCode(ctx: Context, google: { clientId: string; clientSecret: string }, code: string, verifier: string): Promise<Record<string, unknown> | null> {
  let response: Response
  try {
    response = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { Accept: 'application/json' },
      body: new URLSearchParams({
        code,
        client_id: google.clientId,
        client_secret: google.clientSecret,
        redirect_uri: redirectUri(ctx),
        grant_type: 'authorization_code',
        code_verifier: verifier,
      }),
      signal: AbortSignal.timeout(10_000),
    })
  } catch {
    log('google_token_unavailable')
    return null
  }
  if (!response.ok) {
    log('google_token_rejected', { status: response.status })
    return null
  }
  const data = await response.json<{ id_token?: unknown }>().catch(() => null)
  return typeof data?.id_token === 'string' ? decodeJwtPayload(data.id_token) : null
}

/**
 * The account for a Google identity: the one already linked to it; else the one its address reaches (DESIGN.md §5.1:
 * the confirmed account with that spelling, else the one confirmed account with its key), which gets linked; else the
 * unconfirmed account with exactly that spelling, which is linked and confirmed and loses its password and sessions
 * (defeats account pre-hijacking), unless a confirmed account holds its key; else a new, confirmed account.
 * 'conflict' when the address's account is linked to a different Google account, 'pair' when two confirmed accounts
 * hold its key and neither has this spelling, 'not_ready' while a row with its local part has no key yet.
 */
async function resolveUser(ctx: Context, identity: GoogleIdentity): Promise<UserRow | 'conflict' | 'pair' | 'not_ready'> {
  const db = ctx.config.db
  const linked = await findUserByGoogleSub(db, identity.sub)
  if (linked) return linked
  const { user: existing, pair } = await resolveAddress(db, identity.email)
  if (pair && (!existing || existing.email_verified_at === null)) {
    log('google_account_pair', { users: pair.join(' ') })
    return 'pair'
  }
  if (existing) {
    if (existing.google_sub !== null || !(await linkGoogle(db, existing, identity.sub, ctx.now))) {
      if (existing.google_sub === null && !(await keyReady(db, existing.email))) return 'not_ready'
      log('google_account_conflict', { user: existing.id })
      return 'conflict'
    }
    log(existing.email_verified_at === null ? 'google_linked_unconfirmed_account' : 'google_linked', { user: existing.id })
    return (await findUserById(db, existing.id)) ?? 'conflict'
  }
  const id = newId()
  const inserted = await insertUser(db, { id, email: identity.email, name: identity.name, passwordHash: null, verifiedAt: ctx.now, googleSub: identity.sub, now: ctx.now })
  if (inserted === 'inserted') {
    log('google_signup', { user: id })
    return (await findUserById(db, id)) ?? 'conflict'
  }
  if (inserted === 'not_ready') return 'not_ready'
  return (await findUserByGoogleSub(db, identity.sub)) ?? 'conflict'
}

function failed(ctx: Context, status: number, text: string): Response {
  return googleFailedPage(ctx, status, text)
}

export async function googleCallback(ctx: Context): Promise<Response> {
  const google = ctx.config.google
  if (!google) return notFoundPage(ctx)
  const params = ctx.url.searchParams
  // The state is checked first, for errors too: a request that doesn't carry this flow's state (say, a cross-site link
  // to ?error=…) changes nothing, and the pending flow stays usable.
  const flow = readFlow(ctx)
  if (!flow || !constantTimeEqual(params.get('state') ?? '', flow.state)) {
    log('google_state_mismatch')
    return failed(ctx, 400, 'The sign-in request expired or didn\'t match. Please try again.')
  }
  // One attempt per flow: from here on the cookie is cleared whatever happens.
  ctx.setCookies.push(flowCookie(ctx, '', 0))
  // The flow says what it is for: a confirmation's failures lead back to Confirm it's you, and it never becomes a sign-in.
  const failedHere = (status: number, text: string) => (flow.confirm ? googleConfirmFailed(ctx, status, text, flow.state) : failed(ctx, status, text))
  if (params.get('error')) return failedHere(400, 'Google sign-in was cancelled.')
  const code = params.get('code') ?? ''
  if (!code || code.length > 2048) return failedHere(400, 'Google didn\'t send a sign-in code. Please try again.')
  const claims = await exchangeCode(ctx, google, code, flow.verifier)
  const identity = claims ? checkIdToken(claims, google.clientId, flow.nonce, Math.floor(ctx.now / 1000)) : null
  if (!identity) {
    log('google_identity_rejected')
    return failedHere(400, 'We couldn\'t confirm your Google account. Please try again, and make sure its email address is verified.')
  }
  // Before any account work: the confirmation branch finds, links, creates and e-mails nothing.
  if (flow.confirm) return googleConfirmed(ctx, await sha256Hex(flow.state), identity, claims!)
  // An organization that requires its single sign-on for this address keeps Google out, before anything is linked.
  if (await ssoRequired(ctx, identity.email)) return ssoRequiredResponse(ctx, identity.email, safeReturnTo(ctx, flow.returnTo))
  const user = await resolveUser(ctx, identity)
  if (user === 'not_ready') return tryAgainSoonPage(ctx)
  if (user === 'pair') return failed(ctx, 409, 'Two accounts use this email address in different forms, so we can\'t choose one for this Google account. Sign in with your password, or ask the operators.')
  if (user === 'conflict') return failed(ctx, 409, 'This email address belongs to an account that is linked to a different Google account. Sign in with that Google account or with your password.')
  log('login', { user: user.id, method: 'google' })
  return finishSignIn(ctx, user, 'google', safeReturnTo(ctx, flow.returnTo) ?? home(ctx),
    () => failed(ctx, 409, 'The sign-in details of this account changed while you were signing in. Please try again.'))
}
