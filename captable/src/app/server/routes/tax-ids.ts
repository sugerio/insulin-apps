import { api } from '#shared'
import { Hono, type Context } from 'hono'
import { isSelfDealing } from '../lib/access/self-dealing.ts'
import { insertAudit, type AuditEntry } from '../lib/audit.ts'
import { sha256Hex } from '../lib/crypto.ts'
import { ApiError, clientIp, forbidden, notFound, readJson, userAgent } from '../lib/http.ts'
import { commitIdempotent, prepareIdempotency } from '../lib/idempotency.ts'
import { refuseFrozenCompany } from '../middleware/route-guard.ts'
import { taxIdJson, taxIdRing, taxIdStatement, tinRequestDigest, type TaxIdRow } from '../lib/tax/tax-ids.ts'
import type { AppDeps, AppEnv } from '../types.ts'

// Form 3921's inputs (docs/architecture.md, Form 3921): holders' tax ids, the company's tax settings and holders'
// consent to electronic statements. Tax ids come three ways, all in a browser: an app admin types one on the
// stakeholder's page, imports a CSV the browser parsed (no file is sent or kept), or the holder enters their own. Each
// is sealed (lib/tax/tax-ids.ts); every read and audit row carries the last four digits at most.

interface SettingsRow {
  org_id: string
  box6: string | null
  disclosure_text: string | null
  disclosure_version: string | null
  disclosure_sha256: string | null
  version: number
}

export async function taxSettings(db: D1Database, orgId: string): Promise<api.TaxSettings> {
  const row = await db.prepare('SELECT * FROM company_tax_settings WHERE org_id = ?').bind(orgId).first<SettingsRow>()
  return {
    box6: row?.box6 ? JSON.parse(row.box6) as api.TaxSettings['box6'] : null,
    disclosure: row?.disclosure_text ? { text: row.disclosure_text, version: row.disclosure_version!, sha256: row.disclosure_sha256! } : null,
    version: row?.version ?? 0,
  }
}

function audit(c: Context<AppEnv>, now: number, orgId: string, action: string, targetType: string, targetId: string, details: Record<string, unknown>): AuditEntry {
  const auth = c.get('auth')
  return {
    occurredAt: now, orgId, actorUserId: auth.user.id, actorEmail: auth.user.email, authMethod: auth.authMethod, action,
    targetType, targetId, result: 'success', ip: clientIp(c), userAgent: userAgent(c), details,
  }
}

const activeOrg = (db: D1Database, orgId: string) =>
  db.prepare("INSERT INTO batch_assertions (ok) SELECT EXISTS (SELECT 1 FROM orgs WHERE id = ? AND status = 'active')").bind(orgId)

async function stakeholderOf(db: D1Database, orgId: string, id: string): Promise<{ id: string; address: string | null }> {
  if (!api.uuidSchema.safeParse(id).success) throw notFound('Stakeholder not found')
  const row = await db.prepare('SELECT id, address FROM stakeholders WHERE org_id = ? AND id = ? AND merged_into_id IS NULL').bind(orgId, id).first<{ id: string; address: string | null }>()
  if (!row) throw notFound('Stakeholder not found')
  return row
}

/** An admin never records their own tax id or address through the admin routes: they enter it as a holder. */
async function selfDealing(c: Context<AppEnv>, orgId: string, stakeholderId: string): Promise<boolean> {
  const email = c.get('auth').user.email
  return email !== null && await isSelfDealing(c.env.DB, orgId, email, [stakeholderId])
}

export function taxIdRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>()

  routes.get('/stakeholders/:id/tax-id', async (c) => {
    const orgId = c.req.param('orgId')!
    const stakeholder = await stakeholderOf(c.env.DB, orgId, c.req.param('id')!)
    const row = await c.env.DB.prepare('SELECT kind, last4, source, set_at FROM stakeholder_tax_ids WHERE org_id = ? AND stakeholder_id = ?')
      .bind(orgId, stakeholder.id).first<Pick<TaxIdRow, 'kind' | 'last4' | 'source' | 'set_at'>>()
    return c.json(api.stakeholderTaxIdResponseSchema.parse({ taxId: row ? taxIdJson(row) : null }), 200, { 'Cache-Control': 'no-store' })
  })

  routes.put('/stakeholders/:id/tax-id', async (c) => {
    const orgId = c.req.param('orgId')!
    const stakeholder = await stakeholderOf(c.env.DB, orgId, c.req.param('id')!)
    const body = await readJson(c, api.setTaxIdRequestSchema)
    if (await selfDealing(c, orgId, stakeholder.id)) throw new ApiError('self_dealing', 'Enter your own tax id in My portfolio, as a holder')
    const ring = await taxIdRing(c.env.CAPTABLE_SEAL_KEY)
    // The receipt's request hash covers the number only through a keyed digest.
    const mutation = await prepareIdempotency(c, orgId, 'PUT /api/orgs/:orgId/stakeholders/:id/tax-id', { stakeholder: stakeholder.id, kind: body.kind, tin: await tinRequestDigest(ring, orgId, body.tin) })
    if (mutation.replay) return mutation.replay
    const now = deps.now()
    const last4 = api.normalizedTin(body.tin).slice(5)
    const answer = { taxId: { kind: body.kind, last4, source: 'admin' as const, setAt: now } }
    const replay = await commitIdempotent(c.env.DB, mutation, [
      activeOrg(c.env.DB, orgId),
      await taxIdStatement(c.env.DB, ring, { orgId, stakeholderId: stakeholder.id, kind: body.kind, tin: body.tin, source: 'admin', userId: c.get('auth').user.id, now }),
      insertAudit(c.env.DB, audit(c, now, orgId, 'tax_id.set', 'stakeholder', stakeholder.id, { kind: body.kind, last4, source: 'admin' })),
    ], 200, answer, now)
    return replay ?? c.json(answer, 200, { 'Cache-Control': 'no-store' })
  })

  routes.post('/tax-ids/import', async (c) => {
    const orgId = c.req.param('orgId')!
    const body = await readJson(c, api.importTaxIdsRequestSchema)
    const ring = await taxIdRing(c.env.CAPTABLE_SEAL_KEY)
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/tax-ids/import', {
      rows: await Promise.all(body.rows.map(async (row) => ({ ...row, tin: await tinRequestDigest(ring, orgId, row.tin) }))),
    })
    if (mutation.replay) return mutation.replay
    const now = deps.now()
    const { results: people } = await c.env.DB.prepare('SELECT id, address FROM stakeholders WHERE org_id = ? AND merged_into_id IS NULL')
      .bind(orgId).all<{ id: string; address: string | null }>()
    const byId = new Map(people.map((row) => [row.id, row]))
    const { results: emails } = await c.env.DB.prepare("SELECT lower(email) AS email, stakeholder_id FROM stakeholder_emails WHERE org_id = ? AND removed_at IS NULL AND kind = 'self'")
      .bind(orgId).all<{ email: string; stakeholder_id: string }>()
    const byEmail = new Map<string, Set<string>>()
    for (const row of emails) byEmail.set(row.email, (byEmail.get(row.email) ?? new Set()).add(row.stakeholder_id))
    const refused: { line: number; message: string }[] = []
    const statements: D1PreparedStatement[] = [activeOrg(c.env.DB, orgId)]
    const seen = new Set<string>()
    let saved = 0, addressesSaved = 0
    for (const row of body.rows) {
      const kind = api.taxIdKindSchema.safeParse(row.kind.trim().toUpperCase())
      if (!kind.success) { refused.push({ line: row.line, message: 'The kind is SSN or ITIN' }); continue }
      // The message never repeats the number.
      const problem = api.tinProblem(kind.data, row.tin)
      if (problem) { refused.push({ line: row.line, message: problem }); continue }
      const matches = api.uuidSchema.safeParse(row.stakeholder).success
        ? (byId.has(row.stakeholder) ? [row.stakeholder] : [])
        : [...(byEmail.get(row.stakeholder.toLowerCase()) ?? [])]
      if (matches.length === 0) { refused.push({ line: row.line, message: 'No stakeholder has this e-mail address or id' }); continue }
      if (matches.length > 1) { refused.push({ line: row.line, message: 'More than one stakeholder has this e-mail address: use the stakeholder id' }); continue }
      const stakeholderId = matches[0]!
      if (seen.has(stakeholderId)) { refused.push({ line: row.line, message: 'This stakeholder is on an earlier line' }); continue }
      if (await selfDealing(c, orgId, stakeholderId)) { refused.push({ line: row.line, message: 'This is your own record: enter your tax id in My portfolio' }); continue }
      seen.add(stakeholderId)
      const last4 = api.normalizedTin(row.tin).slice(5)
      statements.push(
        await taxIdStatement(c.env.DB, ring, { orgId, stakeholderId, kind: kind.data, tin: row.tin, source: 'csv', userId: c.get('auth').user.id, now }),
        insertAudit(c.env.DB, audit(c, now, orgId, 'tax_id.set', 'stakeholder', stakeholderId, { kind: kind.data, last4, source: 'csv' })),
      )
      saved += 1
      if (row.address && JSON.stringify(row.address) !== byId.get(stakeholderId)?.address) {
        // An ordinary stakeholder edit, audited as one.
        statements.push(
          c.env.DB.prepare('UPDATE stakeholders SET address = ?, version = version + 1, updated_at = ? WHERE org_id = ? AND id = ?')
            .bind(JSON.stringify(row.address), now, orgId, stakeholderId),
          insertAudit(c.env.DB, audit(c, now, orgId, 'stakeholder.updated', 'stakeholder', stakeholderId, { fields: ['address'], source: 'tax id import' })),
        )
        addressesSaved += 1
      }
    }
    const answer = api.importTaxIdsResponseSchema.parse({ saved, addressesSaved, refused })
    const replay = await commitIdempotent(c.env.DB, mutation, statements, 200, answer, now)
    return replay ?? c.json(answer, 200, { 'Cache-Control': 'no-store' })
  })

  routes.get('/tax-settings', async (c) => c.json(api.taxSettingsSchema.parse(await taxSettings(c.env.DB, c.req.param('orgId')!))))

  routes.put('/tax-settings', async (c) => {
    const orgId = c.req.param('orgId')!
    const body = await readJson(c, api.saveTaxSettingsRequestSchema)
    const mutation = await prepareIdempotency(c, orgId, 'PUT /api/orgs/:orgId/tax-settings', body)
    if (mutation.replay) return mutation.replay
    const current = await taxSettings(c.env.DB, orgId)
    if (current.version !== body.version) throw new ApiError('conflict', 'The tax settings changed meanwhile; reload them and try again', undefined, { reason: 'stale_version' })
    const now = deps.now()
    const sha256 = body.disclosure ? await sha256Hex(`${body.disclosure.version}\n${body.disclosure.text}`) : null
    const answer: api.TaxSettings = {
      box6: body.box6, disclosure: body.disclosure ? { ...body.disclosure, sha256: sha256! } : null, version: body.version + 1,
    }
    const replay = await commitIdempotent(c.env.DB, mutation, [
      activeOrg(c.env.DB, orgId),
      c.env.DB.prepare(
        `INSERT INTO company_tax_settings (org_id, box6, disclosure_text, disclosure_version, disclosure_sha256, version, updated_by, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT (org_id) DO UPDATE SET box6 = ?2, disclosure_text = ?3, disclosure_version = ?4, disclosure_sha256 = ?5,
           version = ?6, updated_by = ?7, updated_at = ?8 WHERE company_tax_settings.version = ?9`,
      ).bind(orgId, body.box6 ? JSON.stringify(body.box6) : null, body.disclosure?.text ?? null, body.disclosure?.version ?? null, sha256,
        body.version + 1, c.get('auth').user.id, now, body.version),
      c.env.DB.prepare('INSERT INTO batch_assertions (ok) VALUES (changes() = 1)'),
      insertAudit(c.env.DB, audit(c, now, orgId, 'tax_settings.saved', 'org', orgId, {
        box6: body.box6 !== null, disclosureVersion: body.disclosure?.version ?? null,
      })),
    ], 200, answer, now)
    return replay ?? c.json(answer)
  })

  return routes
}

/** The holder's matches in a company: their own stakeholder records there. */
function matchesIn(c: Context<AppEnv>, orgId: string): string[] {
  const ids = c.get('auth').portalMatches.filter((match) => match.orgId === orgId).map((match) => match.stakeholderId)
  if (ids.length === 0) throw notFound()
  return ids
}

/**
 * The holder's own records among their matches: an individual's, by the address that is theirs. A record they sign in
 * for as its contact or representative is someone else's, whose tax id and consent aren't theirs to give.
 */
async function ownRecordsIn(c: Context<AppEnv>, orgId: string): Promise<string[]> {
  const ids = matchesIn(c, orgId)
  const { results } = await c.env.DB.prepare(
    `SELECT DISTINCT s.id FROM stakeholder_emails se JOIN stakeholders s ON s.org_id = se.org_id AND s.id = se.stakeholder_id
     WHERE se.org_id = ? AND lower(se.email) = lower(?) AND se.kind = 'self' AND se.removed_at IS NULL AND s.kind = 'individual'
       AND s.id IN (SELECT value FROM json_each(?))`,
  ).bind(orgId, c.get('auth').user.email, JSON.stringify(ids)).all<{ id: string }>()
  if (results.length === 0) throw forbidden('Only a holder enters their own tax details: the company records them for the holders you represent')
  return results.map((row) => row.id)
}

export function portalTaxRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>()

  routes.get('/orgs/:orgId/tax', async (c) => {
    if (!c.get('config').portalEnabled) throw notFound()
    const orgId = c.req.param('orgId')!
    // One JSON value for every record they match, which may be more than D1 binds.
    const ids = JSON.stringify(matchesIn(c, orgId))
    const tin = await c.env.DB.prepare(`SELECT kind, last4 FROM stakeholder_tax_ids WHERE org_id = ? AND stakeholder_id IN (SELECT value FROM json_each(?)) ORDER BY set_at DESC LIMIT 1`)
      .bind(orgId, ids).first<{ kind: api.TaxIdKind; last4: string }>()
    const settings = await taxSettings(c.env.DB, orgId)
    const consent = await c.env.DB.prepare(
      `SELECT action, disclosure_version, disclosure_sha256, created_at FROM tax_form_consents WHERE org_id = ? AND stakeholder_id IN (SELECT value FROM json_each(?)) ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    ).bind(orgId, ids).first<{ action: 'consent' | 'withdraw'; disclosure_version: string | null; disclosure_sha256: string | null; created_at: number }>()
    const { results: forms } = await c.env.DB.prepare(
      `SELECT id, tax_year, corrects_id, copy_b_document_id, issued_at FROM tax_form_records
       WHERE org_id = ? AND stakeholder_id IN (SELECT value FROM json_each(?)) AND status IN ('issued', 'superseded') ORDER BY tax_year DESC, issued_at DESC`,
    ).bind(orgId, ids).all<{ id: string; tax_year: number; corrects_id: string | null; copy_b_document_id: string | null; issued_at: number | null }>()
    return c.json(api.portalTaxSchema.parse({
      taxId: tin ? { kind: tin.kind, last4: tin.last4 } : null,
      disclosure: settings.disclosure,
      consent: consent ? {
        given: consent.action === 'consent', at: consent.created_at, disclosureVersion: consent.disclosure_version ?? '',
        current: consent.action === 'consent' && consent.disclosure_sha256 !== null && consent.disclosure_sha256 === settings.disclosure?.sha256,
      } : null,
      forms: forms.map((row) => ({ id: row.id, taxYear: row.tax_year, corrected: row.corrects_id !== null, documentId: row.copy_b_document_id, issuedAt: row.issued_at })),
    }), 200, { 'Cache-Control': 'no-store' })
  })

  routes.put('/orgs/:orgId/tax-id', async (c) => {
    if (!c.get('config').portalEnabled) throw notFound()
    const orgId = c.req.param('orgId')!
    const ids = await ownRecordsIn(c, orgId)
    await refuseFrozenCompany(c, deps, orgId)
    const body = await readJson(c, api.setTaxIdRequestSchema)
    const ring = await taxIdRing(c.env.CAPTABLE_SEAL_KEY)
    const mutation = await prepareIdempotency(c, orgId, 'PUT /api/portal/orgs/:orgId/tax-id', { kind: body.kind, tin: await tinRequestDigest(ring, orgId, body.tin) })
    if (mutation.replay) return mutation.replay
    const now = deps.now()
    const last4 = api.normalizedTin(body.tin).slice(5)
    const statements = [activeOrg(c.env.DB, orgId)]
    for (const stakeholderId of ids) {
      statements.push(
        await taxIdStatement(c.env.DB, ring, { orgId, stakeholderId, kind: body.kind, tin: body.tin, source: 'holder', userId: c.get('auth').user.id, now }),
        insertAudit(c.env.DB, audit(c, now, orgId, 'tax_id.set', 'stakeholder', stakeholderId, { kind: body.kind, last4, source: 'holder' })),
      )
    }
    const answer = { taxId: { kind: body.kind, last4 } }
    const replay = await commitIdempotent(c.env.DB, mutation, statements, 200, answer, now)
    return replay ?? c.json(answer, 200, { 'Cache-Control': 'no-store' })
  })

  routes.post('/orgs/:orgId/tax-consent', async (c) => {
    if (!c.get('config').portalEnabled) throw notFound()
    const orgId = c.req.param('orgId')!
    const ids = await ownRecordsIn(c, orgId)
    await refuseFrozenCompany(c, deps, orgId)
    const body = await readJson(c, api.taxConsentRequestSchema)
    const settings = await taxSettings(c.env.DB, orgId)
    if (body.action === 'consent' && settings.disclosure?.sha256 !== body.disclosureSha256) {
      throw new ApiError('conflict', 'The disclosure changed: read it again, then consent', undefined, { reason: 'stale_version' })
    }
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/portal/orgs/:orgId/tax-consent', body)
    if (mutation.replay) return mutation.replay
    const now = deps.now()
    const statements = [activeOrg(c.env.DB, orgId)]
    for (const stakeholderId of ids) {
      statements.push(
        c.env.DB.prepare(
          `INSERT INTO tax_form_consents (id, org_id, stakeholder_id, action, disclosure_version, disclosure_sha256, user_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(crypto.randomUUID(), orgId, stakeholderId, body.action, body.action === 'consent' ? settings.disclosure!.version : null,
          body.action === 'consent' ? settings.disclosure!.sha256 : null, c.get('auth').user.id, now),
        insertAudit(c.env.DB, audit(c, now, orgId, body.action === 'consent' ? 'tax_consent.given' : 'tax_consent.withdrawn', 'stakeholder', stakeholderId, {
          disclosureVersion: body.action === 'consent' ? settings.disclosure!.version : null,
        })),
      )
    }
    const answer = { given: body.action === 'consent', at: now, disclosureVersion: body.action === 'consent' ? settings.disclosure!.version : '' }
    const replay = await commitIdempotent(c.env.DB, mutation, statements, 200, answer, now)
    return replay ?? c.json(answer)
  })

  return routes
}
