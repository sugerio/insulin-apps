// What Cap Table reaches outside its Worker in production, standing in for it in the workerd smoke (apps/captable.mjs):
// the platform's mail relay and token endpoint, and Esign's API, on one local server. The Worker is given
// http://localhost:<port>/__insulin/mail as its relay (SUGER_MAIL_URL), and derives the rest from it as it does in
// production: the token endpoint at http://localhost:<port>/oauth/token and Esign at http://esign.localhost:<port>,
// both answered here by host. Only what the smoke's checks use, answered the way the platform and Esign answer it
// (esign/docs/public/api.md); every message the relay is sent is kept for the checks. Synthetic data only.
import { createServer } from 'node:http'
import { lookup } from 'node:dns/promises'

export const CLIENT_ID = 'sa_captable_smoke'
export const CLIENT_SECRET = 'cs_synthetic_smoke_secret_0123456789'
/** The app token the deploy gives the Worker, for the relay: synthetic. */
const APP_TOKEN = 'smoke-app-token-0123456789abcdef'
/** A test ring for Cap Table's credential key: one version, a fixed synthetic key. */
const SEAL_KEY = `v1:${Buffer.alloc(32, 9).toString('base64')}`
const LOOPBACK = new Set(['127.0.0.1', '::1'])

/** A PDF of `pages` blank Letter pages, with a cross-reference table, as a small hand-written file. */
export function blankPdf(pages) {
  const kids = Array.from({ length: pages }, (_, index) => `${index + 3} 0 R`).join(' ')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`,
    ...Array.from({ length: pages }, () => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>'),
  ]
  let text = '%PDF-1.7\n'
  const offsets = objects.map((body, index) => {
    const offset = text.length
    text += `${index + 1} 0 obj\n${body}\nendobj\n`
    return offset
  })
  const xref = text.length
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`
  text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(text)
}

const answer = (body, status = 200) => Response.json(body, { status })

/**
 * Starts the stand-ins for the Insulin organization `organizationId` (whose Esign client the company connects).
 * `appVars` are the variables the Worker needs to reach them; `mail` the relay's messages; `esign` plays the person in
 * Esign's editor (`save`) and the signers (`complete`).
 */
export async function startStandIns({ organizationId }) {
  // Esign's address is a subdomain of localhost, which the system's resolver must send back to this machine.
  const resolved = await lookup('esign.localhost', { all: true }).catch(() => [])
  if (!resolved.some(({ address }) => LOOPBACK.has(address))) {
    throw new Error('esign.localhost does not resolve to this machine, so the Worker cannot reach the Esign stand-in')
  }
  const mail = []
  const tokens = new Set()
  const sessions = new Map()
  const templates = new Map()
  const envelopes = new Map()
  let ids = 0
  let esignOrigin = ''

  function token(request) {
    const value = /^Bearer (.+)$/.exec(request.headers.get('authorization') ?? '')?.[1]
    return value && tokens.has(value) ? value : null
  }

  async function platform(request, url) {
    if (request.method === 'POST' && url.pathname === '/oauth/token') {
      const [id, secret] = atob(/^Basic (.+)$/.exec(request.headers.get('authorization') ?? '')?.[1] ?? '').split(':').map(decodeURIComponent)
      const body = new URLSearchParams(await request.text())
      if (id !== CLIENT_ID || secret !== CLIENT_SECRET) return answer({ error: 'invalid_client' }, 401)
      if (body.get('grant_type') !== 'client_credentials' || body.get('resource') !== esignOrigin) return answer({ error: 'invalid_target' }, 400)
      const issued = `smoke-token-${++ids}`
      tokens.add(issued)
      return answer({ access_token: issued, token_type: 'Bearer', expires_in: 3600 })
    }
    if (request.method === 'POST' && url.pathname === '/__insulin/mail') {
      if (request.headers.get('authorization') !== `Bearer ${APP_TOKEN}`) return answer({ error: 'unauthorized' }, 401)
      if (request.headers.get('x-suger-organization-id') !== organizationId) return answer({ error: 'not_found' }, 404)
      mail.push(await request.json())
      return answer({ ok: true }, 202)
    }
    return answer({ error: 'not_found' }, 404)
  }

  async function esign(request, url) {
    if (!token(request)) return answer({ error: 'unauthorized' }, 401)
    const { method } = request
    const path = url.pathname
    if (method === 'GET' && path === '/api/me') {
      return answer({ organizationId, role: 'EDITOR', permissions: ['esign.view', 'esign.manage'], signingEnabled: true })
    }
    if (method === 'POST' && path === '/api/template-editing-sessions') {
      const body = await request.json()
      const id = `edit-${++ids}`
      sessions.set(id, { roles: body.roles ?? [], source: null, templateId: null })
      return answer({ sessionId: id, url: `${esignOrigin}/editor/page/${id}#code=code-${ids}` }, 201)
    }
    const editing = /^\/api\/template-editing-sessions\/([^/]+)(\/source)?$/.exec(path)
    if (editing) {
      const session = sessions.get(decodeURIComponent(editing[1]))
      if (!session) return answer({ error: 'not_found' }, 404)
      if (method === 'POST' && editing[2]) {
        session.source = new Uint8Array(await request.arrayBuffer())
        return answer({ ok: true, changes: null }, 201)
      }
      if (method === 'GET' && !editing[2]) return answer({ templateId: session.templateId })
    }
    if (method === 'GET' && path === '/api/templates') {
      return answer({ templates: [...templates.values()].reverse().map(({ id, roles, metadata }) => ({ id, metadata, roles, status: 'active' })) })
    }
    if (method === 'POST' && path === '/api/templates') {
      const form = await request.formData()
      if (!(form.get('file') instanceof File)) return answer({ error: 'invalid_file' }, 422)
      const id = `tpl-${++ids}`
      const fields = JSON.parse(String(form.get('fields'))).map(({ id: _id, ...field }) => field)
      templates.set(id, { id, roles: JSON.parse(String(form.get('roles'))), metadata: JSON.parse(String(form.get('metadata'))), fields, prefill: [] })
      return answer({ id, metadata: {}, roles: [], defaultSigners: {}, tags: [], changes: null }, 201)
    }
    const template = /^\/api\/templates\/([^/]+)$/.exec(path)
    if (method === 'GET' && template) {
      const found = templates.get(decodeURIComponent(template[1]))
      return found ? answer({ ...found, status: 'active' }) : answer({ error: 'not_found' }, 404)
    }
    if (method === 'POST' && path === '/api/envelopes') {
      const key = request.headers.get('idempotency-key')
      if (!key) return answer({ error: 'idempotency_key_required' }, 400)
      const body = await request.text()
      const earlier = [...envelopes.values()].find((envelope) => envelope.key === key)
      if (earlier) return earlier.body === body ? answer({ id: earlier.id, status: earlier.status }, 201) : answer({ error: 'idempotency_conflict' }, 409)
      const sent = JSON.parse(body)
      if (!templates.has(sent.templateId)) return answer({ error: 'not_found' }, 404)
      const id = `env-${++ids}`
      envelopes.set(id, {
        id, key, body, request: sent, status: 'IN_PROGRESS', pdf: null, consentedAt: {},
        tasks: sent.recipients.map((recipient, index) => ({ id: `task-${++ids}`, role: recipient.role, status: index === 0 ? 'ACTIVE' : 'PENDING' })),
        audit: [{ type: 'SENT', at: new Date().toISOString() }],
      })
      return answer({ id, status: 'IN_PROGRESS' }, 201)
    }
    const envelopePath = /^\/api\/envelopes\/([^/]+)(\/audit|\/delivery-pdf|\/certificate)?$/.exec(path)
    if (method === 'GET' && envelopePath) {
      const envelope = envelopes.get(decodeURIComponent(envelopePath[1]))
      if (!envelope) return answer({ error: 'not_found' }, 404)
      const part = envelopePath[2] ?? ''
      if (part === '') return answer({ id: envelope.id, status: envelope.status, tasks: envelope.tasks })
      if (part === '/audit') return answer({ events: envelope.audit })
      if (envelope.status !== 'COMPLETED') return answer({ error: 'not_completed' }, 409)
      if (part === '/delivery-pdf') return new Response(envelope.pdf, { headers: { 'Content-Type': 'application/pdf' } })
      return answer({
        envelope_id: envelope.id, mode: 'KEY_TSA',
        signatures: Object.entries(envelope.consentedAt).map(([taskId, at]) => ({ task_id: taskId, consented_at: at })),
      })
    }
    return answer({ error: 'not_found' }, 404)
  }

  const server = createServer(async (incoming, outgoing) => {
    try {
      const chunks = []
      for await (const chunk of incoming) chunks.push(chunk)
      const headers = new Headers()
      for (const [name, value] of Object.entries(incoming.headers)) if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value)
      const hasBody = !['GET', 'HEAD'].includes(incoming.method ?? 'GET')
      const request = new Request(`http://${incoming.headers.host}${incoming.url}`, { method: incoming.method, headers, body: hasBody ? Buffer.concat(chunks) : undefined })
      const url = new URL(request.url)
      const reply = url.hostname === 'esign.localhost' ? await esign(request, url) : await platform(request, url)
      outgoing.writeHead(reply.status, Object.fromEntries(reply.headers))
      outgoing.end(Buffer.from(await reply.arrayBuffer()))
    } catch (error) {
      outgoing.writeHead(500, { 'Content-Type': 'application/json' })
      outgoing.end(JSON.stringify({ error: 'stand_in_failed', message: error instanceof Error ? error.message : String(error) }))
    }
  })
  // Both loopback addresses, as either may be what localhost and esign.localhost resolve to; IPv4 alone without IPv6.
  await new Promise((accept, reject) => {
    server.once('error', (error) => {
      if (error.code !== 'EAFNOSUPPORT' && error.code !== 'EADDRNOTAVAIL') return reject(error)
      server.once('error', reject)
      server.listen(0, '127.0.0.1', accept)
    })
    server.listen({ port: 0, host: '::', ipv6Only: false }, accept)
  })
  const { port } = server.address()
  esignOrigin = `http://esign.localhost:${port}`

  return {
    appVars: { SUGER_MAIL_URL: `http://localhost:${port}/__insulin/mail`, SUGER_APP_TOKEN: APP_TOKEN, CAPTABLE_SEAL_KEY: SEAL_KEY },
    mail,
    esign: {
      /** A person saves boxes in the editor of `sessionId`: Esign keeps them as a template of the session's roles. */
      save(sessionId, fields) {
        const session = sessions.get(sessionId)
        if (!session) throw new Error(`The Esign stand-in has no editing session ${sessionId}`)
        const id = `tpl-${++ids}`
        templates.set(id, { id, roles: session.roles, metadata: {}, fields, prefill: [] })
        session.templateId = id
      },
      /** Everyone signs, and the envelope completes, its signed copy being `pages` pages with a certificate page after them. */
      complete(envelopeId, pages) {
        const envelope = envelopes.get(envelopeId)
        if (!envelope) throw new Error(`The Esign stand-in has no envelope ${envelopeId}`)
        const at = Date.now()
        for (const task of envelope.tasks) {
          task.status = 'SIGNED'
          envelope.consentedAt[task.id] = at
          envelope.audit.push({ type: 'SIGNED', at: new Date(at).toISOString(), recipient: { role: task.role } })
        }
        envelope.status = 'COMPLETED'
        envelope.pdf = blankPdf(pages + 1)
        envelope.audit.push({ type: 'COMPLETED', at: new Date(at).toISOString() })
      },
    },
    close: () => new Promise((accept) => {
      server.closeAllConnections()
      server.close(() => accept())
    }),
  }
}
