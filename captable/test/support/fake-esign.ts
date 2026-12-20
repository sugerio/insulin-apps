import { PDFDocument } from 'pdf-lib'
import type { EsignEnv } from '../../src/app/server/lib/esign/connection.ts'
import { CONSOLE_ORGANIZATION_ID } from './server-harness.ts'

// A stand-in for the platform's token endpoint and Esign's API (esign/docs/public/api.md), as Cap Table reaches them over
// the gateway: OAuth clients of an Insulin organization get tokens for Esign's origin, `GET /api/me` says who a
// token's client is, and the field editor's sessions and the templates they save are kept here (`save` plays the person
// saving in the editor). Envelopes are sent from templates under an Idempotency-Key, read, voided, and signed in pages
// opened through recipient-view; `sign`, `complete` and `finish` play the signers and Esign. It records every request and
// never reaches insulinapps.com. Synthetic data only.

export const PLATFORM_ORIGIN = 'https://apps.example.test'
export const ESIGN_ORIGIN = 'https://esign.apps.example.test'
export const TOKEN_URL = `${PLATFORM_ORIGIN}/oauth/token`
/** A test ring for Cap Table's credential key: one version, a fixed synthetic key. */
export const TEST_SEAL_KEY = `v1:${btoa(String.fromCharCode(...new Uint8Array(32).fill(7)))}`

export const CLIENT_ID = 'sa_captable_example'
export const CLIENT_SECRET = 'cs_synthetic_secret_0123456789'

interface FakeClient { secret: string; organizationId: string; role: string; permissions: string[] }

/** A placed field as Esign lists it on a template (no id). */
export interface FakeField {
  type: string
  role: string
  page: number
  required?: boolean
  rect: { x: number; y: number; width: number; height: number }
  name?: string
  label?: string
  default?: string
}

/** An editing session Esign opened: what it was asked for, the PDF staged for it, and the template it saved. */
export interface FakeSession {
  id: string
  request: Record<string, unknown>
  source: Uint8Array | null
  templateId: string | null
}

export interface FakeTemplate {
  id: string
  roles: string[]
  fields: FakeField[]
  prefill: { name: string; label?: string; required?: boolean; default?: string }[]
  metadata?: Record<string, string>
  /** What `POST /api/templates` was sent: the PDF, its form fields as given (ids included). */
  upload?: { pdf: Uint8Array; filename: string; name: string; fields: (FakeField & { id: string })[] }
}

export type FakeEnvelopeStatus = 'IN_PROGRESS' | 'FINALIZING' | 'COMPLETED' | 'VOIDED' | 'DECLINED' | 'EXPIRED'

/** A signer's task: their turn (`ACTIVE`), not yet (`PENDING`), or done. */
export interface FakeTask { id: string; role: string; email: string; status: 'PENDING' | 'ACTIVE' | 'SIGNED'; expiresAt?: string; openedAt?: string }

export interface FakeEnvelope {
  id: string
  /** The Idempotency-Key it was sent under, and the request's exact bytes. */
  key: string
  body: string
  request: Record<string, unknown>
  status: FakeEnvelopeStatus
  tasks: FakeTask[]
  audit: { type: string; at: string; recipient?: { role: string }; detail?: Record<string, unknown> }[]
  /** The certificate's seal: Esign's managed key and timestamp, or a local test key. */
  mode: 'KEY_TSA' | 'LOCAL_TEST'
  consentedAt: Record<string, number>
  pdf: Uint8Array | null
  voidReason: string | null
}

export class FakeEsign {
  readonly clients = new Map<string, FakeClient>([
    [CLIENT_ID, { secret: CLIENT_SECRET, organizationId: CONSOLE_ORGANIZATION_ID, role: 'EDITOR', permissions: ['esign.view', 'esign.manage'] }],
  ])
  readonly tokenRequests: { clientId: string | null; body: URLSearchParams }[] = []
  readonly calls: { method: string; path: string; token: string | null }[] = []
  /** What the token endpoint answers instead of a token: a refusal, a rate limit, or an outage. */
  tokenAnswer: { status: number; error: string } | null = null
  /** Tokens Esign no longer accepts (expired or revoked early). */
  readonly revoked = new Set<string>()
  signingEnabled = true
  readonly sessions = new Map<string, FakeSession>()
  readonly templates = new Map<string, FakeTemplate>()
  /** What staging a PDF answers instead of 201: an error code of Esign's (`invalid_file`), for a PDF it can't prepare. */
  sourceRefusal: string | null = null
  /** What uploading a template answers instead of 201: an error code of Esign's (`invalid_pdf_or_fields`). */
  uploadRefusal: string | null = null
  readonly envelopes = new Map<string, FakeEnvelope>()
  /** What sending an envelope answers instead of 201, such as `{status: 422, error: 'prefill_too_long', fields: [...]}`. */
  sendRefusal: { status: number; error: string; fields?: string[] } | null = null
  /** Esign makes the envelope, but its answer is lost on the way (a 503 instead of the 201). */
  answerLost = false
  /** Runs while Esign makes an envelope: a change to Cap Table's data that lands before the send is recorded. */
  onSend: (() => Promise<void>) | null = null
  /** What reading an envelope answers instead, by Esign's id: an outage, say. */
  readonly readRefusals = new Map<string, { status: number; error: string }>()
  /** What voiding answers instead of voiding. */
  voidRefusal: { status: number; error: string } | null = null
  /** The recipient-view requests Esign was sent: the task and the body. */
  readonly views: { envelopeId: string; taskId: string; body: Record<string, unknown> }[] = []
  private readonly tokens = new Map<string, string>()
  private counter = 0
  private ids = 0

  readonly fetch = async (input: string, init: RequestInit = {}): Promise<Response> => {
    const request = new Request(input, init)
    const url = new URL(request.url)
    if (request.url === TOKEN_URL) {
      const body = new URLSearchParams(await request.text())
      const basic = /^Basic (.+)$/.exec(request.headers.get('Authorization') ?? '')
      const [id, secret] = basic ? atob(basic[1]!).split(':').map((part) => decodeURIComponent(part.replace(/\+/g, ' '))) : [null, null]
      this.tokenRequests.push({ clientId: id ?? null, body })
      if (this.tokenAnswer) return Response.json({ error: this.tokenAnswer.error }, { status: this.tokenAnswer.status })
      const client = id ? this.clients.get(id) : undefined
      if (!client || client.secret !== secret) return Response.json({ error: 'invalid_client' }, { status: 401 })
      if (body.get('grant_type') !== 'client_credentials' || body.get('resource') !== ESIGN_ORIGIN) return Response.json({ error: 'invalid_target' }, { status: 400 })
      const token = `token-${++this.counter}`
      this.tokens.set(token, id!)
      return Response.json({ access_token: token, token_type: 'Bearer', expires_in: 3600 })
    }
    const token = /^Bearer (.+)$/.exec(request.headers.get('Authorization') ?? '')?.[1] ?? null
    this.calls.push({ method: request.method, path: url.pathname, token })
    if (url.origin !== ESIGN_ORIGIN) return Response.json({ error: 'not_found' }, { status: 404 })
    const clientId = token && !this.revoked.has(token) ? this.tokens.get(token) : undefined
    const client = clientId ? this.clients.get(clientId) : undefined
    if (!client) return Response.json({ error: 'unauthorized' }, { status: 401 })
    if (request.method === 'GET' && url.pathname === '/api/me') {
      return Response.json({
        organizationId: client.organizationId, user: { id: clientId, email: null, name: 'Cap Table' }, role: client.role, orgRole: null,
        permissions: client.permissions, accessVia: 'api', preview: false, signingEnabled: this.signingEnabled,
      })
    }
    if (!client.permissions.includes('esign.manage') && request.method !== 'GET') return Response.json({ error: 'forbidden' }, { status: 403 })
    const editing = /^\/api\/template-editing-sessions(?:\/([^/]+))?(\/source)?$/.exec(url.pathname)
    if (editing && request.method === 'POST' && !editing[1]) {
      const body = await request.json() as Record<string, unknown>
      if (typeof body.allowedParentOrigin !== 'string' || !body.allowedParentOrigin.startsWith('https://')) return Response.json({ error: 'invalid_origin' }, { status: 422 })
      if (typeof body.sourceTemplateId === 'string' && !this.templates.has(body.sourceTemplateId)) return Response.json({ error: 'not_found' }, { status: 404 })
      const id = `edit-${++this.ids}`
      this.sessions.set(id, { id, request: body, source: null, templateId: null })
      return Response.json({ sessionId: id, url: `${ESIGN_ORIGIN}/editor/page/${id}#code=code-${this.ids}` }, { status: 201 })
    }
    const session = editing?.[1] ? this.sessions.get(decodeURIComponent(editing[1])) : undefined
    if (editing && !session) return Response.json({ error: 'not_found' }, { status: 404 })
    if (session && editing?.[2] && request.method === 'POST') {
      if (session.source) return Response.json({ error: 'already_staged' }, { status: 409 })
      if (this.sourceRefusal) return Response.json({ error: this.sourceRefusal, reason: 'pdf_encrypted' }, { status: 422 })
      session.source = new Uint8Array(await request.arrayBuffer())
      return Response.json({ ok: true, changes: null }, { status: 201 })
    }
    if (session && request.method === 'GET' && !editing?.[2]) return Response.json({ templateId: session.templateId })
    if (url.pathname === '/api/templates' && request.method === 'GET') {
      const limit = Number(url.searchParams.get('limit') ?? '50')
      const newest = [...this.templates.values()].reverse().slice(0, limit)
      return Response.json({ templates: newest.map((found) => ({ id: found.id, metadata: found.metadata ?? {}, roles: found.roles, status: 'active' })) })
    }
    if (url.pathname === '/api/templates' && request.method === 'POST') {
      const form = await request.formData()
      const file = form.get('file')
      if (!(file instanceof File)) return Response.json({ error: 'invalid_file' }, { status: 422 })
      if (this.uploadRefusal) return Response.json({ error: this.uploadRefusal }, { status: 422 })
      const fields = JSON.parse(String(form.get('fields'))) as (FakeField & { id: string })[]
      const id = `tpl-${++this.ids}`
      this.templates.set(id, {
        id, roles: JSON.parse(String(form.get('roles'))) as string[], metadata: JSON.parse(String(form.get('metadata'))) as Record<string, string>,
        fields: fields.map(({ id: _id, ...field }) => field),
        prefill: [...new Map(fields.filter((field) => field.name !== undefined).map((field) => [field.name, { name: field.name!, label: field.label }])).values()],
        upload: { pdf: new Uint8Array(await file.arrayBuffer()), filename: file.name, name: String(form.get('name')), fields },
      })
      return Response.json({ id, metadata: {}, roles: [], defaultSigners: {}, tags: [], changes: null }, { status: 201 })
    }
    if (url.pathname === '/api/envelopes' && request.method === 'POST') return this.send(request)
    const envelopeMatch = /^\/api\/envelopes\/([^/]+)(\/audit|\/delivery-pdf|\/certificate|\/void|\/tasks\/([^/]+)\/recipient-view)?$/.exec(url.pathname)
    if (envelopeMatch) {
      const envelope = this.envelopes.get(decodeURIComponent(envelopeMatch[1]!))
      if (!envelope) return Response.json({ error: 'not_found' }, { status: 404 })
      const part = envelopeMatch[2] ?? ''
      const refused = this.readRefusals.get(envelope.id)
      if (refused && request.method === 'GET') return Response.json({ error: refused.error }, { status: refused.status })
      if (part === '' && request.method === 'GET') {
        return Response.json({ id: envelope.id, status: envelope.status, tasks: envelope.tasks.map(({ email: _email, ...task }) => task) })
      }
      if (part === '/audit' && request.method === 'GET') return Response.json({ events: envelope.audit })
      if (part === '/delivery-pdf' && request.method === 'GET') {
        if (envelope.status !== 'COMPLETED' || !envelope.pdf) return Response.json({ error: 'not_completed' }, { status: 409 })
        return new Response(new Uint8Array(envelope.pdf), { headers: { 'Content-Type': 'application/pdf' } })
      }
      if (part === '/certificate' && request.method === 'GET') {
        if (envelope.status !== 'COMPLETED') return Response.json({ error: 'not_completed' }, { status: 409 })
        return Response.json({
          envelope_id: envelope.id, mode: envelope.mode,
          signatures: Object.entries(envelope.consentedAt).map(([taskId, at]) => ({ task_id: taskId, consented_at: at })),
        })
      }
      if (part === '/void' && request.method === 'POST') {
        if (this.voidRefusal) return Response.json({ error: this.voidRefusal.error }, { status: this.voidRefusal.status })
        if (envelope.status === 'VOIDED') return Response.json({ id: envelope.id, status: 'VOIDED' })
        if (envelope.status !== 'IN_PROGRESS') return Response.json({ error: 'envelope_not_voidable' }, { status: 409 })
        const body = await request.json() as { reason?: string }
        envelope.status = 'VOIDED'
        envelope.voidReason = body.reason ?? null
        envelope.audit.push({ type: 'VOIDED', at: new Date().toISOString(), detail: { reason: body.reason } })
        return Response.json({ id: envelope.id, status: 'VOIDED' })
      }
      if (envelopeMatch[3] && request.method === 'POST') {
        const task = envelope.tasks.find((entry) => entry.id === decodeURIComponent(envelopeMatch[3]!))
        const body = await request.json() as Record<string, unknown>
        this.views.push({ envelopeId: envelope.id, taskId: task?.id ?? envelopeMatch[3], body })
        if (!task || task.status !== 'ACTIVE' || envelope.status !== 'IN_PROGRESS') return Response.json({ error: 'recipient_unavailable' }, { status: 404 })
        if (typeof body.signedInEmail !== 'string' || !body.signedInEmail.trim()) return Response.json({ error: 'signed_in_email_required' }, { status: 422 })
        if (body.signedInEmail.trim().toLowerCase() !== task.email.toLowerCase()) return Response.json({ error: 'signer_mismatch' }, { status: 403 })
        const parent = body.allowedParentOrigin
        if (parent !== undefined && (typeof parent !== 'string' || !parent.startsWith('https://'))) return Response.json({ error: 'invalid_parent_origin' }, { status: 422 })
        const code = `view-${++this.ids}`
        const page = new URL('/sign', ESIGN_ORIGIN)
        if (typeof parent === 'string') page.searchParams.set('host', parent)
        page.hash = `code=${code}`
        return Response.json({ code, url: page.toString() }, { status: 201 })
      }
    }
    const template = /^\/api\/templates\/([^/]+)$/.exec(url.pathname)
    if (template && request.method === 'GET') {
      const found = this.templates.get(decodeURIComponent(template[1]!))
      return found ? Response.json({ ...found, status: 'active' }) : Response.json({ error: 'not_found' }, { status: 404 })
    }
    return Response.json({ error: 'not_found' }, { status: 404 })
  }

  /** `POST /api/envelopes`: the same key with the same bytes answers the envelope it made; with others, a 409. */
  private async send(request: Request): Promise<Response> {
    const key = request.headers.get('Idempotency-Key')
    if (!key) return Response.json({ error: 'idempotency_key_required' }, { status: 400 })
    const body = await request.text()
    const earlier = [...this.envelopes.values()].find((envelope) => envelope.key === key)
    if (earlier) {
      return earlier.body === body ? Response.json({ id: earlier.id, status: earlier.status }, { status: 201 }) : Response.json({ error: 'idempotency_conflict' }, { status: 409 })
    }
    if (this.sendRefusal) return Response.json({ error: this.sendRefusal.error, ...(this.sendRefusal.fields ? { fields: this.sendRefusal.fields } : {}) }, { status: this.sendRefusal.status })
    const sent = JSON.parse(body) as { templateId: string; recipients: { role: string; email: string; expiresAt?: string }[] }
    if (!this.templates.has(sent.templateId)) return Response.json({ error: 'not_found' }, { status: 404 })
    const id = `env-${++this.ids}`
    this.envelopes.set(id, {
      id, key, body, request: JSON.parse(body) as Record<string, unknown>, status: 'IN_PROGRESS',
      tasks: sent.recipients.map((recipient, index) => ({
        id: `task-${++this.ids}`, role: recipient.role, email: recipient.email, status: index === 0 ? 'ACTIVE' : 'PENDING',
        ...(recipient.expiresAt ? { expiresAt: recipient.expiresAt } : {}),
      })),
      audit: [{ type: 'SENT', at: new Date().toISOString() }], mode: 'KEY_TSA', consentedAt: {}, pdf: null, voidReason: null,
    })
    await this.onSend?.()
    if (this.answerLost) return Response.json({ error: 'unavailable' }, { status: 503 })
    return Response.json({ id, status: 'IN_PROGRESS' }, { status: 201 })
  }

  /** The one envelope sent (tests that send once). */
  only(): FakeEnvelope {
    const all = [...this.envelopes.values()]
    if (all.length !== 1) throw new Error(`${all.length} envelopes, not one`)
    return all[0]!
  }

  /** `role` signs at `at`: their task is signed, with Esign's SIGNED event (unless `audit` is false), and the next turn starts. */
  sign(envelopeId: string, role: string, at: number, options: { audit?: boolean } = {}): void {
    const envelope = this.envelopes.get(envelopeId)!
    const index = envelope.tasks.findIndex((task) => task.role === role)
    const task = envelope.tasks[index]!
    task.status = 'SIGNED'
    envelope.consentedAt[task.id] = at
    if (options.audit !== false) envelope.audit.push({ type: 'SIGNED', at: new Date(at).toISOString(), recipient: { role } })
    const next = envelope.tasks[index + 1]
    if (next) next.status = 'ACTIVE'
  }

  /**
   * Everyone signed (those not yet, at `at`): the envelope completes, its signed copy being the packet's PDF with a
   * certificate page after it.
   */
  async complete(envelopeId: string, at: number, options: { mode?: FakeEnvelope['mode']; audit?: boolean } = {}): Promise<void> {
    const envelope = this.envelopes.get(envelopeId)!
    for (const task of envelope.tasks) if (task.status !== 'SIGNED') this.sign(envelopeId, task.role, at, options)
    const template = this.templates.get(envelope.request.templateId as string)
    const signed = template?.upload ? await PDFDocument.load(template.upload.pdf) : await PDFDocument.create()
    signed.addPage([612, 792])
    envelope.pdf = await signed.save()
    envelope.mode = options.mode ?? 'KEY_TSA'
    envelope.status = 'COMPLETED'
    envelope.audit.push({ type: 'COMPLETED', at: new Date(at).toISOString() })
  }

  /** The envelope ends without everyone signing: declined (with a reason), expired, or voided in Esign. */
  finish(envelopeId: string, status: 'DECLINED' | 'EXPIRED' | 'VOIDED', reason?: string): void {
    const envelope = this.envelopes.get(envelopeId)!
    envelope.status = status
    if (status === 'DECLINED') {
      const active = envelope.tasks.find((task) => task.status === 'ACTIVE')
      envelope.audit.push({ type: 'DECLINED', at: new Date().toISOString(), recipient: { role: active?.role ?? 'holder' }, ...(reason ? { detail: { reason } } : {}) })
    }
  }

  /** A person saves in the editor of `sessionId`: Esign keeps the fields as a new template of the session's roles. */
  save(sessionId: string, fields: FakeField[], prefill: FakeTemplate['prefill'] = []): string {
    const session = this.sessions.get(sessionId)
    if (!session) throw new Error(`No editing session ${sessionId}`)
    const source = typeof session.request.sourceTemplateId === 'string' ? this.templates.get(session.request.sourceTemplateId) : undefined
    const id = `tpl-${++this.ids}`
    this.templates.set(id, { id, roles: source?.roles ?? session.request.roles as string[], fields, prefill })
    session.templateId = id
    return id
  }

  /** What Cap Table needs to reach this fake: the gateway's mail address (its origin is the platform's) and the fetch. */
  env(overrides: Partial<EsignEnv> = {}): EsignEnv {
    return { SUGER_MAIL_URL: `${PLATFORM_ORIGIN}/__insulin/mail`, ESIGN_FETCH: this.fetch, CAPTABLE_SEAL_KEY: TEST_SEAL_KEY, ...overrides }
  }
}
