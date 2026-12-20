import { api, engine } from '#shared'
import { Hono, type Context } from 'hono'
import { assertNotOwnEmail, assertNotSelfDealing } from '../lib/access/self-dealing.ts'
import {
  RECOVERY_DELAY_MS,
  canSignIn,
  effectivePurpose,
  emailType,
  isCompanyAddress,
} from '../lib/access/stakeholder-email.ts'
import { insertAudit } from '../lib/audit.ts'
import { ApiError, clientIp, notFound, readJson, userAgent } from '../lib/http.ts'
import { commitIdempotent, prepareIdempotency } from '../lib/idempotency.ts'
import { deliverSoon } from '../lib/notifications/outbox.ts'
import { prepareNotification } from '../lib/notifications/queue.ts'
import { mailOrganization } from '../lib/notifications/templates.ts'
import { getOrgRow, orgSettings } from '../lib/read/org.ts'
import { email as shownEmail, loadReadContext, replayed, type Viewer } from '../lib/read/context.ts'
import {
  accessJson,
  portalState,
  stakeholderJson as readStakeholderJson,
  stakeholderRows,
  type EmailRow as ReadEmailRow,
  type StakeholderRow as ReadStakeholderRow,
} from '../lib/read/stakeholders.ts'
import { auditingSelfDealing } from '../middleware/audit-self-dealing.ts'
import type { AppDeps, AppEnv } from '../types.ts'

interface StakeholderRow extends ReadStakeholderRow { org_id: string }
interface EmailRow extends ReadEmailRow { org_id: string }

/**
 * What an edit of a stakeholder changed, for its audit event: each field that moved, with its before and after values
 * when they aren't personal. Personal fields and free text keep only whether they are set.
 */
function stakeholderAuditFields(current: StakeholderRow, updated: StakeholderRow, input: api.PatchStakeholderRequest) {
  const publicCandidates = {
    kind: [current.kind, updated.kind],
    relationship: [current.relationship, updated.relationship],
    taxStatus: [current.tax_status, updated.tax_status],
    outsideCounsel: [current.outside_counsel === 1, updated.outside_counsel === 1],
    portalAccess: [current.portal_access, updated.portal_access],
  } as const
  const privateCandidates = {
    displayName: [current.display_name, updated.display_name],
    legalName: [current.legal_name, updated.legal_name],
    issuerAssignedId: [current.issuer_assigned_id, updated.issuer_assigned_id],
    address: [current.address, updated.address],
    phone: [current.phone, updated.phone],
    countryOfResidence: [current.country_of_residence, updated.country_of_residence],
    hireDate: [current.hire_date, updated.hire_date],
    comments: [current.comments, updated.comments],
  } as const
  const moved = ([field, [from, to]]: [string, readonly [unknown, unknown]]) =>
    input[field as keyof typeof input] !== undefined && JSON.stringify(from) !== JSON.stringify(to)
  return Object.fromEntries([
    ...Object.entries(publicCandidates).filter(moved).map(([field, [from, to]]) => [field, { from, to }]),
    ...Object.entries(privateCandidates).filter(moved)
      .map(([field, [from, to]]) => [field, { from: from === null ? null : 'set', to: to === null ? null : 'set' }]),
  ])
}

function databaseMessage(error: unknown): string {
  return error instanceof Error ? error.message.toLowerCase() : ''
}

async function getStakeholder(db: D1Database, orgId: string, id: string): Promise<StakeholderRow | null> {
  return db.prepare('SELECT * FROM stakeholders WHERE org_id = ? AND id = ? AND archived_at IS NULL')
    .bind(orgId, id).first<StakeholderRow>()
}

async function getEmails(db: D1Database, orgId: string, stakeholderId: string): Promise<EmailRow[]> {
  const { results } = await db.prepare(
    `SELECT * FROM stakeholder_emails WHERE org_id = ? AND stakeholder_id = ? ORDER BY created_at, id`,
  ).bind(orgId, stakeholderId).all<EmailRow>()
  return results
}

/**
 * The notice of a changed sign-in e-mail, to every address the stakeholder had and the one added: an added address is
 * told, and so is a removed one, so a holder hears of a change they didn't make. Never held.
 */
async function emailChangeNotices(
  c: Context<AppEnv>,
  now: number,
  input: { orgId: string; stakeholderId: string; recipients: string[]; change: 'added' | 'removed'; changedEmail: string; operationId: string },
): Promise<{ ids: string[]; statements: D1PreparedStatement[] }> {
  const org = await getOrgRow(c.env.DB, input.orgId)
  if (!org) throw notFound('Organization not found')
  const prepared = [...new Set(input.recipients.map((email) => email.toLowerCase()))].map((recipient) => prepareNotification(c.env.DB, now, {
    orgId: input.orgId,
    type: 'holder.email_changed',
    toEmail: recipient,
    params: { organization: mailOrganization(org.display_name), change: input.change, changedEmail: input.changedEmail },
    dedupeKey: `stakeholder-email:${input.change}:${input.operationId}:${recipient}`,
    relatedType: 'stakeholder',
    relatedId: input.stakeholderId,
  }))
  return { ids: prepared.map((item) => item.id), statements: prepared.map((item) => item.statement) }
}

function viewerOf(c: Context<AppEnv>): Viewer {
  const auth = c.get('auth')
  const org = c.get('org')
  return { access: org.access, fullAccess: false, pii: org.pii, userId: auth.user.id, email: auth.user.email }
}

async function stakeholderWriteJson(c: Context<AppEnv>, deps: AppDeps, row: StakeholderRow, emails?: EmailRow[]) {
  const ctx = await loadReadContext(c.env.DB, c.get('config'), row.org_id, viewerOf(c), deps.now())
  const rows = await stakeholderRows(ctx, row.id)
  rows.stakeholders = [row]
  if (emails) rows.emails.set(row.id, emails)
  const auth = c.get('auth')
  rows.addedBy.set(auth.user.id, auth.user.displayName ?? auth.user.email ?? auth.user.id)
  const state = replayed(ctx, { asOf: ctx.today, asKnownAt: null })
  const holder = engine.computeMetrics(state).holders.find((item) => item.stakeholderId === row.id)
  return api.stakeholderSchema.parse(readStakeholderJson(ctx, row, rows, state, state, holder))
}

/**
 * Whether a termination of the stakeholder is recorded on the ledger or scheduled, and the guards that hold a write to
 * what was read: the same ledger head (a termination that leaves the relationship as it was bumps no version) and still
 * no scheduled termination.
 */
async function terminationFacts(c: Context<AppEnv>, deps: AppDeps, row: StakeholderRow): Promise<{ terminated: boolean, guards: D1PreparedStatement[] }> {
  const db = c.env.DB
  const ctx = await loadReadContext(db, c.get('config'), row.org_id, viewerOf(c), deps.now())
  const holder = replayed(ctx, { asOf: ctx.today, asKnownAt: null }).stakeholders.get(row.id)
  const recorded = (holder?.terminations.length ?? 0) + (holder?.laterTerminations.length ?? 0) > 0
  const scheduled = "SELECT 1 FROM scheduled_terminations WHERE org_id = ? AND stakeholder_id = ? AND status = 'SCHEDULED'"
  const pending = await db.prepare(`${scheduled} LIMIT 1`).bind(row.org_id, row.id).first()
  return {
    terminated: recorded || pending !== null,
    guards: [
      db.prepare('INSERT INTO batch_assertions (ok) SELECT (SELECT seq FROM ledger_heads WHERE org_id = ?) IS ?').bind(row.org_id, ctx.ledger.seq),
      db.prepare(`INSERT INTO batch_assertions (ok) SELECT NOT EXISTS (${scheduled})`).bind(row.org_id, row.id),
    ],
  }
}

function emailJson(domains: readonly string[], stakeholder: Pick<StakeholderRow, 'kind'>, row: EmailRow, addedBy: string | null): api.StakeholderEmail {
  return api.stakeholderEmailSchema.parse({
    id: row.id,
    email: row.email,
    kind: row.kind,
    purpose: effectivePurpose(row),
    canSignIn: canSignIn(domains, stakeholder.kind, row),
    contactName: row.contact_name,
    contactRole: row.contact_role,
    authorizingDocumentId: row.authorizing_document_id,
    addedReason: row.added_reason,
    usableFrom: row.usable_from,
    invitedAt: row.invited_at,
    addedBy,
    createdAt: row.created_at,
    removedAt: row.removed_at,
  })
}

/** Who added a row, as the stakeholder reads name them. */
async function userLabel(db: D1Database, userId: string | null): Promise<string | null> {
  if (userId === null) return null
  const user = await db.prepare('SELECT email, display_name FROM users WHERE id = ?')
    .bind(userId).first<{ email: string | null, display_name: string | null }>()
  return user === null ? null : user.display_name ?? user.email ?? userId
}

/** The company's e-mail domains (stakeholder-email.ts). */
async function companyDomains(db: D1Database, orgId: string): Promise<string[]> {
  const org = await getOrgRow(db, orgId)
  if (!org) throw notFound('Organization not found')
  return orgSettings(org.settings).access.companyEmailDomains
}

type EmailInput = { email: string, kind: EmailRow['kind'], purpose?: api.StakeholderEmailPurpose | undefined }

/**
 * The rules an address must meet on a stakeholder before it is written, beside the stakeholder's other live addresses
 * (`existing`): an address in the company's domains that would sign in must be an individual's own; outside counsel
 * sign in with their own address, never a company one; and, while the company has domains, an individual keeps one
 * company and one personal address. Answers the address's type, for the batch's assertion.
 */
function assertEmailRules(
  domains: readonly string[],
  stakeholder: Pick<StakeholderRow, 'kind' | 'outside_counsel'>,
  input: EmailInput,
  existing: readonly Pick<EmailRow, 'id' | 'email' | 'kind' | 'removed_at'>[],
  path: string,
): 'company' | 'personal' | null {
  const row = { email: input.email, kind: input.kind, purpose: input.purpose ?? null }
  if (effectivePurpose(row) !== 'notices' && !canSignIn(domains, stakeholder.kind, row)) {
    throw new ApiError('validation_failed', "This address is in the company's e-mail domains and can receive notices only", [{
      path: `${path}purpose`,
      message: "A company address signs in only as an individual's own address: choose Notices only",
    }])
  }
  if (stakeholder.outside_counsel === 1 && input.kind === 'self' && isCompanyAddress(domains, input.email)) {
    throw new ApiError('invariant_violation', 'Outside counsel sign in with their own address, not a company one', undefined, {
      violations: [{ code: 'OUTSIDE_COUNSEL_COMPANY_ADDRESS', message: 'Use the counsel\'s own address' }],
    })
  }
  const type = emailType(domains, stakeholder.kind, input)
  if (type !== null && existing.some((other) => other.removed_at === null && emailType(domains, stakeholder.kind, other) === type)) {
    throw new ApiError('validation_failed', `This individual already has a ${type} e-mail`, [{
      path: `${path}email`, message: `Change the ${type} e-mail instead of adding a second one`,
    }])
  }
  return type
}

/**
 * Holds while the stakeholder still has no other live address of the type (`except` aside), so two adds at once can't
 * leave an individual with two.
 */
function oneOfTypeAssertion(
  db: D1Database, domains: readonly string[], orgId: string, stakeholderId: string, type: 'company' | 'personal', except: string,
): D1PreparedStatement {
  return db.prepare(
    `INSERT INTO batch_assertions (ok) SELECT NOT EXISTS (
       SELECT 1 FROM stakeholder_emails WHERE org_id = ?1 AND stakeholder_id = ?2 AND removed_at IS NULL AND kind = 'self'
         AND id <> ?3 AND (lower(substr(email, instr(email, '@') + 1)) IN (SELECT value FROM json_each(?4))) = ?5)`,
  ).bind(orgId, stakeholderId, except, JSON.stringify(domains), type === 'company' ? 1 : 0)
}

function insertEmail(db: D1Database, row: EmailRow): D1PreparedStatement {
  return db.prepare(
    `INSERT INTO stakeholder_emails
     (id, org_id, stakeholder_id, email, kind, purpose, contact_name, contact_role, authorizing_document_id,
      added_reason, usable_from, invited_at, added_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(row.id, row.org_id, row.stakeholder_id, row.email, row.kind, row.purpose, row.contact_name, row.contact_role,
    row.authorizing_document_id, row.added_reason, row.usable_from, row.invited_at, row.added_by, row.created_at)
}

/** The latest invitation among the stakeholder's live addresses: an address added later is as invited as the others. */
function invitedAtOf(rows: readonly EmailRow[]): number | null {
  const invited = rows.filter((row) => row.removed_at === null && row.invited_at !== null).map((row) => row.invited_at!)
  return invited.length > 0 ? Math.max(...invited) : null
}

function audit(c: Context<AppEnv>, now: number, action: string, orgId: string, targetType: string, targetId: string, details: Record<string, unknown>, reason?: string) {
  const auth = c.get('auth')
  return insertAudit(c.env.DB, {
    occurredAt: now,
    orgId,
    actorUserId: auth.user.id,
    actorEmail: auth.user.email,
    authMethod: auth.authMethod,
    action,
    targetType,
    targetId,
    result: 'success',
    reason: reason ?? null,
    ip: clientIp(c),
    userAgent: userAgent(c),
    details,
  })
}

async function validateAuthorizingDocument(db: D1Database, orgId: string, documentId: string | undefined): Promise<void> {
  if (!documentId) return
  const found = await db.prepare('SELECT 1 FROM documents WHERE org_id = ? AND id = ? AND archived_at IS NULL')
    .bind(orgId, documentId).first()
  if (!found) throw notFound('Authorizing document not found')
}

async function assertIssuerAssignedIdAvailable(
  db: D1Database,
  orgId: string,
  issuerAssignedId: string | null | undefined,
  exceptId?: string,
): Promise<void> {
  if (!issuerAssignedId) return
  const duplicate = await db.prepare(
    `SELECT 1 FROM stakeholders
     WHERE org_id = ? AND issuer_assigned_id = ? AND archived_at IS NULL AND (? IS NULL OR id <> ?)`,
  ).bind(orgId, issuerAssignedId, exceptId ?? null, exceptId ?? null).first()
  if (duplicate) {
    throw new ApiError('conflict', 'That issuer-assigned ID is already in use', undefined, { reason: 'state_changed' })
  }
}

async function assertDuplicateEmailAcknowledged(
  db: D1Database,
  orgId: string,
  emails: readonly string[],
  acknowledge: readonly string[],
  exceptStakeholderId?: string,
): Promise<void> {
  if (emails.length === 0 || acknowledge.includes('DUPLICATE_EMAIL')) return
  const duplicate = await db.prepare(
    `SELECT 1 FROM stakeholder_emails
     WHERE org_id = ? AND removed_at IS NULL
       AND lower(email) IN (SELECT lower(value) FROM json_each(?))
       AND (? IS NULL OR stakeholder_id <> ?) LIMIT 1`,
  ).bind(orgId, JSON.stringify(emails), exceptStakeholderId ?? null, exceptStakeholderId ?? null).first()
  if (duplicate) {
    throw new ApiError('warnings_unacknowledged', 'Review the warning before continuing', undefined, {
      warnings: [{ code: 'DUPLICATE_EMAIL', message: 'This e-mail is already used by another stakeholder' }],
    })
  }
}

export function stakeholderRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>()

  // The platform sends the invitation: this records when, on each holder's addresses that sign in, and answers those
  // addresses to paste into the platform's people page. Holders with no such address, or whose view the company's
  // rules keep closed, are left out and named.
  routes.post('/invitations', auditingSelfDealing(deps, async (c) => {
    const input = await readJson(c, api.inviteStakeholdersRequestSchema)
    const orgId = c.req.param('orgId')!
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/stakeholders/invitations', input)
    if (mutation.replay) return mutation.replay
    const ids = [...new Set(input.stakeholderIds)]
    await assertNotSelfDealing(c.env.DB, orgId, c.get('auth').user.email ?? '', ids)
    const now = deps.now()
    const ctx = await loadReadContext(c.env.DB, c.get('config'), orgId, viewerOf(c), now)
    const rows = await stakeholderRows(ctx)
    const live = new Map(rows.stakeholders.filter((row) => row.merged_into_id === null).map((row) => [row.id, row]))
    if (ids.some((id) => !live.has(id))) throw notFound('Stakeholder not found')
    const todayState = replayed(ctx, { asOf: ctx.today, asKnownAt: null })
    const domains = ctx.settings.access.companyEmailDomains
    const result: api.StakeholderInvitations = { invitedAt: now, invited: [], skipped: [] }
    const emailIds: string[] = []
    const audits: D1PreparedStatement[] = []
    for (const id of ids) {
      const row = live.get(id)!
      const emails = rows.emails.get(id) ?? []
      const { state } = accessJson(ctx, row, emails, portalState(ctx, row, emails, todayState), rows.seenEmails)
      if (state === 'closed' || state === 'no_sign_in_email') {
        result.skipped.push({ stakeholderId: id, displayName: row.display_name, reason: state })
        continue
      }
      const signIn = emails.filter((email) => email.removed_at === null && canSignIn(domains, row.kind, email))
      result.invited.push({ stakeholderId: id, displayName: row.display_name, emails: signIn.map((item) => shownEmail(ctx, item.email)) })
      emailIds.push(...signIn.map((email) => email.id))
      audits.push(audit(c, now, 'stakeholder.invited', orgId, 'stakeholder', id, { addresses: signIn.length }))
    }
    const replay = await commitIdempotent(c.env.DB, mutation, [
      ...(emailIds.length === 0 ? [] : [c.env.DB.prepare(
        'UPDATE stakeholder_emails SET invited_at = ?1 WHERE org_id = ?2 AND removed_at IS NULL AND id IN (SELECT value FROM json_each(?3))',
      ).bind(now, orgId, JSON.stringify(emailIds))]),
      ...audits,
    ], 200, result, now)
    return replay ?? c.json(result)
  }))

  routes.post('/', auditingSelfDealing(deps, async (c) => {
    const input = await readJson(c, api.createStakeholderRequestSchema)
    const orgId = c.req.param('orgId')!
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/stakeholders', input)
    if (mutation.replay) return mutation.replay
    assertNotOwnEmail(c.get('auth').user.email ?? '', input.emails.map((item) => item.email))
    for (const item of input.emails) await validateAuthorizingDocument(c.env.DB, orgId, item.authorizingDocumentId)
    if (new Set(input.emails.map((item) => item.email)).size !== input.emails.length) {
      throw new ApiError('validation_failed', 'Remove duplicate e-mail addresses')
    }
    await assertDuplicateEmailAcknowledged(
      c.env.DB, orgId, input.emails.map((item) => item.email), input.acknowledge,
    )
    await assertIssuerAssignedIdAvailable(c.env.DB, orgId, input.issuerAssignedId)
    const domains = await companyDomains(c.env.DB, orgId)
    const now = deps.now()
    const auth = c.get('auth')
    const row: StakeholderRow = {
      id: crypto.randomUUID(), org_id: orgId, kind: input.kind, display_name: input.displayName,
      legal_name: input.legalName ?? null, relationship: input.relationship,
      issuer_assigned_id: input.issuerAssignedId ?? null,
      address: input.address ? JSON.stringify(input.address) : null,
      phone: input.phone ?? null, country_of_residence: input.countryOfResidence ?? null,
      tax_status: input.taxStatus, hire_date: input.hireDate ?? null, comments: input.comments ?? null,
      portal_access: 'auto', outside_counsel: 0,
      archived_at: null, merged_into_id: null, merged_by_command_id: null, version: 1, pulley_id: null,
    }
    const emails: EmailRow[] = input.emails.map((item) => ({
      id: crypto.randomUUID(), org_id: orgId, stakeholder_id: row.id, email: item.email,
      kind: item.kind, purpose: item.purpose ?? null, contact_name: item.contactName ?? null,
      contact_role: item.contactRole ?? null, authorizing_document_id: item.authorizingDocumentId ?? null,
      added_reason: 'admin', usable_from: null, invited_at: null,
      added_by: auth.user.id, created_at: now, removed_at: null,
    }))
    emails.forEach((item, index) => assertEmailRules(domains, row, input.emails[index]!, emails.slice(0, index), `emails.${index}.`))
    const body = await stakeholderWriteJson(c, deps, row, emails)
    const statements: D1PreparedStatement[] = [
      c.env.DB.prepare(
        "INSERT INTO batch_assertions (ok) SELECT EXISTS (SELECT 1 FROM orgs WHERE id = ? AND status = 'active')",
      ).bind(orgId),
      c.env.DB.prepare(
        `INSERT INTO stakeholders
         (id, org_id, kind, display_name, legal_name, relationship, issuer_assigned_id, address, phone,
          country_of_residence, tax_status, hire_date, comments, portal_access, outside_counsel, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'auto', ?, 1, ?, ?)`,
      ).bind(row.id, orgId, row.kind, row.display_name, row.legal_name, row.relationship, row.issuer_assigned_id,
        row.address, row.phone, row.country_of_residence, row.tax_status, row.hire_date, row.comments,
        row.outside_counsel, now, now),
      ...emails.map((item) => insertEmail(c.env.DB, item)),
      audit(c, now, 'stakeholder.created', orgId, 'stakeholder', row.id, {
        kind: row.kind, relationship: row.relationship, emailCount: emails.length,
      }),
    ]
    try {
      const replay = await commitIdempotent(c.env.DB, mutation, statements, 201, body, now)
      return replay ?? c.json(body, 201)
    } catch (error) {
      if (databaseMessage(error).includes('batch assertion failed')) {
        throw new ApiError('conflict', 'The company changed; refresh and try again', undefined, { reason: 'state_changed' })
      }
      if (databaseMessage(error).includes('unique constraint failed')) {
        throw new ApiError('conflict', 'The stakeholder conflicts with an existing record', undefined, { reason: 'state_changed' })
      }
      throw error
    }
  }))

  routes.patch('/:id', auditingSelfDealing(deps, async (c) => {
    const input = await readJson(c, api.patchStakeholderRequestSchema)
    const orgId = c.req.param('orgId')!
    const id = c.req.param('id')!
    const mutation = await prepareIdempotency(c, orgId, 'PATCH /api/orgs/:orgId/stakeholders/:id', input)
    if (mutation.replay) return mutation.replay
    const current = await getStakeholder(c.env.DB, orgId, id)
    if (!current) throw notFound('Stakeholder not found')
    // Portal access and the outside-counsel flag included: nobody changes their own record.
    await assertNotSelfDealing(c.env.DB, orgId, c.get('auth').user.email ?? '', [id])
    if (current.version !== input.version) throw new ApiError('conflict', 'The stakeholder changed; refresh and try again', undefined, { reason: 'stale_version' })
    // ex_employee is set by a termination, and locked while one is recorded or scheduled: reversing or cancelling it
    // changes the relationship. A record that is an ex-employee without one (imported so) is corrected here, in a batch
    // that holds only while the ledger and the stakeholder's scheduled terminations are as they were read.
    const relationshipGuards: D1PreparedStatement[] = []
    if (current.relationship === 'ex_employee' && input.relationship !== undefined) {
      const facts = await terminationFacts(c, deps, current)
      if (facts.terminated) {
        throw new ApiError('conflict', 'Reverse the termination before changing this relationship', undefined, { reason: 'state_changed' })
      }
      relationshipGuards.push(...facts.guards)
    }
    await assertIssuerAssignedIdAvailable(c.env.DB, orgId, input.issuerAssignedId, id)
    // Opening or closing a holder's view outside the company's rules is an app admin's override.
    if (input.portalAccess !== undefined && input.portalAccess !== current.portal_access && !c.get('auth').appAdmin) {
      throw new ApiError('forbidden', 'Only an app admin changes portal access')
    }
    const outsideCounsel = input.outsideCounsel === undefined ? current.outside_counsel === 1 : input.outsideCounsel
    const portalAccess = input.portalAccess ?? current.portal_access
    if (outsideCounsel && portalAccess === 'open') {
      throw new ApiError('invariant_violation', "Outside counsel's access can't be forced open", undefined, {
        violations: [{ code: 'OUTSIDE_COUNSEL_CANNOT_FORCE_OPEN', message: 'Outside counsel see their holdings only while they hold vested shares or vested options' }],
      })
    }
    if (outsideCounsel && input.outsideCounsel !== undefined) {
      const domains = await companyDomains(c.env.DB, orgId)
      const live = (await getEmails(c.env.DB, orgId, id)).filter((email) => email.removed_at === null)
      if (live.some((email) => email.kind === 'self' && isCompanyAddress(domains, email.email))) {
        throw new ApiError('invariant_violation', 'Outside counsel sign in with their own address, not a company one', undefined, {
          violations: [{ code: 'OUTSIDE_COUNSEL_COMPANY_ADDRESS', message: "Remove the company address from the counsel's record first" }],
        })
      }
    }
    const now = deps.now()
    const updated: StakeholderRow = {
      ...current,
      kind: input.kind ?? current.kind,
      display_name: input.displayName ?? current.display_name,
      legal_name: input.legalName === undefined ? current.legal_name : input.legalName,
      relationship: input.relationship ?? current.relationship,
      issuer_assigned_id: input.issuerAssignedId === undefined ? current.issuer_assigned_id : input.issuerAssignedId,
      address: input.address === undefined ? current.address : input.address === null ? null : JSON.stringify(input.address),
      phone: input.phone === undefined ? current.phone : input.phone,
      country_of_residence: input.countryOfResidence === undefined ? current.country_of_residence : input.countryOfResidence,
      tax_status: input.taxStatus ?? current.tax_status,
      hire_date: input.hireDate === undefined ? current.hire_date : input.hireDate,
      comments: input.comments === undefined ? current.comments : input.comments,
      portal_access: portalAccess,
      outside_counsel: outsideCounsel ? 1 : 0,
      version: current.version + 1,
    }
    const body = await stakeholderWriteJson(c, deps, updated)
    try {
      const replay = await commitIdempotent(c.env.DB, mutation, [
        ...relationshipGuards,
        // By id, without a version predicate: the stakeholders version trigger raises `stale version` for an edit made
        // since the read, which tells it apart from the relationship guards' assertions.
        c.env.DB.prepare(
          `UPDATE stakeholders SET kind = ?, display_name = ?, legal_name = ?, relationship = ?, issuer_assigned_id = ?,
           address = ?, phone = ?, country_of_residence = ?, tax_status = ?, hire_date = ?, comments = ?,
           portal_access = ?, outside_counsel = ?, version = ?, updated_at = ?
           WHERE org_id = ? AND id = ?`,
        ).bind(updated.kind, updated.display_name, updated.legal_name, updated.relationship, updated.issuer_assigned_id,
          updated.address, updated.phone, updated.country_of_residence, updated.tax_status, updated.hire_date,
          updated.comments, updated.portal_access, updated.outside_counsel, updated.version, now, orgId, id),
        c.env.DB.prepare('INSERT INTO batch_assertions (ok) VALUES (changes() = 1)'),
        audit(c, now, 'stakeholder.updated', orgId, 'stakeholder', id, { fields: stakeholderAuditFields(current, updated, input) }),
      ], 200, body, now)
      return replay ?? c.json(body)
    } catch (error) {
      const message = databaseMessage(error)
      if (message.includes('unique constraint failed')) {
        throw new ApiError('conflict', 'That issuer-assigned ID is already in use', undefined, { reason: 'state_changed' })
      }
      if (message.includes('stale version')) {
        throw new ApiError('conflict', 'The stakeholder changed; refresh and try again', undefined, { reason: 'stale_version' })
      }
      if (relationshipGuards.length > 0 && message.includes('batch assertion failed')) {
        throw new ApiError('conflict', 'The ledger or a scheduled termination changed; refresh and try again', undefined, { reason: 'state_changed' })
      }
      if (message.includes('stale version') || message.includes('batch assertion failed')) {
        throw new ApiError('conflict', 'The stakeholder changed; refresh and try again', undefined, { reason: 'stale_version' })
      }
      throw error
    }
  }))

  routes.post('/:id/emails', auditingSelfDealing(deps, async (c) => {
    const input = await readJson(c, api.addStakeholderEmailRequestSchema)
    const orgId = c.req.param('orgId')!
    const stakeholderId = c.req.param('id')!
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/stakeholders/:id/emails', input)
    if (mutation.replay) return mutation.replay
    const stakeholder = await getStakeholder(c.env.DB, orgId, stakeholderId)
    if (!stakeholder) throw notFound('Stakeholder not found')
    await assertNotSelfDealing(c.env.DB, orgId, c.get('auth').user.email ?? '', [stakeholderId])
    assertNotOwnEmail(c.get('auth').user.email ?? '', [input.email])
    await assertDuplicateEmailAcknowledged(c.env.DB, orgId, [input.email], input.acknowledge, stakeholderId)
    await validateAuthorizingDocument(c.env.DB, orgId, input.authorizingDocumentId)
    const existing = await getEmails(c.env.DB, orgId, stakeholderId)
    const live = existing.filter((email) => email.removed_at === null)
    if (live.some((email) => email.email.toLowerCase() === input.email)) {
      throw new ApiError('conflict', 'That e-mail is already active on this stakeholder', undefined, { reason: 'state_changed' })
    }
    const domains = await companyDomains(c.env.DB, orgId)
    const type = assertEmailRules(domains, stakeholder, input, live, '')
    const now = deps.now()
    const row: EmailRow = {
      id: crypto.randomUUID(), org_id: orgId, stakeholder_id: stakeholderId, email: input.email,
      kind: input.kind, purpose: input.purpose ?? null, contact_name: input.contactName ?? null,
      contact_role: input.contactRole ?? null, authorizing_document_id: input.authorizingDocumentId ?? null,
      added_reason: input.recovery ? 'recovery' : 'admin',
      usable_from: input.recovery ? now + RECOVERY_DELAY_MS : null,
      invited_at: invitedAtOf(existing),
      added_by: c.get('auth').user.id, created_at: now, removed_at: null,
    }
    const body = emailJson(domains, stakeholder, row, c.get('auth').user.displayName ?? c.get('auth').user.email)
    const notices = await emailChangeNotices(c, now, {
      orgId, stakeholderId, recipients: [...live.map((email) => email.email), row.email],
      change: 'added', changedEmail: row.email, operationId: row.id,
    })
    try {
      const replay = await commitIdempotent(c.env.DB, mutation, [
        ...(type === null ? [] : [oneOfTypeAssertion(c.env.DB, domains, orgId, stakeholderId, type, row.id)]),
        insertEmail(c.env.DB, row),
        ...notices.statements,
        // The recovery evidence is the admin's own words: it is kept as the event's reason, not in its details.
        audit(c, now, 'stakeholder_email.added', orgId, 'stakeholder_email', row.id, {
          stakeholderId, kind: row.kind, purpose: effectivePurpose(row), addedReason: row.added_reason,
        }, input.recovery?.evidenceNote),
      ], 201, body, now)
      if (replay) return replay
      await deliverSoon({ db: c.env.DB, env: c.env, now: deps.now }, notices.ids, c.env.WAIT_UNTIL)
      return c.json(body, 201)
    } catch (error) {
      if (databaseMessage(error).includes('unique constraint failed')) {
        throw new ApiError('conflict', 'That e-mail is already active on this stakeholder', undefined, { reason: 'state_changed' })
      }
      if (databaseMessage(error).includes('batch assertion failed')) {
        throw new ApiError('conflict', 'Another address of that type was added meanwhile; refresh and change it instead', undefined, { reason: 'state_changed' })
      }
      throw error
    }
  }))

  routes.post('/:id/emails/:emailId/change', auditingSelfDealing(deps, async (c) => {
    const input = await readJson(c, api.changeStakeholderEmailRequestSchema)
    const orgId = c.req.param('orgId')!
    const stakeholderId = c.req.param('id')!
    const emailId = c.req.param('emailId')!
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/stakeholders/:id/emails/:emailId/change', input)
    if (mutation.replay) return mutation.replay
    const stakeholder = await getStakeholder(c.env.DB, orgId, stakeholderId)
    if (!stakeholder) throw notFound('Stakeholder not found')
    await assertNotSelfDealing(c.env.DB, orgId, c.get('auth').user.email ?? '', [stakeholderId])
    assertNotOwnEmail(c.get('auth').user.email ?? '', [input.email])
    const existing = await getEmails(c.env.DB, orgId, stakeholderId)
    const live = existing.filter((email) => email.removed_at === null)
    const old = live.find((email) => email.id === emailId)
    if (!old) throw notFound('Stakeholder e-mail not found')
    if (stakeholder.kind !== 'individual' || old.kind !== 'self') {
      throw new ApiError('validation_failed', "Only an individual's own address is changed here; remove this one and add the new address")
    }
    if (old.email.toLowerCase() === input.email) {
      throw new ApiError('validation_failed', 'Enter a different e-mail address', [{ path: 'email', message: 'The new address must be different' }])
    }
    const now = deps.now()
    if (old.added_reason === 'recovery' && old.usable_from !== null && old.usable_from > now) {
      throw new ApiError('conflict', "Wait for this address's recovery delay to end, or have an app admin waive it, before changing it", undefined, { reason: 'state_changed' })
    }
    const domains = await companyDomains(c.env.DB, orgId)
    const oldType = emailType(domains, stakeholder.kind, old)
    const newType = emailType(domains, stakeholder.kind, { email: input.email, kind: 'self' })
    if (oldType !== newType) {
      const listed = domains.join(' or ')
      throw new ApiError('validation_failed', `This is the ${oldType} e-mail`, [{
        path: 'email',
        message: oldType === 'company' ? `Use an address at ${listed}` : `Use an address outside ${listed}; a company address is added separately`,
      }])
    }
    const others = live.filter((email) => email.id !== old.id)
    if (others.some((email) => email.email.toLowerCase() === input.email)) {
      throw new ApiError('conflict', 'That e-mail is already active on this stakeholder', undefined, { reason: 'state_changed' })
    }
    assertEmailRules(domains, stakeholder, { email: input.email, kind: 'self', purpose: old.purpose ?? undefined }, others, '')
    await assertDuplicateEmailAcknowledged(c.env.DB, orgId, [input.email], input.acknowledge, stakeholderId)
    const auth = c.get('auth')
    const replacement: EmailRow = {
      ...old,
      id: crypto.randomUUID(),
      email: input.email,
      added_reason: input.recovery ? 'recovery' : 'admin',
      usable_from: input.recovery ? now + RECOVERY_DELAY_MS : null,
      added_by: auth.user.id,
      created_at: now,
      removed_at: null,
    }
    const body = emailJson(domains, stakeholder, replacement, auth.user.displayName ?? auth.user.email)
    const recipients = [...live.map((email) => email.email), replacement.email]
    const removedNotices = await emailChangeNotices(c, now, {
      orgId, stakeholderId, recipients, change: 'removed', changedEmail: old.email, operationId: replacement.id,
    })
    const addedNotices = await emailChangeNotices(c, now, {
      orgId, stakeholderId, recipients, change: 'added', changedEmail: replacement.email, operationId: replacement.id,
    })
    try {
      const replay = await commitIdempotent(c.env.DB, mutation, [
        ...(newType === null ? [] : [oneOfTypeAssertion(c.env.DB, domains, orgId, stakeholderId, newType, old.id)]),
        // By id, without a removed_at predicate: the trigger refuses a second removal, which tells a race apart.
        c.env.DB.prepare('UPDATE stakeholder_emails SET removed_at = ?, removed_by = ? WHERE org_id = ? AND stakeholder_id = ? AND id = ?')
          .bind(now, auth.user.id, orgId, stakeholderId, old.id),
        insertEmail(c.env.DB, replacement),
        ...removedNotices.statements,
        ...addedNotices.statements,
        audit(c, now, 'stakeholder_email.removed', orgId, 'stakeholder_email', old.id, {
          stakeholderId, kind: old.kind, purpose: effectivePurpose(old), replacementId: replacement.id,
        }, input.reason),
        audit(c, now, 'stakeholder_email.added', orgId, 'stakeholder_email', replacement.id, {
          stakeholderId, kind: replacement.kind, purpose: effectivePurpose(replacement), addedReason: replacement.added_reason,
          replacedId: old.id,
        }, input.recovery?.evidenceNote ?? input.reason),
      ], 200, body, now)
      if (replay) return replay
      await deliverSoon({ db: c.env.DB, env: c.env, now: deps.now }, [...removedNotices.ids, ...addedNotices.ids], c.env.WAIT_UNTIL)
      return c.json(body)
    } catch (error) {
      const message = databaseMessage(error)
      if (message.includes('unique constraint failed') || message.includes('batch assertion failed')
        || message.includes('a removed e-mail cannot change')) {
        throw new ApiError('conflict', "The stakeholder's e-mails changed meanwhile; refresh and try again", undefined, { reason: 'state_changed' })
      }
      throw error
    }
  }))

  routes.post('/:id/emails/:emailId/waive-delay', auditingSelfDealing(deps, async (c) => {
    const input = await readJson(c, api.waiveEmailDelayRequestSchema)
    const orgId = c.req.param('orgId')!
    const stakeholderId = c.req.param('id')!
    const emailId = c.req.param('emailId')!
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/stakeholders/:id/emails/:emailId/waive-delay', input)
    if (mutation.replay) return mutation.replay
    const stakeholder = await getStakeholder(c.env.DB, orgId, stakeholderId)
    if (!stakeholder) throw notFound('Stakeholder not found')
    await assertNotSelfDealing(c.env.DB, orgId, c.get('auth').user.email ?? '', [stakeholderId])
    const row = (await getEmails(c.env.DB, orgId, stakeholderId)).find((email) => email.id === emailId && email.removed_at === null)
    if (!row) throw notFound('Stakeholder e-mail not found')
    const now = deps.now()
    if (row.added_reason !== 'recovery' || row.usable_from === null || row.usable_from <= now) {
      throw new ApiError('conflict', 'This address has no recovery delay to waive', undefined, { reason: 'state_changed' })
    }
    const updated: EmailRow = { ...row, usable_from: now }
    const body = emailJson(await companyDomains(c.env.DB, orgId), stakeholder, updated, await userLabel(c.env.DB, row.added_by))
    try {
      const replay = await commitIdempotent(c.env.DB, mutation, [
        // By id and the delay as read: the trigger refuses a removed row, and a second waiver finds no delay left.
        c.env.DB.prepare('UPDATE stakeholder_emails SET usable_from = ? WHERE org_id = ? AND stakeholder_id = ? AND id = ? AND usable_from = ?')
          .bind(now, orgId, stakeholderId, emailId, row.usable_from),
        c.env.DB.prepare('INSERT INTO batch_assertions (ok) VALUES (changes() = 1)'),
        audit(c, now, 'stakeholder_email.delay_waived', orgId, 'stakeholder_email', emailId, { stakeholderId }, input.note),
      ], 200, body, now)
      return replay ?? c.json(body)
    } catch (error) {
      const message = databaseMessage(error)
      if (message.includes('batch assertion failed') || message.includes('a removed e-mail cannot change')) {
        throw new ApiError('conflict', "The address's recovery delay changed meanwhile; refresh and try again", undefined, { reason: 'state_changed' })
      }
      throw error
    }
  }))

  routes.post('/:id/emails/:emailId/remove', auditingSelfDealing(deps, async (c) => {
    const input = await readJson(c, api.removeStakeholderEmailRequestSchema)
    const orgId = c.req.param('orgId')!
    const stakeholderId = c.req.param('id')!
    const emailId = c.req.param('emailId')!
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/stakeholders/:id/emails/:emailId/remove', input)
    if (mutation.replay) return mutation.replay
    const stakeholder = await getStakeholder(c.env.DB, orgId, stakeholderId)
    if (!stakeholder) throw notFound('Stakeholder not found')
    await assertNotSelfDealing(c.env.DB, orgId, c.get('auth').user.email ?? '', [stakeholderId])
    const live = (await getEmails(c.env.DB, orgId, stakeholderId)).filter((item) => item.removed_at === null)
    const row = live.find((item) => item.id === emailId)
    if (!row) throw notFound('Stakeholder e-mail not found')
    const now = deps.now()
    const notices = await emailChangeNotices(c, now, {
      orgId, stakeholderId, recipients: live.map((email) => email.email),
      change: 'removed', changedEmail: row.email, operationId: row.id,
    })
    const removed = { ...row, removed_at: now }
    const body = emailJson(await companyDomains(c.env.DB, orgId), stakeholder, removed, await userLabel(c.env.DB, row.added_by))
    const replay = await commitIdempotent(c.env.DB, mutation, [
      c.env.DB.prepare(
        `UPDATE stakeholder_emails SET removed_at = ?, removed_by = ?
         WHERE org_id = ? AND stakeholder_id = ? AND id = ? AND removed_at IS NULL`,
      ).bind(now, c.get('auth').user.id, orgId, stakeholderId, emailId),
      ...notices.statements,
      audit(c, now, 'stakeholder_email.removed', orgId, 'stakeholder_email', emailId, {
        stakeholderId, kind: row.kind, purpose: effectivePurpose(row),
      }, input.reason),
    ], 200, body, now)
    if (replay) return replay
    await deliverSoon({ db: c.env.DB, env: c.env, now: deps.now }, notices.ids, c.env.WAIT_UNTIL)
    return c.json(body)
  }))

  return routes
}
