import type { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Env } from './app.ts';
import { AUDIT, requestFacts } from './audit.ts';
import { contactUpserts } from './contacts.ts';
import { taskDetails, type TaskDetails } from './details.ts';
import { sendDueInvitations } from './envelope-completion.ts';
import { assertRenderableRecipientNames } from './field-render.ts';
import { sameEmail } from './invitations.ts';
import { unknownKeys } from './metadata.ts';
import { requireRole } from './ownership.ts';
import { parseNamedBy, parseSignerFacts } from './signer-facts.ts';
import { expireIfDue } from './task-expiry.ts';

/**
 * Changing who signs as a role, in the same envelope: `POST /api/envelopes/{id}/tasks/{taskId}/recipient` with
 * `{name, email, title?, onBehalfOf?, namedBy?, reason?, by?, expectedEmail}`. Only for a task nobody has signed, in an
 * envelope out for signature; the envelope, the task and everything signed so far stay as they are.
 *
 * One batch makes the change: the RECIPIENT_CHANGED audit event first (the migration 0008 trigger lets a task's email
 * change only right after the event that names that change), then the task's new recipient, and the end of everything
 * the old one held: their one-time codes, their open pages (a verified page could otherwise sign as the new
 * recipient), their emailed code and their invitation link. Each statement after the event runs only if this
 * request's event was written, so a change that lost a race writes nothing.
 *
 * `expectedEmail` is the recipient the caller means to replace: a change made by someone else meanwhile answers 409
 * `recipient_changed` instead of being undone, and the same change sent again answers 200 with `changed: false`.
 * Whoever's turn it is gets their invitation as the task's delivery says: Esign emails it, or the host opens the page.
 */

const MAX_NAME = 200;
const MAX_EMAIL = 254;
const MAX_REASON = 500;
const MAX_BY = 300;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CONTROL = /[\u0000-\u001f\u007f]/;
const FIELDS = ['name', 'email', 'title', 'onBehalfOf', 'namedBy', 'reason', 'by', 'expectedEmail'];

type Change = { name: string; email: string; expectedEmail: string; reason: string | null; by: string | null; details: Pick<TaskDetails, 'title' | 'onBehalfOf' | 'namedBy'> };

/** Trimmed text of at most `max` characters without control characters: null when absent or empty, or 'invalid'. */
function optionalText(value: unknown, max: number): string | null | 'invalid' {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return 'invalid';
  const text = value.trim();
  return text.length > max || CONTROL.test(text) ? 'invalid' : text || null;
}

/** The request's change, or 'invalid'. */
function parseChange(body: Record<string, unknown>): Change | 'invalid' {
  const name = optionalText(body.name, MAX_NAME), email = optionalText(body.email, MAX_EMAIL), expectedEmail = optionalText(body.expectedEmail, MAX_EMAIL);
  const reason = optionalText(body.reason, MAX_REASON), by = optionalText(body.by, MAX_BY);
  const facts = parseSignerFacts(body as { title?: unknown; onBehalfOf?: unknown }), namedBy = parseNamedBy(body.namedBy);
  if (!name || name === 'invalid' || !email || email === 'invalid' || !EMAIL.test(email) || !expectedEmail || expectedEmail === 'invalid') return 'invalid';
  if (reason === 'invalid' || by === 'invalid' || facts === 'invalid' || namedBy === 'invalid') return 'invalid';
  return { name, email, expectedEmail, reason, by, details: { ...facts, ...(namedBy ? { namedBy } : {}) } };
}

type TaskRow = { id: string; role: string; recipient_name: string; recipient_email: string; status: string; details_json: string; envelope_status: string; signed: number };

export function mountRecipientChangeRoutes(app: Hono<Env>): void {
  // 16 KiB: the fields' limits are in characters, and a reason or a name in another script takes up to 4 bytes each.
  app.post('/api/envelopes/:id/tasks/:taskId/recipient', bodyLimit({ maxSize: 16384 }), async (context) => {
    const id = context.req.param('id'), taskId = context.req.param('taskId');
    const refused = await requireRole(context, 'envelope', id, 'editor');
    if (refused) return refused;
    let body: unknown;
    try { body = await context.req.json(); } catch { return context.json({ error: 'invalid_json' }, 400); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return context.json({ error: 'invalid_recipient' }, 422);
    const unknown = unknownKeys(body, FIELDS);
    if (unknown.length) return context.json({ error: 'unknown_field', fields: unknown }, 422);
    const change = parseChange(body as Record<string, unknown>);
    if (change === 'invalid') return context.json({ error: 'invalid_recipient' }, 422);
    // A document without fields draws every signer's name on the signature page, so the new name must fit it, as a
    // name must when the envelope is sent.
    try { await assertRenderableRecipientNames([change.name]); }
    catch { return context.json({ error: 'unsupported_recipient_name' }, 422); }

    const db = context.env.DB, tenantId = context.get('tenantId'), caller = context.get('caller');
    await expireIfDue(db, id);
    const read = () => db.prepare(`SELECT t.id, t.role, t.recipient_name, t.recipient_email, t.status, t.details_json, e.status AS envelope_status,
        EXISTS (SELECT 1 FROM signatures g WHERE g.task_id = t.id) AS signed
      FROM tasks t JOIN envelopes e ON e.id = t.envelope_id WHERE t.id = ? AND e.id = ? AND e.tenant_id = ?`).bind(taskId, id, tenantId).first<TaskRow>();
    const task = await read();
    if (!task) return context.json({ error: 'not_found' }, 404);
    // The task's own facts are the new recipient's; how they reach the page and what they are told stay the task's.
    const kept = taskDetails(task.details_json);
    const details: TaskDetails = { ...change.details, ...(kept.afterSigning ? { afterSigning: kept.afterSigning } : {}), ...(kept.delivery ? { delivery: kept.delivery } : {}), ...(kept.message ? { message: kept.message } : {}) };
    const detailsJson = JSON.stringify(details);
    const view = (row: { status: string }, changed: boolean) => context.json({ envelopeId: id, taskId, role: task.role, recipientName: change.name, recipientEmail: change.email, status: row.status, changed });
    const refusal = (row: TaskRow) => row.envelope_status !== 'IN_PROGRESS' ? context.json({ error: 'envelope_not_editable' }, 409)
      : row.status === 'SIGNED' || row.signed ? context.json({ error: 'task_already_signed' }, 409) : null;
    const done = (row: TaskRow) => row.recipient_name === change.name && row.recipient_email === change.email
      && JSON.stringify(taskDetails(row.details_json)) === JSON.stringify(taskDetails(detailsJson));
    // This change made already (a retried request): nothing to do, whatever happened since.
    if (done(task)) return view(task, false);
    const ended = refusal(task);
    if (ended) return ended;
    if (!sameEmail(task.recipient_email, change.expectedEmail)) return context.json({ error: 'recipient_changed' }, 409);

    const changeId = crypto.randomUUID(), now = Date.now();
    const { ip, userAgent } = requestFacts(context.req.raw);
    const detail = {
      changeId, role: task.role,
      from: { name: task.recipient_name, email: task.recipient_email }, to: { name: change.name, email: change.email },
      by: change.by ?? caller.name ?? caller.email ?? 'Sender', ...(change.reason ? { reason: change.reason } : {}),
    };
    const ours = `EXISTS (SELECT 1 FROM audit_events WHERE envelope_id = ?1 AND task_id = ?2 AND type = '${AUDIT.recipientChanged}' AND json_extract(detail_json, '$.changeId') = ?3)`;
    const [recorded] = await db.batch([
      // Written only while the task is as read: nobody signed it, the envelope is out for signature, the recipient unchanged.
      db.prepare(`INSERT INTO audit_events (envelope_id, task_id, type, occurred_at, ip, user_agent, detail_json)
          SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7 WHERE EXISTS (SELECT 1 FROM tasks t JOIN envelopes e ON e.id = t.envelope_id
            WHERE t.id = ?2 AND e.id = ?1 AND e.tenant_id = ?8 AND e.status = 'IN_PROGRESS' AND t.status IN ('ACTIVE', 'PENDING')
              AND NOT EXISTS (SELECT 1 FROM signatures g WHERE g.task_id = t.id)
              AND t.recipient_email = ?9 COLLATE BINARY AND t.recipient_name = ?10 COLLATE BINARY AND t.details_json = ?11 COLLATE BINARY)`)
        .bind(id, taskId, AUDIT.recipientChanged, now, ip, userAgent, JSON.stringify(detail), tenantId, task.recipient_email, task.recipient_name, task.details_json),
      db.prepare(`UPDATE tasks SET recipient_name = ?4, recipient_email = ?5, details_json = ?6 WHERE id = ?2 AND envelope_id = ?1 AND ${ours}`)
        .bind(id, taskId, changeId, change.name, change.email, detailsJson),
      // What the old recipient held stops working: unused codes, open (and verified) pages, the emailed code, the link.
      // Codes are spent and sessions expired at 0, not at this request's time, so a check whose clock read a moment
      // earlier refuses them too.
      db.prepare(`UPDATE access_codes SET used_at = ?4 WHERE scope = 'recipient' AND subject_id = ?2 AND used_at IS NULL AND ${ours}`).bind(id, taskId, changeId, now),
      db.prepare(`UPDATE access_sessions SET expires_at = 0, otp_verified_at = NULL WHERE scope = 'recipient' AND subject_id = ?2 AND (expires_at > 0 OR otp_verified_at IS NOT NULL) AND ${ours}`).bind(id, taskId, changeId),
      db.prepare(`DELETE FROM otp_challenges WHERE task_id = ?2 AND ${ours}`).bind(id, taskId, changeId),
      db.prepare(`DELETE FROM invitations WHERE task_id = ?2 AND envelope_id = ?1 AND ${ours}`).bind(id, taskId, changeId),
    ]);
    if (recorded!.meta.changes !== 1) {
      // The task changed between the read and the batch: say what it is now.
      const latest = await read();
      if (!latest) return context.json({ error: 'not_found' }, 404);
      if (done(latest)) return view(latest, false);
      return refusal(latest) ?? context.json({ error: 'recipient_changed' }, 409);
    }
    // After the change, where the platform allows after the response: the new recipient in the organization's contacts
    // (a convenience, never evidence), and their invitation when Esign emails it. Whether it is their turn is read now,
    // not from before the change: the signer before them may have signed meanwhile (sendDueInvitations invites the
    // active tasks only).
    const after = (async () => {
      await db.batch(contactUpserts(db, tenantId, [{ name: change.name, email: change.email, ...change.details }], now)).catch(() => console.error(`Esign: could not add the new recipient of envelope ${id} to contacts`));
      if (details.delivery === 'email') await sendDueInvitations(context.env, tenantId, id);
    })();
    if (context.env.WAIT_UNTIL) context.env.WAIT_UNTIL(after);
    else await after;
    return view(task, true);
  });
}
