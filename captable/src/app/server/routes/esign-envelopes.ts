import { api, engine } from '#shared'
import { Hono, type Context } from 'hono'
import { accessMeetsMinimum } from '../lib/access/resolve.ts'
import { isSelfDealing } from '../lib/access/self-dealing.ts'
import { insertAudit } from '../lib/audit.ts'
import { parseBoxes, partiesStillSign, prefillLabel } from '../lib/esign/boxes.ts'
import { EsignError, type EsignClient, type EsignEnvelopeRequest, type EsignRecipient } from '../lib/esign/client.ts'
import {
  closeStatements, endOfLocalDay, envelopeDocumentsJson, envelopeList, envelopeRow, envelopesJson, newlyAwaited, openEnvelopeOf, raced, ROLE_OF_PARTY,
  preparedAt, seenAddresses, signingLinkStatements, syncEnvelope, tasksOf, uuidFromSeed, type EnvelopeRow, type EsignParty, type SyncActor, type TaskRecord,
} from '../lib/esign/envelopes.ts'
import { executeSignedEnvelope } from '../lib/esign/execute.ts'
import { packetPrefill, prefillSource, PrefillRefused } from '../lib/esign/prefill.ts'
import { packetDocuments, packetRow } from '../lib/esign/templates.ts'
import { ApiError, clientIp, log, notFound, readJson, userAgent } from '../lib/http.ts'
import { commitIdempotent, prepareIdempotency, recoverIdempotency } from '../lib/idempotency.ts'
import { deliverSoon } from '../lib/notifications/outbox.ts'
import { loadReadContext, replayed, userActorLabels } from '../lib/read/context.ts'
import type { AppDeps, AppEnv } from '../types.ts'
import { audit, esignConnectionFor, esignFailure, grantOf, MISSING_PARTIES, refuseSelfDealing, seedOf, violation } from './esign-common.ts'
import { viewerOf } from './reads.ts'

// Sending a grant for signature (docs/architecture.md, E-signature): someone who records changes sends a packet prepared
// for an execution-pending grant (routes/esign-templates.ts) to its `parties`, holder first; each signs
// inside Cap Table when their turn comes (routes/signing.ts). Cap Table follows the envelope ("Check now"; the tick does
// the same) and can void it. The signed copy comes back as a document linked to the security, with each document's
// signed pages, and the system marks the grant executed (lib/esign/execute.ts).

/** Esign's refusals of the pre-filled values a send gives (Cap Table checks them first, so these are a backstop). */
const PREFILL_REFUSALS = new Set(['unknown_prefill', 'invalid_prefill', 'prefill_missing', 'prefill_too_long'])

/**
 * Esign's refusals of an envelope request itself, which it reaches only after its Idempotency-Key's lookup: it made
 * nothing under that key, so the next attempt may ask afresh. A refusal of Cap Table's client comes before that lookup and
 * says nothing about an earlier attempt.
 */
const REQUEST_REFUSALS = new Set([
  ...PREFILL_REFUSALS, 'invalid_envelope', 'invalid_recipient', 'unsupported_recipient_name', 'invalid_roles', 'not_found', 'template_draft',
  'unknown_field', 'fields_required', 'fields_not_ready', 'document_required', 'deadline_before_send_at', 'positioned_fields_not_supported',
])

/** Esign's refusal of pre-filled values, naming the boxes by Cap Table's labels. */
function prefillRefusal(error: EsignError): string {
  const known = new Set<string>(api.ESIGN_PREFILL_NAMES)
  const boxes = error.fields.map((field) => (known.has(field) ? prefillLabel(field as api.EsignPrefillName) : field)).join(', ') || 'a pre-filled box'
  return error.code === 'prefill_too_long'
    ? `Esign can't fit the value of ${boxes} in its box: widen the box in the template's editor, then prepare the packet again`
    : `Esign refused the value of ${boxes}: prepare the packet again`
}

/** The address an AI app or API client never sends from: only a person in a browser has an envelope executed for them. */
function sentVia(c: Context<AppEnv>): 'browser' | 'ai_app' {
  return c.get('auth').accessVia === 'browser' ? 'browser' : 'ai_app'
}

function actorOf(c: Context<AppEnv>): SyncActor {
  const auth = c.get('auth')
  return { kind: 'user', userId: auth.user.id, email: auth.user.email, ip: clientIp(c), userAgent: userAgent(c) }
}

/** The sign-by date when none is given: a leaver's exercise deadline, else 30 days; never today or past Esign's 400 days. */
function defaultExpiry(today: string, detail: api.SecurityDetail): { expiresOn: string; latest: string } {
  const latest = engine.addDays(today, api.ESIGN_MAX_DAYS - 1)
  const contractual = detail.deadlines?.contractual ?? null
  return { expiresOn: contractual !== null && contractual > today && contractual <= latest ? contractual : engine.addDays(today, api.ESIGN_DEFAULT_DAYS), latest }
}

/** The holder's live addresses, oldest first. */
async function holderEmails(db: D1Database, orgId: string, stakeholderId: string): Promise<string[]> {
  const { results } = await db.prepare(
    'SELECT lower(email) AS email FROM stakeholder_emails WHERE org_id = ? AND stakeholder_id = ? AND removed_at IS NULL ORDER BY created_at, id',
  ).bind(orgId, stakeholderId).all<{ email: string }>()
  return [...new Set(results.map((row) => row.email))]
}

export function esignEnvelopeRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>()

  /** One envelope as the API returns it, with the security's execution status as the ledger has it now. */
  async function envelopeResponse(c: Context<AppEnv>, row: EnvelopeRow): Promise<api.EsignEnvelope> {
    const ctx = await loadReadContext(c.env.DB, c.get('config'), row.org_id, viewerOf(c), deps.now())
    const state = replayed(ctx, { asOf: ctx.today, asKnownAt: null })
    const [json] = await envelopesJson(c.env.DB, row.org_id, [row], {
      pii: ctx.viewer.pii,
      executionStatus: (securityId) => state.securities.get(securityId)?.executionStatus ?? null,
    })
    return json!
  }

  async function envelopeOr404(c: Context<AppEnv>, orgId: string): Promise<EnvelopeRow> {
    const row = await envelopeRow(c.env.DB, orgId, c.req.param('id') ?? '')
    if (!row) throw notFound('Envelope not found')
    return row
  }

  /** Nobody acts on an envelope of their own holdings: the security's holder as the ledger has it now. */
  async function refuseOwn(c: Context<AppEnv>, row: EnvelopeRow, message: string): Promise<void> {
    const security = await c.env.DB.prepare('SELECT stakeholder_id FROM securities WHERE org_id = ? AND id = ?')
      .bind(row.org_id, row.security_id).first<{ stakeholder_id: string }>()
    if (security) await refuseSelfDealing(c, deps, { id: row.security_id, stakeholderId: security.stakeholder_id }, message)
  }

  routes.get('/esign/signers', async (c) => {
    const query = api.esignSignersQuerySchema.safeParse(c.req.query())
    if (!query.success) throw new ApiError('validation_failed', 'securityId must be a UUID')
    // Who may sign is for whoever sends: it lists the holder's addresses.
    if (!accessMeetsMinimum(c.get('org').access, 'admin_rw')) throw new ApiError('forbidden', 'You have view-only access')
    const orgId = c.req.param('orgId')!
    const db = c.env.DB
    const { ctx, detail } = await grantOf(c, deps, query.data.securityId)
    const seen = await seenAddresses(db, orgId)
    const emails = await holderEmails(db, orgId, detail.stakeholderId)
    const { results } = await db.prepare(
      'SELECT id, name, title, lower(email) AS email FROM org_signatories WHERE org_id = ? AND active = 1 AND email IS NOT NULL ORDER BY name COLLATE NOCASE, id',
    ).bind(orgId).all<{ id: string; name: string; title: string | null; email: string }>()
    const signatories = []
    for (const row of results) {
      // The holder never signs for the company on their own holding.
      if (emails.includes(row.email) || await isSelfDealing(db, orgId, row.email, [detail.stakeholderId])) continue
      signatories.push({ id: row.id, name: row.name, title: row.title, email: row.email, member: seen.has(row.email) })
    }
    const expiry = defaultExpiry(ctx.today, detail)
    return c.json(api.esignSignersSchema.parse({
      holder: { name: detail.stakeholderName, emails: emails.map((email) => ({ email, member: seen.has(email) })) },
      signatories,
      defaultExpiresOn: expiry.expiresOn,
      latestExpiresOn: expiry.latest,
    }))
  })

  routes.get('/esign/envelopes', async (c) => {
    const query = api.esignEnvelopeQuerySchema.safeParse(c.req.query())
    if (!query.success) throw new ApiError('validation_failed', 'securityId must be a UUID')
    const orgId = c.req.param('orgId')!
    const ctx = await loadReadContext(c.env.DB, c.get('config'), orgId, viewerOf(c), deps.now())
    const state = replayed(ctx, { asOf: ctx.today, asKnownAt: null })
    const connection = await c.env.DB.prepare('SELECT enabled, stopped_at FROM esign_connections WHERE org_id = ?')
      .bind(orgId).first<{ enabled: number; stopped_at: number | null }>()
    const items = await envelopeList(c.env.DB, orgId, {
      securityId: query.data.securityId,
      pii: ctx.viewer.pii,
      executionStatus: (securityId) => state.securities.get(securityId)?.executionStatus ?? null,
    })
    return c.json(api.esignEnvelopeListSchema.parse({ esignReady: connection?.enabled === 1 && connection.stopped_at === null, items }))
  })

  routes.post('/esign/envelopes', async (c) => {
    const input = await readJson(c, api.sendForSignatureRequestSchema)
    const orgId = c.req.param('orgId')!
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/esign/envelopes', input)
    if (mutation.replay) return mutation.replay
    // A same-key request that recorded the envelope while this one ran answers it, whatever this one then met.
    return recoverIdempotency(c.env.DB, mutation, async () => {
      const connection = await esignConnectionFor(c, deps)
      const client = connection.client
      const db = c.env.DB
      const auth = c.get('auth')
      const now = deps.now()
      // The packet prepared for it: not sent, not past its day, through this connection.
      const packet = await packetRow(db, orgId, input.packetId)
      if (!packet || packet.esign_envelope_id !== null || packet.expires_at <= now) {
        return violation('ESIGN_PACKET_NOT_OPEN', 'This packet was sent already, or is over a day old: prepare it again')
      }
      if (packet.connection_version !== connection.version) violation('ESIGN_PACKET_STALE', 'The company\'s Esign client changed since this packet was prepared: prepare it again')
      const { ctx, state, detail } = await grantOf(c, deps, packet.security_id)
      await refuseSelfDealing(c, deps, detail, 'An administrator cannot send an agreement on their own holdings for signature')
      if (detail.status !== 'OUTSTANDING' || (detail.numbers?.outstanding ?? '0') === '0') violation('SECURITY_NOT_OUTSTANDING', `${detail.displayId} is not outstanding`)
      const missing = MISSING_PARTIES[detail.executionStatus]
      if (!missing) return violation('NOT_EXECUTION_PENDING', `${detail.displayId} is not waiting for signatures`)
      // Whoever the packet was prepared for signs, holder first, while the grant still waits for them all
      // and for nobody it didn't then: the sender was never told that one would be left out.
      const parties = packet.parties.split(',') as EsignParty[]
      if (!partiesStillSign(parties, missing) || newlyAwaited(ctx.ledger, { securityId: detail.id, since: await preparedAt(db, orgId, packet), today: ctx.today }).length > 0) {
        violation('ESIGN_PACKET_STALE', `${detail.displayId}'s signatures changed since this packet was prepared: prepare it again`)
      }
      if (await openEnvelopeOf(db, orgId, detail.id)) {
        violation('ESIGN_ENVELOPE_OPEN', `${detail.displayId} already has an agreement out for signature: void it first, or wait for it`)
      }
      const packetDocs = await packetDocuments(db, orgId, packet.id)
      // The envelope's document is the agreement signed: the first with boxes on its pages, not a plan or consent sent
      // ahead of it to be read. Its signature requests name it.
      const boxes = parseBoxes(packet.fields)
      const signed = packetDocs.find((doc) => boxes.some((box) => box.party !== null && box.page >= doc.first_page && box.page < doc.first_page + doc.page_count)) ?? packetDocs[0]!
      const primary = await db.prepare('SELECT filename FROM documents WHERE org_id = ? AND id = ?').bind(orgId, signed.document_id).first<{ filename: string }>()
      const document = { id: signed.document_id, filename: primary?.filename ?? 'Agreement.pdf' }

      // Who signs is checked on every attempt, a retry's too: the holder at one of their own addresses, the company
      // through an active signatory with an e-mail who isn't the holder.
      const emails = await holderEmails(db, orgId, detail.stakeholderId)
      let holderEmail: string | null = null
      if (parties.includes('holder')) {
        holderEmail = input.holderEmail?.toLowerCase() ?? (emails.length === 1 ? emails[0]! : null)
        if (holderEmail === null || !emails.includes(holderEmail)) {
          violation('ESIGN_HOLDER_EMAIL_UNKNOWN', emails.length === 0
            ? `${detail.stakeholderName} has no e-mail address: add one on the stakeholder first`
            : `Choose one of ${detail.stakeholderName}'s e-mail addresses`)
        }
      }
      let signatory: { id: string; name: string; title: string | null; email: string } | null = null
      if (parties.includes('company')) {
        const row = input.companySignatoryId === undefined ? null : await db.prepare(
          'SELECT id, name, title, lower(email) AS email, active FROM org_signatories WHERE org_id = ? AND id = ?',
        ).bind(orgId, input.companySignatoryId).first<{ id: string; name: string; title: string | null; email: string | null; active: number }>()
        if (!row || row.active !== 1 || row.email === null) {
          return violation('ESIGN_SIGNATORY_REQUIRED', 'Choose an active company signatory with an e-mail address (Company › Signatories)')
        }
        if (emails.includes(row.email) || await isSelfDealing(db, orgId, row.email, [detail.stakeholderId])) {
          violation('ESIGN_SIGNATORY_IS_HOLDER', 'The company signatory can\'t sign for the company on their own holding: choose another signatory')
        }
        signatory = { id: row.id, name: row.name, title: row.title, email: row.email }
      }
      // Nothing is kept or sent while Esign can't sign.
      try {
        if (!await client.signingEnabled()) violation('ESIGN_SIGNING_DISABLED', 'Esign can\'t sign yet: its seal key, mail relay or code pepper isn\'t set up on the platform')
      } catch (error) {
        throw esignFailure(error)
      }

      // The envelope's id follows the request, so a retry of it reuses Esign's envelope.
      const id = await uuidFromSeed(seedOf('esign-envelope', mutation))
      // What the send asks Esign for is decided by its first attempt and kept (esign_send_attempts) until the envelope is
      // recorded. A retry sends Esign those very bytes, so Esign answers with the envelope it may already have made: a
      // request rebuilt from a name, a value or a day changed meanwhile would get Esign's 409, and leave that envelope
      // open and out of Cap Table's sight.
      const findAttempt = () => db.prepare('SELECT * FROM esign_send_attempts WHERE org_id = ? AND id = ?').bind(orgId, id)
        .first<{ request_sha256: string; request: string; expires_on: string }>()
      let attempt = await findAttempt()
      if (!attempt) {
        const expiry = defaultExpiry(ctx.today, detail)
        const expiresOn = input.expiresOn ?? expiry.expiresOn
        if (expiresOn <= ctx.today || expiresOn > expiry.latest) {
          violation('ESIGN_EXPIRY_INVALID', `The sign-by date must be after today and within ${api.ESIGN_MAX_DAYS - 1} days`)
        }
        const expiresAt = new Date(endOfLocalDay(ctx.org.timezone, expiresOn)).toISOString()
        // The pre-filled boxes' values, from the grant as it is now: Esign draws them before anyone signs.
        let prefill: Record<string, string> | null
        try {
          prefill = await packetPrefill(boxes, () => prefillSource(ctx, state, detail))
        } catch (error) {
          if (error instanceof PrefillRefused) violation('ESIGN_PREFILL_REFUSED', error.message)
          throw error
        }
        const sender = (await userActorLabels(db, [auth.user.id], true)).get(auth.user.id) ?? auth.user.email ?? 'An administrator'
        const request: EsignEnvelopeRequest = {
          templateId: packet.esign_template_id,
          recipients: parties.map((party): EsignRecipient => party === 'holder'
            ? {
              role: 'holder', name: detail.stakeholderName.slice(0, 200), email: holderEmail!, expiresAt,
              namedBy: `${sender} in Cap Table`.slice(0, 300),
              afterSigning: [`${ctx.org.display_name} records your signature in its cap table.`.slice(0, 200)],
            }
            : {
              role: 'company', name: signatory!.name.slice(0, 200), email: signatory!.email, expiresAt,
              ...(signatory!.title ? { title: signatory!.title.slice(0, 128) } : {}),
              onBehalfOf: ctx.org.legal_name.slice(0, 200),
              namedBy: `${sender} in Cap Table`.slice(0, 300),
            }),
          documentName: (packetDocs.length === 1 ? `${detail.displayId}: ${document.filename.replace(/\.pdf$/i, '')}` : `${detail.displayId}: grant agreements`).slice(0, 200),
          sender: { name: sender.slice(0, 200), ...(auth.user.email ? { email: auth.user.email } : {}), organization: ctx.org.legal_name.slice(0, 200) },
          metadata: { 'captable.org': orgId, 'captable.security': detail.id, 'captable.envelope': id, 'captable.packet': packet.id },
          ...(prefill ? { prefill } : {}),
        }
        await db.prepare(
          `INSERT INTO esign_send_attempts (id, org_id, packet_id, request_sha256, request, expires_on, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
        ).bind(id, orgId, packet.id, mutation.requestHash, JSON.stringify(request), expiresOn, now).run()
        // A request with the same key may have got here first: the request kept is the one sent.
        attempt = await findAttempt()
        if (!attempt) throw new Error('The send\'s request to Esign wasn\'t kept')
      }
      // The same key with another body is another request, refused as Cap Table's receipts refuse it.
      if (attempt.request_sha256 !== mutation.requestHash) {
        throw new ApiError('conflict', 'Idempotency-Key was already used for a different request', undefined, { reason: 'idempotency_key_reused' })
      }
      const request = JSON.parse(attempt.request) as EsignEnvelopeRequest
      const expiresOn = attempt.expires_on
      // Cap Table records each signer as Esign has them; a kept request goes to the signers allowed now, or not at all.
      const recipientOf = (party: EsignParty) => request.recipients.find((recipient) => recipient.role === party)!
      if ((holderEmail !== null && recipientOf('holder').email !== holderEmail) || (signatory !== null && recipientOf('company').email !== signatory.email)) {
        violation('ESIGN_PACKET_STALE', 'Who signs changed since this send was first tried: prepare it again')
      }
      // Nor does it go with boxes the packet no longer has (they were reviewed since).
      if (request.templateId !== packet.esign_template_id) {
        violation('ESIGN_PACKET_STALE', 'This packet\'s boxes changed since this send was first tried: prepare it again')
      }
      let envelopeId: string
      let tasks: TaskRecord[]
      let checkError: string | null = null
      try {
        try {
          envelopeId = await client.sendEnvelope(request, `captable-${id}`)
        } catch (error) {
          // Esign refused the request itself and made nothing: the next attempt asks afresh (after the boxes are reviewed).
          if (error instanceof EsignError && REQUEST_REFUSALS.has(error.code)) {
            await db.prepare('DELETE FROM esign_send_attempts WHERE org_id = ? AND id = ?').bind(orgId, id).run()
          }
          throw error
        }
        let read: Awaited<ReturnType<EsignClient['envelope']>> | null = null
        try {
          read = await client.envelope(envelopeId)
          tasks = read.tasks.filter((task) => (parties as string[]).includes(task.role)).map((task) => ({
            party: task.role as EsignParty, taskId: task.id, status: task.status, expiresAt: Date.parse(recipientOf(task.role as EsignParty).expiresAt!), openedAt: null, signedAt: null,
          }))
        } catch (error) {
          // Esign has created the envelope: record it anyway; the next check reads its tasks and tells the first signer.
          if (!(error instanceof EsignError)) throw error
          tasks = []
          checkError = `${error.code}${error.status ? ` (${error.status})` : ''}`
        }
        // A retry of a send that was withdrawn (Cap Table couldn't record it) reaches the same, closed, Esign envelope.
        if (read !== null && !api.isOpenEsignStatus(read.status)) {
          violation('ESIGN_ENVELOPE_CLOSED', 'This send was withdrawn in Esign; send it again')
        }
      } catch (error) {
        if (error instanceof EsignError && (error.code === 'unsupported_recipient_name' || error.code === 'invalid_recipient')) {
          violation('ESIGN_RECIPIENT_REFUSED', 'Esign refused a signer\'s name or e-mail address; check the stakeholder\'s and the signatory\'s')
        }
        if (error instanceof EsignError && error.status === 422 && PREFILL_REFUSALS.has(error.code)) violation('ESIGN_PREFILL_REFUSED', prefillRefusal(error))
        // Esign has an envelope under this send's key, asked for with other details: something was sent, so this isn't
        // Esign being out of reach.
        if (error instanceof EsignError && error.code === 'idempotency_conflict') {
          throw new ApiError('conflict', 'Esign already has this send, made with other details; review it and send it again', undefined, { reason: 'idempotency_key_reused' })
        }
        throw esignFailure(error)
      }

      const row: EnvelopeRow = {
        id, org_id: orgId, security_id: detail.id, envelope_id: envelopeId, template_id: request.templateId, document_id: document.id,
        parties: parties.join(',') as EnvelopeRow['parties'], company_signatory_id: signatory?.id ?? null, status: 'IN_PROGRESS',
        tasks: JSON.stringify(tasks), expires_on: expiresOn, requested_by: auth.user.id, sent_at: now, checked_at: null, check_error: checkError,
        finished_at: null, signed_document_id: null, certificate_sha256: null, resolution_note: null, version: 1,
      }
      const requests = await Promise.all(parties.map(async (party) => ({
        id: await uuidFromSeed(`esign-request:${id}:${party}`), party, name: recipientOf(party).name, email: recipientOf(party).email,
      })))
      // Esign tells no one: the first signer's request goes out with the send. Without their task (the progress read
      // failed), the next check sends it.
      const first = tasks.find((task) => task.status === 'ACTIVE')
      const firstSigner = first ? requests.find((entry) => entry.party === first.party) : undefined
      const link = first && firstSigner
        ? await signingLinkStatements(db, row, { task: first, signer: { id: firstSigner.id, email: firstSigner.email, name: firstSigner.name }, now })
        : null
      const via = sentVia(c)
      const statements: D1PreparedStatement[] = [
        // The envelope lives where the client that sent it pointed: a connection saved meanwhile refuses the batch.
        db.prepare('INSERT INTO batch_assertions (ok) VALUES ((SELECT config_version FROM esign_connections WHERE org_id = ?) IS ?)').bind(orgId, connection.version),
        db.prepare("INSERT INTO batch_assertions (ok) VALUES ((SELECT status FROM orgs WHERE id = ?) = 'active')").bind(orgId),
        db.prepare(
          `INSERT INTO esign_envelopes (id, org_id, security_id, envelope_id, template_id, document_id, parties, company_signatory_id, status, tasks,
             expires_on, requested_by, sent_at, check_error, version)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'IN_PROGRESS', ?, ?, ?, ?, ?, 1)`,
        ).bind(id, orgId, row.security_id, envelopeId, row.template_id, row.document_id, row.parties, row.company_signatory_id, row.tasks,
          expiresOn, auth.user.id, now, checkError),
        // Recorded, the envelope no longer needs its request kept: a retry of this send replays its receipt.
        db.prepare('DELETE FROM esign_send_attempts WHERE org_id = ? AND id = ?').bind(orgId, id),
        // The packet is sent once: a second send of it aborts here. An AI app's or API client's send is never executed by
        // the system: that stays a person's attestation.
        db.prepare('UPDATE esign_packets SET esign_envelope_id = ?, sent_via = ?, version = version + 1 WHERE org_id = ? AND id = ? AND esign_envelope_id IS NULL AND version = ?')
          .bind(id, via, orgId, packet.id, packet.version),
        db.prepare('INSERT INTO batch_assertions (ok) VALUES (changes() = 1)'),
        ...requests.map((entry) => db.prepare(
          `INSERT INTO signature_requests (id, org_id, security_id, document_id, signer_role, signer_name, signer_email, status, method,
             esign_envelope_id, version, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', 'esign', ?, 1, ?, ?)`,
        ).bind(entry.id, orgId, detail.id, document.id, ROLE_OF_PARTY[entry.party], entry.name.slice(0, 200), entry.email, id, now, now)),
        audit(c, now, 'esign.envelope_sent', id, {
          envelopeId, securityId: detail.id, documentId: document.id, packetId: packet.id, documentIds: packetDocs.map((doc) => doc.document_id), parties,
          companySignatoryId: signatory?.id ?? null, expiresOn, sentVia: via, summary: `${detail.displayId} sent for signature through Esign`,
        }, 'esign_envelope'),
        ...(link?.statements ?? []),
      ]
      // The response is built from what the batch writes.
      const seen = await seenAddresses(db, orgId)
      const response = api.esignEnvelopeSchema.parse({
        id, securityId: detail.id, envelopeId, documentId: document.id, signing: 'boxes',
        documents: await envelopeDocumentsJson(db, orgId, packetDocs, boxes), status: 'IN_PROGRESS',
        signers: requests.map((entry, index) => ({
          party: entry.party, name: entry.name, email: entry.email, status: tasks[index]?.status ?? (index === 0 ? 'ACTIVE' : 'PENDING'),
          openedAt: null, signedAt: null, linkStatus: entry.party === first?.party && link ? (link.held ? 'held' : 'queued') : null, linkSentAt: null,
          member: seen.has(entry.email), signatureRequestId: entry.id,
        })),
        expiresOn, sentAt: now, sentBy: (await userActorLabels(db, [auth.user.id], ctx.viewer.pii)).get(auth.user.id) ?? 'Unknown', sentVia: via,
        checkedAt: null, checkError, finishedAt: null, signedDocumentId: null, signed: null, execution: null, resolutionNote: null, version: 1,
      })
      try {
        const replay = await commitIdempotent(db, mutation, statements, 201, response, now)
        if (replay) return replay
      } catch (error) {
        // A same-key request may have recorded this very envelope: never withdraw one that is recorded.
        const reused = error instanceof ApiError && error.details?.reason === 'idempotency_key_reused'
        const recorded = reused || await db.prepare('SELECT 1 AS found FROM esign_envelopes WHERE org_id = ? AND (id = ? OR envelope_id = ?)')
          .bind(orgId, id, envelopeId).first().then((found) => found !== null, () => true)
        if (recorded) throw error
        // Not recorded, so Cap Table could never follow or void it: withdraw it in Esign so no one signs it.
        const message = error instanceof Error ? error.message : String(error)
        const orgActive = await db.prepare('SELECT status FROM orgs WHERE id = ?').bind(orgId).first<{ status: string }>()
          .then((found) => found?.status === 'active', () => true)
        // Another send of this packet, or for this security, got in first: its envelope stands.
        const packetSent = await db.prepare('SELECT esign_envelope_id FROM esign_packets WHERE org_id = ? AND id = ?').bind(orgId, packet.id)
          .first<{ esign_envelope_id: string | null }>().then((found) => found?.esign_envelope_id != null, () => false)
        const reason = packetSent || message.includes('esign_envelopes') ? 'sent_twice'
          : message.includes('batch assertion failed') ? (orgActive ? 'connection_changed' : 'org_not_active') : 'not_recorded'
        await client.voidEnvelope(envelopeId, reason === 'sent_twice' ? 'Sent twice at the same moment; the other envelope stands'
          : reason === 'connection_changed' ? 'The Esign client changed while this was sent; it will be sent again'
            : reason === 'org_not_active' ? 'The company is no longer active'
              : 'Cap Table couldn\'t record this envelope; it will be sent again')
          .then(() => insertAudit(db, {
            occurredAt: deps.now(), orgId, actorUserId: auth.user.id, actorEmail: auth.user.email, authMethod: auth.authMethod,
            action: 'esign.envelope_withdrawn', targetType: 'esign_envelope', targetId: id, result: 'success', ip: clientIp(c), userAgent: userAgent(c),
            details: { securityId: detail.id, envelopeId, reason },
          }).run())
          .catch((voidError: unknown) => {
            log('esign_unrecorded_not_voided', { envelope: envelopeId, message: (voidError as Error).message })
          })
        if (reason === 'sent_twice') violation('ESIGN_ENVELOPE_OPEN', `${detail.displayId} already has an agreement out for signature`)
        if (reason === 'connection_changed') {
          throw new ApiError('conflict', 'The company\'s Esign client changed while this was sent; send it again', undefined, { reason: 'state_changed' })
        }
        throw error
      }
      if (link) await deliverSoon({ db, env: c.env, now: deps.now }, [link.notificationId], c.env.WAIT_UNTIL)
      return c.json(response, 201)
    })
  })

  routes.post('/esign/envelopes/:id/refresh', async (c) => {
    const orgId = c.req.param('orgId')!
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/esign/envelopes/:id/refresh', {})
    if (mutation.replay) return mutation.replay
    const row = await envelopeOr404(c, orgId)
    await refuseOwn(c, row, 'An administrator cannot check an agreement on their own holdings')
    const connection = await esignConnectionFor(c, deps)
    const now = deps.now()
    const result = await syncEnvelope({ db: c.env.DB, client: connection.client, localEsign: connection.local, now, actor: actorOf(c) }, row)
    // A packet everyone signed: the system marks its grant executed now (the tick would).
    const synced = (await envelopeRow(c.env.DB, orgId, row.id))!
    if (synced.status === 'COMPLETED') await executeSignedEnvelope(c.env.DB, c.get('config'), synced, now)
    if (result.outcome === 'failed' && synced.status === row.status && api.isOpenEsignStatus(synced.status) && result.error !== null
      && /unavailable|rate_limited|client_refused/.test(result.error)) {
      throw new ApiError('unavailable', 'Esign can\'t be reached right now; the tick will try again')
    }
    const body = await envelopeResponse(c, synced)
    const replay = await commitIdempotent(c.env.DB, mutation, [], 200, body, now)
    if (replay) return replay
    if (result.notificationIds.length > 0) await deliverSoon({ db: c.env.DB, env: c.env, now: deps.now }, result.notificationIds, c.env.WAIT_UNTIL)
    return c.json(body)
  })

  routes.post('/esign/envelopes/:id/void', async (c) => {
    const input = await readJson(c, api.voidEsignEnvelopeRequestSchema)
    const orgId = c.req.param('orgId')!
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/esign/envelopes/:id/void', input)
    if (mutation.replay) return mutation.replay
    const row = await envelopeOr404(c, orgId)
    await refuseOwn(c, row, 'An administrator cannot void an agreement on their own holdings')
    const connection = await esignConnectionFor(c, deps)
    if (!api.isOpenEsignStatus(row.status)) violation('ESIGN_ENVELOPE_NOT_OPEN', 'This envelope isn\'t out for signature any more')
    if (row.version !== input.version) throw new ApiError('conflict', 'The envelope changed; refresh and try again', undefined, { reason: 'stale_version' })
    const now = deps.now()
    const actor = actorOf(c)
    try {
      await connection.client.voidEnvelope(row.envelope_id, input.reason)
    } catch (error) {
      if (error instanceof EsignError && error.code === 'envelope_not_voidable') {
        // Esign has finished it (signed, or finishing): record what it says instead.
        await syncEnvelope({ db: c.env.DB, client: connection.client, localEsign: connection.local, now, actor }, row)
        violation('ESIGN_ENVELOPE_NOT_OPEN', 'Esign has already finished this envelope; it can\'t be voided')
      }
      throw esignFailure(error)
    }
    const note = `Voided in Cap Table: ${input.reason}`
    const statements = await closeStatements(c.env.DB, row, { status: 'VOIDED', note, tasks: tasksOf(row), now, actor })
    const closed: EnvelopeRow = { ...row, status: 'VOIDED', finished_at: now, resolution_note: note.slice(0, 600), checked_at: now, check_error: null, version: row.version + 1 }
    try {
      // The signature requests the void cancels are read after the batch, so the answer shows them cancelled.
      const replay = await commitIdempotent(c.env.DB, mutation, statements, 200, await envelopeResponse(c, closed), now)
      if (replay) return replay
    } catch (error) {
      if (raced(error)) throw new ApiError('conflict', 'The envelope changed while it was being voided; refresh to see it', undefined, { reason: 'state_changed' })
      throw error
    }
    return c.json(await envelopeResponse(c, closed))
  })

  return routes
}
