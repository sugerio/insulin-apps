-- What keeps the tables 0006 adds honest: checkpoints and verifications are never changed or removed, the outbox
-- moves only along its lifecycle, with a message's content and identity fixed once it is written, and the approved
-- staff list's version moves by one with each save. The columns 0006 adds to stakeholder_emails hold only their
-- values, a row's purpose never changes, its verification is recorded once, and a recovery address keeps a time it
-- may first be used from (waiving the delay moves that time, never clears it).
-- A signing template keeps its identity, its version moves by one with each save, and it is archived, never deleted;
-- an editing session is used once, and nothing else about it changes. A packet keeps what it was prepared from, is
-- final once sent, and is never deleted; each of its documents only gains its signed copy, once.
-- A document is frozen once, with its manifest: then its details are final, a new link comes after the freeze, and the
-- links it had are permanent. Its import batch never changes, nor a folder's batch or restriction. An import link is
-- append-only like a document link: revoked once, with a reason, unless the freeze captured it.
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
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS stakeholder_emails_values BEFORE INSERT ON stakeholder_emails
WHEN (NEW.purpose IS NOT NULL AND NEW.purpose NOT IN ('sign_in', 'notices', 'both'))
  OR (NEW.verified_via IS NOT NULL AND NEW.verified_via NOT IN ('saml', 'email_link', 'email_code', 'imported'))
  OR ((NEW.verified_at IS NULL) <> (NEW.verified_via IS NULL))
  OR (NEW.added_reason IS NOT NULL AND NEW.added_reason NOT IN ('imported', 'admin', 'recovery', 'directory', 'holder'))
  OR (NEW.added_reason = 'recovery' AND NEW.usable_from IS NULL)
BEGIN SELECT RAISE(ABORT, 'invalid stakeholder e-mail purpose, verification or recovery'); END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS stakeholder_emails_rules;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS stakeholder_emails_rules BEFORE UPDATE ON stakeholder_emails
BEGIN
  SELECT RAISE(ABORT, 'a removed e-mail cannot change') WHERE OLD.removed_at IS NOT NULL;
  SELECT RAISE(ABORT, 'remove the e-mail and add a new one instead of editing it')
  WHERE NEW.email IS NOT OLD.email OR NEW.kind IS NOT OLD.kind OR NEW.org_id IS NOT OLD.org_id
     OR NEW.purpose IS NOT OLD.purpose OR NEW.added_reason IS NOT OLD.added_reason
     OR (NEW.stakeholder_id IS NOT OLD.stakeholder_id AND NOT EXISTS (
       SELECT 1 FROM stakeholders s WHERE s.org_id = OLD.org_id
         AND s.id = OLD.stakeholder_id AND s.merged_into_id = NEW.stakeholder_id
     ));
  SELECT RAISE(ABORT, 'verification is recorded once')
  WHERE (OLD.verified_at IS NOT NULL AND (NEW.verified_at IS NOT OLD.verified_at OR NEW.verified_via IS NOT OLD.verified_via))
     OR ((NEW.verified_at IS NULL) <> (NEW.verified_via IS NULL))
     OR (NEW.verified_via IS NOT NULL AND NEW.verified_via NOT IN ('saml', 'email_link', 'email_code', 'imported'));
  SELECT RAISE(ABORT, 'a recovery address keeps the time it may first be used from')
  WHERE NEW.added_reason = 'recovery' AND NEW.usable_from IS NULL;
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS esign_templates_version BEFORE UPDATE ON esign_templates WHEN NEW.version IS NOT OLD.version + 1
BEGIN SELECT RAISE(ABORT, 'stale version'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS esign_templates_identity BEFORE UPDATE ON esign_templates
WHEN NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.created_by IS NOT OLD.created_by OR NEW.created_at IS NOT OLD.created_at
BEGIN SELECT RAISE(ABORT, 'a signing template keeps its identity'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS esign_templates_no_delete BEFORE DELETE ON esign_templates
BEGIN SELECT RAISE(ABORT, 'signing templates are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS esign_editor_sessions_used_once BEFORE UPDATE ON esign_editor_sessions
BEGIN
  SELECT RAISE(ABORT, 'an editing session is used once')
  WHERE OLD.used_at IS NOT NULL OR NEW.used_at IS NULL OR NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id
     OR NEW.purpose IS NOT OLD.purpose OR NEW.document_id IS NOT OLD.document_id OR NEW.template_id IS NOT OLD.template_id
     OR NEW.packet_id IS NOT OLD.packet_id OR NEW.source_sha256 IS NOT OLD.source_sha256 OR NEW.page_count IS NOT OLD.page_count
     OR NEW.connection_version IS NOT OLD.connection_version OR NEW.created_by IS NOT OLD.created_by
     OR NEW.created_at IS NOT OLD.created_at OR NEW.expires_at IS NOT OLD.expires_at;
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS esign_packets_version BEFORE UPDATE ON esign_packets WHEN NEW.version IS NOT OLD.version + 1
BEGIN SELECT RAISE(ABORT, 'stale version'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS esign_packets_transition BEFORE UPDATE ON esign_packets
BEGIN
  SELECT RAISE(ABORT, 'a sent packet is final') WHERE OLD.esign_envelope_id IS NOT NULL;
  SELECT RAISE(ABORT, 'a packet keeps its identity')
  WHERE NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.security_id IS NOT OLD.security_id OR NEW.parties IS NOT OLD.parties
     OR NEW.page_count IS NOT OLD.page_count OR NEW.byte_size IS NOT OLD.byte_size OR NEW.sha256 IS NOT OLD.sha256
     OR NEW.connection_version IS NOT OLD.connection_version OR NEW.created_by IS NOT OLD.created_by
     OR NEW.created_at IS NOT OLD.created_at OR NEW.expires_at IS NOT OLD.expires_at;
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS esign_packets_no_delete BEFORE DELETE ON esign_packets
BEGIN SELECT RAISE(ABORT, 'packets are never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS esign_packet_documents_signed_once BEFORE UPDATE ON esign_packet_documents
BEGIN
  SELECT RAISE(ABORT, 'a packet document only gains its signed copy, once')
  WHERE OLD.signed_document_id IS NOT NULL OR NEW.signed_document_id IS NULL
     OR NEW.packet_id IS NOT OLD.packet_id OR NEW.position IS NOT OLD.position OR NEW.org_id IS NOT OLD.org_id
     OR NEW.document_id IS NOT OLD.document_id OR NEW.template_id IS NOT OLD.template_id
     OR NEW.first_page IS NOT OLD.first_page OR NEW.page_count IS NOT OLD.page_count;
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS esign_packet_documents_no_delete BEFORE DELETE ON esign_packet_documents
BEGIN SELECT RAISE(ABORT, 'packet documents are never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS esign_envelopes_version BEFORE UPDATE ON esign_envelopes WHEN NEW.version IS NOT OLD.version + 1
BEGIN SELECT RAISE(ABORT, 'stale version'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS esign_envelopes_transition BEFORE UPDATE ON esign_envelopes
BEGIN
  SELECT RAISE(ABORT, 'a finished esign envelope is final')
  WHERE OLD.status NOT IN ('IN_PROGRESS', 'FINALIZING');
  SELECT RAISE(ABORT, 'an esign envelope only moves forward')
  WHERE OLD.status = 'FINALIZING' AND NEW.status = 'IN_PROGRESS';
  SELECT RAISE(ABORT, 'esign envelope identity is immutable')
  WHERE NEW.org_id IS NOT OLD.org_id OR NEW.security_id IS NOT OLD.security_id OR NEW.envelope_id IS NOT OLD.envelope_id
     OR NEW.template_id IS NOT OLD.template_id OR NEW.document_id IS NOT OLD.document_id OR NEW.parties IS NOT OLD.parties
     OR NEW.company_signatory_id IS NOT OLD.company_signatory_id OR NEW.expires_on IS NOT OLD.expires_on
     OR NEW.requested_by IS NOT OLD.requested_by OR NEW.sent_at IS NOT OLD.sent_at;
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS esign_envelopes_no_delete BEFORE DELETE ON esign_envelopes
BEGIN SELECT RAISE(ABORT, 'esign envelopes are never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS esign_signing_links_immutable BEFORE UPDATE ON esign_signing_links
BEGIN SELECT RAISE(ABORT, 'a signing link never changes'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS esign_signing_links_no_delete BEFORE DELETE ON esign_signing_links
BEGIN SELECT RAISE(ABORT, 'signing links are never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS esign_executions_immutable BEFORE UPDATE ON esign_executions
BEGIN SELECT RAISE(ABORT, 'an execution record never changes'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS esign_executions_no_delete BEFORE DELETE ON esign_executions
BEGIN SELECT RAISE(ABORT, 'execution records are never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS signature_requests_esign_envelope_insert BEFORE INSERT ON signature_requests
WHEN NEW.esign_envelope_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'a signature request names an envelope of its company')
  WHERE NOT EXISTS (SELECT 1 FROM esign_envelopes WHERE org_id = NEW.org_id AND id = NEW.esign_envelope_id);
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS signature_requests_esign_envelope_update BEFORE UPDATE OF esign_envelope_id, last_reminder_at ON signature_requests
WHEN NEW.esign_envelope_id IS NOT OLD.esign_envelope_id OR NEW.last_reminder_at IS NOT OLD.last_reminder_at
BEGIN SELECT RAISE(ABORT, 'signature request identity is immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS documents_freeze_insert BEFORE INSERT ON documents
WHEN (NEW.frozen_at IS NULL) <> (NEW.frozen_manifest_sha256 IS NULL)
  OR (NEW.frozen_manifest_sha256 IS NOT NULL AND (length(NEW.frozen_manifest_sha256) <> 64 OR NEW.frozen_manifest_sha256 GLOB '*[^0-9a-f]*'))
  OR (NEW.import_batch_id IS NOT NULL AND length(NEW.import_batch_id) NOT BETWEEN 1 AND 64)
BEGIN SELECT RAISE(ABORT, 'a freeze records its time and manifest together'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS documents_freeze_once BEFORE UPDATE OF frozen_at, frozen_manifest_sha256 ON documents
WHEN OLD.frozen_at IS NULL AND ((NEW.frozen_at IS NULL) <> (NEW.frozen_manifest_sha256 IS NULL)
  OR (NEW.frozen_manifest_sha256 IS NOT NULL AND (length(NEW.frozen_manifest_sha256) <> 64 OR NEW.frozen_manifest_sha256 GLOB '*[^0-9a-f]*')))
BEGIN SELECT RAISE(ABORT, 'a freeze records its time and manifest together'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS documents_frozen_metadata BEFORE UPDATE ON documents
WHEN OLD.frozen_at IS NOT NULL AND (
     NEW.filename IS NOT OLD.filename OR NEW.kind IS NOT OLD.kind OR NEW.description IS NOT OLD.description
  OR NEW.version_label IS NOT OLD.version_label OR NEW.supersedes_document_id IS NOT OLD.supersedes_document_id
  OR NEW.source_created_at IS NOT OLD.source_created_at OR NEW.frozen_at IS NOT OLD.frozen_at
  OR NEW.frozen_manifest_sha256 IS NOT OLD.frozen_manifest_sha256)
BEGIN SELECT RAISE(ABORT, 'a frozen document''s metadata is final'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS documents_import_batch_immutable BEFORE UPDATE OF import_batch_id ON documents
WHEN NEW.import_batch_id IS NOT OLD.import_batch_id
BEGIN SELECT RAISE(ABORT, 'document bytes and identity are immutable; upload a new version'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS document_collections_provenance_insert BEFORE INSERT ON document_collections
WHEN NEW.restricted_to_admins NOT IN (0, 1)
  OR (NEW.import_batch_id IS NOT NULL AND length(NEW.import_batch_id) NOT BETWEEN 1 AND 64)
BEGIN SELECT RAISE(ABORT, 'a folder''s import batch or restriction is malformed'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS document_collections_provenance_immutable BEFORE UPDATE OF import_batch_id, restricted_to_admins ON document_collections
WHEN NEW.import_batch_id IS NOT OLD.import_batch_id OR NEW.restricted_to_admins IS NOT OLD.restricted_to_admins
BEGIN SELECT RAISE(ABORT, 'a folder''s import batch and restriction never change'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS document_links_after_freeze_timestamp BEFORE INSERT ON document_links
WHEN EXISTS (SELECT 1 FROM documents d WHERE d.org_id = NEW.org_id AND d.id = NEW.document_id
             AND d.frozen_at IS NOT NULL AND NEW.created_at <= d.frozen_at)
BEGIN SELECT RAISE(ABORT, 'a post-freeze link must be created after the freeze'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS document_links_frozen_permanent BEFORE UPDATE ON document_links
WHEN EXISTS (SELECT 1 FROM documents d WHERE d.org_id = OLD.org_id AND d.id = OLD.document_id
             AND d.frozen_at IS NOT NULL AND OLD.created_at <= d.frozen_at)
BEGIN SELECT RAISE(ABORT, 'links captured when the document was frozen are permanent'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS document_import_links_after_freeze_timestamp BEFORE INSERT ON document_import_links
WHEN EXISTS (SELECT 1 FROM documents d WHERE d.org_id = NEW.org_id AND d.id = NEW.document_id
             AND d.frozen_at IS NOT NULL AND NEW.created_at <= d.frozen_at)
BEGIN SELECT RAISE(ABORT, 'a post-freeze link must be created after the freeze'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS document_import_links_rules BEFORE UPDATE ON document_import_links
BEGIN
  SELECT RAISE(ABORT, 'a revoked link cannot change') WHERE OLD.revoked_at IS NOT NULL;
  SELECT RAISE(ABORT, 'links are immutable; only a one-time revocation is allowed')
  WHERE NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.document_id IS NOT OLD.document_id
     OR NEW.role IS NOT OLD.role OR NEW.import_batch_id IS NOT OLD.import_batch_id
     OR NEW.created_by IS NOT OLD.created_by OR NEW.created_at IS NOT OLD.created_at;
  SELECT RAISE(ABORT, 'links captured when the document was frozen are permanent')
  WHERE EXISTS (SELECT 1 FROM documents d WHERE d.org_id = OLD.org_id AND d.id = OLD.document_id
                 AND d.frozen_at IS NOT NULL AND OLD.created_at <= d.frozen_at);
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS document_import_links_no_delete BEFORE DELETE ON document_import_links
BEGIN SELECT RAISE(ABORT, 'links are revoked, never deleted'); END;
--> statement-breakpoint
-- A snapshot names the document holding its JSON: a STATEMENT whose bytes are the ones it hashed. Then it never changes.
CREATE TRIGGER IF NOT EXISTS cap_table_snapshots_document BEFORE INSERT ON cap_table_snapshots
WHEN NOT EXISTS (SELECT 1 FROM documents d WHERE d.org_id = NEW.org_id AND d.id = NEW.document_id
                 AND d.kind = 'STATEMENT' AND d.sha256 = NEW.sha256)
BEGIN SELECT RAISE(ABORT, 'a snapshot''s document must be the STATEMENT with its SHA-256'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS cap_table_snapshots_no_update BEFORE UPDATE ON cap_table_snapshots
BEGIN SELECT RAISE(ABORT, 'snapshots are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS cap_table_snapshots_no_delete BEFORE DELETE ON cap_table_snapshots
BEGIN SELECT RAISE(ABORT, 'snapshots are immutable'); END;
--> statement-breakpoint
-- Payment instructions: a company's current row becomes its first ACTIVE version, decided by whoever saved it.
INSERT INTO payment_instruction_proposals (org_id, id, details, status, proposed_by, proposed_at, decided_by, decided_at, version)
SELECT p.org_id,
       lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-'
         || substr('89ab', 1 + abs(random() % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
       p.details, 'ACTIVE', p.updated_by, p.updated_at, p.updated_by, p.updated_at, 1
FROM payment_instructions p
WHERE NOT EXISTS (SELECT 1 FROM payment_instruction_proposals q WHERE q.org_id = p.org_id);
--> statement-breakpoint
-- Then each version keeps its details and proposer, is decided once (PROPOSED to ACTIVE, REJECTED or WITHDRAWN, and an
-- ACTIVE one only to SUPERSEDED), and is never deleted. The active copy holders read changes only to the ACTIVE
-- version's details, as its confirmer confirmed them.
CREATE TRIGGER IF NOT EXISTS payment_instruction_proposals_version BEFORE UPDATE ON payment_instruction_proposals WHEN NEW.version IS NOT OLD.version + 1
BEGIN SELECT RAISE(ABORT, 'stale version'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS payment_instruction_proposals_transition BEFORE UPDATE ON payment_instruction_proposals
BEGIN
  SELECT RAISE(ABORT, 'illegal payment instruction transition')
  WHERE NOT ((OLD.status = 'PROPOSED' AND NEW.status IN ('ACTIVE', 'REJECTED', 'WITHDRAWN'))
          OR (OLD.status = 'ACTIVE' AND NEW.status = 'SUPERSEDED'));
  SELECT RAISE(ABORT, 'payment instruction details never change; propose a new version')
  WHERE NEW.org_id IS NOT OLD.org_id OR NEW.id IS NOT OLD.id OR NEW.details IS NOT OLD.details
     OR NEW.proposed_by IS NOT OLD.proposed_by OR NEW.proposed_at IS NOT OLD.proposed_at
     OR (OLD.decided_by IS NOT NULL AND (NEW.decided_by IS NOT OLD.decided_by OR NEW.decided_at IS NOT OLD.decided_at
         OR NEW.decision_note IS NOT OLD.decision_note));
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS payment_instruction_proposals_no_delete BEFORE DELETE ON payment_instruction_proposals
BEGIN SELECT RAISE(ABORT, 'payment instructions are never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS payment_instructions_confirmed_insert BEFORE INSERT ON payment_instructions
WHEN NOT EXISTS (SELECT 1 FROM payment_instruction_proposals p WHERE p.org_id = NEW.org_id AND p.status = 'ACTIVE'
                 AND p.details = NEW.details AND p.decided_by = NEW.updated_by AND p.decided_at = NEW.updated_at)
BEGIN SELECT RAISE(ABORT, 'payment instructions change only by confirming a proposal'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS payment_instructions_confirmed_update BEFORE UPDATE ON payment_instructions
WHEN NOT EXISTS (SELECT 1 FROM payment_instruction_proposals p WHERE p.org_id = NEW.org_id AND p.status = 'ACTIVE'
                 AND p.details = NEW.details AND p.decided_by = NEW.updated_by AND p.decided_at = NEW.updated_at)
BEGIN SELECT RAISE(ABORT, 'payment instructions change only by confirming a proposal'); END;
--> statement-breakpoint
-- Form 3921: an issued form never changes. A draft becomes issued once; an issued form becomes superseded only when its
-- correction is written, and its delivery is recorded once. Only drafts are deleted (Prepare drops one whose exercise
-- went). A correction is issued when written, corrects the chain's issued record, and keeps its form, year, recipient
-- and account number.
CREATE TRIGGER IF NOT EXISTS tax_form_records_version BEFORE UPDATE ON tax_form_records WHEN NEW.version IS NOT OLD.version + 1
BEGIN SELECT RAISE(ABORT, 'stale version'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS tax_form_records_issued_immutable BEFORE UPDATE ON tax_form_records WHEN OLD.status <> 'draft'
BEGIN
  SELECT RAISE(ABORT, 'an issued Form 3921 never changes; correct it')
  WHERE NEW.org_id IS NOT OLD.org_id OR NEW.id IS NOT OLD.id OR NEW.tax_year IS NOT OLD.tax_year
     OR NEW.stakeholder_id IS NOT OLD.stakeholder_id OR NEW.exercise_transaction_id IS NOT OLD.exercise_transaction_id
     OR NEW.command_id IS NOT OLD.command_id OR NEW.option_security_id IS NOT OLD.option_security_id
     OR NEW.resulting_security_id IS NOT OLD.resulting_security_id OR NEW.account_number IS NOT OLD.account_number
     OR NEW.corrects_id IS NOT OLD.corrects_id OR NEW.zeroed IS NOT OLD.zeroed OR NEW.content IS NOT OLD.content
     OR NEW.tin_last4 IS NOT OLD.tin_last4 OR NEW.non_us IS NOT OLD.non_us OR NEW.checks IS NOT OLD.checks
     OR NEW.copy_b_document_id IS NOT OLD.copy_b_document_id OR NEW.delivery IS NOT OLD.delivery
     OR NEW.created_at IS NOT OLD.created_at OR NEW.issued_at IS NOT OLD.issued_at OR NEW.issued_by IS NOT OLD.issued_by
     OR (OLD.notified_at IS NOT NULL AND NEW.notified_at IS NOT OLD.notified_at)
     OR (OLD.mailed_at IS NOT NULL AND (NEW.mailed_at IS NOT OLD.mailed_at OR NEW.mailed_by IS NOT OLD.mailed_by));
  SELECT RAISE(ABORT, 'illegal Form 3921 transition')
  WHERE NOT (NEW.status = OLD.status OR (OLD.status = 'issued' AND NEW.status = 'superseded'));
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS tax_form_records_draft_transition BEFORE UPDATE OF status ON tax_form_records WHEN OLD.status = 'draft'
BEGIN SELECT RAISE(ABORT, 'illegal Form 3921 transition') WHERE NEW.status NOT IN ('draft', 'issued'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS tax_form_records_drafts_only_deleted BEFORE DELETE ON tax_form_records WHEN OLD.status <> 'draft'
BEGIN SELECT RAISE(ABORT, 'an issued Form 3921 is never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS tax_form_records_correction BEFORE INSERT ON tax_form_records WHEN NEW.corrects_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'a Form 3921 correction is issued, and keeps the form it corrects')
  WHERE NEW.status <> 'issued' OR NOT EXISTS (
    SELECT 1 FROM tax_form_records r WHERE r.org_id = NEW.org_id AND r.id = NEW.corrects_id AND r.status = 'issued'
      AND r.tax_year = NEW.tax_year AND r.stakeholder_id = NEW.stakeholder_id
      AND r.exercise_transaction_id = NEW.exercise_transaction_id AND r.resulting_security_id = NEW.resulting_security_id
      AND r.account_number = NEW.account_number);
END;
--> statement-breakpoint
-- Consent to electronic statements is append-only: the latest row is the holder's answer.
CREATE TRIGGER IF NOT EXISTS tax_form_consents_no_update BEFORE UPDATE ON tax_form_consents
BEGIN SELECT RAISE(ABORT, 'consent rows are append-only'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS tax_form_consents_no_delete BEFORE DELETE ON tax_form_consents
BEGIN SELECT RAISE(ABORT, 'consent rows are append-only'); END;
--> statement-breakpoint
-- An IRIS upload and the records it held stay: a later status replaces the state, and the audit keeps each step.
CREATE TRIGGER IF NOT EXISTS tax_form_uploads_version BEFORE UPDATE ON tax_form_uploads WHEN NEW.version IS NOT OLD.version + 1
BEGIN SELECT RAISE(ABORT, 'stale version'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS tax_form_uploads_fixed BEFORE UPDATE ON tax_form_uploads
BEGIN
  SELECT RAISE(ABORT, 'an IRIS upload keeps what it held')
  WHERE NEW.org_id IS NOT OLD.org_id OR NEW.id IS NOT OLD.id OR NEW.tax_year IS NOT OLD.tax_year OR NEW.kind IS NOT OLD.kind
     OR NEW.record_count IS NOT OLD.record_count OR NEW.created_by IS NOT OLD.created_by OR NEW.created_at IS NOT OLD.created_at
     OR (OLD.receipt_id IS NOT NULL AND NEW.receipt_id IS NOT OLD.receipt_id);
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS tax_form_uploads_no_delete BEFORE DELETE ON tax_form_uploads
BEGIN SELECT RAISE(ABORT, 'IRIS uploads are never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS tax_form_upload_records_fixed BEFORE UPDATE OF org_id, upload_id, record_id ON tax_form_upload_records
BEGIN SELECT RAISE(ABORT, 'an IRIS upload keeps what it held'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS tax_form_upload_records_no_delete BEFORE DELETE ON tax_form_upload_records
BEGIN SELECT RAISE(ABORT, 'IRIS uploads are never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS stakeholder_tax_ids_version BEFORE UPDATE ON stakeholder_tax_ids WHEN NEW.version IS NOT OLD.version + 1
BEGIN SELECT RAISE(ABORT, 'stale version'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS company_tax_settings_version BEFORE UPDATE ON company_tax_settings WHEN NEW.version IS NOT OLD.version + 1
BEGIN SELECT RAISE(ABORT, 'stale version'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS tax_year_marks_version BEFORE UPDATE ON tax_year_marks WHEN NEW.version IS NOT OLD.version + 1
BEGIN SELECT RAISE(ABORT, 'stale version'); END;
--> statement-breakpoint
-- A company archive's import moves forward only: writing, finishing, arrived, released; abandoned from any step but
-- released. What it was created with stays.
CREATE TRIGGER IF NOT EXISTS archive_imports_version BEFORE UPDATE ON archive_imports WHEN NEW.version IS NOT OLD.version + 1
BEGIN SELECT RAISE(ABORT, 'stale version'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS archive_imports_transition BEFORE UPDATE ON archive_imports
BEGIN
  SELECT RAISE(ABORT, 'illegal archive import transition')
  WHERE NOT (
       (OLD.status = 'writing' AND NEW.status IN ('writing', 'finishing', 'abandoned'))
    OR (OLD.status = 'finishing' AND NEW.status IN ('finishing', 'arrived', 'abandoned'))
    OR (OLD.status = 'arrived' AND NEW.status IN ('released', 'abandoned')));
  SELECT RAISE(ABORT, 'an archive import keeps what it was created with')
  WHERE NEW.id IS NOT OLD.id OR NEW.console_organization_id IS NOT OLD.console_organization_id OR NEW.org_id IS NOT OLD.org_id
     OR NEW.source_org_id IS NOT OLD.source_org_id OR NEW.source IS NOT OLD.source OR NEW.id_mode IS NOT OLD.id_mode
     OR NEW.manifest_sha256 IS NOT OLD.manifest_sha256 OR NEW.expected IS NOT OLD.expected
     OR NEW.plan_sha256 IS NOT OLD.plan_sha256 OR NEW.step_count IS NOT OLD.step_count
     OR NEW.created_by IS NOT OLD.created_by OR NEW.created_at IS NOT OLD.created_at
     OR NEW.steps_done < OLD.steps_done;
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS archive_imports_no_delete BEFORE DELETE ON archive_imports
BEGIN SELECT RAISE(ABORT, 'archive imports are never deleted'); END;
--> statement-breakpoint
-- A person of the earlier Cap Table stays history.
CREATE TRIGGER IF NOT EXISTS users_imported_at_fixed BEFORE UPDATE OF imported_at ON users WHEN NEW.imported_at IS NOT OLD.imported_at
BEGIN SELECT RAISE(ABORT, 'an imported person stays imported'); END;
