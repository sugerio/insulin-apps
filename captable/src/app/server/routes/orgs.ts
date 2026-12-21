import { api, engine } from '#shared'
import { Hono, type Context } from 'hono'
import { insertAudit } from '../lib/audit.ts'
import { ApiError, clientIp, notFound, readJson, userAgent } from '../lib/http.ts'
import { commitIdempotent, prepareIdempotency } from '../lib/idempotency.ts'
import { companyResourceAssertion, isCompanyResource } from '../lib/documents/visibility.ts'
import { companyFreeze, freezeFactsSql } from '../lib/access/freeze.ts'
import { staffCheck, staffReview, staffReviewView } from '../lib/access/approved-staff.ts'
import { holdStatements } from '../lib/notifications/hold.ts'
import { relayConfig } from '../lib/notifications/relay.ts'
import { sealedValues } from '../lib/sealed-values.ts'
import { orgSettings, type OrgRow as ReadOrgRow } from '../lib/read/org.ts'
import { orgJson as readOrgJson } from '../lib/read/orgs.ts'
import type { AppDeps, AppEnv } from '../types.ts'

interface OrgRow extends ReadOrgRow { ledger_seq: number; ledger_head_hash: string | null }

function output(row: OrgRow, now: number) {
  return readOrgJson(row, { seq: row.ledger_seq, head_hash: row.ledger_head_hash }, true, now)
}

async function getOrg(db: D1Database, id: string): Promise<OrgRow | null> {
  return db.prepare(
    `SELECT o.*, h.seq AS ledger_seq, h.head_hash AS ledger_head_hash, ${freezeFactsSql('o')},
       (SELECT source_system FROM import_runs r WHERE r.org_id = o.id AND r.status = 'committed'
        ORDER BY r.updated_at DESC LIMIT 1) AS import_source
     FROM orgs o JOIN ledger_heads h ON h.org_id = o.id WHERE o.id = ? AND o.status = 'active'`,
  ).bind(id).first<OrgRow>()
}

/**
 * What an edit of the company changed, for its audit event: each field and settings section that moved, with its
 * before and after values. The EIN, the address and the company contact are personal, so only their names are kept.
 */
function orgAuditDetails(current: OrgRow, updated: OrgRow, input: api.PatchOrgRequest): Record<string, unknown> {
  const before = orgSettings(current.settings)
  const after = orgSettings(updated.settings)
  const candidates: Record<string, [unknown, unknown]> = {
    legalName: [current.legal_name, updated.legal_name],
    displayName: [current.display_name, updated.display_name],
    jurisdiction: [current.jurisdiction, updated.jurisdiction],
    incorporationDate: [current.incorporation_date, updated.incorporation_date],
    timezone: [current.timezone, updated.timezone],
    fiscalYearEnd: [current.fiscal_year_end, updated.fiscal_year_end],
    shareUnit: [current.share_unit, updated.share_unit],
  }
  for (const section of ['display', 'portal', 'access', 'expiry', 'dueWork'] as const) {
    if (input.settings?.[section] !== undefined) candidates[`settings.${section}`] = [before[section], after[section]]
  }
  const sent = new Set(Object.keys(input))
  const fields = Object.fromEntries(Object.entries(candidates).filter(([field, [from, to]]) => {
    const top = field.startsWith('settings.') ? 'settings' : field
    return sent.has(top) && JSON.stringify(from) !== JSON.stringify(to)
  }).map(([field, [from, to]]) => [field, { from, to }]))
  const redactedFields = [
    ...(input.ein !== undefined ? ['ein'] : []),
    ...(input.address !== undefined ? ['address'] : []),
    ...(input.settings?.companyContact !== undefined ? ['settings.companyContact'] : []),
  ]
  return { fields, ...(redactedFields.length > 0 ? { redactedFields } : {}) }
}

function audit(c: Context<AppEnv>, now: number, action: string, orgId: string, details: Record<string, unknown>) {
  const auth = c.get('auth')
  return insertAudit(c.env.DB, {
    occurredAt: now,
    orgId,
    actorUserId: auth.user.id,
    actorEmail: auth.user.email,
    authMethod: auth.authMethod,
    action,
    targetType: 'organization',
    targetId: orgId,
    result: 'success',
    ip: clientIp(c),
    userAgent: userAgent(c),
    details,
  })
}

export function orgRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>()

  routes.post('/', async (c) => {
    if (!c.get('auth').fullAccess) {
      throw new ApiError('forbidden', 'Someone who can record changes must set up the company')
    }
    const input = await readJson(c, api.createOrgRequestSchema)
    const mutation = await prepareIdempotency(c, 'global', 'POST /api/orgs', input)
    if (mutation.replay) return mutation.replay
    const consoleOrganizationId = c.get('auth').consoleOrganizationId
    const existing = await c.env.DB.prepare(
      "SELECT id FROM orgs WHERE console_organization_id = ? AND status = 'active' LIMIT 1",
    ).bind(consoleOrganizationId).first()
    if (existing) {
      throw new ApiError('conflict', 'This app already has a company', undefined, { reason: 'state_changed' })
    }
    const now = deps.now()
    const id = crypto.randomUUID()
    const settings = api.orgSettingsSchema.parse({ ...api.DEFAULT_ORG_SETTINGS, ...input.settings })
    const genesis = engine.genesisHash(id)
    const row: OrgRow = {
      id, console_organization_id: consoleOrganizationId,
      org_key: input.orgKey, slug: input.orgKey, status: 'active',
      legal_name: input.legalName, display_name: input.displayName, entity_type: 'C_CORPORATION',
      jurisdiction: input.jurisdiction ?? 'US-DE', incorporation_date: input.incorporationDate ?? null,
      timezone: input.timezone, currency: input.currency ?? 'USD', fiscal_year_end: input.fiscalYearEnd ?? '12-31',
      ein: input.ein ?? null, address: input.address ? JSON.stringify(input.address) : null,
      share_unit: input.shareUnit ?? '1', settings: JSON.stringify(settings), version: 1,
      created_at: now, updated_at: now, pulley_id: null, import_source: null,
      ledger_seq: 0, ledger_head_hash: null,
    }
    const body = output(row, now)
    try {
      const replay = await commitIdempotent(c.env.DB, mutation, [
        c.env.DB.prepare(
          `UPDATE orgs SET status = 'archived', version = version + 1, updated_at = ?
           WHERE console_organization_id = ? AND status = 'importing' AND EXISTS (
             SELECT 1 FROM import_runs r WHERE r.org_id = orgs.id
               AND r.console_organization_id = ?
               AND (r.status = 'failed' OR (r.attempt_expires_at IS NOT NULL AND r.attempt_expires_at <= ?))
           )`,
        ).bind(now, consoleOrganizationId, consoleOrganizationId, now),
        c.env.DB.prepare(
          `INSERT INTO orgs
           (id, console_organization_id, org_key, slug, status, legal_name, display_name, entity_type, jurisdiction, incorporation_date,
            timezone, currency, fiscal_year_end, ein, address, share_unit, settings, version, created_at, updated_at)
           SELECT ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?
           WHERE NOT EXISTS (
             SELECT 1 FROM orgs WHERE console_organization_id = ? AND status <> 'archived'
           )`,
        ).bind(id, consoleOrganizationId, row.org_key, row.slug, row.legal_name, row.display_name, row.entity_type, row.jurisdiction,
          row.incorporation_date, row.timezone, row.currency, row.fiscal_year_end, row.ein, row.address,
          row.share_unit, row.settings, now, now, consoleOrganizationId),
        c.env.DB.prepare(
          `INSERT INTO batch_assertions (ok)
           SELECT changes() = 1 AND (
             SELECT COUNT(*) FROM orgs WHERE console_organization_id = ? AND status <> 'archived'
           ) = 1`,
        ).bind(consoleOrganizationId),
        c.env.DB.prepare(
          'INSERT INTO ledger_heads (org_id, seq, genesis_hash, head_hash, updated_at) VALUES (?, 0, ?, NULL, ?)',
        ).bind(id, genesis, now),
        audit(c, now, 'organization.created', id, { orgKey: row.org_key }),
      ], 201, body, now)
      return replay ?? c.json(body, 201)
    } catch (error) {
      if (error instanceof Error && (
        error.message.toLowerCase().includes('unique constraint failed')
        || error.message.toLowerCase().includes('batch assertion failed')
      )) {
        const importing = await c.env.DB.prepare(
          `SELECT 1 FROM orgs WHERE console_organization_id = ? AND status = 'importing' AND EXISTS (
             SELECT 1 FROM import_runs r WHERE r.org_id = orgs.id
               AND r.console_organization_id = ? AND r.status <> 'failed'
               AND (r.attempt_expires_at IS NULL OR r.attempt_expires_at > ?)
           ) LIMIT 1`,
        ).bind(consoleOrganizationId, consoleOrganizationId, now).first()
        if (importing) {
          throw new ApiError('conflict', 'A company import is already running. Wait for it to finish before setting up a company.', undefined, {
            reason: 'state_changed',
          })
        }
        throw new ApiError('conflict', 'This app already has a company', undefined, { reason: 'state_changed' })
      }
      throw error
    }
  })

  routes.patch('/:orgId', async (c) => {
    const input = await readJson(c, api.patchOrgRequestSchema)
    const orgId = c.req.param('orgId')!
    const mutation = await prepareIdempotency(c, orgId, 'PATCH /api/orgs/:orgId', input)
    if (mutation.replay) return mutation.replay
    const current = await getOrg(c.env.DB, orgId)
    if (!current) throw notFound('Company not found')
    if (current.version !== input.version) {
      throw new ApiError('conflict', 'The company changed; refresh and try again', undefined, { reason: 'stale_version' })
    }
    if (input.shareUnit !== undefined && input.shareUnit !== current.share_unit && current.ledger_seq > 0) {
      throw new ApiError('invariant_violation', 'The share unit cannot change after the ledger is populated')
    }
    const settings = api.orgSettingsSchema.parse({ ...orgSettings(current.settings), ...input.settings })
    // Automatic expiry cancels options and warrants without review: only an app admin turns it on (here, or by confirming
    // an expiry run). Anyone who records changes may turn it back to report-only.
    if (settings.expiry.mode === 'automatic' && orgSettings(current.settings).expiry.mode !== 'automatic' && !c.get('auth').appAdmin) {
      throw new ApiError('forbidden', 'Only an app admin turns on automatic expiry')
    }
    // The company's e-mail domains decide which addresses sign members in as whom.
    if (JSON.stringify(settings.access) !== JSON.stringify(orgSettings(current.settings).access) && !c.get('auth').appAdmin) {
      throw new ApiError('forbidden', "Only an app admin changes the company's e-mail domains")
    }
    const resourceIds = [...new Set([
      settings.portal.noticeFormDocumentId,
      settings.portal.privacyNoticeDocumentId,
    ].filter((id): id is string => id !== null))]
    for (const documentId of resourceIds) {
      if (!await isCompanyResource(c.env.DB, orgId, documentId)) {
        throw new ApiError('invariant_violation', 'Portal documents must be published company resources', undefined, {
          violations: [{ code: 'COMPANY_RESOURCE_REQUIRED', message: 'Publish the document to all holders first' }],
        })
      }
    }
    const updated: OrgRow = {
      ...current,
      legal_name: input.legalName ?? current.legal_name,
      display_name: input.displayName ?? current.display_name,
      jurisdiction: input.jurisdiction ?? current.jurisdiction,
      incorporation_date: input.incorporationDate === undefined ? current.incorporation_date : input.incorporationDate,
      timezone: input.timezone ?? current.timezone,
      fiscal_year_end: input.fiscalYearEnd ?? current.fiscal_year_end,
      ein: input.ein === undefined ? current.ein : input.ein,
      address: input.address === undefined ? current.address : input.address === null ? null : JSON.stringify(input.address),
      share_unit: input.shareUnit ?? current.share_unit,
      settings: JSON.stringify(settings),
      version: current.version + 1,
    }
    const now = deps.now()
    const body = output(updated, now)
    try {
      const replay = await commitIdempotent(c.env.DB, mutation, [
        c.env.DB.prepare(
          `UPDATE orgs SET legal_name = ?, display_name = ?, jurisdiction = ?, incorporation_date = ?, timezone = ?,
           fiscal_year_end = ?, ein = ?, address = ?, share_unit = ?, settings = ?, version = ?, updated_at = ?
           WHERE id = ?`,
        ).bind(updated.legal_name, updated.display_name, updated.jurisdiction, updated.incorporation_date,
          updated.timezone, updated.fiscal_year_end, updated.ein, updated.address, updated.share_unit,
          updated.settings, updated.version, now, orgId),
        ...resourceIds.map((documentId) => companyResourceAssertion(c.env.DB, orgId, documentId)),
        audit(c, now, 'organization.updated', orgId, orgAuditDetails(current, updated, input)),
      ], 200, body, now)
      return replay ?? c.json(body)
    } catch (error) {
      if (error instanceof Error && error.message.toLowerCase().includes('batch assertion failed')) {
        throw new ApiError('conflict', 'A portal document changed; refresh and try again', undefined, {
          reason: 'state_changed',
        })
      }
      throw error
    }
  })

  // The kill switches, an app admin's. The incident freeze: nobody records changes, due items wait and no mail is sent
  // until it is lifted; the route guard lets this route through while the company is frozen. The holder-mail hold:
  // mail to holders waits for an app admin to release it; turning it on holds every holder message not yet sent. The
  // holder view: while off, no holder is matched, so nobody sees their holdings (admins still preview them).
  routes.post('/:orgId/kill-switches', async (c) => {
    const input = await readJson(c, api.killSwitchesRequestSchema)
    const orgId = c.req.param('orgId')!
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/kill-switches', input)
    if (mutation.replay) return mutation.replay
    const current = await getOrg(c.env.DB, orgId)
    if (!current) throw notFound('Company not found')
    if (current.version !== input.version) {
      throw new ApiError('conflict', 'The company changed; refresh and try again', undefined, { reason: 'stale_version' })
    }
    const before = orgSettings(current.settings)
    const settings = {
      ...before,
      incident: { readOnly: input.incidentReadOnly ?? before.incident.readOnly },
      notifications: { hold: input.holderMailHold ?? before.notifications.hold },
      holderView: { off: input.holderViewOff ?? before.holderView.off },
    }
    const updated: OrgRow = { ...current, settings: JSON.stringify(settings), version: current.version + 1 }
    const now = deps.now()
    const body = output(updated, now)
    const summary = [
      settings.incident.readOnly === before.incident.readOnly ? null : settings.incident.readOnly ? 'Records frozen for an incident' : 'Incident freeze lifted',
      settings.notifications.hold === before.notifications.hold ? null : settings.notifications.hold ? 'Holder mail held' : 'Holder-mail hold turned off',
      settings.holderView.off === before.holderView.off ? null : settings.holderView.off ? 'Holder view turned off' : 'Holder view turned on',
    ].filter((part): part is string => part !== null).join('; ') || 'No change'
    const replay = await commitIdempotent(c.env.DB, mutation, [
      c.env.DB.prepare('UPDATE orgs SET settings = ?, version = ?, updated_at = ? WHERE id = ?')
        .bind(updated.settings, updated.version, now, orgId),
      ...(settings.notifications.hold && !before.notifications.hold ? holdStatements(c.env.DB, orgId, now) : []),
      audit(c, now, 'system.kill_switch_changed', orgId, {
        summary,
        ...(input.incidentReadOnly === undefined ? {} : { incidentReadOnly: { from: before.incident.readOnly, to: settings.incident.readOnly } }),
        ...(input.holderMailHold === undefined ? {} : { holderMailHold: { from: before.notifications.hold, to: settings.notifications.hold } }),
        ...(input.holderViewOff === undefined ? {} : { holderViewOff: { from: before.holderView.off, to: settings.holderView.off } }),
      }),
    ], 200, body, now)
    return replay ?? c.json(body)
  })

  // The System page: the scheduled work, the freeze and the checks, for an app admin.
  routes.get('/:orgId/system', async (c) => {
    const orgId = c.req.param('orgId')!
    const db = c.env.DB
    const current = await getOrg(db, orgId)
    if (!current) throw notFound('Company not found')
    const settings = orgSettings(current.settings)
    const now = deps.now()
    const [jobs, companyJobs, checkpoint, verification, mail] = await db.batch([
      db.prepare("SELECT job, last_started_at, last_finished_at, last_status FROM job_cursors WHERE org_id = ''"),
      db.prepare('SELECT job, last_local_date, last_finished_at, last_status, last_error FROM job_cursors WHERE org_id = ?').bind(orgId),
      db.prepare('SELECT local_date, seq, head_hash, created_at FROM ledger_checkpoints WHERE org_id = ? ORDER BY id DESC LIMIT 1').bind(orgId),
      db.prepare('SELECT kind, ok, ledger_seq, checks, created_at FROM ledger_verifications WHERE org_id = ? ORDER BY id DESC LIMIT 1').bind(orgId),
      db.prepare(
        `SELECT COALESCE(SUM(status = 'held'), 0) AS held,
           COALESCE(SUM(status IN ('queued', 'sending') OR (status = 'failed' AND next_attempt_at IS NOT NULL)), 0) AS queued,
           COALESCE(SUM(status = 'failed' AND next_attempt_at IS NULL), 0) AS failed,
           COALESCE(SUM(status = 'sent' AND sent_at > ?2), 0) AS sent
         FROM notifications WHERE org_id = ?1`,
      ).bind(orgId, now - 86_400_000),
    ])
    type JobRow = { job: string; last_started_at: number | null; last_finished_at: number | null; last_status: api.JobStatus | null }
    type CompanyJobRow = { job: string; last_local_date: string | null; last_finished_at: number | null; last_status: api.JobStatus | null; last_error: string | null }
    const appRuns = new Map((jobs!.results as JobRow[]).map((row) => [row.job, row]))
    const companyRuns = new Map((companyJobs!.results as CompanyJobRow[]).map((row) => [row.job, row]))
    const companyJob = (job: api.SystemJob | 'delivery-digest') => {
      const row = companyRuns.get(job)
      return { lastLocalDate: row?.last_local_date ?? null, lastFinishedAt: row?.last_finished_at ?? null, lastStatus: row?.last_status ?? null, lastError: row?.last_error ?? null }
    }
    const lastCheckpoint = (checkpoint!.results as { local_date: string; seq: number; head_hash: string | null; created_at: number }[])[0]
    const lastVerification = (verification!.results as { kind: 'daily' | 'on_demand'; ok: number; ledger_seq: number; checks: string; created_at: number }[])[0]
    const checks = lastVerification ? JSON.parse(lastVerification.checks) as api.LedgerVerification['checks'] : []
    const status: api.SystemStatus = {
      orgId,
      frozen: await companyFreeze(db, orgId, now),
      dueWorkOnTick: settings.dueWork.onTick,
      jobs: api.SYSTEM_JOBS.map((job) => {
        const row = appRuns.get(job)
        return { job, lastStartedAt: row?.last_started_at ?? null, lastFinishedAt: row?.last_finished_at ?? null, lastStatus: row?.last_status ?? null }
      }),
      dueWork: companyJob('due-work'),
      dailyChecks: companyJob('daily-checks'),
      deliveryDigest: companyJob('delivery-digest'),
      outbox: (() => {
        const counts = (mail!.results as { held: number; queued: number; failed: number; sent: number }[])[0]!
        return {
          held: counts.held, queued: counts.queued, failed: counts.failed, sentLastDay: counts.sent,
          hold: settings.notifications.hold, relay: relayConfig(c.env) !== null,
        }
      })(),
      lastCheckpoint: lastCheckpoint
        ? { localDate: lastCheckpoint.local_date, ledgerSeq: lastCheckpoint.seq, ledgerHeadHash: lastCheckpoint.head_hash, createdAt: lastCheckpoint.created_at }
        : null,
      lastVerification: lastVerification
        ? {
          kind: lastVerification.kind,
          checkedAt: lastVerification.created_at,
          ok: lastVerification.ok === 1,
          ledgerSeq: lastVerification.ledger_seq,
          failedChecks: checks.filter((check) => !check.ok).map((check) => check.name),
          problems: checks.flatMap((check) => check.problems),
        }
        : null,
      sealedValues: await sealedValues(db, c.env.CAPTABLE_SEAL_KEY),
    }
    return c.json(api.systemStatusSchema.parse(status))
  })

  // The approved staff list (lib/access/approved-staff.ts), an app admin's: the list, and the people seen with staff
  // access with how each compares with it.
  routes.get('/:orgId/approved-staff', async (c) => {
    const orgId = c.req.param('orgId')!
    return c.json(api.approvedStaffSchema.parse(staffReviewView(orgId, await staffReview(c.env.DB, orgId))))
  })

  // Replaces the list, in a browser, also while the company is frozen. The first save turns the check on. An entry kept
  // keeps the platform id bound to it; nobody is sent a notice for the save itself: the people it leaves unapproved are
  // listed under Needs attention at once, and the notice follows the next time each is seen.
  routes.post('/:orgId/approved-staff', async (c) => {
    const input = await readJson(c, api.saveApprovedStaffRequestSchema)
    const orgId = c.req.param('orgId')!
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/approved-staff', input)
    if (mutation.replay) return mutation.replay
    const db = c.env.DB
    const before = await staffReview(db, orgId)
    if (before.version !== input.version) {
      throw new ApiError('conflict', 'The approved staff list changed; refresh and try again', undefined, { reason: 'stale_version' })
    }
    const now = deps.now()
    const previous = new Map(before.entries.map((entry) => [entry.email, entry]))
    const entries = input.entries
      .map((entry) => ({ email: entry.email, app_role: entry.appRole, org_role: entry.orgRole, user_id: previous.get(entry.email)?.user_id ?? null }))
      .sort((a, b) => a.email.localeCompare(b.email))
    const listed = new Set(entries.map((entry) => entry.email))
    const added = entries.filter((entry) => !previous.has(entry.email)).length
    const removed = before.entries.filter((entry) => !listed.has(entry.email)).length
    const changed = entries.filter((entry) => {
      const old = previous.get(entry.email)
      return old !== undefined && (old.app_role !== entry.app_role || old.org_role !== entry.org_role)
    }).length
    const body = staffReviewView(orgId, {
      enabled: true,
      version: before.version + 1,
      updatedAt: now,
      entries,
      people: before.people.map((row) => ({ ...row, check: staffCheck(true, entries, row) })),
    })
    const auth = c.get('auth')
    const replay = await commitIdempotent(db, mutation, [
      db.prepare(
        `INSERT INTO approved_staff_lists (org_id, version, updated_by, updated_at) VALUES (?1, 1, ?3, ?4)
         ON CONFLICT (org_id) DO UPDATE SET version = approved_staff_lists.version + 1, updated_by = excluded.updated_by,
           updated_at = excluded.updated_at
         WHERE approved_staff_lists.version = ?2`,
      ).bind(orgId, input.version, auth.user.id, now),
      // Two admins saving at once: the second finds the version moved, and nothing of it is written.
      db.prepare('INSERT INTO batch_assertions (ok) VALUES (changes() = 1)'),
      db.prepare(
        "DELETE FROM approved_staff WHERE org_id = ?1 AND email NOT IN (SELECT json_extract(value, '$.email') FROM json_each(?2))",
      ).bind(orgId, JSON.stringify(entries)),
      db.prepare(
        `INSERT INTO approved_staff (org_id, email, app_role, org_role, user_id, created_at, updated_at)
         SELECT ?1, json_extract(value, '$.email'), json_extract(value, '$.app_role'), json_extract(value, '$.org_role'), NULL, ?3, ?3
         FROM json_each(?2) WHERE true
         ON CONFLICT (org_id, email) DO UPDATE SET app_role = excluded.app_role, org_role = excluded.org_role, updated_at = excluded.updated_at
         WHERE approved_staff.app_role IS NOT excluded.app_role OR approved_staff.org_role IS NOT excluded.org_role`,
      ).bind(orgId, JSON.stringify(entries), now),
      audit(c, now, 'approved_staff.saved', orgId, {
        summary: before.enabled
          ? `Approved staff list saved: ${added} added, ${removed} removed, ${changed} changed`
          : `Approved staff list saved, and the check turned on: ${entries.length} listed`,
        entries: entries.length, added, removed, changed, ...(before.enabled ? {} : { checkTurnedOn: true }),
      }),
    ], 200, body, now).catch((error: unknown) => {
      if (error instanceof Error && error.message.toLowerCase().includes('batch assertion failed')) {
        throw new ApiError('conflict', 'The approved staff list changed; refresh and try again', undefined, { reason: 'stale_version' })
      }
      throw error
    })
    return replay ?? c.json(body)
  })

  return routes
}
