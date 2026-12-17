import { AUDIT, recordAuditQuietly } from './audit.ts';
import { envelopeDetails } from './details.ts';
import { MailRelayError, type Mailer } from './mail.ts';
import type { SignedCopy } from './signed-copy-file.ts';

/**
 * Once an envelope is completed, every signer is emailed their copy of the record: the signed PDF
 * followed by its certificate of completion (the delivery PDF, signed-copy-file.ts), so that they
 * can keep it (ESIGN Act / UETA). The subject names the document ("Completed: Reseller Agreement").
 * The copy is attached when it is at most ATTACHMENT_MAX_BYTES, and every notice also carries a link
 * to the public /copy page: a random token (only its SHA-256 is stored) that downloads the same copy
 * once, within 30 days, for whoever can't open the attachment or didn't get one. The page asks
 * before downloading, so a mail scanner that opens the link uses nothing up. Each notice is reserved
 * before sending, so concurrent runs (the signing request, process-due) send it once; a reservation
 * whose send failed is retried after a while.
 */

/** How long a reservation without a sent notice blocks another attempt. */
const RETRY_AFTER_MS = 15 * 60 * 1000;
/** How long a signed-copy link works. */
export const COPY_LINK_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** The largest copy attached, in bytes: well inside the relay's 10 MiB for all attachments. A larger one is sent as the link only. */
export const ATTACHMENT_MAX_BYTES = 7 * 1024 * 1024;
/** The longest document name a subject shows (the relay takes 200 characters). */
const SUBJECT_NAME_MAX = 150;

/**
 * A completion notice's subject: "Completed: <document name>", the name on one line (no control, line-separator or
 * bidirectional characters) and cut to SUBJECT_NAME_MAX characters; "Completed: your signed document" without one.
 */
export function completionSubject(documentName: string | undefined): string {
  const name = [...(documentName ?? '').replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').replace(/\s+/gu, ' ').trim()];
  const shown = name.length > SUBJECT_NAME_MAX ? `${name.slice(0, SUBJECT_NAME_MAX - 1).join('').trimEnd()}…` : name.join('');
  return `Completed: ${shown || 'your signed document'}`;
}

/** How a notice's copy goes: attached, too large to attach, or by the link alone (it couldn't be built or attached). */
type CopyDelivery = { attached: SignedCopy } | { tooLarge: true } | null;

/** A completion notice's text, for each way its copy goes. */
export function completionText(recipientName: string, documentName: string | undefined, link: string, envelopeId: string, delivery: CopyDelivery): string {
  const name = (documentName ?? '').replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').replace(/\s+/gu, ' ').trim();
  const signed = `Everyone has signed ${name ? `"${name}"` : 'the document'}.`;
  const copy = 'the signed document followed by its certificate of completion';
  const body = delivery && 'attached' in delivery
    ? [`${signed} Your copy is attached (${delivery.attached.filename}): ${copy}. Keep it for your records.`, '', 'If it isn\'t attached, or you can\'t open it, download the same copy from this link. It works once, within 30 days:', '', link]
    : [`${signed} ${delivery ? 'Your copy is too large to attach to this email, so download' : 'Download'} your copy, ${copy}, from this link and keep it for your records:`, '', link, '', 'The link works once, within 30 days.'];
  return [`Hello ${recipientName},`, '', ...body, '', `Envelope: ${envelopeId}`].join('\n');
}

const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
export const linkHash = async (token: string) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))));

/**
 * Emails each signer of a completed envelope their copy, attached when `copy` builds it (once, and only when a notice
 * is due) and it isn't too large, with a link to it at `origin` (the app's own). A relay that refuses the message with
 * its attachment (400, or 502 `send_failed`) is asked again at once for the link alone, so that a copy the mail
 * service won't carry never holds the notice up; a limit (429) or an outage (503) is retried later, as before. The link
 * row commits with the reservation's success only: a send that failed leaves a link nobody received, which simply
 * expires.
 */
export async function sendSignedCopies(db: D1Database, tenantId: string, envelopeId: string, mailer: Mailer, origin: string, now = Date.now(), copy?: () => Promise<SignedCopy>, deadline = Infinity): Promise<{ sent: number; skipped: number }> {
  const envelope = await db.prepare('SELECT status,details_json FROM envelopes WHERE id=? AND tenant_id=?').bind(envelopeId, tenantId).first<{ status: string; details_json: string | null }>();
  if (envelope?.status !== 'COMPLETED') throw new Error('Envelope not completed');
  const documentName = envelopeDetails(envelope.details_json).documentName;
  const subject = completionSubject(documentName);
  // Built once, for the first notice due; a copy that can't be built goes as the link alone.
  let built: Promise<CopyDelivery> | undefined;
  const delivery = () => built ??= (copy ? copy().then((file): CopyDelivery => file.bytes.byteLength > ATTACHMENT_MAX_BYTES ? { tooLarge: true } : { attached: file }, () => {
    console.error(`Esign: could not build the signed copy of envelope ${envelopeId} to attach; the notices carry the link alone`);
    return null;
  }) : Promise.resolve(null));
  const tasks = (await db.prepare("SELECT id,recipient_name,recipient_email FROM tasks WHERE envelope_id=? AND status='SIGNED' ORDER BY routing_order").bind(envelopeId).all<{ id: string; recipient_name: string; recipient_email: string }>()).results;
  let sent = 0, skipped = 0;
  for (const task of tasks) {
    // Past `deadline` (the platform's tick, envelope-completion.ts), no notice starts: none is reserved, so the next run
    // sends it.
    if (Date.now() >= deadline) break;
    const reserved = await db.prepare('INSERT INTO copy_deliveries (envelope_id,task_id,reserved_at) VALUES (?,?,?) ON CONFLICT(envelope_id,task_id) DO UPDATE SET reserved_at=excluded.reserved_at WHERE copy_deliveries.sent_at IS NULL AND copy_deliveries.reserved_at<?')
      .bind(envelopeId, task.id, now, now - RETRY_AFTER_MS).run();
    if (reserved.meta.changes !== 1) { skipped++; continue; }
    try {
      const token = hex(crypto.getRandomValues(new Uint8Array(32)));
      await db.prepare('INSERT INTO signed_copy_links (token_hash,tenant_id,envelope_id,task_id,created_at,expires_at) VALUES (?,?,?,?,?,?)')
        .bind(await linkHash(token), tenantId, envelopeId, task.id, now, now + COPY_LINK_TTL_MS).run();
      const link = `${origin}/copy#token=${token}`;
      const how = await delivery();
      if (how && 'attached' in how) {
        try {
          await mailer.send(task.recipient_email, subject, completionText(task.recipient_name, documentName, link, envelopeId, how), [{ filename: how.attached.filename, content: how.attached.bytes }]);
        } catch (error) {
          if (!(error instanceof MailRelayError) || (error.status !== 400 && error.status !== 502)) throw error;
          await mailer.send(task.recipient_email, subject, completionText(task.recipient_name, documentName, link, envelopeId, null));
        }
      } else {
        await mailer.send(task.recipient_email, subject, completionText(task.recipient_name, documentName, link, envelopeId, how));
      }
      await db.prepare('UPDATE copy_deliveries SET sent_at=? WHERE envelope_id=? AND task_id=?').bind(now, envelopeId, task.id).run();
      await recordAuditQuietly(db, { envelopeId, taskId: task.id, type: AUDIT.copySent, detail: { to: task.recipient_email, delivery: 'email' } });
      sent++;
    } catch {
      console.error(`Esign: could not send the signed-copy notice for envelope ${envelopeId}; process-due retries it`);
    }
  }
  return { sent, skipped };
}

/**
 * Uses a signed-copy link once: the envelope and task it opens, or null when it is unknown, used or
 * expired. The use is one conditional statement, so two opens at once download it once.
 */
export async function useCopyLink(db: D1Database, token: string, now = Date.now()): Promise<{ tenantId: string; envelopeId: string; taskId: string } | null> {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const hash = await linkHash(token);
  const used = await db.prepare('UPDATE signed_copy_links SET used_at=? WHERE token_hash=? AND used_at IS NULL AND expires_at>?').bind(now, hash, now).run();
  if (used.meta.changes !== 1) return null;
  const row = await db.prepare('SELECT tenant_id,envelope_id,task_id FROM signed_copy_links WHERE token_hash=?').bind(hash).first<{ tenant_id: string; envelope_id: string; task_id: string }>();
  return row ? { tenantId: row.tenant_id, envelopeId: row.envelope_id, taskId: row.task_id } : null;
}

/** Makes a used link usable again, when what it opens could not be delivered. */
export async function releaseCopyLink(db: D1Database, token: string): Promise<void> {
  if (!/^[a-f0-9]{64}$/.test(token)) return;
  await db.prepare('UPDATE signed_copy_links SET used_at=NULL WHERE token_hash=?').bind(await linkHash(token)).run();
}

/**
 * Completed envelopes with a signer whose notice has not been sent, created or sealed in the last week (its managed
 * seal's timestamp, written in the same batch that completes it: seal/evidence.ts commitSeal; one lookup by its key):
 * an envelope sent long before it was sealed is retried too, as one the tick sealed past its deadline
 * (envelope-completion.ts) must be. Of one organization, when given.
 */
export async function envelopesOwingCopies(db: D1Database, now = Date.now(), limit = 25, tenantId: string | null = null): Promise<{ id: string; tenant_id: string }[]> {
  return (await db.prepare(`SELECT e.id,e.tenant_id FROM envelopes e WHERE e.status='COMPLETED' AND (e.created_at>?1 OR EXISTS (SELECT 1 FROM seals s WHERE s.envelope_id=e.id AND s.timestamp_time>?1)) AND (?3 IS NULL OR e.tenant_id=?3) AND EXISTS (
      SELECT 1 FROM tasks t WHERE t.envelope_id=e.id AND t.status='SIGNED' AND NOT EXISTS (SELECT 1 FROM copy_deliveries d WHERE d.envelope_id=e.id AND d.task_id=t.id AND d.sent_at IS NOT NULL))
    ORDER BY RANDOM() LIMIT ?2`).bind(now - 7 * 24 * 60 * 60 * 1000, limit, tenantId).all<{ id: string; tenant_id: string }>()).results;
}
