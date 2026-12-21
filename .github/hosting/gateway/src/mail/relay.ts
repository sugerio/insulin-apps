// The mail relay for apps (DESIGN.md §8.2): POST https://<apex>/__insulin/mail. Apps get no e-mail binding, so an app
// Worker that must write to someone (an Esign recipient's one-time code, say) sends one message at a time here, with
// its SUGER_APP_TOKEN and the organization it is serving, and at most MAX_ATTACHMENTS PDF attachments. The gateway
// sends it from its own address, named after the organization and the app ("Acme via Esign"), under the
// per-recipient caps and a daily cap per organization and app.
import type { Context } from '../context.ts'
import { isId, sha256Hex } from '../crypto.ts'
import { APP_MAIL_DAILY_LIMIT, reserveAppMailSlot } from '../db/mail.ts'
import { BodyTooLarge, isJsonBody, readText } from '../http/request.ts'
import { jsonResponse } from '../http/response.ts'
import { log } from '../log.ts'
import { appForToken } from '../integrations/proxy.ts'
import { bearerToken } from '../oauth/tokens.ts'
import { allowAppMail } from '../ratelimit.ts'
import { cleanText, normalizeEmail } from '../validate.ts'
import { attachmentFilename, senderAddress, senderName } from './sender.ts'
import { deliver, type MailAttachment } from './transport.ts'

export { APP_MAIL_DAILY_LIMIT }

const SUBJECT_MAX = 200
const TEXT_MAX = 20_000
const HTML_MAX = 100_000
/** At most this many attachments a message, PDFs only. */
export const MAX_ATTACHMENTS = 3
/** The attachments' decoded bytes, all together. */
export const ATTACHMENTS_MAX_BYTES = 10 * 1024 * 1024
/** The text fields at their longest, the attachments base64-encoded, and room for the JSON around them. */
const BODY_LIMIT_BYTES = Math.ceil(ATTACHMENTS_MAX_BYTES / 3) * 4 + 4 * (TEXT_MAX + HTML_MAX) + 64 * 1024

function problem(error: string, status: number, headers: Record<string, string> = {}): Response {
  return jsonResponse({ error }, status, headers)
}

interface AppMail {
  to: string
  subject: string
  text: string
  html: string
  replyTo: string | null
  attachments: MailAttachment[]
}

/**
 * Whether `text` is standard base64 with its padding, as JSON carries bytes: a loop, not a regular expression, which
 * on a file of several MiB can run out of backtracking stack.
 */
function isBase64(text: string): boolean {
  if (!text || text.length % 4 !== 0) return false
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0
  for (let i = 0; i < text.length - padding; i += 1) {
    const c = text.charCodeAt(i)
    // A-Z, a-z, 0-9, + and /
    if (!((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 43 || c === 47)) return false
  }
  return true
}
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] // %PDF-

/** The attachments, [] when there are none, or null when any is malformed, not a PDF, or they are too many or too big. */
function readAttachments(value: unknown): MailAttachment[] | null {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || value.length > MAX_ATTACHMENTS) return null
  const out: MailAttachment[] = []
  let total = 0
  for (const item of value) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return null
    const { filename, type, content, ...rest } = item as Record<string, unknown>
    if (Object.keys(rest).length || type !== 'application/pdf' || typeof content !== 'string' || !isBase64(content)) return null
    const name = attachmentFilename(filename)
    if (!name) return null
    // Decoded size from the encoded length, before decoding anything.
    total += (content.length / 4) * 3 - (content.endsWith('==') ? 2 : content.endsWith('=') ? 1 : 0)
    if (total > ATTACHMENTS_MAX_BYTES) return null
    const binary = atob(content)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
    if (PDF_MAGIC.some((byte, i) => bytes[i] !== byte)) return null
    out.push({ filename: name, type: 'application/pdf', content: bytes })
  }
  return out
}

/** The message, or null when any field is missing, too long or malformed. */
function readMail(value: unknown): AppMail | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const body = value as Record<string, unknown>
  const to = normalizeEmail(body.to)
  const subject = typeof body.subject === 'string' ? cleanText(body.subject) : ''
  const text = body.text
  const html = body.html ?? ''
  const replyTo = body.replyTo === undefined || body.replyTo === null ? null : normalizeEmail(body.replyTo)
  if (!to || !subject || [...subject].length > SUBJECT_MAX) return null
  if (typeof text !== 'string' || !text.trim() || text.length > TEXT_MAX) return null
  if (typeof html !== 'string' || html.length > HTML_MAX) return null
  if (body.replyTo !== undefined && body.replyTo !== null && !replyTo) return null
  const attachments = readAttachments(body.attachments)
  if (!attachments) return null
  return { to, subject, text, html, replyTo, attachments }
}

export async function appMailRelay(ctx: Context): Promise<Response> {
  if (ctx.site !== 'apex') return problem('not_found', 404)
  if (ctx.request.method !== 'POST') return problem('method_not_allowed', 405, { Allow: 'POST' })
  const master = ctx.config.secretKey
  if (!master) return problem('not_configured', 503)
  const app = await appForToken(ctx, master, bearerToken(ctx.request))
  if (!app) return problem('unauthorized', 401)
  // The tenant the app serves: an organization, or for a personal app (DESIGN.md §2.6) the person, by the id the app
  // was sent as x-suger-organization-id.
  const tenantId = ctx.request.headers.get('x-suger-organization-id')
  if (!isId(tenantId)) return problem('invalid_request', 400)
  if (!(await allowAppMail(ctx, app.name, tenantId))) return problem('rate_limited', 429, { 'Retry-After': '60' })
  let orgName: string | null = null
  if (app.personal) {
    const person = await ctx.config.db.prepare('SELECT status FROM users WHERE id = ?1').bind(tenantId).first<{ status: string }>()
    if (!person) return problem('unknown_person', 404)
    // Nobody the operators suspended or disabled acts through a personal app (DESIGN.md §11.3).
    if (person.status !== 'active') return problem('person_unavailable', 403)
  } else {
    const org = await ctx.config.db.prepare('SELECT status, name FROM orgs WHERE id = ?1').bind(tenantId).first<{ status: string; name: string | null }>()
    if (!org) return problem('unknown_organization', 404)
    // Nobody acts in an organization the operators suspended or disabled (DESIGN.md §11.3), the app's tick included.
    if (org.status !== 'active') return problem('organization_unavailable', 403)
    orgName = org.name
  }
  const orgId = app.personal ? null : tenantId
  const userId = app.personal ? tenantId : null
  if (!isJsonBody(ctx.request)) return problem('invalid_request', 400)
  let mail: AppMail | null
  try {
    mail = readMail(JSON.parse(await readText(ctx.request, BODY_LIMIT_BYTES)))
  } catch (error) {
    if (error instanceof BodyTooLarge || error instanceof SyntaxError) return problem('invalid_request', 400)
    throw error
  }
  if (!mail) return problem('invalid_request', 400)

  const kind = `app:${app.name}`
  const slot = await reserveAppMailSlot(ctx.config.db, { recipientHash: await sha256Hex(mail.to), kind, orgId, userId, now: ctx.now })
  if (slot === null) {
    log('app_mail_capped', { app: app.name, org: orgId, user: userId })
    return problem('rate_limited', 429, { 'Retry-After': '3600' })
  }
  const outcome = await deliver(ctx, slot, {
    kind,
    orgId,
    to: mail.to,
    from: { email: senderAddress(ctx.config.mailFrom.email, app.mailSender), name: senderName(app.title, orgName) },
    replyTo: mail.replyTo,
    content: { subject: mail.subject, text: mail.text, html: mail.html },
    attachments: mail.attachments,
  })
  if (outcome !== 'sent') return problem('send_failed', 502)
  return jsonResponse({ status: 'sent' }, 202)
}
