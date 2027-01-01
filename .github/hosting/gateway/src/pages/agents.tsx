// Account → AI agents: the MCP clients the person connected, each to one app in one organization, their own agents in
// personal apps (DESIGN.md §2.6), and each app's Connect AI page, where the setup for every client is.
import { buttonVariants } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Notice, PostButton } from "@/components/forms"
import { Container, PageHeader } from "@/components/layout"
import type { HostedApp } from "../config.ts"
import type { Context } from "../context.ts"
import { appSettingsPath, appUrl } from "../context.ts"
import type { UserGrantRow } from "../db/oauth.ts"
import type { PersonalGrantRow } from "../db/personal.ts"
import { Badge } from "@/components/ui/badge"
import { accountShell, type ShellData } from "../navigation.ts"
import type { Session } from "../auth/session.ts"
import type { Html } from "./html.ts"
import { page } from "./document.tsx"

function day(ms: number | null): string {
  return ms === null ? "Not yet" : new Date(ms).toISOString().slice(0, 10)
}

const ACCESS_LABELS = { VIEWER: "Viewer", EDITOR: "Editor" } as const

/**
 * The person's own agents in personal apps, whether or not each app lets agents in now (Disconnect works either way);
 * one whose app turned them off says so. Not shown when there are none.
 */
function PersonalAgents({ ctx, grants }: { ctx: Context; grants: PersonalGrantRow[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Personal apps</h2>
        </CardTitle>
        <CardDescription>Agents you connected to your personal apps, each acting as you with the access you chose. Disconnect one to stop it at once.</CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableCaption className="sr-only">Your agents in personal apps</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Agent</TableHead>
              <TableHead scope="col">App</TableHead>
              <TableHead scope="col" className="max-sm:hidden">Last used</TableHead>
              <TableHead scope="col"><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {grants.map((grant) => {
              const app = ctx.config.apps.find((candidate) => candidate.name === grant.app)
              return (
                <TableRow key={grant.id}>
                  <TableCell className="whitespace-normal">
                    <div className="font-medium [overflow-wrap:anywhere]">{grant.client_name}</div>
                    <div className="text-xs text-muted-foreground">Connected {day(grant.created_at)}, until {day(grant.expires_at)}</div>
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    <div className="flex flex-wrap items-center gap-2">
                      {app?.title ?? grant.app}
                      <Badge variant="outline">{ACCESS_LABELS[grant.access]}</Badge>
                    </div>
                    {app?.agentAccess ? null : <div className="text-xs text-muted-foreground">Off: {app?.title ?? grant.app} has AI agents turned off</div>}
                  </TableCell>
                  <TableCell className="text-muted-foreground max-sm:hidden">{day(grant.last_used_at)}</TableCell>
                  <TableCell className="text-right">
                    <PostButton action={`/account/agents/personal/${grant.id}/disconnect`} variant="outline" size="sm">
                      Disconnect<span className="sr-only"> {grant.client_name}</span>
                    </PostButton>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}

export function agentsPage(ctx: Context, session: Session, grants: UserGrantRow[], notice: string | null, connect: { apps: HostedApp[]; orgName: string | null }, shell: ShellData, personal: PersonalGrantRow[] = []): Html {
  return page(ctx, { title: "AI agents", shell: accountShell(ctx, session, shell, "agents") }, (
    <Container width="prose" className="flex flex-col gap-6 py-10 sm:py-12">
      <PageHeader
        title="AI agents"
        description="Claude, Codex, Gemini, opencode and other MCP clients you connected. Each one uses one app in one organization as you, with your role there, for 30 days."
      />
      {notice ? <Notice kind="ok">{notice}</Notice> : null}
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Connected agents</h2>
          </CardTitle>
          <CardDescription>{grants.length ? "Disconnect one to stop it at once." : "You haven't connected an agent yet."}</CardDescription>
        </CardHeader>
        {grants.length ? (
          <CardContent>
            <Table>
              <TableCaption className="sr-only">Your connected AI agents</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Agent</TableHead>
                  <TableHead scope="col">App</TableHead>
                  <TableHead scope="col" className="max-sm:hidden">Last used</TableHead>
                  <TableHead scope="col"><span className="sr-only">Actions</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {grants.map((grant) => {
                  const app = ctx.config.apps.find((candidate) => candidate.name === grant.app)
                  return (
                    <TableRow key={grant.id}>
                      <TableCell className="whitespace-normal">
                        <div className="font-medium">{grant.client_name}</div>
                        <div className="text-xs text-muted-foreground">Connected {day(grant.created_at)}, until {day(grant.expires_at)}</div>
                      </TableCell>
                      <TableCell className="whitespace-normal">
                        <div>{app?.title ?? grant.app}</div>
                        <div className="text-xs text-muted-foreground">{grant.org_name}</div>
                      </TableCell>
                      <TableCell className="text-muted-foreground max-sm:hidden">{day(grant.last_used_at)}</TableCell>
                      <TableCell className="text-right">
                        <PostButton action={`/account/agents/${grant.id}/disconnect`} variant="outline" size="sm">
                          Disconnect<span className="sr-only"> {grant.client_name}</span>
                        </PostButton>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </CardContent>
        ) : null}
      </Card>
      {personal.length ? <PersonalAgents ctx={ctx} grants={personal} /> : null}
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Connect an agent</h2>
          </CardTitle>
          <CardDescription>
            Each app has its own MCP server. Its Connect AI page has the setup for Claude Code, Codex, Gemini CLI, opencode, Claude.ai and ChatGPT;
            the agent then opens this site to sign you in and asks you to allow it.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          {connect.apps.length ? (
            <ul className="flex flex-col gap-3">
              {connect.apps.map((app) => (
                <li key={app.name} className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-medium">{app.title}</div>
                    <code className="font-mono text-xs break-all text-muted-foreground select-all">{appUrl(ctx, app, "/mcp")}</code>
                  </div>
                  <a className={buttonVariants({ variant: "outline", size: "sm" })} href={appSettingsPath(app, "connect-ai")}>
                    Connect AI<span className="sr-only"> to {app.title}</span>
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">
              {connect.orgName ? `You don't have access to an app in ${connect.orgName} yet.` : "Join or create an organization to use its apps."}
            </p>
          )}
        </CardContent>
      </Card>
    </Container>
  ))
}
