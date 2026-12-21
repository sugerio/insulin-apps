import { api } from "#shared";
import { MAX_ATTEMPTS } from "./outbox.ts";

const HOLDER_TYPES = api.HOLDER_NOTIFICATION_TYPES.map((type) => `'${type}'`).join(", ");

/**
 * Turning the holder-mail hold on: every holder message of the company not yet sent (queued, waiting for a retry, or
 * under a lease that ran out) is held, in the same batch as the setting. A lease still live is a send under way.
 */
export function holdStatements(db: D1Database, orgId: string, now: number): D1PreparedStatement[] {
  return [
    db.prepare(
      `UPDATE notification_attempts SET finished_at = ?2, outcome = 'unknown', error = 'transient:expired_lease'
       WHERE finished_at IS NULL AND notification_id IN (
         SELECT id FROM notifications WHERE org_id = ?1 AND type IN (${HOLDER_TYPES}) AND status = 'sending'
           AND lease_until < ?2 AND attempts < ${MAX_ATTEMPTS})`,
    ).bind(orgId, now),
    db.prepare(
      `UPDATE notifications SET status = 'held', held_reason = 'hold', next_attempt_at = NULL, lease_token = NULL,
         lease_until = NULL, last_error = CASE WHEN status = 'sending' THEN 'transient:expired_lease' ELSE last_error END,
         updated_at = ?2
       WHERE org_id = ?1 AND type IN (${HOLDER_TYPES}) AND (
         status = 'queued'
         OR (status = 'failed' AND next_attempt_at IS NOT NULL AND attempts < ${MAX_ATTEMPTS})
         OR (status = 'sending' AND lease_until < ?2 AND attempts < ${MAX_ATTEMPTS}))`,
    ).bind(orgId, now),
  ];
}
