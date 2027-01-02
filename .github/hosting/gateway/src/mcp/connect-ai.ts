// An app's Connect AI page, on the apex at /apps/<app>/settings/connect-ai (DESIGN.md §5.2; <app>.<domain>/settings/
// connect-ai redirects there): the app's MCP server and how to add it to each AI client, the person's own agents for
// this app in the organization, and, for the organization's owners and admins, everyone's, re-checked in SQL. Everyone
// who can use the app opens it. Disconnecting ends the agent's grant, and so every token of it, at once. A personal app
// that opts in (DESIGN.md §2.6) has a page of the person's own: their own agents, Disconnect and Disconnect all.
import type { Context } from '../context.ts'
import { appSettingsPath } from '../context.ts'
import { deleteAppGrant, listAppGrantsAsAdmin, listOwnAppGrants } from '../db/oauth.ts'
import { listMemberships } from '../db/orgs.ts'
import { field } from '../http/request.ts'
import { htmlResponse, redirect } from '../http/response.ts'
import { log } from '../log.ts'
import { appMember } from '../orgs/app-users.ts'
import { connectAiPage, personalConnectAiPage } from '../pages/connect-ai.tsx'
import { deleteAllPersonalGrants, deleteOwnPersonalGrant, listPersonalGrants } from '../db/personal.ts'
import { requireSession } from '../auth/guard.ts'
import type { HostedApp } from '../config.ts'
import { notFoundPage } from '../pages/status.tsx'
import { canManageAppClients } from '../roles.ts'

const NOTICES: Record<string, string> = {
  disconnected: 'The agent is disconnected. It can no longer use the app.',
  'disconnected-all': 'Your agents are disconnected. None of them can use the app any more.',
}

/** A personal app's page: the signed-in person's own agents, whatever their organizations. */
async function personalConnectAi(ctx: Context, app: HostedApp): Promise<Response> {
  const session = await requireSession(ctx)
  if (session instanceof Response) return session
  const [grants, memberships] = await Promise.all([
    listPersonalGrants(ctx.config.db, { userId: session.user.id, app: app.name, now: ctx.now }),
    listMemberships(ctx.config.db, session.user.id),
  ])
  return htmlResponse(personalConnectAiPage(ctx, session, app, { grants, notice: NOTICES[ctx.url.searchParams.get('notice') ?? ''] ?? null }, memberships))
}

export async function connectAi(ctx: Context): Promise<Response> {
  const app = ctx.app!
  if (app.personal) return personalConnectAi(ctx, app)
  const found = await appMember(ctx, app, null)
  if (found instanceof Response) return found
  const db = ctx.config.db
  const { session, membership } = found
  const orgId = membership.org_id
  const everyone = canManageAppClients(membership.role)
  const [own, all, memberships] = await Promise.all([
    listOwnAppGrants(db, { userId: session.user.id, orgId, app: app.name, now: ctx.now }),
    everyone ? listAppGrantsAsAdmin(db, { orgId, app: app.name, actorId: session.user.id, now: ctx.now }) : Promise.resolve(null),
    listMemberships(db, session.user.id),
  ])
  return htmlResponse(connectAiPage(ctx, session, app, {
    orgId,
    orgName: membership.org_name,
    orgRole: membership.role,
    access: found.access,
    own,
    everyone: all,
    notice: NOTICES[ctx.url.searchParams.get('notice') ?? ''] ?? null,
  }, memberships))
}

/**
 * Disconnect from Connect AI: the person's own agent, or, for an OWNER or ADMIN of the organization, anyone's for this
 * app there (the statement checks both). The organization comes from the form.
 */
export async function disconnectAppAgent(ctx: Context, [grantId]: string[]): Promise<Response> {
  const app = ctx.app!
  if (app.personal) {
    // The person's own agent in this app, and nobody else's (the statement checks both). No fresh sign-in: ending access never needs one.
    const session = await requireSession(ctx)
    if (session instanceof Response) return session
    if (!(await deleteOwnPersonalGrant(ctx.config.db, { id: grantId!, userId: session.user.id, app: app.name }))) return notFoundPage(ctx)
    log('personal_grant_disconnected', { grant: grantId, app: app.name, user: session.user.id })
    return redirect(`${appSettingsPath(app, 'connect-ai')}?notice=disconnected`, 303)
  }
  const found = await appMember(ctx, app, field(ctx.form, 'org_id') || null)
  if (found instanceof Response) return found
  const orgId = found.membership.org_id
  if (!(await deleteAppGrant(ctx.config.db, { id: grantId!, orgId, app: app.name, actorId: found.session.user.id }))) return notFoundPage(ctx)
  log('oauth_grant_disconnected', { grant: grantId, app: app.name, org: orgId, by: found.session.user.id })
  return redirect(`${appSettingsPath(app, 'connect-ai')}?notice=disconnected`, 303)
}

/** Disconnect all, on a personal app's page: every agent the person connected to it. An organization's app has no such form. */
export async function disconnectAllAppAgents(ctx: Context): Promise<Response> {
  const app = ctx.app!
  if (!app.personal) return notFoundPage(ctx)
  const session = await requireSession(ctx)
  if (session instanceof Response) return session
  await deleteAllPersonalGrants(ctx.config.db, session.user.id, app.name)
  log('personal_grants_disconnected', { app: app.name, user: session.user.id })
  return redirect(`${appSettingsPath(app, 'connect-ai')}?notice=disconnected-all`, 303)
}
