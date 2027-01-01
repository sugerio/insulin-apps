// Invitations: OWNER and ADMIN invite an e-mail address with an organization role or specific apps (and an app's
// admins, to their app, from its people page: app-users.ts); only a signed-in user whose confirmed address is the
// invited one can accept. The link itself grants nothing.
import type { Context } from '../context.ts'
import { apexUrl } from '../context.ts'
import { newId } from '../crypto.ts'
import { listCustomRoles } from '../db/grants.ts'
import {
  acceptInvitation as acceptForUser, claimResend, countOpenInvitations, declineInvitation as declineForUser, isInvitee,
  deleteInvitation, findInvitation, insertInvitation, listInvitationGrants, restoreResend, revokeInvitation as markRevoked,
  type InvitationGrantRow, type InvitationRow,
} from '../db/invitations.ts'
import { ORG_INVITATION_LIMIT, countOrgInvitationMail } from '../db/mail.ts'
import { countMembers, findMembership, invitePolicy } from '../db/orgs.ts'
import { domainOf } from '../db/sso.ts'
import { findUserByAddress } from '../db/users.ts'
import { field } from '../http/request.ts'
import { htmlResponse, redirect } from '../http/response.ts'
import { safeReturnTo } from '../http/return-to.ts'
import { log } from '../log.ts'
import { invitationMail } from '../mail/templates.ts'
import { sendMail } from '../mail/transport.ts'
import { MAIL_FAILED } from '../pages/auth.tsx'
import { invitationPage, type InvitationView } from '../pages/settings.tsx'
import { afterPost, notFoundPage } from '../pages/status.tsx'
import { canHandleInvitation, canManageMembers } from '../roles.ts'
import { requireSession } from '../auth/guard.ts'
import { loadSession, switchActiveOrg, type Session } from '../auth/session.ts'
import { normalizeEmail } from '../validate.ts'
import { accessPhrase, parseAccessForm } from './access-forms.ts'
import { actorChanged, backTo, memberOf, notAllowed, renderUsers, settingsUrl } from './orgs.ts'

export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000
export const RESEND_GAP_MS = 10 * 60 * 1000
export const PENDING_LIMIT = 50
export const MEMBER_LIMIT = 300

export function invitationLink(ctx: Context, id: string): string {
  return apexUrl(ctx, `/invitations/${id}`)
}

async function grantsOf(ctx: Context, invitationId: string): Promise<InvitationGrantRow[]> {
  return (await listInvitationGrants(ctx.config.db, [invitationId])).get(invitationId) ?? []
}

export function verifiedDomainsOnlyMessage(domains: string[]): string {
  return domains.length
    ? `This organization only invites people with an address in its verified domains: ${domains.join(', ')}.`
    : 'This organization only invites people with an address in its verified domains, and none is verified right now.'
}

/**
 * The refusal to show when the organization invites only people in its verified domains and `email` isn't in one of
 * them, or null. The statements that invite and accept check the same thing themselves (db/orgs.ts invitableDomain);
 * this is for the message.
 */
export async function outsideVerifiedDomains(ctx: Context, orgId: string, email: string): Promise<string | null> {
  const policy = await invitePolicy(ctx.config.db, orgId)
  if (!policy.verifiedOnly || policy.domains.includes(domainOf(email))) return null
  return verifiedDomainsOnlyMessage(policy.domains)
}

export async function invite(ctx: Context, [orgId]: string[]): Promise<Response> {
  const found = await memberOf(ctx, orgId!)
  if (found instanceof Response) return found
  const { session, membership } = found
  if (!canManageMembers(membership.role)) return notAllowed(ctx, session)
  const db = ctx.config.db
  const problem = (error: string, status: number) => renderUsers(ctx, session, membership, { error, status })

  const email = normalizeEmail(field(ctx.form, 'email'))
  if (!email) return problem('Enter a valid email address to invite.', 400)
  const customRoles = await listCustomRoles(db, membership.org_id)
  const parsed = parseAccessForm(ctx.config, ctx.form, membership.role, customRoles)
  if ('problem' in parsed) return problem(parsed.problem, parsed.status)
  const { role, grants } = parsed

  const invitee = await findUserByAddress(db, email)
  if (invitee && await findMembership(db, membership.org_id, invitee.id)) return problem('That person is already a member.', 409)
  const outside = await outsideVerifiedDomains(ctx, membership.org_id, email)
  if (outside) return problem(outside, 403)
  if (await countMembers(db, membership.org_id) >= MEMBER_LIMIT) return problem(`This organization has reached its limit of ${MEMBER_LIMIT} members.`, 409)
  if (await countOpenInvitations(db, membership.org_id, ctx.now) >= PENDING_LIMIT) {
    return problem(`This organization already has ${PENDING_LIMIT} pending invitations. Revoke some before inviting more people.`, 409)
  }
  if (await countOrgInvitationMail(db, membership.org_id, ctx.now) >= ORG_INVITATION_LIMIT) {
    return problem(`This organization has sent ${ORG_INVITATION_LIMIT} invitation emails in the last day, the most allowed. Try again tomorrow.`, 429)
  }

  const id = newId()
  const created = await insertInvitation(db, {
    id, orgId: membership.org_id, email, role, grants, app: null, invitedBy: session.user.id, now: ctx.now, expiresAt: ctx.now + INVITATION_TTL_MS, pendingLimit: PENDING_LIMIT,
  })
  if (!created) {
    // The insert re-checks the inviter's role, the pending cap and the verified domains itself; work out which
    // condition stopped it.
    const changed = await actorChanged(ctx, session, membership)
    if (changed) return changed
    const outsideNow = await outsideVerifiedDomains(ctx, membership.org_id, email)
    if (outsideNow) return problem(outsideNow, 403)
    if (await countOpenInvitations(db, membership.org_id, ctx.now) >= PENDING_LIMIT) {
      return problem(`This organization already has ${PENDING_LIMIT} pending invitations. Revoke some before inviting more people.`, 409)
    }
    return problem('There is already a pending invitation for that address. You can resend it below.', 409)
  }
  const phrase = accessPhrase(ctx.config, role, grants.map((grant) => ({
    app: grant.app, role: grant.role, custom_role_name: customRoles.find((custom) => custom.id === grant.customRoleId)?.name ?? null,
  })))
  const outcome = await sendMail(ctx, 'invitation', email, invitationMail(session.user.name, membership.org_name, phrase, invitationLink(ctx, id)), membership.org_id)
  if (outcome === 'failed') {
    await deleteInvitation(db, id)
    return problem(MAIL_FAILED, 503)
  }
  log('invitation_created', { org: membership.org_id, invitation: id, by: session.user.id, role, apps: grants.length, emailed: outcome === 'sent' })
  return backTo(ctx, 'users', membership.org_id, outcome === 'sent' ? 'invited' : 'invitation-saved')
}

/** A pending invitation of the member's organization that their role may handle, or the response to send instead. */
async function managedInvitation(ctx: Context, orgId: string, invitationId: string) {
  const found = await memberOf(ctx, orgId)
  if (found instanceof Response) return found
  const { session, membership } = found
  if (!canManageMembers(membership.role)) return notAllowed(ctx, session)
  const invitation = await findInvitation(ctx.config.db, invitationId)
  if (!invitation || invitation.org_id !== membership.org_id || invitation.status !== 'pending') return notFoundPage(ctx)
  if (!canHandleInvitation(membership.role, invitation.role)) return notAllowed(ctx, session)
  return { session, membership, invitation }
}

export async function revokeInvitation(ctx: Context, [orgId, invitationId]: string[]): Promise<Response> {
  const found = await managedInvitation(ctx, orgId!, invitationId!)
  if (found instanceof Response) return found
  if (!(await markRevoked(ctx.config.db, found.invitation.id, found.session.user.id, ctx.now))) {
    return (await actorChanged(ctx, found.session, found.membership)) ?? notFoundPage(ctx)
  }
  log('invitation_revoked', { org: found.membership.org_id, invitation: found.invitation.id, by: found.session.user.id })
  return backTo(ctx, 'users', found.membership.org_id, 'invitation-revoked')
}

export async function resendInvitation(ctx: Context, [orgId, invitationId]: string[]): Promise<Response> {
  const found = await managedInvitation(ctx, orgId!, invitationId!)
  if (found instanceof Response) return found
  const { session, membership, invitation } = found
  const db = ctx.config.db
  const problem = (error: string, status: number) => renderUsers(ctx, session, membership, { error, status })
  // An invitation made before the organization limited invitations to its verified domains, or before its domain was
  // removed, is refused like a new one (the claim checks it again itself).
  const outside = await outsideVerifiedDomains(ctx, membership.org_id, invitation.email)
  if (outside) return problem(outside, 403)
  if (ctx.now - invitation.last_sent_at < RESEND_GAP_MS) return problem('An invitation can be sent again once every 10 minutes.', 429)
  if (!(await claimResend(db, invitation, session.user.id, ctx.now, RESEND_GAP_MS, ctx.now + INVITATION_TTL_MS))) {
    const changed = await actorChanged(ctx, session, membership)
    if (changed) return changed
    const outsideNow = await outsideVerifiedDomains(ctx, membership.org_id, invitation.email)
    return outsideNow ? problem(outsideNow, 403) : problem('An invitation can be sent again once every 10 minutes.', 429)
  }
  const outcome = await sendMail(ctx, 'invitation', invitation.email,
    invitationMail(session.user.name, membership.org_name, accessPhrase(ctx.config, invitation.role, await grantsOf(ctx, invitation.id)), invitationLink(ctx, invitation.id)), membership.org_id)
  if (outcome !== 'sent') {
    await restoreResend(db, invitation, ctx.now)
    return problem(outcome === 'failed' ? MAIL_FAILED : 'We can\'t email that invitation right now: the address has received several emails recently, or this organization has sent its daily maximum. Try again later.', outcome === 'failed' ? 503 : 429)
  }
  log('invitation_resent', { org: membership.org_id, invitation: invitation.id, by: session.user.id })
  return backTo(ctx, 'users', membership.org_id, 'invitation-resent')
}

function isOpen(ctx: Context, invitation: InvitationRow | null): invitation is InvitationRow {
  return invitation !== null && invitation.status === 'pending' && invitation.expires_at > ctx.now
}

/**
 * Who may answer an invitation: a confirmed account with its address, or, in another spelling of its domain, the
 * address's one confirmed account (db/invitations.ts invitee; DESIGN.md §5.1). The statements check it again.
 */
async function viewFor(ctx: Context, session: Session | null, invitation: InvitationRow | null): Promise<InvitationView> {
  if (!isOpen(ctx, invitation)) return 'closed'
  if (!session) return 'signed-out'
  if (!session.user.verified) return 'mismatch'
  if (session.user.email === invitation.email) return 'open'
  return (await isInvitee(ctx.config.db, invitation.email, session.user.id)) ? 'open' : 'mismatch'
}

const VIEW_STATUS: Record<InvitationView, number> = { 'signed-out': 200, open: 200, mismatch: 403, closed: 410 }

export async function invitationView(ctx: Context, [invitationId]: string[]): Promise<Response> {
  const invitation = await findInvitation(ctx.config.db, invitationId!)
  if (!invitation) return notFoundPage(ctx)
  const session = await loadSession(ctx)
  const view = await viewFor(ctx, session, invitation)
  return htmlResponse(invitationPage(ctx, session, invitation, await grantsOf(ctx, invitation.id), view), { status: VIEW_STATUS[view] })
}

async function answerable(ctx: Context, invitationId: string): Promise<{ session: Session; invitation: InvitationRow } | Response> {
  const session = await requireSession(ctx, invitationLink(ctx, invitationId))
  if (session instanceof Response) return session
  const invitation = await findInvitation(ctx.config.db, invitationId)
  if (!invitation) return notFoundPage(ctx)
  const view = await viewFor(ctx, session, invitation)
  if (view !== 'open') return htmlResponse(invitationPage(ctx, session, invitation, await grantsOf(ctx, invitation.id), view), { status: VIEW_STATUS[view] })
  return { session, invitation }
}

export async function acceptInvitation(ctx: Context, [invitationId]: string[]): Promise<Response> {
  const found = await answerable(ctx, invitationId!)
  if (found instanceof Response) return found
  const { session, invitation } = found
  const db = ctx.config.db
  if (!(await acceptForUser(db, { id: invitation.id, userId: session.user.id, invitedEmail: invitation.email, now: ctx.now, memberLimit: MEMBER_LIMIT }))) {
    const fresh = await findInvitation(db, invitation.id)
    const grants = await grantsOf(ctx, invitation.id)
    // Someone new whose address is outside the verified domains the organization now invites only from.
    const outside = isOpen(ctx, fresh) && !(await findMembership(db, invitation.org_id, session.user.id))
      ? await outsideVerifiedDomains(ctx, invitation.org_id, invitation.email)
      : null
    if (outside) {
      log('invitation_refused', { org: invitation.org_id, invitation: invitation.id, user: session.user.id, reason: 'verified_domains' })
      return htmlResponse(invitationPage(ctx, session, fresh, grants, 'open', `${outside} Ask its owners about it.`), { status: 403 })
    }
    const full = await countMembers(db, invitation.org_id) >= MEMBER_LIMIT
    const error = full ? `This organization has reached its limit of ${MEMBER_LIMIT} members. Ask its owners to make room.` : null
    return htmlResponse(invitationPage(ctx, session, fresh, grants, full ? 'open' : 'closed', error), { status: 409 })
  }
  const membership = await findMembership(db, invitation.org_id, session.user.id)
  if (membership) await switchActiveOrg(ctx, session, { id: membership.org_id, name: membership.org_name, role: membership.role })
  log('invitation_accepted', { org: invitation.org_id, invitation: invitation.id, user: session.user.id })
  // Specific-apps members don't see the organization's people, so they land on their apps instead.
  const next = membership?.role === 'APPS' ? apexUrl(ctx, '/?notice=joined') : settingsUrl(ctx, 'users', invitation.org_id, 'joined')
  return afterPost(ctx, safeReturnTo(ctx, field(ctx.form, 'return_to')) ?? next)
}

export async function declineInvitation(ctx: Context, [invitationId]: string[]): Promise<Response> {
  const found = await answerable(ctx, invitationId!)
  if (found instanceof Response) return found
  await declineForUser(ctx.config.db, { id: found.invitation.id, userId: found.session.user.id, invitedEmail: found.invitation.email, now: ctx.now })
  log('invitation_declined', { org: found.invitation.org_id, invitation: found.invitation.id, user: found.session.user.id })
  return redirect(apexUrl(ctx, '/?notice=invitation-declined'), 303)
}
