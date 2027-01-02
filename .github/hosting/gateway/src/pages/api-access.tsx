// /apps/<app>/settings/api on the apex (DESIGN.md §5.3): the app's OAuth clients (client credentials, stored as service
// accounts), how a program gets a token and calls the API, and, for the organization's owners and admins, creating,
// changing, rotating and deleting clients. A personal app's page (§5.3.2) is the person's own API clients instead. A
// secret appears once, right after it is made; the list never shows one.
import type { ReactNode } from "react"
import { ArrowUpRight, ChevronDown, KeyRound, SlidersHorizontal } from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ErrorSummary, Notice, PostButton, SelectField, TextField } from "@/components/forms"
import { Container, PageHeader } from "@/components/layout"
import { cn } from "@/lib/utils"
import type { HostedApp } from "../config.ts"
import type { Context } from "../context.ts"
import { appSettingsPath, appUrl, originOf } from "../context.ts"
import type { CustomRoleRow } from "../db/grants.ts"
import type { ServiceAccountRow } from "../db/oauth.ts"
import type { MembershipRow } from "../db/orgs.ts"
import type { PersonalClientRow } from "../db/personal-clients.ts"
import { appShell } from "../navigation.ts"
import { grantChoices, grantLabel, grantValue } from "../orgs/access-forms.ts"
import type { Session } from "../auth/session.ts"
import type { Html } from "./html.ts"
import { AppSettingsFrame, appSettingsShell, type AppFrame } from "./app-settings.tsx"
import { confirmHref } from "./confirm.tsx"
import { page } from "./document.tsx"

const destructiveGhost = "text-destructive hover:bg-destructive/10 hover:text-destructive"
const disclosure = "inline-flex cursor-pointer items-center gap-1 rounded-sm text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
const codeBlock = "overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs select-all"

export interface NewSecret {
  kind: "created" | "rotated"
  name: string
  clientId: string
  secret: string
  /** After a rotation: until when the previous secret keeps working. */
  previousExpiresAt: number | null
  /** The rotation pushed out a previous secret that was still valid. */
  replacedPrevious: boolean
}

export interface ApiAccessData extends AppFrame {
  /** An OWNER or ADMIN of the organization: may create, change, rotate and delete clients. */
  manage: boolean
  clients: ServiceAccountRow[]
  /** This app's custom roles. */
  customRoles: CustomRoleRow[]
  secret: NewSecret | null
}

function day(ms: number | null): string {
  return ms === null ? "Never" : new Date(ms).toISOString().slice(0, 10)
}

function moment(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`
}

function hasPrevious(ctx: Context, client: ServiceAccountRow): boolean {
  return client.previous_secret_hash !== null && (client.previous_secret_expires_at ?? 0) > ctx.now
}

/** The token endpoint and the app's API, as a program reaches them. */
/**
 * The app's own page of settings for one OAuth client (`insulin.clientSettings`, DESIGN.md §5.3.1), on the app's host:
 * the client's service account id, the id its calls carry, and its name, for a client that hasn't called the app yet.
 */
function clientSettingsUrl(ctx: Context, app: HostedApp, client: ServiceAccountRow): string {
  return `${originOf(ctx, app.host)}${app.clientSettings!.path}/${encodeURIComponent(client.id)}?name=${encodeURIComponent(client.name)}`
}

function endpoints(ctx: Context, app: HostedApp) {
  return { tokenUrl: `${originOf(ctx, ctx.config.domain)}/oauth/token`, resource: originOf(ctx, app.host) }
}

/** The two requests a program makes: a token, then the API with it. */
function curlExample(ctx: Context, app: HostedApp, clientId = "<client_id>"): string {
  const { tokenUrl, resource } = endpoints(ctx, app)
  return `# 1. Get an access token (it lasts an hour)
curl -s -u '${clientId}:<client_secret>' \\
  -d grant_type=client_credentials \\
  -d resource=${resource} \\
  ${tokenUrl}

# 2. Call ${app.title}'s API with it
curl -s -H 'Authorization: Bearer <access_token>' \\
  ${resource}/api/catalog`
}

/** The secret, once: how to use it, and that it won't be shown again. */
function SecretCard({ ctx, app, secret }: { ctx: Context; app: HostedApp; secret: NewSecret }) {
  return (
    <Alert role="status">
      <KeyRound />
      <AlertTitle>{secret.kind === "created" ? `${secret.name} is ready` : `${secret.name} has a new secret`}: copy the secret now</AlertTitle>
      <AlertDescription className="flex min-w-0 flex-col gap-3 text-card-foreground">
        <p>It isn&apos;t shown again.</p>
        {secret.kind === "rotated" && secret.previousExpiresAt !== null ? (
          <p>
            The previous secret keeps working until {moment(secret.previousExpiresAt)}, so a running program can switch over, and tokens already issued
            keep working until they expire, within the hour. To end the previous secret sooner, use Revoke previous secret now.
            {secret.replacedPrevious ? " The secret before it stopped working now, with its tokens: at most two secrets work at a time." : ""}
          </p>
        ) : null}
        <dl className="grid gap-2">
          <div>
            <dt className="text-muted-foreground">Client id</dt>
            <dd><code className="font-mono break-all select-all">{secret.clientId}</code></dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Client secret</dt>
            <dd><code className="font-mono break-all select-all">{secret.secret}</code></dd>
          </div>
        </dl>
        <pre className={codeBlock}><code>{curlExample(ctx, app, secret.clientId)}</code></pre>
      </AlertDescription>
    </Alert>
  )
}

/** How a program gets a token and calls the API. */
function UsageCard({ ctx, app }: { ctx: Context; app: HostedApp }) {
  const { tokenUrl, resource } = endpoints(ctx, app)
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Calling {app.title}&apos;s API</h2>
        </CardTitle>
        <CardDescription>
          A program gets an access token with its client id and secret (OAuth client credentials), then sends it with each request to{" "}
          {app.title}&apos;s API. Tokens last an hour and reach only the app&apos;s API, never people, roles or integrations.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        {/* Two columns only from xl: beside both navigation levels the content is 256px wide at 768px. */}
        <dl className="grid grid-cols-1 gap-3 xl:grid-cols-[10rem_1fr]">
          <dt className="text-muted-foreground">Token URL</dt>
          <dd><code className="font-mono break-all select-all">{tokenUrl}</code></dd>
          <dt className="text-muted-foreground">Grant type</dt>
          <dd><code className="font-mono break-words">grant_type=client_credentials</code>, with the client id and secret as HTTP Basic authentication</dd>
          <dt className="text-muted-foreground">Resource</dt>
          <dd><code className="font-mono break-all select-all">resource={resource}</code></dd>
        </dl>
        <pre className={codeBlock}><code>{curlExample(ctx, app)}</code></pre>
        <p className="text-muted-foreground">
          <code className="font-mono">/api/catalog</code> lists the endpoints the client&apos;s role may use, where {app.title} publishes one.
        </p>
      </CardContent>
    </Card>
  )
}

function SecretStatus({ ctx, app, data, client }: { ctx: Context; app: HostedApp; data: ApiAccessData; client: ServiceAccountRow }) {
  if (client.revoked_at !== null) {
    return (
      <div className="flex flex-col items-start gap-1">
        <Badge variant="destructive">Revoked</Badge>
        <span className="text-xs text-muted-foreground">{day(client.revoked_at)}: it gets no token</span>
      </div>
    )
  }
  const previous = hasPrevious(ctx, client)
  return (
    <div className="flex flex-col gap-2">
      <div>{client.secret_rotated_at === null ? "Not rotated" : `Rotated ${day(client.secret_rotated_at)}`}</div>
      {previous ? (
        <div className="flex flex-col items-start gap-2">
          <p className="text-xs text-muted-foreground">The previous secret works until {moment(client.previous_secret_expires_at!)}.</p>
          {data.manage ? (
            <PostButton action={appSettingsPath(app, "api", `/clients/${client.id}/revoke-previous`)} fields={{ org_id: data.orgId }} variant="outline" size="sm">
              Revoke previous secret now<span className="sr-only"> for {client.name}</span>
            </PostButton>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

function ClientsCard({ ctx, app, data }: { ctx: Context; app: HostedApp; data: ApiAccessData }) {
  const roles = grantChoices(app, data.customRoles, false)
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>OAuth clients</h2>
        </CardTitle>
        <CardDescription>
          Programs that call {app.title}&apos;s API in {data.orgName}, each with a role here like a person&apos;s. Rotate secret makes a new secret and keeps
          the previous one working for 24 hours, so a running program can switch over; Delete ends a client and its tokens at once. A client revoked
          on the organization&apos;s OAuth clients page gets no token again and can only be deleted.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {data.clients.length ? (
          <Table>
            <TableCaption className="sr-only">OAuth clients of {app.title}</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Name</TableHead>
                <TableHead scope="col">Role</TableHead>
                <TableHead scope="col" className="max-md:hidden">Last used</TableHead>
                <TableHead scope="col">Secret</TableHead>
                {data.manage ? <TableHead scope="col"><span className="sr-only">Actions</span></TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.clients.map((client) => (
                <TableRow key={client.id}>
                  <TableCell className="align-top whitespace-normal">
                    <div className="font-medium">{client.name}</div>
                    <code className="font-mono text-xs break-all text-muted-foreground select-all">{client.client_id}</code>
                    <div className="text-xs text-muted-foreground">Created {day(client.created_at)}</div>
                    {data.manage && client.revoked_at === null ? (
                      <details className="group mt-2">
                        <summary className={disclosure}>
                          Edit<span className="sr-only"> {client.name}</span>
                          <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
                        </summary>
                        <form method="post" action={appSettingsPath(app, "api", `/clients/${client.id}`)} className="mt-3 flex flex-col gap-4">
                          <input type="hidden" name="org_id" defaultValue={data.orgId} />
                          <TextField id={`client-${client.id}-name`} label="Name" name="name" value={client.name} maxLength={80} autoComplete="off" />
                          <SelectField id={`client-${client.id}-role`} label="Role" name="role" choices={roles} selected={grantValue(client)} />
                          <div>
                            <Button type="submit" variant="outline" size="sm">Save</Button>
                          </div>
                        </form>
                      </details>
                    ) : null}
                    {data.manage && client.revoked_at === null && app.clientSettings ? (
                      // The app's own page for this client: a button, and the app's line on what is set there.
                      <div className="mt-3 flex max-w-xs flex-col items-start gap-1.5">
                        <a href={clientSettingsUrl(ctx, app, client)} className={buttonVariants({ variant: "outline", size: "sm" })}>
                          <SlidersHorizontal aria-hidden="true" />
                          {app.title} settings<span className="sr-only"> for {client.name}</span>
                          <ArrowUpRight aria-hidden="true" />
                        </a>
                        <p className="text-xs text-muted-foreground">
                          {app.clientSettings.description ?? `Settings ${app.title} keeps for this client, on ${app.title}'s own page.`}
                        </p>
                      </div>
                    ) : null}
                  </TableCell>
                  <TableCell className="align-top"><Badge variant="outline">{grantLabel(client)}</Badge></TableCell>
                  <TableCell className="align-top text-muted-foreground max-md:hidden">{day(client.last_used_at)}</TableCell>
                  <TableCell className="align-top whitespace-normal">
                    <SecretStatus ctx={ctx} app={app} data={data} client={client} />
                  </TableCell>
                  {data.manage ? (
                    <TableCell className="align-top">
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {client.revoked_at === null ? (
                          <PostButton action={appSettingsPath(app, "api", `/clients/${client.id}/rotate`)} fields={{ org_id: data.orgId }} variant="outline" size="sm">
                            Rotate secret<span className="sr-only"> for {client.name}</span>
                          </PostButton>
                        ) : null}
                        <PostButton action={appSettingsPath(app, "api", `/clients/${client.id}/delete`)} fields={{ org_id: data.orgId }} variant="ghost" size="sm" className={destructiveGhost}>
                          Delete<span className="sr-only"> {client.name}</span>
                        </PostButton>
                      </div>
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <p className="text-sm text-muted-foreground">No OAuth clients yet.</p>
        )}
      </CardContent>
      {data.manage ? (
        <CardFooter className="flex-col items-stretch gap-4 border-t">
          <h3 className="text-sm font-semibold">New OAuth client</h3>
          {/* Three columns only from xl, for the same reason as the token details. */}
          <form method="post" action={appSettingsPath(app, "api", "/clients")} className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_13rem_auto] xl:items-end">
            <input type="hidden" name="org_id" defaultValue={data.orgId} />
            <TextField id="new-client-name" label="Name" name="name" maxLength={80} autoComplete="off" />
            <SelectField id="new-client-role" label="Role" name="role" choices={roles} selected="VIEWER" />
            <Button type="submit">Create</Button>
          </form>
        </CardFooter>
      ) : null}
    </Card>
  )
}

export function apiAccessPage(ctx: Context, session: Session, app: HostedApp, data: ApiAccessData, orgs: readonly MembershipRow[]): Html {
  return page(ctx, { title: `API access · ${app.title}`, shell: appSettingsShell(ctx, session, app, data, orgs, "api") }, (
    <AppSettingsFrame ctx={ctx} app={app} data={data}>
      {data.secret ? <SecretCard ctx={ctx} app={app} secret={data.secret} /> : null}
      {data.manage ? null : (
        <Notice>Only the owners and admins of {data.orgName} create, change, rotate and delete OAuth clients. You can see which exist.</Notice>
      )}
      <ClientsCard ctx={ctx} app={app} data={data} />
      <UsageCard ctx={ctx} app={app} />
    </AppSettingsFrame>
  ))
}

// --- A personal app's API access page (DESIGN.md §2.6, §5.3.2) ---------------------------------------------------------
// The person's own API clients for the app, whatever their organizations: no switcher, no organization, the same page
// for everyone. Making a client or a secret, and raising one to Editor, need a fresh sign-in; ending and narrowing don't.

/** A secret just made for one of the person's clients, shown once in the response to the POST that made it. */
export interface NewPersonalSecret {
  kind: "created" | "rotated" | "new-secret"
  name: string
  clientId: string
  secret: string
  /** After a rotation: until when the previous secret keeps working. */
  previousExpiresAt: number | null
  /** The rotation pushed out a previous secret that was still valid. */
  replacedPrevious: boolean
}

export interface PersonalApiAccessData {
  clients: PersonalClientRow[]
  /** At most this many clients per person and app. */
  limit: number
  /** The session is fresh with at least five minutes left: Create, Rotate secret and New secret are offered. */
  fresh: boolean
  secret: NewPersonalSecret | null
  notice?: string | null
  error?: string | null
}

const ACCESS_LABELS = { VIEWER: "Viewer", EDITOR: "Editor" } as const

/** The two requests a program makes, with placeholders: a token with the client's id and secret, then the API. */
function personalCurlExample(ctx: Context, app: HostedApp, clientId = "ia_psa_EXAMPLEclientid", secret = "ia_psk_EXAMPLEsecret"): string {
  const { tokenUrl, resource } = endpoints(ctx, app)
  return `# 1. Get an access token (it lasts an hour)
curl -s -u '${clientId}:${secret}' \\
  -d grant_type=client_credentials \\
  -d resource=${resource} \\
  ${tokenUrl}

# 2. Call ${app.title}'s API with it, as you
curl -s -H 'Authorization: Bearer <access_token>' \\
  ${resource}/api/catalog`
}

function PersonalSecretCard({ ctx, app, secret }: { ctx: Context; app: HostedApp; secret: NewPersonalSecret }) {
  const title = secret.kind === "created" ? `${secret.name} is ready` : `${secret.name} has a new secret`
  return (
    <Alert role="status">
      <KeyRound />
      <AlertTitle className="[overflow-wrap:anywhere]">{title}: copy the secret now</AlertTitle>
      <AlertDescription className="flex min-w-0 flex-col gap-3 text-card-foreground">
        <p>It isn&apos;t shown again. Keep it in a secret store: anyone who has it can use {app.title} as you, with this client&apos;s access.</p>
        {secret.kind === "rotated" && secret.previousExpiresAt !== null ? (
          <p>
            The previous secret keeps working until {moment(secret.previousExpiresAt)}, so a running program can switch over. The tokens it issued stop
            when it does. To end it sooner, use Revoke previous secret now.
            {secret.replacedPrevious ? " The secret before it stopped working now, with its tokens: at most two secrets work at a time." : ""}
          </p>
        ) : null}
        <dl className="grid gap-2">
          <div>
            <dt className="text-muted-foreground">Client id</dt>
            <dd><code className="font-mono break-all select-all">{secret.clientId}</code></dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Client secret</dt>
            <dd><code className="font-mono break-all select-all">{secret.secret}</code></dd>
          </div>
        </dl>
        <pre className={codeBlock}><code>{personalCurlExample(ctx, app, secret.clientId, "<client_secret>")}</code></pre>
      </AlertDescription>
    </Alert>
  )
}

/** Where a fresh sign-in is missing: the way to Confirm it's you, coming back to this page. Its label wraps, to fit 320px. */
function ConfirmLink({ app, children }: { app: HostedApp; children: ReactNode }) {
  return (
    <a
      className={cn(buttonVariants({ variant: "outline", size: "sm" }), "h-auto min-h-8 max-w-full py-1 whitespace-normal")}
      href={confirmHref(appSettingsPath(app, "api"))}
    >
      {children}
    </a>
  )
}

function PersonalClientStatus({ ctx, app, client }: { ctx: Context; app: HostedApp; client: PersonalClientRow }) {
  if (client.needs_secret) {
    return (
      <div className="flex flex-col items-start gap-1">
        <Badge variant="destructive">Needs a new secret</Badge>
        <span className="text-xs text-muted-foreground">
          Your password or two-step sign-in or your account changed, so this client&apos;s secrets stopped working. Make a new secret and give it to your
          program; its client id stays the same.
        </span>
      </div>
    )
  }
  const previous = client.previous_secret_expires_at !== null && client.previous_secret_expires_at > ctx.now
  return (
    <div className="flex flex-col items-start gap-2">
      <Badge variant="outline">Active</Badge>
      <div>{client.rotated_at === null ? "Not rotated" : `Rotated ${day(client.rotated_at)}`}</div>
      {previous ? (
        <>
          <p className="text-xs text-muted-foreground">The previous secret works until {moment(client.previous_secret_expires_at!)}.</p>
          <PostButton action={appSettingsPath(app, "api", `/clients/${client.id}/revoke-previous`)} variant="outline" size="sm">
            Revoke previous secret now<span className="sr-only"> for {client.name}</span>
          </PostButton>
        </>
      ) : null}
    </div>
  )
}

function PersonalClientsCard({ ctx, app, data }: { ctx: Context; app: HostedApp; data: PersonalApiAccessData }) {
  const choices = [{ value: "VIEWER", label: "Viewer" }, { value: "EDITOR", label: "Editor" }]
  const full = data.clients.length >= data.limit
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Your API clients</h2>
        </CardTitle>
        <CardDescription>
          {data.clients.length ? `Your programs that call ${app.title}'s API as you. Nobody else sees this list.` : `You haven't created an API client for ${app.title} yet.`}
        </CardDescription>
      </CardHeader>
      {data.clients.length ? (
        <CardContent>
          <Table>
            <TableCaption className="sr-only">Your API clients for {app.title}</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Name</TableHead>
                <TableHead scope="col">Access</TableHead>
                <TableHead scope="col" className="max-md:hidden">Last used</TableHead>
                <TableHead scope="col">Secret</TableHead>
                <TableHead scope="col"><span className="sr-only">Actions</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.clients.map((client) => (
                <TableRow key={client.id}>
                  <TableCell className="align-top whitespace-normal">
                    <div className="font-medium [overflow-wrap:anywhere]">{client.name}</div>
                    <code className="font-mono text-xs break-all text-muted-foreground select-all">{client.client_id}</code>
                    <div className="text-xs text-muted-foreground">Created {day(client.created_at)}</div>
                    <details className="group mt-2">
                      <summary className={disclosure}>
                        Edit<span className="sr-only"> {client.name}</span>
                        <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
                      </summary>
                      <form method="post" action={appSettingsPath(app, "api", `/clients/${client.id}`)} className="mt-3 flex flex-col gap-4">
                        <TextField id={`client-${client.id}-name`} label="Name" name="name" value={client.name} maxLength={80} autoComplete="off" />
                        <SelectField id={`client-${client.id}-access`} label="Access" name="access" choices={choices} selected={client.access} />
                        {client.access === "VIEWER" && !data.fresh ? (
                          <p className="text-xs text-muted-foreground">Giving it Editor access asks you to confirm it&apos;s you first.</p>
                        ) : null}
                        <div>
                          <Button type="submit" variant="outline" size="sm">Save</Button>
                        </div>
                      </form>
                    </details>
                  </TableCell>
                  <TableCell className="align-top"><Badge variant="outline">{ACCESS_LABELS[client.access]}</Badge></TableCell>
                  <TableCell className="align-top text-muted-foreground max-md:hidden">{day(client.last_used_at)}</TableCell>
                  <TableCell className="align-top whitespace-normal">
                    <PersonalClientStatus ctx={ctx} app={app} client={client} />
                  </TableCell>
                  <TableCell className="align-top">
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {data.fresh ? (
                        client.needs_secret ? (
                          <PostButton action={appSettingsPath(app, "api", `/clients/${client.id}/new-secret`)} variant="outline" size="sm">
                            New secret<span className="sr-only"> for {client.name}</span>
                          </PostButton>
                        ) : (
                          <PostButton action={appSettingsPath(app, "api", `/clients/${client.id}/rotate`)} variant="outline" size="sm">
                            Rotate secret<span className="sr-only"> for {client.name}</span>
                          </PostButton>
                        )
                      ) : null}
                      <PostButton action={appSettingsPath(app, "api", `/clients/${client.id}/delete`)} variant="ghost" size="sm" className={destructiveGhost}>
                        Delete<span className="sr-only"> {client.name}</span>
                      </PostButton>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      ) : null}
      <CardFooter className="flex-col items-stretch gap-4 border-t">
        <h3 className="text-sm font-semibold">New API client</h3>
        <p className="text-sm text-muted-foreground">At most {data.limit} API clients for {app.title}; you have {data.clients.length}.</p>
        {full ? null : data.fresh ? (
          <form method="post" action={appSettingsPath(app, "api", "/clients")} className="flex flex-col gap-4">
            <TextField id="new-client-name" label="Name" name="name" maxLength={80} autoComplete="off" />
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
            <div>
              <Button type="submit">Create</Button>
            </div>
          </form>
        ) : null}
        {data.fresh ? null : (
          <div>
            <ConfirmLink app={app}>Confirm it&apos;s you to create or replace a secret</ConfirmLink>
          </div>
        )}
      </CardFooter>
    </Card>
  )
}

/** How a program uses a client: the token URL, the grant, the resource, and an example with placeholders. */
function PersonalUsageCard({ ctx, app }: { ctx: Context; app: HostedApp }) {
  const { tokenUrl, resource } = endpoints(ctx, app)
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>How a program uses it</h2>
        </CardTitle>
        <CardDescription>
          The program gets an access token with the client&apos;s id and secret (OAuth client credentials), then sends it with each request to {app.title}
          &apos;s API. Tokens last an hour and reach only {app.title}&apos;s API.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        <dl className="grid grid-cols-1 gap-3 xl:grid-cols-[10rem_1fr]">
          <dt className="text-muted-foreground">Token URL</dt>
          <dd><code className="font-mono break-all select-all">{tokenUrl}</code></dd>
          <dt className="text-muted-foreground">Grant type</dt>
          <dd><code className="font-mono break-words">grant_type=client_credentials</code>, with the client id and secret as HTTP Basic authentication</dd>
          <dt className="text-muted-foreground">Resource</dt>
          <dd><code className="font-mono break-all select-all">resource={resource}</code></dd>
        </dl>
        <pre className={codeBlock}><code>{personalCurlExample(ctx, app)}</code></pre>
        <p className="text-muted-foreground">
          Start with <code className="font-mono">GET /api/catalog</code> with the token: it lists what this client may use. More in{" "}
          <a className="underline underline-offset-4 hover:text-foreground" href="/docs/platform/api-and-service-accounts">API access</a>.
        </p>
      </CardContent>
    </Card>
  )
}

/**
 * A personal app's API access page (DESIGN.md §2.6, §5.3.2), once the app opts in: what an API client can do, in the
 * gateway's words for every personal app, the person's own clients with Edit, Rotate secret, New secret, Revoke previous
 * secret now and Delete, a new one, and how a program uses it. No organization: no switcher, the same for everyone.
 */
export function personalApiAccessPage(ctx: Context, session: Session, app: HostedApp, data: PersonalApiAccessData, orgs: readonly MembershipRow[]): Html {
  const shell = appShell(ctx, session, { orgs, org: null, apps: [] }, app, "ADMIN", "api")
  return page(ctx, { title: `API access · ${app.title}`, shell }, (
    <Container className="flex flex-col gap-6 py-10 sm:py-12">
      <PageHeader title={`${app.title} settings`} description={<p>{app.title} is a personal app: these settings are yours alone.</p>} />
      {data.notice ? <Notice kind="ok">{data.notice}</Notice> : null}
      <ErrorSummary errors={[data.error]} />
      {data.secret ? <PersonalSecretCard ctx={ctx} app={app} secret={data.secret} /> : null}
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>API access</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          <p>
            An API client lets a program of yours call {app.title}&apos;s API as you, with the access you choose: Viewer reads; Editor also changes. It
            reaches everything you can open in {app.title} yourself, never with more than that access, and it can never share. Anyone who has its secret
            can do the same, until you delete the client or change your password: keep the secret in a secret store.
          </p>
          <p className="text-muted-foreground">
            Making a client or a new secret asks you to confirm it&apos;s you unless you signed in in the last ten minutes, so someone who takes over your
            browser session after that can&apos;t; within those ten minutes they could, and you&apos;d see the client here, and get an e-mail.{" "}
            <a className="underline underline-offset-4 hover:text-foreground" href={appUrl(ctx, app, "/docs")}>{app.title}&apos;s Docs</a> say what its
            API can do.
          </p>
        </CardContent>
      </Card>
      <PersonalClientsCard ctx={ctx} app={app} data={data} />
      <PersonalUsageCard ctx={ctx} app={app} />
    </Container>
  ))
}
