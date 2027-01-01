// Confirm it's you (DESIGN.md §5.1): the ways the account can sign in now, the two-step code after a provider, the
// way on to Google, and what went wrong. Every form posts to the apex and carries no address: the account is always the
// session's.
import { cn } from "@/lib/utils"
import { Button, buttonVariants } from "@/components/ui/button"
import { ErrorSummary, Hidden, TextField } from "@/components/forms"
import { AuthCard, proseLinks } from "@/components/layout"
import type { Session } from "../auth/session.ts"
import type { Context } from "../context.ts"
import type { Html } from "./html.ts"
import { page } from "./document.tsx"

/** Confirm it's you, with the return path kept: the way back from every refusal. */
export function confirmHref(returnTo: string | null): string {
  return `/account/confirm?return=${encodeURIComponent(returnTo || "/account")}`
}

export interface ConfirmState {
  returnTo: string
  /** The password (with the code when two-step sign-in is on), when password sign-in is allowed for the address. */
  password: boolean
  /** Google, when the account is linked to one and Google sign-in is allowed for the address. */
  google: boolean
  mfa: boolean
  /** The enabled identity providers of the address's domain, each with its organization's name. */
  providers: { id: string; name: string; orgName: string }[]
  error?: string | null
}

export function confirmPage(ctx: Context, session: Session, state: ConfirmState): Html {
  const none = !state.password && !state.google && !state.providers.length
  return page(ctx, { title: "Confirm it's you", user: { name: session.user.name, email: session.user.email } }, (
    <AuthCard
      title="Confirm it's you"
      description={
        <span className="[overflow-wrap:anywhere]">
          {`For your safety, sign in again as ${session.user.email} before you go on. You stay signed in here either way.`}
        </span>
      }
      below={
        <p>
          <a href="/account">Back to your account</a>
        </p>
      }
    >
      <ErrorSummary errors={[state.error]} />
      {state.password ? (
        <form method="post" action="/account/confirm" className="flex flex-col gap-6">
          <Hidden name="return" value={state.returnTo} />
          <TextField label="Your password" name="password" type="password" autoComplete="current-password" maxLength={200} />
          {state.mfa ? (
            <TextField
              label="Code"
              name="code"
              autoComplete="one-time-code"
              inputMode="numeric"
              maxLength={40}
              hint="From your authenticator app, or one of your recovery codes."
            />
          ) : null}
          <Button type="submit" className="w-full">
            Confirm
          </Button>
        </form>
      ) : null}
      {state.google ? (
        <form method="post" action="/account/confirm/google" className="flex flex-col">
          <Hidden name="return" value={state.returnTo} />
          <Button type="submit" variant="outline" className="w-full">
            Continue with Google
          </Button>
        </form>
      ) : null}
      {state.providers.length ? (
        <ul className="flex flex-col gap-3">
          {state.providers.map((provider) => (
            <li key={provider.id}>
              <form method="post" action="/account/confirm/sso" className="flex flex-wrap items-center justify-between gap-4 rounded-lg border p-4">
                <input type="hidden" name="provider" value={provider.id} />
                <Hidden name="return" value={state.returnTo} />
                <span className="flex min-w-0 flex-col [overflow-wrap:anywhere]">
                  <span className="font-medium">{provider.orgName}</span>
                  <span className="text-sm text-muted-foreground">{provider.name}</span>
                </span>
                <Button type="submit" variant="outline" size="sm" className="h-auto min-h-8 max-w-full py-1 whitespace-normal">
                  Continue with single sign-on<span className="sr-only"> through {provider.name} of {provider.orgName}</span>
                </Button>
              </form>
            </li>
          ))}
        </ul>
      ) : null}
      {none ? (
        <p className={cn("text-sm text-muted-foreground", proseLinks)}>
          Your account has no way to sign in again here. Sign out, then choose <a href="/forgot-password">Forgot your password?</a> on the sign-in
          page: the link we e-mail you signs you in afresh.
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">
          Google and single sign-on ask you to sign in again: an earlier sign-in there doesn&apos;t count.
        </p>
      )}
    </AuthCard>
  ))
}

/** The two-step code after Google or single sign-on confirmed the person. */
export function confirmCodePage(ctx: Context, state: { error?: string | null }): Html {
  return page(ctx, { title: "Confirm it's you" }, (
    <AuthCard title="Confirm it's you" description="Enter the 6-digit code from your authenticator app.">
      <ErrorSummary errors={[state.error]} />
      <form method="post" action="/account/confirm/code" className="flex flex-col gap-6">
        <TextField
          label="Code"
          name="code"
          autoComplete="one-time-code"
          inputMode="numeric"
          maxLength={40}
          hint="Lost your phone? Enter one of your recovery codes instead."
          error={state.error}
        />
        <Button type="submit" className="w-full">
          Confirm
        </Button>
      </form>
    </AuthCard>
  ))
}

/** On to Google: a page, since the CSP's form-action stops a cross-origin redirect after a form. */
export function googleContinuePage(ctx: Context, target: string): Html {
  return page(ctx, { title: "Continue", refreshTo: target }, (
    <AuthCard title="Continue">
      <a className={cn(buttonVariants(), "w-full")} href={target}>
        Continue to Google
      </a>
    </AuthCard>
  ))
}

/** A confirmation that didn't work: why, and the way back to Confirm it's you (never to a sign-in). */
export function confirmFailedPage(ctx: Context, text: string, returnTo: string | null): Html {
  return page(ctx, { title: "Confirm it's you didn't work" }, (
    <AuthCard title="Confirm it's you didn't work">
      <div className={cn("flex flex-col gap-4 text-sm text-muted-foreground", proseLinks)}>
        <p className="[overflow-wrap:anywhere]">{text}</p>
        <a className={cn(buttonVariants({ variant: "outline" }), "text-foreground", "w-full")} data-slot="button" href={confirmHref(returnTo)}>
          Try again
        </a>
      </div>
    </AuthCard>
  ))
}
