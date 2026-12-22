import { api } from '#shared'
import { Hono, type Context } from 'hono'
import { insertAudit } from '../lib/audit.ts'
import { esignReadiness } from '../lib/esign/connection.ts'
import { EsignError } from '../lib/esign/client.ts'
import { tasksOf, type EsignParty, type TaskRecord } from '../lib/esign/envelopes.ts'
import { ApiError, clientIp, log, notFound, userAgent } from '../lib/http.ts'
import { invariantViolation } from '../lib/ledger/errors.ts'
import type { AppDeps, AppEnv } from '../types.ts'

// Signing inside Cap Table (docs/architecture.md, E-signature): every signer is a member, and signs signed in. The
// /signing page lists the agreements waiting for the caller, matched by the address they sign in with, which must still
// be the signer's on the company's record: one of the holder's live addresses, or the active company signatory's. When
// it is their turn, Cap Table asks Esign for a one-time code for that address, bound to Cap Table's origin, and the page
// frames Esign's signing page with it. A holder whose portal access is closed still signs. No public path is involved,
// and the code is never logged or audited.

const NO_STORE = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }
const PARTY_OF_ROLE: Record<string, EsignParty> = { HOLDER: 'holder', COMPANY_SIGNATORY: 'company' }

interface SigningRow {
  id: string
  org_id: string
  organization: string
  signer_role: string
  envelope: string
  envelope_id: string
  parties: string
  tasks: string
  expires_on: string
  sent_at: number
  display_id: string
  filename: string | null
}

const ended = (message = 'This agreement no longer waits for your signature: it was signed, withdrawn or expired, or you are no longer its signer') =>
  invariantViolation([{ code: 'ESIGN_SIGNING_ENDED', message }])
const notYet = () => invariantViolation([{ code: 'ESIGN_NOT_YOUR_TURN', message: 'It isn\'t your turn to sign yet: someone signs before you. You\'ll get an e-mail when it is.' }])

/**
 * The caller's pending signature requests in their company's open envelopes, while the address is still the signer's:
 * the holder's live address, or the active signatory's.
 */
async function signingRows(db: D1Database, consoleOrganizationId: string, email: string, requestId: string | null): Promise<SigningRow[]> {
  const { results } = await db.prepare(
    `SELECT r.id, r.org_id, o.display_name AS organization, r.signer_role, e.id AS envelope, e.envelope_id, e.parties, e.tasks, e.expires_on, e.sent_at,
       s.display_id, d.filename
     FROM orgs o
     JOIN signature_requests r ON r.org_id = o.id
     JOIN esign_envelopes e ON e.org_id = r.org_id AND e.id = r.esign_envelope_id
     JOIN securities s ON s.org_id = e.org_id AND s.id = e.security_id
     LEFT JOIN documents d ON d.org_id = e.org_id AND d.id = e.document_id
     WHERE o.console_organization_id = ?1 AND o.status = 'active'
       AND r.method = 'esign' AND r.status = 'PENDING' AND lower(r.signer_email) = lower(?2)
       AND e.status IN ('IN_PROGRESS', 'FINALIZING')
       AND (?3 IS NULL OR r.id = ?3)
       AND CASE r.signer_role
         WHEN 'HOLDER' THEN EXISTS (
           SELECT 1 FROM stakeholder_emails se WHERE se.org_id = s.org_id AND se.stakeholder_id = s.stakeholder_id
             AND lower(se.email) = lower(r.signer_email) AND se.removed_at IS NULL)
         ELSE EXISTS (
           SELECT 1 FROM org_signatories g WHERE g.org_id = e.org_id AND g.id = e.company_signatory_id AND g.active = 1
             AND lower(g.email) = lower(r.signer_email))
       END
     ORDER BY e.sent_at, r.id`,
  ).bind(consoleOrganizationId, email, requestId).all<SigningRow>()
  return results
}

/** The caller's task in the envelope as Cap Table last read it, or null before the first read. */
function taskOf(row: SigningRow): TaskRecord | null {
  return tasksOf(row).find((task) => task.party === PARTY_OF_ROLE[row.signer_role]) ?? null
}

function emailOf(c: Context<AppEnv>): string {
  const email = c.get('auth').user.email
  if (!email) throw new ApiError('forbidden', 'Add an e-mail address to your console profile to sign agreements')
  return email
}

export function signingRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>()

  routes.get('/', async (c) => {
    const auth = c.get('auth')
    const rows = await signingRows(c.env.DB, auth.consoleOrganizationId, emailOf(c), null)
    const items = rows.flatMap((row) => {
      const party = PARTY_OF_ROLE[row.signer_role]!
      const task = taskOf(row)
      // Signed, but not yet read back by Cap Table: nothing is left for them to do.
      if (task?.status === 'SIGNED') return []
      // Before the first read, the first signer's turn has come (the holder signs first).
      const turn = task ? (task.status === 'ACTIVE' ? 'yours' : 'waiting') : (row.parties.split(',')[0] === party ? 'yours' : 'waiting')
      return [{
        signatureRequestId: row.id, organization: row.organization, agreement: row.display_id, documentName: row.filename ?? `${row.display_id} agreement`,
        party, turn, signBy: row.expires_on, sentAt: row.sent_at,
      }]
    })
    return c.json(api.signingTaskListSchema.parse({ items }), 200, NO_STORE)
  })

  routes.post('/:id/view', async (c) => {
    const auth = c.get('auth')
    const email = emailOf(c)
    const id = c.req.param('id')
    const [row] = await signingRows(c.env.DB, auth.consoleOrganizationId, email, id)
    if (!row) {
      // Theirs once, but no longer to sign; or never theirs, which answers alike.
      const known = await c.env.DB.prepare(
        `SELECT 1 AS found FROM signature_requests r JOIN orgs o ON o.id = r.org_id
         WHERE r.id = ? AND o.console_organization_id = ? AND r.method = 'esign' AND lower(r.signer_email) = lower(?)`,
      ).bind(id, auth.consoleOrganizationId, email).first()
      if (known) throw ended()
      throw notFound('No agreement waits for your signature here')
    }
    const readiness = await esignReadiness(c.env.DB, c.env, row.org_id, deps.now)
    if (readiness.state !== 'ready') {
      log('esign_signing_unavailable', { envelope: row.envelope, code: readiness.state })
      throw new ApiError('unavailable', 'Can\'t open the signing page right now; try again later, or ask the company')
    }
    const client = readiness.client
    const party = PARTY_OF_ROLE[row.signer_role]!
    // Esign answers any task it won't open a page for alike: its envelope says why.
    const explain = async (): Promise<never> => {
      const state = await client.envelope(row.envelope_id).catch(() => null)
      const task = state?.tasks.find((entry) => entry.role === party)
      if (state && (!api.isOpenEsignStatus(state.status) || task?.status === 'SIGNED')) throw ended()
      if (state && task?.status === 'PENDING') throw notYet()
      throw new ApiError('unavailable', 'Can\'t open the signing page right now; try again later')
    }
    let taskId = taskOf(row)?.taskId ?? null
    if (taskId === null) {
      // Not read from Esign yet: its envelope names the task.
      const state = await client.envelope(row.envelope_id).catch(() => null)
      taskId = state?.tasks.find((entry) => entry.role === party)?.id ?? null
      if (taskId === null) return explain()
    }
    let url: string
    try {
      // Esign opens the page only for the account Cap Table vouches for: the address the caller signs in with, checked
      // above to be the signer's still. The code is bound to Cap Table's origin, which frames the page.
      url = await client.recipientView(row.envelope_id, taskId, email, readiness.appOrigin)
    } catch (error) {
      if (error instanceof EsignError && error.code === 'recipient_unavailable') return explain()
      // Esign has someone else as this signer now.
      if (error instanceof EsignError && error.code === 'signer_mismatch') throw ended('Esign has another signer for this agreement now: ask the company')
      log('esign_signing_unavailable', { envelope: row.envelope, code: error instanceof EsignError ? error.code : 'unexpected', status: error instanceof EsignError ? error.status : null })
      throw new ApiError('unavailable', 'Can\'t open the signing page right now; try again later')
    }
    await insertAudit(c.env.DB, {
      occurredAt: deps.now(), orgId: row.org_id, actorUserId: auth.user.id, actorEmail: email, authMethod: auth.authMethod,
      action: 'esign.signing_opened', targetType: 'esign_envelope', targetId: row.envelope, result: 'success',
      ip: clientIp(c), userAgent: userAgent(c), details: { party, signatureRequestId: row.id },
    }).run().catch((failure: unknown) => log('audit_write_failed', { action: 'esign.signing_opened', errorClass: (failure as Error).name }))
    return c.json(api.signingViewSchema.parse({ url, origin: readiness.origin }), 200, NO_STORE)
  })

  return routes
}
