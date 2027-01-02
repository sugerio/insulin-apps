// The pages of connecting an AI agent (DESIGN.md §5.2): the consent page, the step back to the agent, and the problems
// shown instead of sending the browser anywhere.
import { TriangleAlert } from "lucide-react"
import { cn } from "@/lib/utils"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import { SelectField } from "@/components/forms"
import { AuthCard } from "@/components/layout"
import type { Session } from "../auth/session.ts"
import type { HostedApp } from "../config.ts"
import type { Context } from "../context.ts"
import type { MembershipRow } from "../db/orgs.ts"
import { htmlResponse } from "../http/response.ts"
import type { Html } from "./html.ts"
import { accountOf, page } from "./document.tsx"
import { messagePage } from "./status.tsx"

export interface ConsentData {
  requestToken: string
  clientName: string
  app: HostedApp
  redirectUri: string
  loopback: boolean
  orgs: { id: string; name: string; label: string }[]
  selected: string
}

/** Where the browser goes back to, as people read it: the host and port, or the whole address for a hosted connector. */
function destination(uri: string): string {
  const url = new URL(uri)
  return url.protocol === "http:" ? url.host : `${url.origin}${url.pathname}`
}

export function consentPage(ctx: Context, session: Session, data: ConsentData, orgs?: readonly MembershipRow[]): Html {
  return page(ctx, { title: `Connect ${data.clientName}`, user: accountOf(session, orgs) }, (
    <AuthCard
      title={`Allow ${data.clientName} to use ${data.app.title} as you?`}
      description={`It will read and change what you can in ${data.app.title}, with your role there, for 30 days or until you disconnect it under Account → AI agents or on ${data.app.title}'s Connect AI page.`}
    >
      <dl className="grid gap-3 text-sm">
        <div>
          <dt className="text-muted-foreground">App asking</dt>
          <dd className="font-medium [overflow-wrap:anywhere]">{data.clientName} <span className="font-normal text-muted-foreground">(the name it gave itself)</span></dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Returns to</dt>
          <dd className="font-medium break-all">{destination(data.redirectUri)}</dd>
        </div>
      </dl>
      {data.loopback ? (
        <Alert>
          <TriangleAlert />
          <AlertDescription className="[overflow-wrap:anywhere]">
            It returns to a program on this computer. Any program running here could listen on that address, so allow it only if you just
            started connecting {data.clientName} yourself.
          </AlertDescription>
        </Alert>
      ) : null}
      <form method="post" action="/oauth/authorize/decision" className="flex flex-col gap-4">
        <input type="hidden" name="request" defaultValue={data.requestToken} />
        <SelectField
          label="Organization"
          name="org_id"
          choices={data.orgs.map((org) => ({ value: org.id, label: `${org.name} (${org.label})` }))}
          selected={data.selected}
          hint={`The agent works in this organization only, with your role in ${data.app.title} shown in brackets.`}
        />
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="submit" name="decision" value="allow" className="sm:flex-1">
            Allow
          </Button>
          <Button type="submit" name="decision" value="deny" variant="outline" className="sm:flex-1">
            Deny
          </Button>
        </div>
      </form>
    </AuthCard>
  ))
}

/**
 * Back to the agent with its code or error. A redirect after a form POST to another origin is blocked by the CSP's
 * `form-action 'self'`, so this is a page that continues with a meta refresh and a link. The link's label names the
 * client, so it wraps and the button grows, rather than widening the page with a long name.
 */
export function oauthContinuePage(ctx: Context, target: string, clientName: string): Response {
  return htmlResponse(page(ctx, { title: "Continue", refreshTo: target }, (
    <AuthCard title={`Back to ${clientName}`} description="If nothing happens, use the button. You can close this tab once the agent says it's connected.">
      <a className={cn(buttonVariants(), "h-auto min-h-9 w-full text-center whitespace-normal [overflow-wrap:anywhere]")} href={target}>
        Continue to {clientName}
      </a>
    </AuthCard>
  )))
}

export function oauthProblemPage(ctx: Context, status: number, title: string, text: string, session?: Session): Response {
  return messagePage(ctx, status, title, <p>{text}</p>, session ? { user: accountOf(session) } : {})
}

export interface PersonalConsentData {
  requestToken: string
  clientName: string
  app: HostedApp
  redirectUri: string
  loopback: boolean
}

/**
 * Consent for a person's own agent in a personal app (DESIGN.md §2.6, §6): no organization; the person chooses what
 * the agent may do, Viewer (the default) or Editor, never more than they have. The form carries the request (bound to
 * the session), the decision and the access, nothing else the server trusts.
 */
export function personalConsentPage(ctx: Context, session: Session, data: PersonalConsentData): Html {
  const app = data.app.title
  return page(ctx, { title: `Connect ${data.clientName}`, user: accountOf(session) }, (
    <AuthCard
      title={<span className="[overflow-wrap:anywhere]">{`Allow ${data.clientName} to use ${app} as you?`}</span>}
      description={`${app}, as you: everything you can open in ${app} yourself, never with more than the access you choose and never more than you have. For 30 days, or until you disconnect it on ${app}'s Connect AI page or under Account → AI agents.`}
    >
      <dl className="grid gap-3 text-sm">
        <div>
          <dt className="text-muted-foreground">App asking</dt>
          <dd className="font-medium [overflow-wrap:anywhere]">{data.clientName} <span className="font-normal text-muted-foreground">(the name it gave itself)</span></dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Returns to</dt>
          <dd className="font-medium break-all">{destination(data.redirectUri)}</dd>
        </div>
      </dl>
      {data.loopback ? (
        <Alert>
          <TriangleAlert />
          <AlertDescription className="[overflow-wrap:anywhere]">
            It returns to a program on this computer. Any program running here could listen on that address, so allow it only if you just
            started connecting {data.clientName} yourself.
          </AlertDescription>
        </Alert>
      ) : null}
      <form method="post" action="/oauth/authorize/decision" className="flex flex-col gap-4">
        <input type="hidden" name="request" defaultValue={data.requestToken} />
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">Access</legend>
          {([["VIEWER", "Viewer", "Reads"], ["EDITOR", "Editor", "Reads and changes"]] as const).map(([value, label, hint]) => (
            <label key={value} className="flex items-start gap-3 rounded-lg border p-3 text-sm">
              <input type="radio" name="access" value={value} defaultChecked={value === "VIEWER"} className="mt-0.5" />
              <span className="flex flex-col">
                <span className="font-medium">{label}</span>
                <span className="text-muted-foreground">{hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="submit" name="decision" value="allow" className="sm:flex-1">
            Allow
          </Button>
          <Button type="submit" name="decision" value="deny" variant="outline" className="sm:flex-1">
            Deny
          </Button>
        </div>
      </form>
    </AuthCard>
  ))
}
