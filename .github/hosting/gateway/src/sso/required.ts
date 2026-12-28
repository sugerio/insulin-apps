// "Turn off password and Google sign-in" (DESIGN.md §7, requirement 4): an organization's setting that, for every
// address in each of its verified domains that has an enabled identity provider, refuses every other way of signing in.
// The early checks in the sign-in forms say so before any credential work; finishSignIn and the code step check again
// against the account's stored address, the one choke point every sign-in passes, so nothing that matched the account
// another way (a Google account by its subject, say) gets around it; and the session's and challenge's inserts carry the
// same condition (db/sessions.ts), so a setting turned on after those checks still grants nothing.
import type { Context } from '../context.ts'
import { domainOf, ssoRequiredForDomain } from '../db/sso.ts'
import { htmlResponse } from '../http/response.ts'
import { log } from '../log.ts'
import { ssoRequiredPage } from '../pages/sso.tsx'

/**
 * Whether an organization turned off password and Google sign-in for this address. It depends on the domain alone, so
 * it says nothing about whether an account exists.
 */
export function ssoRequired(ctx: Context, email: string): Promise<boolean> {
  return ssoRequiredForDomain(ctx.config.db, domainOf(email))
}

/** The page that sends someone whose organization signs them in through its identity providers there instead. */
export function ssoRequiredResponse(ctx: Context, email: string, returnTo: string | null): Response {
  log('sso_required_refused')
  return htmlResponse(ssoRequiredPage(ctx, email, returnTo), { status: 403 })
}
