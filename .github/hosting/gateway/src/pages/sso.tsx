// Enterprise single sign-on (DESIGN.md §7): the owners' settings page (/settings/sso) and its Add page, "Sign in with SSO"
// (/sso) with its list of identity providers, and the pages a sign-in through an identity provider shows on the way.
import type { ReactNode } from "react"
import { ChevronDown } from "lucide-react"
import { cn } from "@/lib/utils"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import { ErrorSummary, Hidden, Notice, PostButton, SelectField, TextField } from "@/components/forms"
import { AuthCard, proseLinks } from "@/components/layout"
import type { Session } from "../auth/session.ts"
import type { Context } from "../context.ts"
import { withReturnTo } from "../context.ts"
import { orgShell, type ShellData } from "../navigation.ts"
import type { ScimTokenRow, SsoConnectionRow, SsoDomainRow } from "../db/sso.ts"
import type { ProviderDetails } from "../sso/flow.ts"
import type { Html } from "./html.ts"
import { page } from "./document.tsx"
import { SettingsFrame, type OrgFrame } from "./settings.tsx"

const destructiveGhost = "text-destructive hover:bg-destructive/10 hover:text-destructive"
const disclosure = "inline-flex cursor-pointer items-center gap-1 rounded-sm text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"

/** The answer when a provider lost its authority while someone was signing in through it. */
export const SSO_TURNED_OFF = "Your organization turned this sign-in off while you were signing in. Please start again."
/** Two confirmed accounts hold the asserted address's key (DESIGN.md §5.1), and neither has its exact spelling. */
export const SSO_ACCOUNT_PAIR = "Two accounts use your email address in different forms, so single sign-on can't choose one. Ask the operators to help."
const NO_VERIFIED_DOMAIN = "Verify a domain first: an identity provider signs in addresses of one verified domain."

export interface SsoPageData extends OrgFrame {
  domains: SsoDomainRow[]
  /** Oldest first, each with what its identity provider needs. */
  providers: (SsoConnectionRow & { details: ProviderDetails })[]
  /** Requirement 4: password and Google sign-in off for the domains it covers. */
  required: boolean
  /** Every owner's address is in a domain the setting covers (or would). */
  ownersCovered: boolean
  tokens: ScimTokenRow[]
  /** A SCIM token just created, shown this once. */
  newToken: string | null
  secretKeyReady: boolean
  scimUrl: string
}

/** What the Add page's form keeps after a refused field: never the client secret or the certificates' text. */
export interface AddProviderValues {
  name: string
  domain: string
  enabled: boolean
  samlEntityId: string
  samlSsoUrl: string
  oidcIssuer: string
  oidcClientId: string
}

export interface AddProviderData extends OrgFrame {
  /** The new provider's id: the identity provider needs it before the provider exists. */
  id: string
  protocol: "saml" | "oidc"
  /** The organization's verified domains, the only ones to choose from. */
  domains: string[]
  details: ProviderDetails
  values: AddProviderValues
}

function day(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

/** A value to copy into the identity provider's settings. */
function Copyable({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-sm font-medium">{label}</dt>
      <dd>
        <code className="block rounded-md border bg-muted px-3 py-2 text-xs break-all">{value}</code>
      </dd>
    </div>
  )
}

function DomainsCard({ data }: { data: SsoPageData }) {
  const using = (domain: string) => data.providers.filter((provider) => provider.domain === domain).length
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Domains</h2>
        </CardTitle>
        <CardDescription>
          Single sign-on and SCIM work for addresses in your verified domains only. Prove a domain is yours with a DNS TXT record; one
          organization at a time can hold it.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {data.domains.length ? (
          <Table>
            <TableCaption className="sr-only">Domains of {data.orgName}</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Domain</TableHead>
                <TableHead scope="col">Status</TableHead>
                <TableHead scope="col">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.domains.map((domain) => (
                <TableRow key={domain.domain}>
                  <TableCell className="align-top whitespace-normal">
                    <div className="font-medium">{domain.domain}</div>
                    {domain.verified_at === null ? (
                      <dl className="mt-2 flex flex-col gap-2">
                        <Copyable label="TXT record name" value={`_insulin-apps.${domain.domain}`} />
                        <Copyable label="TXT record value" value={`insulin-apps-verification=${domain.token}`} />
                      </dl>
                    ) : null}
                  </TableCell>
                  <TableCell className="align-top">
                    {domain.verified_at === null ? <Badge variant="outline">Waiting for the DNS record</Badge> : <Badge variant="secondary">Verified</Badge>}
                    {domain.verified_at !== null ? (
                      <div className="mt-1 text-xs whitespace-normal text-muted-foreground">
                        {using(domain.domain) === 1 ? "1 identity provider" : `${using(domain.domain)} identity providers`}
                      </div>
                    ) : null}
                  </TableCell>
                  <TableCell className="align-top">
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {domain.verified_at === null ? (
                        <PostButton action={`/orgs/${data.orgId}/sso/domains/verify`} fields={{ domain: domain.domain }} variant="outline" size="sm">
                          Verify<span className="sr-only"> {domain.domain}</span>
                        </PostButton>
                      ) : null}
                      <PostButton action={`/orgs/${data.orgId}/sso/domains/remove`} fields={{ domain: domain.domain }} variant="ghost" size="sm" className={destructiveGhost}>
                        Remove<span className="sr-only"> {domain.domain}</span>
                      </PostButton>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <p className="text-sm text-muted-foreground">No domains yet.</p>
        )}
        <form method="post" action={`/orgs/${data.orgId}/sso/domains`} className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
          <TextField label="Add a domain" name="domain" autoComplete="off" maxLength={253} hint="The part of your work addresses after the @, such as example.com." />
          <Button type="submit" variant="outline">
            Add domain
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}

function Checkbox({ id, name, label, hint, checked, disabled = false }: { id: string; name: string; label: string; hint: ReactNode; checked: boolean; disabled?: boolean }) {
  return (
    <div className="flex items-start gap-3">
      <input
        id={id}
        type="checkbox"
        name={name}
        defaultChecked={checked}
        disabled={disabled}
        className="mt-0.5 size-4 shrink-0 accent-primary"
        aria-describedby={`${id}-hint`}
      />
      <label htmlFor={id} className="text-sm">
        <span className="font-medium">{label}</span>
        <span id={`${id}-hint`} className="block text-muted-foreground">
          {hint}
        </span>
      </label>
    </div>
  )
}

function Fieldset({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="flex flex-col gap-4 rounded-lg border p-4">
      <legend className="px-1 text-sm font-medium">{legend}</legend>
      {children}
    </fieldset>
  )
}

/** The verified domains that have an enabled identity provider: the ones "Turn off password and Google sign-in" covers. */
function coverage(data: SsoPageData): { covered: string[]; uncovered: string[] } {
  const verified = data.domains.filter((domain) => domain.verified_at !== null).map((domain) => domain.domain)
  const on = (domain: string) => data.providers.some((provider) => provider.enabled === 1 && provider.domain === domain)
  return { covered: verified.filter(on), uncovered: verified.filter((domain) => !on(domain)) }
}

/** The reason "Turn off password and Google sign-in" can't be turned on now, the server's rule: no provider on for a verified domain. */
export const SSO_REQUIRED_BLOCKED = "Turn on an identity provider for a verified domain first."

/**
 * "Turn off password and Google sign-in" (requirement 4): its own form below the identity providers, posting only this
 * setting. While it is off and no provider is on for a verified domain, it can't be turned on (shown disabled, with the
 * reason first in its hint); while it is on, it can always be turned off.
 */
function SsoRequiredForm({ data }: { data: SsoPageData }) {
  const { covered, uncovered } = coverage(data)
  const blocked = !data.required && !covered.length
  return (
    <CardFooter className="flex-col items-stretch gap-4 border-t">
      <h3 className="text-sm font-semibold">Turn off password and Google sign-in</h3>
      <form method="post" action={`/orgs/${data.orgId}/sso/settings`} className="flex flex-col gap-4">
        <Checkbox
          id="sso-required"
          name="sso_required"
          label="Turn off password and Google sign-in"
          checked={data.required}
          disabled={blocked}
          hint={
            <>
              {blocked ? <span className="block font-medium text-foreground">{SSO_REQUIRED_BLOCKED}</span> : null}
              <span className="block [overflow-wrap:anywhere]">
                {covered.length ? `Covers ${covered.join(", ")}.` : blocked ? "Covers no domain yet." : "Covers no domain now: no identity provider is on for a verified domain."}
                {uncovered.length ? ` Doesn't cover ${uncovered.join(", ")}: no identity provider is on there.` : ""}
              </span>
              <span className="block">
                People with these addresses can then sign in only through your identity providers. If an identity provider stops working,
                only someone already signed in can turn this off.
              </span>
              {data.ownersCovered ? (
                <span className="block font-medium text-foreground">Every owner&apos;s address is covered: keep a session open while you check that single sign-on works.</span>
              ) : null}
            </>
          }
        />
        <div>
          <Button type="submit" disabled={blocked}>
            Save
          </Button>
        </div>
      </form>
    </CardFooter>
  )
}

/** Why a provider can't be added now (the Add links are then shown disabled with it), or null. */
function addBlocked(data: SsoPageData, protocol: "saml" | "oidc"): string | null {
  if (!data.domains.some((domain) => domain.verified_at !== null)) return NO_VERIFIED_DOMAIN
  if (data.providers.length >= 5) return "At most 5 identity providers. Delete one to add another."
  if (protocol === "oidc" && !data.secretKeyReady) return "Client secrets can't be stored until the operator sets GATEWAY_SECRET_KEY."
  return null
}

function AddLink({ data, protocol, children }: { data: SsoPageData; protocol: "saml" | "oidc"; children: ReactNode }) {
  const blocked = addBlocked(data, protocol)
  if (blocked) {
    return (
      <span className={cn(buttonVariants({ variant: "outline" }), "pointer-events-none opacity-50")} aria-disabled="true">
        {children}
      </span>
    )
  }
  return (
    <a className={buttonVariants({ variant: "outline" })} href={`/settings/sso/providers/new?org=${data.orgId}&protocol=${protocol}`}>
      {children}
    </a>
  )
}

/** What an identity provider needs from us, to copy into its settings. */
function ProviderValues({ protocol, details }: { protocol: "saml" | "oidc"; details: ProviderDetails }) {
  return (
    <dl className="flex flex-col gap-3">
      {protocol === "oidc" ? (
        <Copyable label="Redirect URI (sign-in redirect URL)" value={details.redirectUri} />
      ) : (
        <>
          <Copyable label="Entity ID (audience)" value={details.entityId} />
          <Copyable label="Assertion consumer service (ACS) URL" value={details.acsUrl} />
          <Copyable label="Metadata URL" value={details.metadataUrl} />
          <Copyable label="Name ID format" value="Email address" />
        </>
      )}
    </dl>
  )
}

function ProvidersCard({ data }: { data: SsoPageData }) {
  const reasons = [...new Set([addBlocked(data, "saml"), addBlocked(data, "oidc")].filter((reason): reason is string => Boolean(reason)))]
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Identity providers</h2>
        </CardTitle>
        <CardDescription>
          Each identity provider signs in addresses of one verified domain, with SAML 2.0 or OpenID Connect; a domain may have several. People
          choose one on the Sign in with SSO page, which shows its name and your organization&apos;s name to anyone who types an address at its
          domain. A provider can&apos;t be edited: to change one, add a new one, check that it signs someone in, then delete the old one.
          Afterwards, anyone who has turned on two-step sign-in for their Insulin Apps account also enters a code from their authenticator app,
          or a recovery code, before they are signed in.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            <AddLink data={data} protocol="saml">Add SAML provider</AddLink>
            <AddLink data={data} protocol="oidc">Add OpenID Connect provider</AddLink>
          </div>
          {reasons.map((reason) => (
            <p key={reason} className="text-sm text-muted-foreground">
              {reason}
            </p>
          ))}
        </div>
        {data.providers.length ? (
          <Table>
            <TableCaption className="sr-only">Identity providers of {data.orgName}</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Name</TableHead>
                <TableHead scope="col">Status</TableHead>
                <TableHead scope="col" className="max-sm:hidden">
                  Last used
                </TableHead>
                <TableHead scope="col">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.providers.map((provider) => (
                <TableRow key={provider.id}>
                  <TableCell className="align-top whitespace-normal">
                    <div className="font-medium [overflow-wrap:anywhere]">{provider.name}</div>
                    <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                      {provider.domain ?? "Not tied to a domain"} · {provider.protocol === "saml" ? "SAML" : "OpenID Connect"} · Added {day(provider.created_at)}
                    </div>
                    {provider.domain === null ? (
                      <div className="text-xs text-muted-foreground">Not tied to a domain: add a new provider on a verified domain, then delete this one.</div>
                    ) : null}
                    <details className="group mt-2">
                      <summary className={disclosure}>
                        Details<span className="sr-only"> of {provider.name}</span>
                        <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
                      </summary>
                      <div className="mt-3">
                        <ProviderValues protocol={provider.protocol} details={provider.details} />
                      </div>
                    </details>
                  </TableCell>
                  <TableCell className="align-top">
                    {provider.enabled ? <Badge variant="secondary">On</Badge> : <Badge variant="outline">Off</Badge>}
                  </TableCell>
                  <TableCell className="align-top text-muted-foreground max-sm:hidden">{provider.last_used_at ? day(provider.last_used_at) : "Never"}</TableCell>
                  <TableCell className="align-top">
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {provider.enabled ? (
                        <PostButton action={`/orgs/${data.orgId}/sso/providers/${provider.id}/disable`} variant="outline" size="sm">
                          Disable<span className="sr-only"> {provider.name}</span>
                        </PostButton>
                      ) : (
                        <PostButton action={`/orgs/${data.orgId}/sso/providers/${provider.id}/enable`} variant="outline" size="sm">
                          Enable<span className="sr-only"> {provider.name}</span>
                        </PostButton>
                      )}
                      <details className="group">
                        <summary className={disclosure}>
                          Delete<span className="sr-only"> {provider.name}</span>
                          <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
                        </summary>
                        <div className="mt-2 flex max-w-xs flex-col gap-2 text-sm whitespace-normal text-muted-foreground">
                          <span>Its identity provider can&apos;t sign anyone in afterwards, and it can&apos;t be added again.</span>
                          <PostButton
                            action={`/orgs/${data.orgId}/sso/providers/${provider.id}/delete`}
                            variant="ghost"
                            size="sm"
                            className={cn(destructiveGhost, "h-auto min-h-8 max-w-full py-1.5 text-left whitespace-normal [overflow-wrap:anywhere]")}
                          >
                            Delete {provider.name}
                          </PostButton>
                        </div>
                      </details>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <p className="text-sm text-muted-foreground">No identity providers yet.</p>
        )}
      </CardContent>
      <SsoRequiredForm data={data} />
    </Card>
  )
}

function ScimCard({ data }: { data: SsoPageData }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>SCIM provisioning</h2>
        </CardTitle>
        <CardDescription>
          Your identity provider can add people, as Viewers, and remove them, for addresses in your verified domains. It never sets a role:
          owners and admins change roles on the People page.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <dl>
          <Copyable label="SCIM base URL" value={data.scimUrl} />
        </dl>
        {data.newToken ? (
          <Notice kind="ok">
            <span className="flex flex-col gap-2">
              <span>Copy this token into your identity provider now. It won&apos;t be shown again.</span>
              <code className="block rounded-md border bg-muted px-3 py-2 text-xs break-all text-foreground">{data.newToken}</code>
            </span>
          </Notice>
        ) : null}
        {data.tokens.length ? (
          <Table>
            <TableCaption className="sr-only">SCIM tokens</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Token</TableHead>
                <TableHead scope="col" className="max-sm:hidden">
                  Created
                </TableHead>
                <TableHead scope="col">Last used</TableHead>
                <TableHead scope="col">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.tokens.map((token) => (
                <TableRow key={token.id}>
                  <TableCell className="font-medium">{token.name}</TableCell>
                  <TableCell className="text-muted-foreground max-sm:hidden">{day(token.created_at)}</TableCell>
                  <TableCell className="text-muted-foreground">{token.last_used_at ? day(token.last_used_at) : "Never"}</TableCell>
                  <TableCell className="text-right">
                    <PostButton action={`/orgs/${data.orgId}/sso/scim-tokens/${token.id}/revoke`} variant="ghost" size="sm" className={destructiveGhost}>
                      Revoke<span className="sr-only"> {token.name}</span>
                    </PostButton>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <p className="text-sm text-muted-foreground">No SCIM tokens yet.</p>
        )}
        <form method="post" action={`/orgs/${data.orgId}/sso/scim-tokens`} className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
          <TextField label="New token name" name="name" autoComplete="off" maxLength={60} hint="The system that will use it, such as your identity provider." />
          <Button type="submit" variant="outline">
            Create token
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}

export function ssoSettingsPage(ctx: Context, session: Session, data: SsoPageData, shell: ShellData): Html {
  return page(ctx, { title: `Single sign-on · ${data.orgName}`, shell: orgShell(ctx, session, shell, "sso") }, (
    <SettingsFrame ctx={ctx} data={data}>
      <DomainsCard data={data} />
      <ProvidersCard data={data} />
      <ScimCard data={data} />
    </SettingsFrame>
  ))
}

/** /settings/sso/providers/new: what the identity provider needs (from the new id), then the provider's own details. */
export function ssoAddProviderPage(ctx: Context, session: Session, data: AddProviderData, shell: ShellData): Html {
  const saml = data.protocol === "saml"
  const values = data.values
  return page(ctx, { title: `Add an identity provider · ${data.orgName}`, shell: orgShell(ctx, session, shell, "sso") }, (
    <SettingsFrame ctx={ctx} data={data}>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>1. In your identity provider</h2>
          </CardTitle>
          <CardDescription>
            Create an app for Insulin Apps there, with these values. Keep this page open while you do: reloading it gives new values.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <ProviderValues protocol={data.protocol} details={data.details} />
          {saml ? (
            <Field>
              <FieldLabel htmlFor="sp-metadata">Service provider metadata</FieldLabel>
              <Textarea id="sp-metadata" readOnly rows={6} defaultValue={data.details.metadata} className="font-mono text-xs" />
            </Field>
          ) : null}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>2. Here</h2>
          </CardTitle>
          <CardDescription>
            Its name tells your providers apart, and is shown with your organization&apos;s name on the Sign in with SSO page to anyone who types an
            address at its domain. Nothing here can be changed after you add it.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form method="post" action={`/orgs/${data.orgId}/sso/providers`} className="flex flex-col gap-6">
            <input type="hidden" name="id" value={data.id} />
            <input type="hidden" name="protocol" value={data.protocol} />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField label="Name" name="name" value={values.name} autoComplete="off" maxLength={60} hint="Such as Employees or Contractors." />
              <SelectField
                label="Domain"
                name="domain"
                choices={data.domains.map((domain) => ({ value: domain, label: domain }))}
                selected={values.domain || data.domains[0]}
                hint="It signs in addresses of this verified domain only."
              />
            </div>
            {saml ? (
              <Fieldset legend="SAML 2.0">
                <TextField label="Identity provider entity ID (issuer)" name="saml_entity_id" value={values.samlEntityId} maxLength={500} />
                <TextField label="Identity provider sign-in URL" name="saml_sso_url" value={values.samlSsoUrl} maxLength={2000} hint="Its single sign-on URL for the HTTP-Redirect binding." />
                <Field>
                  <FieldLabel htmlFor="field-saml_certificate">Signing certificate</FieldLabel>
                  <Textarea id="field-saml_certificate" name="saml_certificate" rows={5} aria-describedby="field-saml_certificate-hint" className="font-mono text-xs" />
                  <FieldDescription id="field-saml_certificate-hint">
                    The certificate the identity provider signs with, in PEM form. If it publishes its next certificate ahead, paste both.
                  </FieldDescription>
                </Field>
              </Fieldset>
            ) : (
              <Fieldset legend="OpenID Connect">
                <TextField label="Issuer" name="oidc_issuer" value={values.oidcIssuer} maxLength={500} hint="Such as https://login.example.com; its discovery document must be at /.well-known/openid-configuration." />
                <TextField label="Client ID" name="oidc_client_id" value={values.oidcClientId} maxLength={500} />
                <TextField label="Client secret" name="oidc_client_secret" type="password" autoComplete="off" maxLength={2000} hint="Stored encrypted and never shown again." />
              </Fieldset>
            )}
            <Checkbox id="sso-enabled" name="enabled" label="Turn it on now" hint="People at its domain can then choose it on the Sign in with SSO page." checked={values.enabled} />
            <div className="flex flex-wrap gap-2">
              <Button type="submit">Add identity provider</Button>
              <a className={buttonVariants({ variant: "ghost" })} href={`/settings/sso?org=${data.orgId}`}>
                Cancel
              </a>
            </div>
          </form>
        </CardContent>
      </Card>
    </SettingsFrame>
  ))
}

/** /sso: the work address, which finds the organization's identity provider. */
export function ssoStartPage(ctx: Context, state: { email?: string; returnTo?: string | null; error?: string | null } = {}): Html {
  return page(ctx, { title: "Sign in with SSO" }, (
    <AuthCard
      title="Sign in with SSO"
      description="If your organization signs in through its own identity provider, enter your work email address."
      below={
        <p>
          <a href={withReturnTo("/login", state.returnTo ?? null)}>Back to sign in</a>
        </p>
      }
    >
      <ErrorSummary errors={[state.error]} />
      <form method="post" action="/sso" className="flex flex-col gap-6">
        <TextField label="Work email address" name="email" type="email" value={state.email} autoComplete="username" maxLength={254} />
        <Hidden name="return_to" value={state.returnTo} />
        <Button type="submit" className="w-full">
          Continue
        </Button>
      </form>
    </AuthCard>
  ))
}

/** /sso's answer: the enabled identity providers of the address's domain, each with its organization's name. */
export function ssoListPage(ctx: Context, state: { email: string; returnTo: string | null; providers: { id: string; name: string; protocol: "saml" | "oidc"; orgName: string }[] }): Html {
  return page(ctx, { title: "Sign in with SSO" }, (
    <AuthCard
      title="Choose how to sign in"
      description={<span className="[overflow-wrap:anywhere]">{`Single sign-on for ${state.email}`}</span>}
      below={
        <p>
          <a href={withReturnTo("/sso", state.returnTo)}>Use another address</a>
        </p>
      }
    >
      <ul className="flex flex-col gap-3">
        {state.providers.map((provider) => (
          <li key={provider.id}>
            <form method="post" action="/sso/start" className="flex items-center justify-between gap-4 rounded-lg border p-4">
              <input type="hidden" name="provider" value={provider.id} />
              <input type="hidden" name="email" value={state.email} />
              <Hidden name="return_to" value={state.returnTo} />
              <span className="flex min-w-0 flex-col [overflow-wrap:anywhere]">
                <span className="font-medium">{provider.orgName}</span>
                <span className="text-sm text-muted-foreground">{provider.name}</span>
              </span>
              <Button type="submit" variant="outline" size="sm">
                Continue<span className="sr-only"> with {provider.name} of {provider.orgName}</span>
              </Button>
            </form>
          </li>
        ))}
      </ul>
    </AuthCard>
  ))
}

/** On to the identity provider: a page, since the CSP's form-action stops a cross-origin redirect after a form. */
export function ssoContinuePage(ctx: Context, target: string): Html {
  return page(ctx, { title: "Continue", refreshTo: target }, (
    <AuthCard title="Continue">
      <a className={cn(buttonVariants(), "w-full")} href={target}>
        Continue to your organization&apos;s sign-in
      </a>
    </AuthCard>
  ))
}

export function ssoFailedPage(ctx: Context, text: string): Html {
  return page(ctx, { title: "Single sign-on didn't work" }, (
    <AuthCard title="Single sign-on didn't work">
      <div className={cn("flex flex-col gap-4 text-sm text-muted-foreground", proseLinks)}>
        <p>{text}</p>
        <a className={cn(buttonVariants({ variant: "outline" }), "text-foreground", "w-full")} data-slot="button" href="/sso">
          Try again
        </a>
      </div>
    </AuthCard>
  ))
}

/** For an address whose organization requires its single sign-on. */
export function ssoRequiredPage(ctx: Context, email: string, returnTo: string | null): Html {
  const href = withReturnTo(`/sso?email=${encodeURIComponent(email)}`, returnTo)
  return page(ctx, { title: "Use single sign-on" }, (
    <AuthCard title="Use single sign-on">
      <div className={cn("flex flex-col gap-4 text-sm text-muted-foreground", proseLinks)}>
        <p>
          Your organization requires its own sign-in for <strong className="text-foreground">{email}</strong>, so passwords, Google and
          password resets aren&apos;t available for this address. Sign in through one of its identity providers instead.
        </p>
        <a className={cn(buttonVariants(), "w-full")} data-slot="button" href={href}>
          Sign in with SSO
        </a>
      </div>
    </AuthCard>
  ))
}
