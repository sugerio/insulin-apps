-- What keeps the tables 0006 adds honest: checkpoints and verifications are never changed or removed, the outbox
-- moves only along its lifecycle, with a message's content and identity fixed once it is written, and the approved
-- staff list's version moves by one with each save.
CREATE TRIGGER IF NOT EXISTS ledger_checkpoints_immutable BEFORE UPDATE ON ledger_checkpoints
BEGIN SELECT RAISE(ABORT, 'ledger checkpoints are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS ledger_checkpoints_no_delete BEFORE DELETE ON ledger_checkpoints
BEGIN SELECT RAISE(ABORT, 'ledger checkpoints are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS ledger_verifications_immutable BEFORE UPDATE ON ledger_verifications
BEGIN SELECT RAISE(ABORT, 'ledger verifications are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS ledger_verifications_no_delete BEFORE DELETE ON ledger_verifications
BEGIN SELECT RAISE(ABORT, 'ledger verifications are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS notifications_transition BEFORE UPDATE ON notifications
BEGIN
  SELECT RAISE(ABORT, 'illegal notification transition')
  WHERE NOT (
       (OLD.status = 'held' AND NEW.status IN ('queued', 'cancelled'))
    OR (OLD.status = 'queued' AND NEW.status IN ('queued', 'sending', 'held', 'cancelled'))
    OR (OLD.status = 'sending' AND NEW.status IN ('sent', 'failed'))
    -- A 429 puts the message back and gives its attempt back.
    OR (OLD.status = 'sending' AND NEW.status = 'queued' AND NEW.attempts = OLD.attempts - 1)
    -- A lease that ran out is claimed again, under a new lease.
    OR (OLD.status = 'sending' AND NEW.status = 'sending' AND NEW.lease_token IS NOT OLD.lease_token)
    OR (OLD.status = 'sending' AND NEW.status = 'held' AND OLD.lease_until < NEW.updated_at)
    OR (OLD.status = 'failed' AND NEW.status IN ('sending', 'held', 'cancelled'))
    -- A year after a message ends, its params are blanked; its status stays.
    OR (OLD.status IN ('sent', 'cancelled') AND NEW.status = OLD.status AND NEW.params = '{}'));
  SELECT RAISE(ABORT, 'notification content and identity are immutable')
  WHERE NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.type IS NOT OLD.type OR NEW.to_email IS NOT OLD.to_email
     OR NEW.to_name IS NOT OLD.to_name OR NEW.template_version IS NOT OLD.template_version
     OR NEW.dedupe_key IS NOT OLD.dedupe_key OR NEW.message_id IS NOT OLD.message_id
     OR NEW.related_type IS NOT OLD.related_type OR NEW.related_id IS NOT OLD.related_id
     OR NEW.imported_at IS NOT OLD.imported_at OR NEW.created_at IS NOT OLD.created_at
     OR (NEW.params IS NOT OLD.params AND NOT (OLD.status IN ('sent', 'cancelled') AND NEW.status = OLD.status AND NEW.params = '{}'));
  SELECT RAISE(ABORT, 'blanking a final notification changes params only')
  WHERE OLD.status IN ('sent', 'cancelled') AND NEW.status = OLD.status AND (
        NEW.held_reason IS NOT OLD.held_reason OR NEW.attempts IS NOT OLD.attempts
     OR NEW.next_attempt_at IS NOT OLD.next_attempt_at OR NEW.lease_token IS NOT OLD.lease_token
     OR NEW.lease_until IS NOT OLD.lease_until OR NEW.last_error IS NOT OLD.last_error OR NEW.sent_at IS NOT OLD.sent_at
     OR NEW.released_by IS NOT OLD.released_by OR NEW.released_at IS NOT OLD.released_at);
  SELECT RAISE(ABORT, 'attempts change by one at a time')
  WHERE NEW.attempts NOT IN (OLD.attempts, OLD.attempts + 1, OLD.attempts - 1);
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS notifications_no_delete BEFORE DELETE ON notifications
BEGIN SELECT RAISE(ABORT, 'notifications are never deleted (params are blanked after a year)'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS notification_attempts_outcome BEFORE UPDATE ON notification_attempts
BEGIN
  SELECT RAISE(ABORT, 'a finished attempt is immutable') WHERE OLD.finished_at IS NOT NULL;
  SELECT RAISE(ABORT, 'an attempt records only its outcome')
  WHERE NEW.notification_id IS NOT OLD.notification_id OR NEW.org_id IS NOT OLD.org_id
     OR NEW.attempt_no IS NOT OLD.attempt_no OR NEW.lease_token IS NOT OLD.lease_token
     OR NEW.started_at IS NOT OLD.started_at;
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS notification_attempts_no_delete BEFORE DELETE ON notification_attempts
BEGIN SELECT RAISE(ABORT, 'notification attempts are never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS approved_staff_lists_version BEFORE UPDATE ON approved_staff_lists WHEN NEW.version IS NOT OLD.version + 1
BEGIN SELECT RAISE(ABORT, 'stale version'); END;
