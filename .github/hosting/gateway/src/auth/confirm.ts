// Confirm it's you (DESIGN.md §5.1): makes the existing session fresh, for what needs a recent sign-in (allowing an AI
// agent for a personal app, two-step sign-in or a first password on an account without one). The person signs in
// again with a way their account can sign in now: the password (and the code, with two-step sign-in on), or Google or
// their organization's single sign-on asked to sign them in again, then the code. The identity must be the session's
// own; nothing is created, linked, joined or e-mailed; the session is never replaced, only marked, so a pending consent
// (bound to the session) survives. A Google or single sign-on confirmation waits in session_confirmations, found by
// its request, and its callback takes the session from there, never from the request (the SAML ACS is a cross-site
// POST, which carries no session cookie).
import type { Context } from '../context.ts'
import { isId, sha256Hex, verifyPassword } from '../crypto.ts'
import { clearCodeFailures, consumeRecoveryCode, findMfa } from '../db/mfa.ts'
import {
  completeConfirmation, confirmFirstFactor, confirmWithPassword, confirmationStored, findCodeConfirmation, findConfirmation,
  startConfirmationStatement, type ConfirmMethod, type ConfirmationRow,
} from '../db/sessions.ts'
import { domainOf, providerForAddress, providersForDomain, type PendingSignIn, type SsoConnectionRow } from '../db/sso.ts'
import { findUserById, type UserRow } from '../db/users.ts'
import { field } from '../http/request.ts'
import { htmlResponse, redirect } from '../http/response.ts'
import { log } from '../log.ts'
import { navReturnPath } from '../navigation.ts'
import { RATE_LIMITED } from '../pages/auth.tsx'
import { confirmCodePage, confirmFailedPage, confirmHref, confirmPage, googleContinuePage } from '../pages/confirm.tsx'
import { ssoContinuePage } from '../pages/sso.tsx'
import { badRequestPage, orgUnavailablePage } from '../pages/status.tsx'
import { allowAuth } from '../ratelimit.ts'
import { beginSignIn, connectionReady, orgStanding } from '../sso/flow.ts'
import { ssoRequired } from '../sso/required.ts'
import { normalizeEmail } from '../validate.ts'
import { googleConfirmTarget } from './google.ts'
import type { GoogleIdentity } from './id-token.ts'
import { requireSession } from './guard.ts'
import { LOCKED_MESSAGE, checkAppCode, mfaEnabled } from './mfa.ts'
import { isFresh, type Session } from './session.ts'
import { codeDigits, normalizeRecoveryCode } from './totp.ts'

/** How long a confirmation through Google or single sign-on waits for the provider and the code. */
const CONFIRMATION_TTL_MS = 10 * 60 * 1000
/** The longest `return`: an authorize URL it often holds can pass 2,048 characters. */
export const RETURN_MAX = 4096
/**
 * The freshness that must be left for a page not to send the browser here (and that Confirm it's you sends straight
 * back with): at least five minutes, the bar /oauth/authorize uses too, so that the two never send the browser back and
 * forth. A provider's sign-in must be within the last five minutes for the same reason.
 */
export const FRESH_LEFT_MS = 5 * 60 * 1000
const INSTANT_WINDOW_MS = 5 * 60 * 1000
/** Clock skew allowed for a provider's instant in the future, as the OIDC sign-in's check allows. */
const SKEW_MS = 120 * 1000

const ENDED = 'Your session ended or your sign-in details changed: sign in again.'
const EXPIRED = 'This confirmation expired, or was already used. Start again.'
const WRONG_ACCOUNT = 'You signed in as another account. Sign in there as the account you use here, then try again.'
const NOT_RECENT_GOOGLE = 'Google didn\'t report a recent sign-in. Sign out of Google and sign in there again, then try again, or confirm another way.'
const NOT_RECENT_SSO = 'Your identity provider didn\'t ask you to sign in again: sign out there, then try again.'
const WRONG_PASSWORD = 'That password isn\'t right.'
const WRONG_CODE = 'That code didn\'t work. Check that the time on your phone is set automatically, and enter the newest code.'
const NOT_OFFERED = 'That way of signing in isn\'t available for your address now. Choose another below.'
const UNREACHABLE = 'We couldn\'t reach your organization\'s identity provider. Please try again later.'

/** The URL to Confirm it's you that comes back to `returnTo`, a path on the apex (auth/confirm.ts's own rules). */
export { confirmHref }

/**
 * `return`: a path on the apex by navReturnPath's rules, up to 4,096 characters as navReturnPath writes it
 * (percent-encoded), the form the page's own fields post back; Account when left out. Null otherwise.
 */
export function confirmReturn(ctx: Context, value: string | null): string | null {
  if (value === null || value === '') return '/account'
  const path = navReturnPath(ctx, value, RETURN_MAX)
  return path !== null && path.length <= RETURN_MAX ? path : null
}

/** A provider's instant is recent: present, not more than the skew ahead, and within the last five minutes. */
function recent(ms: number, now: number): boolean {
  return Number.isFinite(ms) && ms <= now + SKEW_MS && ms > now - INSTANT_WINDOW_MS
}

/** The ways the account can sign in now, which are the ways it confirms: never one an organization turned off. */
async function waysFor(ctx: Context, user: UserRow) {
  const required = await ssoRequired(ctx, user.email)
  // A suspended or disabled organization's providers stay listed; choosing one says why it can't be used (§11.3).
  const providers = (await providersForDomain(ctx.config.db, domainOf(user.email))).filter(connectionReady)
  return {
    password: user.password_hash !== null && !required,
    google: user.google_sub !== null && ctx.config.google !== null && !required,
    mfa: await mfaEnabled(ctx.config.db, user.id),
    providers: providers.map((provider) => ({ id: provider.id, name: provider.name, orgName: provider.org_name })),
  }
}

/** The account as the session's request found it: null when it changed version (the session then no longer counts). */
async function accountOf(ctx: Context, session: Session): Promise<UserRow | null> {
  const user = await findUserById(ctx.config.db, session.user.id)
  return user && user.credential_version === session.credentialVersion && user.status === 'active' ? user : null
}

async function render(ctx: Context, session: Session, user: UserRow, returnTo: string, error: string | null = null, status = 200): Promise<Response> {
  return htmlResponse(confirmPage(ctx, session, { returnTo, ...(await waysFor(ctx, user)), error }), { status })
}

function failedPage(ctx: Context, status: number, text: string, returnTo: string | null): Response {
  return htmlResponse(confirmFailedPage(ctx, text, returnTo), { status })
}

/** The signed-in person's request and the path it returns to, or the answer to send instead. */
async function start(ctx: Context, returnValue: string | null): Promise<{ session: Session; user: UserRow; returnTo: string } | Response> {
  const returnTo = confirmReturn(ctx, returnValue)
  const session = await requireSession(ctx, returnTo ? `${ctx.url.origin}${confirmHref(returnTo)}` : null)
  if (session instanceof Response) return session
  if (!returnTo) return badRequestPage(ctx, 400, 'That return address isn\'t a page of this site.')
  const user = await accountOf(ctx, session)
  if (!user) return failedPage(ctx, 409, ENDED, returnTo)
  return { session, user, returnTo }
}

/**
 * A code from the authenticator app (wrong ones count toward its lock, auth/mfa.ts) or a recovery code (used up).
 * 'ok', 'wrong', 'locked' or 'unavailable'.
 */
async function checkCode(ctx: Context, userId: string, input: string): Promise<'ok' | 'wrong' | 'locked' | 'unavailable'> {
  const db = ctx.config.db
  const mfa = await findMfa(db, userId)
  if (!mfa?.totp_secret) return 'wrong'
  const digits = codeDigits(input)
  if (digits) return checkAppCode(ctx, userId, mfa, digits)
  const code = normalizeRecoveryCode(input)
  const used = code !== null && await consumeRecoveryCode(db, userId, await sha256Hex(code), ctx.now)
  if (!used) return 'wrong'
  await clearCodeFailures(db, userId)
  log('mfa_recovery_code_used', { user: userId })
  return 'ok'
}

function codeProblem(checked: 'wrong' | 'locked' | 'unavailable'): { text: string; status: number } {
  if (checked === 'locked') return { text: LOCKED_MESSAGE, status: 429 }
  if (checked === 'unavailable') return { text: 'App codes can\'t be checked right now. Use a recovery code instead.', status: 503 }
  return { text: WRONG_CODE, status: 400 }
}

/**
 * GET /account/confirm?return=<path>: fresh with at least five minutes left, straight back; otherwise the ways the
 * account can sign in now. Signed out: sign in (which itself may make the session fresh); unconfirmed: the notice.
 */
export async function confirmView(ctx: Context): Promise<Response> {
  const started = await start(ctx, ctx.url.searchParams.get('return'))
  if (started instanceof Response) return started
  const { session, user, returnTo } = started
  if (isFresh(session, ctx.now, FRESH_LEFT_MS)) return redirect(returnTo, 303)
  return render(ctx, session, user, returnTo)
}

/** POST /account/confirm: the password, and the code when two-step sign-in is on. */
export async function confirmPassword(ctx: Context): Promise<Response> {
  const started = await start(ctx, field(ctx.form, 'return'))
  if (started instanceof Response) return started
  const { session, user, returnTo } = started
  const ways = await waysFor(ctx, user)
  // Only a way the page offers now: a password an organization turned off confirms nothing, as it signs nobody in.
  if (!ways.password || !user.password_hash) return render(ctx, session, user, returnTo, NOT_OFFERED, 403)
  if (!(await allowAuth(ctx, 'confirm', user.id))) return render(ctx, session, user, returnTo, RATE_LIMITED, 429)
  if (!(await verifyPassword(field(ctx.form, 'password'), user.password_hash))) {
    log('confirm_failed', { user: user.id, method: 'password' })
    return render(ctx, session, user, returnTo, WRONG_PASSWORD, 400)
  }
  if (ways.mfa) {
    const checked = await checkCode(ctx, user.id, field(ctx.form, 'code'))
    if (checked !== 'ok') {
      log('confirm_failed', { user: user.id, method: 'password', step: 'code' })
      const problem = codeProblem(checked)
      return render(ctx, session, user, returnTo, problem.text, problem.status)
    }
  }
  if (!(await confirmWithPassword(ctx.config.db, { idHash: session.idHash, userId: user.id, credentialVersion: session.credentialVersion, email: user.email, now: ctx.now }))) {
    return failedPage(ctx, 409, ENDED, returnTo)
  }
  log('confirmed', { user: user.id, method: 'password' })
  return redirect(returnTo, 303)
}

/** POST /account/confirm/google: on to Google for the account's own Google identity, through a page (form-action). */
export async function confirmGoogle(ctx: Context): Promise<Response> {
  const started = await start(ctx, field(ctx.form, 'return'))
  if (started instanceof Response) return started
  const { session, user, returnTo } = started
  const ways = await waysFor(ctx, user)
  const google = ctx.config.google
  if (!ways.google || !google) return render(ctx, session, user, returnTo, NOT_OFFERED, 403)
  if (!(await allowAuth(ctx, 'confirm', user.id))) return render(ctx, session, user, returnTo, RATE_LIMITED, 429)
  // With two-step sign-in on, the code proves the person, so a Google client without "Session age claims" still works.
  const { state, target, cookie } = await googleConfirmTarget(ctx, google, { email: user.email, askAuthTime: !ways.mfa })
  const requestHash = await sha256Hex(state)
  await startConfirmationStatement(ctx.config.db, {
    sessionHash: session.idHash, userId: user.id, credentialVersion: session.credentialVersion, method: 'google', authority: null, requestHash,
    returnTo, now: ctx.now, expiresAt: ctx.now + CONFIRMATION_TTL_MS,
  }).run()
  if (!(await confirmationStored(ctx.config.db, requestHash))) return failedPage(ctx, 409, ENDED, returnTo)
  ctx.setCookies.push(cookie)
  log('confirm_started', { user: user.id, method: 'google' })
  return htmlResponse(googleContinuePage(ctx, target))
}

/**
 * POST /account/confirm/sso: the provider chosen, checked again against the account's own address (never one posted),
 * then its organization's standing, then on to it through a page, asked to sign the person in again.
 */
export async function confirmSso(ctx: Context): Promise<Response> {
  const started = await start(ctx, field(ctx.form, 'return'))
  if (started instanceof Response) return started
  const { session, user, returnTo } = started
  if (!(await allowAuth(ctx, 'confirm', user.id))) return render(ctx, session, user, returnTo, RATE_LIMITED, 429)
  const providerId = field(ctx.form, 'provider')
  const domain = domainOf(user.email)
  const connection = isId(providerId) ? await providerForAddress(ctx.config.db, providerId, domain) : null
  if (!connection || !connectionReady(connection)) return render(ctx, session, user, returnTo, NOT_OFFERED, 404)
  const standing = await orgStanding(ctx, connection.org_id)
  if (standing !== 'active') {
    log('sso_org_unavailable', { connection: connection.id })
    return orgUnavailablePage(ctx, standing)
  }
  const target = await beginSignIn(ctx, connection, domain, null, {
    sessionHash: session.idHash, userId: user.id, credentialVersion: session.credentialVersion, returnTo,
  })
  if (!target) return (await accountOf(ctx, session)) ? failedPage(ctx, 502, UNREACHABLE, returnTo) : failedPage(ctx, 409, ENDED, returnTo)
  return htmlResponse(ssoContinuePage(ctx, target))
}

/**
 * The provider confirmed the person: with two-step sign-in on, the first factor (the code comes next); without it,
 * the session is fresh from the provider's instant (never moved forward, clamped to now).
 */
async function provided(ctx: Context, row: ConfirmationRow, way: ConfirmMethod, instant: number | null): Promise<Response> {
  const db = ctx.config.db
  if (await mfaEnabled(db, row.user_id)) {
    if (!(await confirmFirstFactor(db, { row, way, now: ctx.now }))) return failedPage(ctx, 409, ENDED, row.return_to)
    return redirect('/account/confirm/code', 303)
  }
  if (instant === null) return failedPage(ctx, 403, way.method === 'google' ? NOT_RECENT_GOOGLE : NOT_RECENT_SSO, row.return_to)
  if (!(await completeConfirmation(db, { row, way, step: 'provider', at: Math.min(instant, ctx.now), now: ctx.now }))) {
    return failedPage(ctx, 409, ENDED, row.return_to)
  }
  log('confirmed', { user: row.user_id, method: way.method })
  return redirect(row.return_to, 303)
}

/**
 * Google's callback for a confirmation (auth/google.ts, after its state, code and ID token checks): the pending
 * confirmation the flow's state names, live, or nothing; the account's own Google identity; with two-step sign-in off,
 * Google's report of a sign-in in the last five minutes (Q1 = B).
 */
export async function googleConfirmed(ctx: Context, requestHash: string, identity: GoogleIdentity, claims: Record<string, unknown>): Promise<Response> {
  const row = await findConfirmation(ctx.config.db, requestHash, ctx.now)
  if (!row || row.method !== 'google') {
    log('confirm_unmatched', { method: 'google' })
    return failedPage(ctx, 410, EXPIRED, null)
  }
  if (!(await allowAuth(ctx, 'confirm', row.user_id))) return failedPage(ctx, 429, RATE_LIMITED, row.return_to)
  if (row.google_sub === null || identity.sub !== row.google_sub) {
    log('confirm_refused', { user: row.user_id, method: 'google', code: 'account' })
    return failedPage(ctx, 403, WRONG_ACCOUNT, row.return_to)
  }
  const authTime = typeof claims.auth_time === 'number' ? claims.auth_time * 1000 : Number.NaN
  if (!(await mfaEnabled(ctx.config.db, row.user_id)) && !recent(authTime, ctx.now)) {
    log('confirm_refused', { user: row.user_id, method: 'google', code: 'not_recent' })
    return failedPage(ctx, 403, NOT_RECENT_GOOGLE, row.return_to)
  }
  return provided(ctx, row, { method: 'google', email: row.email }, recent(authTime, ctx.now) ? authTime : null)
}

/**
 * A single sign-on callback for a confirmation (sso/flow.ts, after the response's or token's checks and its pending
 * request's consumption): the pending confirmation, live, for this provider at the version it started under; the
 * account's own address, which the provider still has authority over; and a sign-in the provider reports from the last
 * five minutes (every AuthnStatement of a SAML assertion; OIDC's auth_time), with two-step sign-in on too.
 */
export async function ssoConfirmed(ctx: Context, connection: SsoConnectionRow, answer: { email: string; instants?: number[]; authTime?: number | null }, pending: PendingSignIn, requestHash: string): Promise<Response> {
  const row = await findConfirmation(ctx.config.db, requestHash, ctx.now)
  if (!row || row.method !== 'sso' || row.connection_id !== connection.id || row.connection_version !== pending.provider_version) {
    log('confirm_unmatched', { method: 'sso', connection: connection.id })
    return failedPage(ctx, 410, EXPIRED, pending.return_to)
  }
  if (!(await allowAuth(ctx, 'confirm', row.user_id))) return failedPage(ctx, 429, RATE_LIMITED, row.return_to)
  if (normalizeEmail(answer.email) !== row.email) {
    log('confirm_refused', { user: row.user_id, method: 'sso', code: 'account' })
    return failedPage(ctx, 403, WRONG_ACCOUNT, row.return_to)
  }
  const instants = answer.instants ?? [answer.authTime == null ? Number.NaN : answer.authTime * 1000]
  if (!instants.length || !instants.every((ms) => recent(ms, ctx.now))) {
    log('confirm_refused', { user: row.user_id, method: 'sso', code: 'not_recent' })
    return failedPage(ctx, 403, NOT_RECENT_SSO, row.return_to)
  }
  const way: ConfirmMethod = { method: 'sso', email: row.email, authority: { provider: connection.id, version: pending.provider_version } }
  return provided(ctx, row, way, Math.min(...instants))
}

/**
 * A Google confirmation's failure before its pending confirmation is checked: back to Confirm it's you, for the page the
 * confirmation the flow's state names returns to (kept server-side, not in the flow cookie), else Account.
 */
export async function googleConfirmFailed(ctx: Context, status: number, text: string, state: string): Promise<Response> {
  const row = await findConfirmation(ctx.config.db, await sha256Hex(state), ctx.now)
  return failedPage(ctx, status, text, row?.return_to ?? null)
}

/** A single sign-on confirmation's failure before its pending confirmation is looked at: back to Confirm it's you. */
export function ssoConfirmFailed(ctx: Context, status: number, text: string, returnTo: string | null): Response {
  return failedPage(ctx, status, text, returnTo ? confirmReturn(ctx, returnTo) : null)
}

/** GET /account/confirm/code: the code form, only while this session's confirmation waits for it. */
export async function confirmCodeForm(ctx: Context): Promise<Response> {
  const session = await requireSession(ctx)
  if (session instanceof Response) return session
  const row = await findCodeConfirmation(ctx.config.db, session.idHash, ctx.now)
  if (!row) return failedPage(ctx, 410, EXPIRED, null)
  return htmlResponse(confirmCodePage(ctx, {}))
}

/** POST /account/confirm/code: the code after the provider; the session is fresh from now. */
export async function confirmCode(ctx: Context): Promise<Response> {
  const session = await requireSession(ctx, `${ctx.url.origin}/account/confirm/code`)
  if (session instanceof Response) return session
  const db = ctx.config.db
  const row = await findCodeConfirmation(db, session.idHash, ctx.now)
  if (!row) return failedPage(ctx, 410, EXPIRED, null)
  if (!(await allowAuth(ctx, 'confirm', row.user_id))) return htmlResponse(confirmCodePage(ctx, { error: RATE_LIMITED }), { status: 429 })
  const checked = await checkCode(ctx, row.user_id, field(ctx.form, 'code'))
  if (checked !== 'ok') {
    log('confirm_failed', { user: row.user_id, method: row.method, step: 'code' })
    const problem = codeProblem(checked)
    return htmlResponse(confirmCodePage(ctx, { error: problem.text }), { status: problem.status })
  }
  const way: ConfirmMethod = row.method === 'google' || row.connection_id === null || row.connection_version === null
    ? { method: 'google', email: row.email }
    : { method: 'sso', email: row.email, authority: { provider: row.connection_id, version: row.connection_version } }
  if (!(await completeConfirmation(db, { row, way, step: 'code', at: ctx.now, now: ctx.now }))) return failedPage(ctx, 409, ENDED, row.return_to)
  log('confirmed', { user: row.user_id, method: row.method, mfa: true })
  return redirect(row.return_to, 303)
}
