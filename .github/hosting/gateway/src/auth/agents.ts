// Account → AI agents (DESIGN.md §5.2): the MCP clients a person allowed, for which app and organization, their own
// agents in personal apps (§2.6), and disconnecting one (its grant ends, and every token of it stops at once); links to
// each app's Connect AI page.
import { appAccess } from '../access.ts'
import type { HostedApp } from '../config.ts'
import type { Context } from '../context.ts'
import { deleteUserGrant, listUserGrants } from '../db/oauth.ts'
import { deleteOwnPersonalGrant, listPersonalGrants } from '../db/personal.ts'
import { listMemberships } from '../db/orgs.ts'
import { htmlResponse, redirect } from '../http/response.ts'
import { log } from '../log.ts'
import { loadShell } from '../navigation.ts'
import { agentsPage } from '../pages/agents.tsx'
import { notFoundPage } from '../pages/status.tsx'
import { requireSession } from './guard.ts'
import { activeOrg } from './session.ts'

const NOTICES: Record<string, string> = {
  disconnected: 'The agent is disconnected. It can no longer use the app as you.',
}

export async function agentsView(ctx: Context): Promise<Response> {
  const session = await requireSession(ctx)
  if (session instanceof Response) return session
  const [grants, memberships, active, personal] = await Promise.all([
    listUserGrants(ctx.config.db, session.user.id, ctx.now),
    listMemberships(ctx.config.db, session.user.id),
    activeOrg(ctx, session),
    listPersonalGrants(ctx.config.db, { userId: session.user.id, app: null, now: ctx.now }),
  ])
  // The deployed apps the person can use in the active organization: each has a Connect AI page with its setup.
  const apps: HostedApp[] = []
  if (active) {
    for (const app of ctx.config.apps) {
      if (app.service && (await appAccess(ctx.config.db, app, active.id, session.user.id, active.role))) apps.push(app)
    }
  }
  const shell = await loadShell(ctx, session, { orgs: memberships, org: active, apps })
  // Personal apps that let agents in have a Connect AI page of the person's own, whatever their organizations.
  const connect = [...apps, ...ctx.config.apps.filter((app) => app.service && app.personal && app.agentAccess)]
  return htmlResponse(agentsPage(ctx, session, grants, NOTICES[ctx.url.searchParams.get('notice') ?? ''] ?? null, { apps: connect, orgName: active?.name ?? null }, shell, personal))
}

export async function disconnectAgent(ctx: Context, [grantId]: string[]): Promise<Response> {
  const session = await requireSession(ctx)
  if (session instanceof Response) return session
  if (!(await deleteUserGrant(ctx.config.db, grantId!, session.user.id))) return notFoundPage(ctx)
  log('oauth_grant_disconnected', { grant: grantId, user: session.user.id })
  return redirect('/account/agents?notice=disconnected', 303)
}

/** Disconnect one of the person's own agents in a personal app: theirs only, whether or not the app lets agents in now. */
export async function disconnectPersonalAgent(ctx: Context, [grantId]: string[]): Promise<Response> {
  const session = await requireSession(ctx)
  if (session instanceof Response) return session
  if (!(await deleteOwnPersonalGrant(ctx.config.db, { id: grantId!, userId: session.user.id, app: null }))) return notFoundPage(ctx)
  log('personal_grant_disconnected', { grant: grantId, user: session.user.id })
  return redirect('/account/agents?notice=disconnected', 303)
}
