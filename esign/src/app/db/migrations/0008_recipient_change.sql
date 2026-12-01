-- A task's recipient may be changed in its envelope (POST /api/envelopes/{id}/tasks/{taskId}/recipient), so the trigger
-- that keeps its email fixed (0001_triggers.sql) is narrowed, never dropped: the email changes only on a task nobody has
-- signed, in an envelope out for signature, and only while the task's latest audit event is the RECIPIENT_CHANGED event
-- naming exactly that change, from the old address to the new one. The route writes both in one batch. One event allows
-- one change; any other change is refused as before. One statement per breakpoint, each safe to run again.
DROP TRIGGER IF EXISTS immutable_task_recipient_email;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS immutable_task_recipient_email
BEFORE UPDATE OF recipient_email ON tasks
WHEN NEW.recipient_email IS NOT OLD.recipient_email COLLATE BINARY
  AND NOT (
    OLD.status IN ('ACTIVE', 'PENDING')
    AND NOT EXISTS (SELECT 1 FROM signatures WHERE task_id = OLD.id)
    AND EXISTS (SELECT 1 FROM envelopes WHERE id = OLD.envelope_id AND status = 'IN_PROGRESS')
    AND EXISTS (SELECT 1 FROM audit_events a
      WHERE a.id = (SELECT MAX(id) FROM audit_events WHERE envelope_id = OLD.envelope_id AND task_id = OLD.id)
        AND a.type = 'RECIPIENT_CHANGED'
        AND json_extract(a.detail_json, '$.from.email') = OLD.recipient_email COLLATE BINARY
        AND json_extract(a.detail_json, '$.to.email') = NEW.recipient_email COLLATE BINARY)
  )
BEGIN
  SELECT RAISE(ABORT, 'task recipient email is immutable');
END;
