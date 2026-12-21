import type { OrgAccess, api, engine } from '#shared'
import { loadLedger, stateAt } from '../read/ledger.ts'
import { orgLocalDate, orgSettings } from '../read/org.ts'
import { holderAccess, needsLedger, type HolderAccessRow } from './holder-window.ts'
import { signInNowSql } from './stakeholder-email.ts'

export interface ResolvedOrg {
  id: string
  orgKey: string
  slug: string
  displayName: string
  status: 'active'
  timezone: string
  access: OrgAccess
  pii: boolean
}

export interface PortalMatch {
  orgId: string
  stakeholderId: string
  stakeholderName: string
}

export interface AccessResolution {
  orgAccess: Map<string, ResolvedOrg>
  portalMatches: PortalMatch[]
  /** The active company of the caller's organization, whatever their access to it: where they are seen. */
  companyId: string | null
}

interface OrgRow {
  id: string
  org_key: string
  slug: string
  display_name: string
  status: ResolvedOrg['status']
  timezone: string
  settings: string
}

interface CandidateRow extends HolderAccessRow {
  org_id: string
  stakeholder_name: string
}

/**
 * Resolve the caller's effective permissions inside their one-company console organization: `captable.manage` is
 * read/write administration, `captable.view` read-only administration, and `portfolio.view` the holder view. Someone
 * who administers the company and holds equity in it is matched as a holder too ("My portfolio"), under the same rules.
 *
 * A holder matches each stakeholder with a live address of theirs that signs in now (stakeholder-email.ts): any kind,
 * with a purpose that includes signing in, past its recovery delay, and in the company's e-mail domains only as an
 * individual's own address; and whose access is open by the company's rules (holder-window.ts): not closed, the
 * holder view on, outside counsel only while vested, and `auto` within the holder window while the company has it on.
 * Those rules read the cached replay as of the company's today; if it can't be read, the holder isn't matched.
 */
export async function resolveAccess(
  db: D1Database,
  identity: { permissions: ReadonlySet<api.Permission>; email: string | null; organizationId: string },
  now: number,
): Promise<AccessResolution> {
  const manage = identity.permissions.has('captable.manage')
  const admin = manage || identity.permissions.has('captable.view')
  const orgAccess = new Map<string, ResolvedOrg>()
  const org = await db.prepare(
    `SELECT id, org_key, slug, display_name, status, timezone, settings
     FROM orgs WHERE console_organization_id = ? AND status = 'active'
     ORDER BY created_at, id LIMIT 1`,
  ).bind(identity.organizationId).first<OrgRow>()

  if (org && admin) {
    orgAccess.set(org.id, {
      id: org.id,
      orgKey: org.org_key,
      slug: org.slug,
      displayName: org.display_name,
      status: org.status,
      timezone: org.timezone,
      access: manage ? 'admin_rw' : 'admin_ro',
      pii: true,
    })
  }

  let portalMatches: PortalMatch[] = []
  if (org && identity.email && identity.permissions.has('portfolio.view')) {
    const settings = orgSettings(org.settings)
    const { results } = settings.holderView.off ? { results: [] } : await db.prepare(
      `SELECT DISTINCT s.org_id, s.id, s.display_name AS stakeholder_name, s.portal_access, s.outside_counsel
       FROM stakeholder_emails se
       JOIN stakeholders s ON s.org_id = se.org_id AND s.id = se.stakeholder_id
       JOIN orgs o ON o.id = s.org_id
       WHERE lower(se.email) = lower(?1) AND se.removed_at IS NULL AND ${signInNowSql('?3')}
         AND s.archived_at IS NULL AND s.portal_access <> 'closed' AND o.id = ?2
       ORDER BY s.display_name, s.id`,
    ).bind(identity.email, org.id, now).all<CandidateRow>()
    const today = orgLocalDate(org.timezone, now)
    let state: engine.LedgerState | null = null
    if (results.some((row) => needsLedger(settings, row))) state = await todayState(db, org.id, today)
    portalMatches = results
      .filter((row) => holderAccess(settings, row, state, today) === 'open')
      .map((row) => ({ orgId: row.org_id, stakeholderId: row.id, stakeholderName: row.stakeholder_name }))
  }

  return { orgAccess, portalMatches, companyId: org?.id ?? null }
}

/** The company's replay as of its today, from the ledger cache; null (no access) when it can't be read. */
async function todayState(db: D1Database, orgId: string, today: string): Promise<engine.LedgerState | null> {
  try {
    const ledger = await loadLedger(db, orgId)
    return ledger ? stateAt(ledger, { asOf: today }) : null
  } catch {
    return null
  }
}

export function accessMeetsMinimum(access: OrgAccess, minimum: OrgAccess): boolean {
  const rank: Record<OrgAccess, number> = { admin_ro: 1, admin_rw: 2 }
  return rank[access] >= rank[minimum]
}
