// Signing in with an organization's identity provider (DESIGN.md §7): "Sign in with SSO" lists the enabled identity
// providers of the work address's verified domain, each with its organization's name; the one chosen is checked again
// against the address's domain, and the browser goes there (SAML or OIDC). The answer becomes a session, creating or
// confirming the account when needed, each step under the provider's authority: on, at the version the sign-in started
// under, its organization active and its domain verified by it. It adds nobody to the organization: only SCIM or an
// invitation does, and the session opens in the organization only for someone who is a member of it.
import type { Context } from '../context.ts'
import { apexUrl } from '../context.ts'
import { base64url, isId, newId, randomToken, sha256, sha256Hex, unseal } from '../crypto.ts'
import { confirmationStored, startConfirmationStatement } from '../db/sessions.ts'
import {
  accountBySso, consumePendingSignIn, domainOf, findConnectionById, markSsoLinked, pendingSignInStatement,
  providerForAddress, providersForDomain, touchProviderUse, type PendingSignIn, type SignInAuthority, type SsoConnectionRow,
} from '../db/sso.ts'
import { ssoConfirmed, ssoConfirmFailed } from '../auth/confirm.ts'
import { cookieValues, serializeCookie } from '../http/cookies.ts'
import { field } from '../http/request.ts'
import { htmlResponse } from '../http/response.ts'
import { safeReturnTo } from '../http/return-to.ts'
import { log } from '../log.ts'
import { ssoLinkedMail } from '../mail/templates.ts'
import { sendMail } from '../mail/transport.ts'
import { SSO_ACCOUNT_PAIR, SSO_TURNED_OFF, ssoContinuePage, ssoFailedPage, ssoListPage, ssoStartPage } from '../pages/sso.tsx'
import { home, notFoundPage, orgUnavailablePage, tryAgainSoonPage } from '../pages/status.tsx'
import { allowAuth } from '../ratelimit.ts'
import { finishSignIn } from '../auth/sign-in.ts'
import { unavailable } from '../auth/standing.ts'
import { NAME_MAX, cleanText, normalizeEmail, truncate } from '../validate.ts'
import { checkIdToken, discover, exchangeCode } from './oidc.ts'
import { SamlError, authnRequest, newRequestId, redirectUrl, spMetadata, validateResponse, type ServiceProvider } from './saml.ts'

const FLOW_TTL_SECONDS = 600
const NO_SSO = 'There\'s no single sign-on for that address. Sign in with your password or Google instead.'
const GONE = 'That sign-in option isn\'t available for this address any more. Start again.'

/** `__Host-` in production. SameSite=None there, because the identity provider posts the SAML response cross-site. */
function flowCookieName(ctx: Context): string {
  return ctx.relaxed ? 'insulin_sso' : '__Host-insulin_sso'
}

function flowCookie(ctx: Context, value: string, maxAge: number): string {
  return serializeCookie(flowCookieName(ctx), value, {
    path: '/', maxAge, secure: !ctx.relaxed, httpOnly: true, sameSite: ctx.relaxed ? 'Lax' : 'None',
  })
}

function flowBinding(ctx: Context): string | null {
  return cookieValues(ctx.request.headers.get('Cookie'), flowCookieName(ctx)).find((value) => /^[A-Za-z0-9_-]{43}$/.test(value)) ?? null
}

/** Our SAML service provider for a connection: the entity id and the ACS, on the apex. */
export function serviceProvider(ctx: Context, connectionId: string): ServiceProvider {
  return { entityId: apexUrl(ctx, `/sso/saml/${connectionId}`), acsUrl: apexUrl(ctx, `/sso/saml/${connectionId}/acs`) }
}

export function oidcRedirectUri(ctx: Context, connectionId: string): string {
  return apexUrl(ctx, `/sso/oidc/${connectionId}/callback`)
}

function certificatesOf(connection: SsoConnectionRow): string[] {
  try {
    const value: unknown = JSON.parse(connection.saml_certificates ?? '[]')
    return Array.isArray(value) ? value.filter((pem): pem is string => typeof pem === 'string') : []
  } catch {
    return []
  }
}

/** Whether the connection has everything its protocol needs to sign someone in. */
export function connectionReady(connection: SsoConnectionRow): boolean {
  if (connection.protocol === 'saml') return Boolean(connection.saml_entity_id && connection.saml_sso_url && certificatesOf(connection).length)
  return Boolean(connection.oidc_issuer && connection.oidc_client_id && connection.oidc_client_secret)
}

function failed(ctx: Context, status: number, text: string): Response {
  return htmlResponse(ssoFailedPage(ctx, text), { status })
}

export async function ssoForm(ctx: Context): Promise<Response> {
  return htmlResponse(ssoStartPage(ctx, {
    email: normalizeEmail(ctx.url.searchParams.get('email')) ?? undefined,
    returnTo: safeReturnTo(ctx, ctx.url.searchParams.get('return_to')),
  }))
}

/**
 * POST /sso: the work address's domain lists its enabled identity providers, each with its organization's name, by the
 * domain alone (never by account). No verified domain and no enabled provider get the same answer.
 */
export async function ssoStart(ctx: Context): Promise<Response> {
  const input = field(ctx.form, 'email')
  const email = normalizeEmail(input)
  const returnTo = safeReturnTo(ctx, field(ctx.form, 'return_to'))
  const again = (error: string, status: number) => htmlResponse(ssoStartPage(ctx, { email: input.slice(0, 254), returnTo, error }), { status })
  if (!(await allowAuth(ctx, 'sso', email ?? undefined))) return again('Too many attempts. Please wait a minute, then try again.', 429)
  if (!email) return again('Enter your work email address.', 400)
  const providers = (await providersForDomain(ctx.config.db, domainOf(email))).filter(connectionReady)
  log('sso_listed', { count: providers.length })
  if (!providers.length) return again(NO_SSO, 404)
  return htmlResponse(ssoListPage(ctx, {
    email,
    returnTo,
    providers: providers.map((provider) => ({ id: provider.id, name: provider.name, protocol: provider.protocol, orgName: provider.org_name })),
  }))
}

/**
 * POST /sso/start: the provider chosen from the list, checked again in one query by its id and the address's domain
 * (on, of that domain, verified by its organization now), then the organization's standing. The browser goes on to
 * the identity provider.
 */
export async function ssoChoose(ctx: Context): Promise<Response> {
  const input = field(ctx.form, 'email')
  const email = normalizeEmail(input)
  const providerId = field(ctx.form, 'provider')
  const returnTo = safeReturnTo(ctx, field(ctx.form, 'return_to'))
  const again = (error: string, status: number) => htmlResponse(ssoStartPage(ctx, { email: input.slice(0, 254), returnTo, error }), { status })
  if (!(await allowAuth(ctx, 'sso_start', email ?? undefined))) return again('Too many attempts. Please wait a minute, then try again.', 429)
  if (!email) return again('Enter your work email address.', 400)
  const domain = domainOf(email)
  const connection = isId(providerId) ? await providerForAddress(ctx.config.db, providerId, domain) : null
  if (!connection || !connectionReady(connection)) return again(GONE, 404)
  // A suspended or disabled organization's providers are listed; choosing one says so (DESIGN.md §11.3).
  const standing = await orgStanding(ctx, connection.org_id)
  if (standing !== 'active') {
    log('sso_org_unavailable', { connection: connection.id })
    return orgUnavailablePage(ctx, standing)
  }
  const target = await beginSignIn(ctx, connection, domain, returnTo)
  if (!target) return failed(ctx, 502, 'We couldn\'t reach your organization\'s identity provider. Please try again later.')
  return htmlResponse(ssoContinuePage(ctx, target))
}

export async function orgStanding(ctx: Context, orgId: string): Promise<'active' | 'suspended' | 'disabled'> {
  const row = await ctx.config.db.prepare('SELECT status FROM orgs WHERE id = ?1').bind(orgId).first<{ status: string }>()
  return row?.status === 'suspended' || row?.status === 'disabled' ? row.status : 'active'
}

/** Confirm it's you through single sign-on (auth/confirm.ts): the session it makes fresh, as the request found it. */
export interface SsoConfirmation {
  sessionHash: string
  userId: string
  credentialVersion: number
  /** A path on the apex, kept server-side. */
  returnTo: string
}

/**
 * Records the pending request (bound to the provider, its version, the address's domain and this browser), sets the
 * flow cookie, and returns the identity provider's address for the browser. A sign-in, unless `confirm` is given:
 * Confirm it's you (DESIGN.md §5.1) then records its confirmation in the same batch, with the request's purpose, and
 * asks the provider to sign the person in again (SAML's ForceAuthn; OIDC's prompt=login, max_age and the auth_time
 * claim); a sign-in's request stays as it was. Null when the provider can't be reached, or the confirmation wasn't
 * stored (the session ended meanwhile).
 */
export async function beginSignIn(ctx: Context, connection: SsoConnectionRow, domain: string, returnTo: string | null, confirm: SsoConfirmation | null = null): Promise<string | null> {
  const db = ctx.config.db
  const binding = randomToken()
  const pending = {
    connectionId: connection.id, domain, providerVersion: connection.version, bindingHash: await sha256Hex(binding),
    returnTo: confirm ? confirm.returnTo : returnTo, now: ctx.now, expiresAt: ctx.now + FLOW_TTL_SECONDS * 1000, purpose: confirm ? 'confirm' as const : 'sign_in' as const,
  }
  // The request and, for a confirmation, the confirmation waiting for its answer, in one batch.
  const store = async (idHash: string, fields: { nonce: string | null; verifier: string | null }): Promise<boolean> => {
    const request = pendingSignInStatement(db, { ...pending, idHash, ...fields })
    if (!confirm) {
      await request.run()
      return true
    }
    await db.batch([
      startConfirmationStatement(db, {
        sessionHash: confirm.sessionHash, userId: confirm.userId, credentialVersion: confirm.credentialVersion, method: 'sso',
        authority: { provider: connection.id, version: connection.version }, requestHash: idHash, returnTo: confirm.returnTo, now: ctx.now,
        expiresAt: pending.expiresAt,
      }),
      request,
    ])
    return confirmationStored(db, idHash)
  }
  let target: string
  if (connection.protocol === 'saml') {
    const id = newRequestId()
    if (!(await store(await sha256Hex(id), { nonce: null, verifier: null }))) return null
    target = await redirectUrl(connection.saml_sso_url!, authnRequest(serviceProvider(ctx, connection.id), id, connection.saml_sso_url!, ctx.now, { forceAuthn: confirm !== null }))
  } else {
    const discovery = await discover(connection.oidc_issuer!)
    if (!discovery) {
      log('sso_oidc_discovery_failed', { connection: connection.id })
      return null
    }
    const state = randomToken()
    const nonce = randomToken()
    const verifier = randomToken()
    if (!(await store(await sha256Hex(state), { nonce, verifier }))) return null
    const url = new URL(discovery.authorizationEndpoint)
    for (const [name, value] of Object.entries({
      response_type: 'code',
      client_id: connection.oidc_client_id!,
      redirect_uri: oidcRedirectUri(ctx, connection.id),
      scope: 'openid email profile',
      state,
      nonce,
      code_challenge: base64url(await sha256(verifier)),
      code_challenge_method: 'S256',
      // A confirmation asks for a new sign-in and when it happened, which it checks itself: max_age=0 would get an ID
      // token that expires as it arrives from some providers, so the ten minutes are the upper bound, not the check.
      ...(confirm ? { prompt: 'login', max_age: '600', claims: JSON.stringify({ id_token: { auth_time: { essential: true } } }) } : {}),
    })) url.searchParams.set(name, value)
    target = url.href
  }
  ctx.setCookies.push(flowCookie(ctx, binding, FLOW_TTL_SECONDS))
  log(confirm ? 'confirm_started' : 'sso_started', { connection: connection.id, protocol: connection.protocol, ...(confirm ? { method: 'sso' } : {}) })
  return target
}

export async function samlMetadata(ctx: Context, [connectionId]: string[]): Promise<Response> {
  const connection = await findConnectionById(ctx.config.db, connectionId!)
  if (!connection || connection.protocol !== 'saml') return notFoundPage(ctx)
  return new Response(spMetadata(serviceProvider(ctx, connection.id)), {
    headers: { 'Content-Type': 'application/samlmetadata+xml; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  })
}

/** POST /sso/saml/<connection>/acs: the identity provider's signed answer, posted cross-site by the browser. */
export async function samlAcs(ctx: Context, [connectionId]: string[]): Promise<Response> {
  const db = ctx.config.db
  const connection = await findConnectionById(db, connectionId!)
  if (!connection || connection.protocol !== 'saml' || !connection.enabled || !connectionReady(connection)) return notFoundPage(ctx)
  if (!(await allowAuth(ctx, 'sso'))) return failed(ctx, 429, 'Too many attempts. Please wait a minute, then try again.')
  // An organization the operators suspended or disabled shows that, rather than "expired" (DESIGN.md §11.3); the
  // consume's own condition is the guard.
  const standing = await orgStanding(ctx, connection.org_id)
  if (standing !== 'active') {
    log('sso_org_unavailable', { connection: connection.id })
    return orgUnavailablePage(ctx, standing)
  }
  const binding = flowBinding(ctx)
  ctx.setCookies.push(flowCookie(ctx, '', 0))
  let identity
  try {
    identity = validateResponse({
      samlResponse: field(ctx.form, 'SAMLResponse'),
      idp: { entityId: connection.saml_entity_id!, certificates: certificatesOf(connection) },
      sp: serviceProvider(ctx, connection.id),
      now: ctx.now,
    })
  } catch (error) {
    if (!(error instanceof SamlError)) throw error
    log('sso_saml_refused', { connection: connection.id, code: error.code })
    return failed(ctx, 400, `Your organization's identity provider sent an answer we can't accept: ${error.message}.`)
  }
  const requestHash = await sha256Hex(identity.inResponseTo)
  const pending = binding ? await consumePendingSignIn(db, requestHash, connection.id, await sha256Hex(binding), ctx.now) : null
  if (!pending) {
    log('sso_saml_unmatched', { connection: connection.id })
    return failed(ctx, 400, 'This sign-in expired, was already used, or was started in another browser. Please start again.')
  }
  // The pending request decides what the answer is for, before anything else: a confirmation never becomes a sign-in.
  if (pending.purpose === 'confirm') return ssoConfirmed(ctx, connection, { email: identity.email, instants: identity.authnInstants }, pending, requestHash)
  return completeSignIn(ctx, connection, identity, pending)
}

/** GET /sso/oidc/<connection>/callback: the code (or an error) for the pending sign-in its state names. */
export async function oidcCallback(ctx: Context, [connectionId]: string[]): Promise<Response> {
  const db = ctx.config.db
  const connection = await findConnectionById(db, connectionId!)
  if (!connection || connection.protocol !== 'oidc' || !connection.enabled || !connectionReady(connection)) return notFoundPage(ctx)
  if (!(await allowAuth(ctx, 'sso'))) return failed(ctx, 429, 'Too many attempts. Please wait a minute, then try again.')
  const standing = await orgStanding(ctx, connection.org_id)
  if (standing !== 'active') {
    log('sso_org_unavailable', { connection: connection.id })
    return orgUnavailablePage(ctx, standing)
  }
  const params = ctx.url.searchParams
  const binding = flowBinding(ctx)
  const state = params.get('state') ?? ''
  // The state is checked first, for errors too: a link that doesn't carry this browser's pending state changes nothing.
  const requestHash = await sha256Hex(state)
  const pending = binding && state.length <= 200 ? await consumePendingSignIn(db, requestHash, connection.id, await sha256Hex(binding), ctx.now) : null
  if (!pending?.nonce || !pending.verifier) {
    log('sso_oidc_unmatched', { connection: connection.id })
    return failed(ctx, 400, 'This sign-in expired, was already used, or was started in another browser. Please start again.')
  }
  ctx.setCookies.push(flowCookie(ctx, '', 0))
  // A confirmation's failures lead back to Confirm it's you, never to a sign-in.
  const confirming = pending.purpose === 'confirm'
  const failedHere = (status: number, text: string) => (confirming ? ssoConfirmFailed(ctx, status, text, pending.return_to) : failed(ctx, status, text))
  if (params.get('error')) return failedHere(400, 'Your organization\'s identity provider didn\'t sign you in.')
  const code = params.get('code') ?? ''
  const key = ctx.config.secretKey
  const secret = key && connection.oidc_client_secret ? await unseal(key, 'oidc-client-secret', connection.oidc_client_secret) : null
  if (!code || code.length > 4096 || !secret) return failedHere(400, 'The identity provider didn\'t send a sign-in code. Please try again.')
  const discovery = await discover(connection.oidc_issuer!)
  const claims = discovery ? await exchangeCode(discovery, { id: connection.oidc_client_id!, secret }, code, pending.verifier, oidcRedirectUri(ctx, connection.id)) : null
  if (!claims) {
    log('sso_oidc_exchange_failed', { connection: connection.id })
    return failedHere(502, 'We couldn\'t complete the sign-in with your organization\'s identity provider. Please try again.')
  }
  const identity = checkIdToken(claims, { issuer: connection.oidc_issuer!, clientId: connection.oidc_client_id!, nonce: pending.nonce }, Math.floor(ctx.now / 1000))
  if (typeof identity === 'string') {
    log('sso_oidc_refused', { connection: connection.id, code: identity })
    return failedHere(400, identity === 'email'
      ? 'Your identity provider didn\'t confirm your e-mail address.'
      : 'Your organization\'s identity provider sent a sign-in we can\'t accept. Please try again.')
  }
  if (confirming) return ssoConfirmed(ctx, connection, { email: identity.email, authTime: identity.authTime }, pending, requestHash)
  return completeSignIn(ctx, connection, identity, pending)
}

/**
 * The identity provider vouched for an address: the account work, the one-time link mail and the session (or the code
 * step), each under the provider's authority at the version the sign-in started under, so a provider turned off,
 * deleted, losing its domain or its organization suspended at any moment of it grants nothing from then on. What was
 * done before stays, as it would had the person finished a moment earlier. Nobody is added to the organization
 * (DESIGN.md §7): the session's insert makes it their active one only if they are a member of it then. A refusal
 * leaves the browser's session as it was, and `login` is logged only once the session exists (auth/sign-in.ts).
 */
async function completeSignIn(ctx: Context, connection: SsoConnectionRow, identity: { email: string; name: string | null }, pending: PendingSignIn): Promise<Response> {
  const db = ctx.config.db
  const authority: SignInAuthority = { provider: connection.id, version: pending.provider_version }
  const turnedOff = () => failed(ctx, 409, SSO_TURNED_OFF)
  // An organization the operators suspended or disabled signs nobody in (DESIGN.md §11.3); every statement below checks
  // it again.
  const org = await db.prepare('SELECT status, name FROM orgs WHERE id = ?1').bind(connection.org_id)
    .first<{ status: string; name: string }>()
  if (org?.status === 'suspended' || org?.status === 'disabled') {
    log('sso_org_unavailable', { connection: connection.id })
    return orgUnavailablePage(ctx, org.status)
  }
  // A provider signs in addresses of its own domain only.
  const email = normalizeEmail(identity.email)
  if (!org || !email || domainOf(email) !== connection.domain) {
    log('sso_domain_refused', { connection: connection.id })
    return failed(ctx, 403, 'Your address isn\'t in this identity provider\'s domain, so it can\'t sign you in.')
  }
  // A new address gets a confirmed account without a password; an unconfirmed one in the asserted spelling is
  // confirmed, losing a password someone else may have chosen. The address reaches its one confirmed account in any
  // spelling of its domain (DESIGN.md §5.1). None afterwards: two confirmed accounts hold its key, a row with its
  // local part waits for its key, or the authority was gone.
  const account = await accountBySso(db, { ...authority, email, name: truncate(cleanText(identity.name), NAME_MAX) || email, id: newId(), now: ctx.now })
  const user = account.user
  if (!user || user.email_verified_at === null) {
    if (account.holders > 1) {
      log('sso_account_pair', { connection: connection.id })
      return failed(ctx, 409, SSO_ACCOUNT_PAIR)
    }
    if (!account.ready && account.authorized) return tryAgainSoonPage(ctx)
    log('sso_account_refused', { connection: connection.id })
    return turnedOff()
  }
  if (account.created) log('sso_signup', { user: user.id, connection: connection.id })
  if (account.confirmed) log('sso_confirmed_account', { user: user.id, connection: connection.id })
  // A suspended or disabled account (DESIGN.md §11.3) goes no further: no mail, no session.
  const refused = unavailable(ctx, user)
  if (refused) return refused
  // An existing confirmed account is found even when the authority was gone as the account work ran: stop here.
  if (!account.authorized) {
    log('sso_account_refused', { connection: connection.id })
    return turnedOff()
  }
  // An account that had its own way in (a password or Google) learns, once, that the organization can now sign it in,
  // whether or not it is a member.
  if (await markSsoLinked(db, { userId: user.id, email: user.email, authority, now: ctx.now })) {
    await sendMail(ctx, 'sso_linked', user.email, ssoLinkedMail(user.name, org.name, apexUrl(ctx, '/account')))
    log('sso_linked', { user: user.id, connection: connection.id })
  }
  await touchProviderUse(db, { authority, email: user.email, now: ctx.now })
  return finishSignIn(ctx, user, 'sso', safeReturnTo(ctx, pending.return_to) ?? home(ctx),
    () => failed(ctx, 409, 'The sign-in details of this account changed while you were signing in. Please try again.'), connection.org_id,
    { authority, refused: turnedOff })
}

/** What an identity provider needs to know about us for provider `id` (it exists before the provider, on the Add page). */
export function providerDetails(ctx: Context, id: string) {
  const sp = serviceProvider(ctx, id)
  return {
    entityId: sp.entityId,
    acsUrl: sp.acsUrl,
    metadataUrl: apexUrl(ctx, `/sso/saml/${id}/metadata`),
    metadata: spMetadata(sp),
    redirectUri: oidcRedirectUri(ctx, id),
  }
}

export type ProviderDetails = ReturnType<typeof providerDetails>
