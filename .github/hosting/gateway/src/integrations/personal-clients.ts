// A personal app's API access page, on the apex at /apps/<app>/settings/api (DESIGN.md §2.6, §5.3.2), once the app opts
// in (agentAccess; router.ts forApp serves it only then): the signed-in person's own API clients for the app, whatever
// their organizations. Create, Rotate secret and New secret make a secret, shown once in the response to the POST that
// made it; those and raising a client to Editor need a fresh sign-in, checked inside the write's own statement, as every
// write checks the session (db/personal-clients.ts). Renaming, lowering, Revoke previous secret now and Delete don't.
// When a write changes nothing, the handler says why, in this order: the session, the person's own client (404
// otherwise, so another person's id is the same as an unknown one), the fresh sign-in, then the client's state.
import { FRESH_LEFT_MS } from '../auth/confirm.ts'
import { requireSession } from '../auth/guard.ts'
import { isFresh, type Session } from '../auth/session.ts'
import type { HostedApp } from '../config.ts'
import type { Context } from '../context.ts'
import { apexUrl, appSettingsPath, withReturnTo } from '../context.ts'
import { newId } from '../crypto.ts'
import { listMemberships } from '../db/orgs.ts'
import {
  PERSONAL_CLIENT_LIMIT, countPersonalClients, deletePersonalClient, editPersonalClient, findOwnPersonalClient, insertPersonalClient,
  listPersonalClients, newPersonalClientSecret, revokePreviousPersonalSecret, rotatePersonalClient, sessionStanding, type PersonalClientRow,
} from '../db/personal-clients.ts'
import { field } from '../http/request.ts'
import { htmlResponse, redirect } from '../http/response.ts'
import { log } from '../log.ts'
import { apiClientChangedMail, type ApiClientChange } from '../mail/templates.ts'
import { sendMail } from '../mail/transport.ts'
import { PREFIX, PREVIOUS_SECRET_TTL_MS, hashSecret, newIdentifier, newSecret } from '../oauth/tokens.ts'
import { personalApiAccessPage, type NewPersonalSecret } from '../pages/api-access.tsx'
import { confirmHref } from '../pages/confirm.tsx'
import { notFoundPage } from '../pages/status.tsx'
import { cleanText, length } from '../validate.ts'

const NOTICES: Record<string, string> = {
  'client-saved': 'The API client was saved.',
  'client-deleted': 'The API client was deleted. Its secrets and tokens no longer work.',
  'previous-revoked': 'The previous secret was revoked. It, and the tokens it issued, no longer work.',
  'no-previous': 'There was no previous secret to revoke.',
}

const NAME_MAX = 80
type Access = 'VIEWER' | 'EDITOR'

async function render(ctx: Context, app: HostedApp, session: Session, extra: { error?: string; status?: number; secret?: NewPersonalSecret } = {}): Promise<Response> {
  const [clients, memberships] = await Promise.all([
    listPersonalClients(ctx.config.db, session.user.id, app.name),
    listMemberships(ctx.config.db, session.user.id),
  ])
  return htmlResponse(personalApiAccessPage(ctx, session, app, {
    clients,
    limit: PERSONAL_CLIENT_LIMIT,
    fresh: isFresh(session, ctx.now, FRESH_LEFT_MS),
    secret: extra.secret ?? null,
    notice: extra.error || extra.secret ? null : NOTICES[ctx.url.searchParams.get('notice') ?? ''] ?? null,
    error: extra.error ?? null,
  }, memberships), { status: extra.status ?? 200 })
}

function back(app: HostedApp, notice: string): Response {
  return redirect(`${appSettingsPath(app, 'api')}?notice=${notice}`, 303)
}

export async function personalApiAccess(ctx: Context, app: HostedApp): Promise<Response> {
  const session = await requireSession(ctx)
  if (session instanceof Response) return session
  return render(ctx, app, session)
}

function checkName(input: string): { name: string } | { problem: string } {
  const name = cleanText(input)
  if (!name) return { problem: 'Enter a name for the API client.' }
  if (length(name) > NAME_MAX) return { problem: `Use at most ${NAME_MAX} characters for the name.` }
  return { name }
}

function checkAccess(input: string): Access | null {
  return input === 'VIEWER' || input === 'EDITOR' ? input : null
}

/** A new client secret, shown once, and its hash to store. */
async function freshSecret(): Promise<{ secret: string; hash: string }> {
  const secret = newSecret(PREFIX.personalClientSecret)
  return { secret, hash: await hashSecret(secret) }
}

/** What a write that changed nothing was, to say why (the order in this file's header). */
type Attempt =
  | { kind: 'create' }
  | { kind: 'rotate' | 'new-secret' | 'revoke-previous' | 'delete'; id: string }
  | { kind: 'edit'; id: string; access: Access }

async function explain(ctx: Context, app: HostedApp, session: Session, attempt: Attempt): Promise<Response> {
  const db = ctx.config.db
  const standing = await sessionStanding(db, session.idHash, ctx.now)
  if (!standing.live) return redirect(apexUrl(ctx, withReturnTo('/login', appSettingsPath(app, 'api'))), 303)
  let row: PersonalClientRow | null = null
  if (attempt.kind !== 'create') {
    row = await findOwnPersonalClient(db, { id: attempt.id, userId: session.user.id, app: app.name })
    if (!row) return notFoundPage(ctx)
  }
  const needsFresh = attempt.kind === 'create' || attempt.kind === 'rotate' || attempt.kind === 'new-secret'
    || (attempt.kind === 'edit' && attempt.access === 'EDITOR' && row?.access === 'VIEWER')
  if (needsFresh && !standing.fresh) return redirect(confirmHref(appSettingsPath(app, 'api')), 303)
  const conflict = (error: string) => render(ctx, app, session, { error, status: 409 })
  if (attempt.kind === 'create' && (await countPersonalClients(db, session.user.id, app.name)) >= PERSONAL_CLIENT_LIMIT) {
    return conflict(`You have ${PERSONAL_CLIENT_LIMIT} API clients for ${app.title}. Delete one, then try again.`)
  }
  if (attempt.kind === 'rotate' && row?.needs_secret) return conflict(`${row.name} needs a new secret: use New secret.`)
  if (attempt.kind === 'new-secret' && row && !row.needs_secret) return conflict(`${row.name} has a secret: use Rotate secret to replace it.`)
  if (attempt.kind === 'revoke-previous' && row?.previous_secret_expires_at === null) return back(app, 'no-previous')
  return conflict('Nothing was saved. Reload the page and try again.')
}

/**
 * The e-mail that a client got a secret or Editor access (DESIGN.md §5.3.2, best effort): the change stands whatever
 * happens to it, since the page lists the client; a failed or capped send is logged by kind only.
 */
async function notify(ctx: Context, session: Session, app: HostedApp, client: { name: string; access: Access }, change: ApiClientChange): Promise<void> {
  try {
    await sendMail(ctx, 'api_client_changed', session.user.email, apiClientChangedMail({
      name: session.user.name, clientName: client.name, appTitle: app.title, at: ctx.now, change, access: client.access,
      apiAccessUrl: apexUrl(ctx, appSettingsPath(app, 'api')),
    }))
  } catch {
    log('mail_failed', { kind: 'api_client_changed' })
  }
}

/** Create: a name and an access, with a fresh sign-in and fewer than five clients; the secret shown once. */
export async function createPersonalClient(ctx: Context, app: HostedApp): Promise<Response> {
  const session = await requireSession(ctx)
  if (session instanceof Response) return session
  const name = checkName(field(ctx.form, 'name'))
  if ('problem' in name) return render(ctx, app, session, { error: name.problem, status: 400 })
  const access = checkAccess(field(ctx.form, 'access'))
  if (!access) return render(ctx, app, session, { error: 'Choose Viewer or Editor for the API client.', status: 400 })
  const id = newId()
  const clientId = newIdentifier(PREFIX.personalClient)
  const { secret, hash } = await freshSecret()
  if (!(await insertPersonalClient(ctx.config.db, { id, sessionHash: session.idHash, app: app.name, name: name.name, access, clientId, secretHash: hash, now: ctx.now }))) {
    return explain(ctx, app, session, { kind: 'create' })
  }
  log('personal_client_created', { client: id, app: app.name, user: session.user.id })
  await notify(ctx, session, app, { name: name.name, access }, 'created')
  return render(ctx, app, session, { secret: { kind: 'created', name: name.name, clientId, secret, previousExpiresAt: null, replacedPrevious: false } })
}

/** Edit: rename, lower to Viewer, or raise to Editor, which needs a fresh sign-in and sends the notice. */
export async function updatePersonalClient(ctx: Context, app: HostedApp, id: string): Promise<Response> {
  const session = await requireSession(ctx)
  if (session instanceof Response) return session
  const name = checkName(field(ctx.form, 'name'))
  if ('problem' in name) return render(ctx, app, session, { error: name.problem, status: 400 })
  const access = checkAccess(field(ctx.form, 'access'))
  if (!access) return render(ctx, app, session, { error: 'Choose Viewer or Editor for the API client.', status: 400 })
  const outcome = await editPersonalClient(ctx.config.db, { id, sessionHash: session.idHash, app: app.name, name: name.name, access, now: ctx.now })
  if (!outcome) return explain(ctx, app, session, { kind: 'edit', id, access })
  log('personal_client_updated', { client: id, app: app.name, user: session.user.id, raised: outcome === 'raised' })
  if (outcome === 'raised') await notify(ctx, session, app, { name: name.name, access: 'EDITOR' }, 'raised')
  return back(app, 'client-saved')
}

/**
 * Rotate secret: a new secret, shown once; the current one becomes the previous secret and keeps working for 24 hours,
 * pushing out any previous secret still there (which stops now, with its tokens).
 */
export async function rotatePersonalClientSecret(ctx: Context, app: HostedApp, id: string): Promise<Response> {
  const session = await requireSession(ctx)
  if (session instanceof Response) return session
  const row = await findOwnPersonalClient(ctx.config.db, { id, userId: session.user.id, app: app.name })
  const { secret, hash } = await freshSecret()
  const previousExpiresAt = ctx.now + PREVIOUS_SECRET_TTL_MS
  if (!row || !(await rotatePersonalClient(ctx.config.db, { id, sessionHash: session.idHash, app: app.name, secretHash: hash, previousExpiresAt, now: ctx.now }))) {
    return explain(ctx, app, session, { kind: 'rotate', id })
  }
  const replacedPrevious = row.previous_secret_expires_at !== null && row.previous_secret_expires_at > ctx.now
  log('personal_client_rotated', { client: id, app: app.name, user: session.user.id, replaced_previous: replacedPrevious })
  await notify(ctx, session, app, row, 'new-secret')
  return render(ctx, app, session, { secret: { kind: 'rotated', name: row.name, clientId: row.client_id, secret, previousExpiresAt, replacedPrevious } })
}

/** New secret, for a client that needs one after a credential change or a disable: its client id stays. */
export async function newPersonalClientSecretFor(ctx: Context, app: HostedApp, id: string): Promise<Response> {
  const session = await requireSession(ctx)
  if (session instanceof Response) return session
  const row = await findOwnPersonalClient(ctx.config.db, { id, userId: session.user.id, app: app.name })
  const { secret, hash } = await freshSecret()
  if (!row || !(await newPersonalClientSecret(ctx.config.db, { id, sessionHash: session.idHash, app: app.name, secretHash: hash, now: ctx.now }))) {
    return explain(ctx, app, session, { kind: 'new-secret', id })
  }
  log('personal_client_new_secret', { client: id, app: app.name, user: session.user.id })
  await notify(ctx, session, app, row, 'new-secret')
  return render(ctx, app, session, { secret: { kind: 'new-secret', name: row.name, clientId: row.client_id, secret, previousExpiresAt: null, replacedPrevious: false } })
}

/** Revoke previous secret now: it, and the tokens it issued, stop at once. */
export async function revokePreviousPersonalClientSecret(ctx: Context, app: HostedApp, id: string): Promise<Response> {
  const session = await requireSession(ctx)
  if (session instanceof Response) return session
  if (!(await revokePreviousPersonalSecret(ctx.config.db, { id, sessionHash: session.idHash, app: app.name, now: ctx.now }))) {
    return explain(ctx, app, session, { kind: 'revoke-previous', id })
  }
  log('personal_client_previous_revoked', { client: id, app: app.name, user: session.user.id })
  return back(app, 'previous-revoked')
}

/** Delete: the client, its secrets and its tokens, at once. */
export async function deletePersonalClientFor(ctx: Context, app: HostedApp, id: string): Promise<Response> {
  const session = await requireSession(ctx)
  if (session instanceof Response) return session
  if (!(await deletePersonalClient(ctx.config.db, { id, sessionHash: session.idHash, app: app.name, now: ctx.now }))) {
    return explain(ctx, app, session, { kind: 'delete', id })
  }
  log('personal_client_deleted', { client: id, app: app.name, user: session.user.id })
  return back(app, 'client-deleted')
}
