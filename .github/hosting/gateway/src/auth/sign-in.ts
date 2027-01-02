// Where a verified identity becomes a session. Every way of signing in (password, Google, a reset link, a confirmation
// link, enterprise SSO) ends here, so what applies to all of them (the second factor, DESIGN.md §5.1) is in one place.
import type { Context } from '../context.ts'
import type { SignInCheck } from '../db/sessions.ts'
import type { SignInAuthority } from '../db/sso.ts'
import { findUserById } from '../db/users.ts'
import { redirect } from '../http/response.ts'
import { safeReturnTo } from '../http/return-to.ts'
import { log } from '../log.ts'
import { afterPost } from '../pages/status.tsx'
import { ssoRequired, ssoRequiredResponse } from '../sso/required.ts'
import { mfaEnabled, startChallenge } from './mfa.ts'
import { startSession } from './session.ts'
import { unavailable } from './standing.ts'

export type SignInMethod = 'password' | 'google' | 'reset' | 'verify' | 'sso'

/** Single sign-on's provider, at the version the sign-in started under, and the answer when it lost its authority. */
export interface SsoSignIn {
  authority: SignInAuthority
  refused: () => Response
}

/**
 * Signs `user` in under the credential version the request verified and continues to `next` (a redirect after a GET,
 * afterPost after a POST). `changed` answers when the credentials changed meanwhile and no session was created.
 *
 * An address an organization turned off password and Google sign-in for signs in no other way than its single
 * sign-on: checked here against the account's stored address, whatever matched the account (a Google account is found
 * by its subject, not its address), and again in the session's or challenge's insert, so a setting turned on in
 * between still grants nothing. Single sign-on (`sso`) needs its provider's authority in that insert instead.
 *
 * With two-step sign-in on, there is no session yet: the browser gets a challenge to answer with a code (auth/mfa.ts).
 * That holds for every method, single sign-on included: the organization that verified a domain controls its
 * mailboxes, and so could already reset a password; with the code asked for here too, its identity provider is no
 * weaker a way in than a reset. A confirmation link only signs in an account that has just been created, which can't
 * have it on yet, but an older link must not get around it either. `activeOrgId` (single sign-on's organization) is
 * the session's active one only if the person is a member of it when the session or challenge is stored: single
 * sign-on adds nobody (DESIGN.md §7). A refusal because password and Google sign-in were turned off keeps `next`, so
 * its "Sign in with SSO" link leads back there. A sign-in refused here leaves the browser's session as it was.
 *
 * Single sign-on's `login` is logged here, once its session exists; with two-step sign-in, the code step logs it when
 * it starts the session (auth/mfa.ts).
 */
export async function finishSignIn(ctx: Context, user: { id: string; credential_version: number }, method: SignInMethod, next: string, changed: () => Response, activeOrgId: string | null = null, sso: SsoSignIn | null = null): Promise<Response> {
  const account = await findUserById(ctx.config.db, user.id)
  const refused = unavailable(ctx, account)
  if (refused) return refused
  if (method !== 'sso' && account && await ssoRequired(ctx, account.email)) return ssoRequiredResponse(ctx, account.email, safeReturnTo(ctx, next))
  const check: SignInCheck = { method, email: account?.email ?? '', authority: sso?.authority ?? null }
  // Nothing was created: say why, as it is now.
  const notCreated = async (): Promise<Response> => {
    const now = await findUserById(ctx.config.db, user.id)
    if (!now || now.credential_version !== user.credential_version) return changed()
    const standing = unavailable(ctx, now)
    if (standing) return standing
    if (method === 'sso') return sso ? sso.refused() : changed()
    if (await ssoRequired(ctx, now.email)) return ssoRequiredResponse(ctx, now.email, safeReturnTo(ctx, next))
    return changed()
  }
  if (await mfaEnabled(ctx.config.db, user.id)) return (await startChallenge(ctx, user, check, next, activeOrgId)) ?? notCreated()
  // A password typed in this request, or a link from the person's mailbox, makes the session fresh; Google and single
  // sign-on alone don't, since an existing session there would count (DESIGN.md §5.1): Confirm it's you asks them again.
  const authenticatedAt = method === 'password' || method === 'reset' || method === 'verify' ? ctx.now : null
  if (!(await startSession(ctx, user, { authenticatedAt, activeOrgId, signIn: check }))) return notCreated()
  if (sso) log('login', { user: user.id, method: 'sso', connection: sso.authority.provider })
  return ctx.request.method === 'GET' ? redirect(next, 302) : afterPost(ctx, next)
}
