import { api } from "#shared";
import { checkParams, type NotificationParams } from "./templates.ts";

export interface QueueInput<T extends api.NotificationType> {
  orgId: string;
  type: T;
  toEmail: string;
  toName?: string | null;
  params: NotificationParams<T>;
  /** One message per business event and recipient: a retried change never queues a second one. */
  dedupeKey: string;
  relatedType?: string | null;
  relatedId?: string | null;
  /** Queue only while this stakeholder still has the address, at this point of the batch. */
  stillAddressOf?: string;
}

const EMAIL = /^[^@\s]{1,64}@[^@\s]+\.[^@\s]+$/;

/** The address a message goes to, trimmed and lowercased, or null when the outbox doesn't send to it. */
export function notificationRecipient(toEmail: string): string | null {
  const email = toEmail.trim().toLowerCase();
  return EMAIL.test(email) && email.length <= 254 ? email : null;
}

/**
 * The outbox row for a message, to put in the batch of the change it tells someone about, so the message exists if
 * and only if the change committed. The row is written only for an active company; holder mail is held while the
 * company's holder-mail hold is on (or was never set: a company set up before the hold existed sends no holder mail
 * until an app admin turns the hold off). Delivery comes after the commit (`deliverSoon`) and on each tick.
 */
export function prepareNotification<T extends api.NotificationType>(
  db: D1Database,
  now: number,
  input: QueueInput<T>,
): { id: string; statement: D1PreparedStatement } {
  const email = notificationRecipient(input.toEmail);
  if (email === null) throw new Error("Invalid notification recipient");
  const id = crypto.randomUUID();
  const params = JSON.stringify(checkParams(input.type, input.params));
  const holder = api.HOLDER_NOTIFICATION_TYPES.includes(input.type) ? 1 : 0;
  const held = "?6 = 1 AND COALESCE(json_extract(o.settings, '$.notifications.hold'), 1) <> 0";
  const statement = db.prepare(
    `INSERT INTO notifications (id, org_id, type, to_email, to_name, template_version, params, dedupe_key, message_id,
       related_type, related_id, status, held_reason, attempts, next_attempt_at, created_at, updated_at)
     SELECT ?1, o.id, ?2, ?3, ?4, 1, ?5, ?7, ?8, ?9, ?10,
       CASE WHEN ${held} THEN 'held' ELSE 'queued' END,
       CASE WHEN ${held} THEN 'hold' ELSE NULL END,
       0, CASE WHEN ${held} THEN NULL ELSE ?11 END, ?11, ?11
     FROM orgs o
     WHERE o.id = ?12 AND o.status = 'active'
       AND (?13 IS NULL OR EXISTS (
         SELECT 1 FROM stakeholder_emails e
         WHERE e.org_id = o.id AND e.stakeholder_id = ?13 AND lower(e.email) = ?3 AND e.removed_at IS NULL
       ))
     ON CONFLICT (org_id, dedupe_key) DO NOTHING`,
  ).bind(
    id, input.type, email, input.toName?.slice(0, 200) ?? null, params, holder, input.dedupeKey.slice(0, 300),
    `${id}@captable`, input.relatedType ?? null, input.relatedId ?? null, now, input.orgId, input.stillAddressOf ?? null,
  );
  return { id, statement };
}
