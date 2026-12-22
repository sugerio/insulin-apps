CREATE TABLE `approved_staff` (
	`org_id` text NOT NULL,
	`email` text NOT NULL,
	`app_role` text NOT NULL,
	`org_role` text,
	`user_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`org_id`, `email`),
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "approved_staff_email_check" CHECK(email = lower(email) AND length(email) <= 254 AND email LIKE '%_@_%._%'),
	CONSTRAINT "approved_staff_app_role_check" CHECK(app_role IN ('ADMIN', 'EDITOR', 'VIEWER')),
	CONSTRAINT "approved_staff_org_role_check" CHECK(org_role IS NULL OR org_role IN ('OWNER', 'ADMIN', 'EDITOR', 'VIEWER')),
	CONSTRAINT "approved_staff_user_id_check" CHECK(user_id IS NULL OR length(user_id) BETWEEN 3 AND 80)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `approved_staff_user` ON `approved_staff` (`org_id`,`user_id`);--> statement-breakpoint
CREATE TABLE `approved_staff_lists` (
	`org_id` text PRIMARY KEY NOT NULL,
	`version` integer NOT NULL,
	`updated_by` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "approved_staff_lists_version_check" CHECK(version >= 1),
	CONSTRAINT "approved_staff_lists_updated_by_check" CHECK(updated_by IS NULL OR length(updated_by) BETWEEN 3 AND 80)
);
--> statement-breakpoint
CREATE TABLE `archive_imports` (
	`id` text PRIMARY KEY NOT NULL,
	`console_organization_id` text NOT NULL,
	`org_id` text NOT NULL,
	`source_org_id` text NOT NULL,
	`source` text NOT NULL,
	`id_mode` text NOT NULL,
	`status` text DEFAULT 'writing' NOT NULL,
	`manifest_sha256` text NOT NULL,
	`expected` text NOT NULL,
	`plan_sha256` text NOT NULL,
	`step_count` integer NOT NULL,
	`steps_done` integer DEFAULT 0 NOT NULL,
	`last_step_sha256` text,
	`finish` text,
	`report` text,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`arrived_at` integer,
	`released_at` integer,
	`abandoned_at` integer,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "archive_imports_source_check" CHECK(source IN ('export', 'converter')),
	CONSTRAINT "archive_imports_id_mode_check" CHECK(id_mode IN ('keep', 'remap')),
	CONSTRAINT "archive_imports_status_check" CHECK(status IN ('writing', 'finishing', 'arrived', 'released', 'abandoned')),
	CONSTRAINT "archive_imports_manifest_check" CHECK(length(manifest_sha256) = 64 AND manifest_sha256 NOT GLOB '*[^0-9a-f]*'),
	CONSTRAINT "archive_imports_plan_check" CHECK(length(plan_sha256) = 64 AND plan_sha256 NOT GLOB '*[^0-9a-f]*'),
	CONSTRAINT "archive_imports_last_step_check" CHECK(last_step_sha256 IS NULL OR (length(last_step_sha256) = 64 AND last_step_sha256 NOT GLOB '*[^0-9a-f]*')),
	CONSTRAINT "archive_imports_expected_check" CHECK(json_valid(expected) AND json_type(expected) = 'object'),
	CONSTRAINT "archive_imports_finish_check" CHECK(finish IS NULL OR (json_valid(finish) AND json_type(finish) = 'object')),
	CONSTRAINT "archive_imports_report_check" CHECK(report IS NULL OR (json_valid(report) AND json_type(report) = 'object')),
	CONSTRAINT "archive_imports_steps_check" CHECK(step_count >= 0 AND steps_done BETWEEN 0 AND step_count),
	CONSTRAINT "archive_imports_arrived_check" CHECK((arrived_at IS NOT NULL) = (status IN ('arrived', 'released') OR (status = 'abandoned' AND arrived_at IS NOT NULL))),
	CONSTRAINT "archive_imports_released_check" CHECK((released_at IS NOT NULL) = (status = 'released')),
	CONSTRAINT "archive_imports_abandoned_check" CHECK((abandoned_at IS NOT NULL) = (status = 'abandoned')),
	CONSTRAINT "archive_imports_version_check" CHECK(version >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `archive_imports_org` ON `archive_imports` (`org_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `archive_imports_open` ON `archive_imports` (`console_organization_id`) WHERE status IN ('writing', 'finishing', 'arrived');--> statement-breakpoint
CREATE TABLE `cap_table_snapshots` (
	`id` text NOT NULL,
	`org_id` text NOT NULL,
	`kind` text NOT NULL,
	`as_of_date` text NOT NULL,
	`ledger_seq` integer NOT NULL,
	`ledger_head_hash` text,
	`engine_version` text NOT NULL,
	`summary` text NOT NULL,
	`document_id` text NOT NULL,
	`sha256` text NOT NULL,
	`note` text,
	`created_by` text,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`org_id`, `id`),
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`,`document_id`) REFERENCES `documents`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "cap_table_snapshots_kind_check" CHECK(kind IN ('MONTH_END', 'YEAR_END', 'EXPORT', 'ADHOC', 'MIGRATION_BASELINE')),
	CONSTRAINT "cap_table_snapshots_as_of_date_check" CHECK(date(as_of_date) IS as_of_date),
	CONSTRAINT "cap_table_snapshots_ledger_seq_check" CHECK(ledger_seq >= 0),
	CONSTRAINT "cap_table_snapshots_head_check" CHECK(ledger_head_hash IS NULL OR (length(ledger_head_hash) = 64 AND ledger_head_hash NOT GLOB '*[^0-9a-f]*')),
	CONSTRAINT "cap_table_snapshots_engine_version_check" CHECK(length(engine_version) BETWEEN 1 AND 40),
	CONSTRAINT "cap_table_snapshots_summary_check" CHECK(json_valid(summary) AND json_type(summary) = 'object'),
	CONSTRAINT "cap_table_snapshots_sha256_check" CHECK(length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
	CONSTRAINT "cap_table_snapshots_note_check" CHECK(note IS NULL OR length(note) BETWEEN 1 AND 2000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cap_table_snapshots_document` ON `cap_table_snapshots` (`org_id`,`document_id`);--> statement-breakpoint
CREATE INDEX `cap_table_snapshots_created` ON `cap_table_snapshots` (`org_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `company_tax_settings` (
	`org_id` text PRIMARY KEY NOT NULL,
	`box6` text,
	`disclosure_text` text,
	`disclosure_version` text,
	`disclosure_sha256` text,
	`version` integer NOT NULL,
	`updated_by` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "company_tax_settings_box6_check" CHECK(box6 IS NULL OR (json_valid(box6) AND json_type(box6) = 'object')),
	CONSTRAINT "company_tax_settings_disclosure_check" CHECK((disclosure_text IS NULL) = (disclosure_version IS NULL) AND (disclosure_text IS NULL) = (disclosure_sha256 IS NULL)),
	CONSTRAINT "company_tax_settings_disclosure_text_check" CHECK(disclosure_text IS NULL OR length(disclosure_text) BETWEEN 1 AND 20000),
	CONSTRAINT "company_tax_settings_version_check" CHECK(version >= 1)
);
--> statement-breakpoint
CREATE TABLE `document_import_links` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`document_id` text NOT NULL,
	`role` text NOT NULL,
	`import_batch_id` text NOT NULL,
	`created_by` text,
	`created_at` integer NOT NULL,
	`revoked_at` integer,
	`revoked_by` text,
	`revoke_reason` text,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`revoked_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`,`document_id`) REFERENCES `documents`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "document_import_links_role_check" CHECK(length(role) BETWEEN 2 AND 40 AND role = upper(role)),
	CONSTRAINT "document_import_links_batch_check" CHECK(length(import_batch_id) BETWEEN 1 AND 64),
	CONSTRAINT "document_import_links_revoke_reason_check" CHECK(revoke_reason IS NULL OR length(revoke_reason) <= 500),
	CONSTRAINT "document_import_links_revoked_together_check" CHECK((revoked_at IS NULL) = (revoked_by IS NULL)),
	CONSTRAINT "document_import_links_revoked_with_reason_check" CHECK(revoked_at IS NULL OR revoke_reason IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX `document_import_links_document` ON `document_import_links` (`org_id`,`document_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `document_import_links_live` ON `document_import_links` (`document_id`,`role`,`import_batch_id`) WHERE revoked_at IS NULL;--> statement-breakpoint
CREATE TABLE `esign_connections` (
	`org_id` text PRIMARY KEY NOT NULL,
	`client_id` text NOT NULL,
	`secret_ciphertext` text NOT NULL,
	`secret_key_version` integer NOT NULL,
	`secret_key_fingerprint` text NOT NULL,
	`secret_set_at` integer NOT NULL,
	`secret_set_by` text NOT NULL,
	`esign_organization_id` text,
	`enabled` integer DEFAULT 0 NOT NULL,
	`token_ciphertext` text,
	`token_key_version` integer,
	`token_key_fingerprint` text,
	`token_expires_at` integer,
	`stopped_at` integer,
	`stopped_reason` text,
	`last_test_at` integer,
	`last_test_by` text,
	`last_test_version` integer,
	`last_test_ok` integer,
	`last_test_result` text,
	`config_version` integer NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text NOT NULL,
	`updated_at` integer NOT NULL,
	`updated_by` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "esign_connections_client_id_check" CHECK(length(client_id) BETWEEN 1 AND 200),
	CONSTRAINT "esign_connections_secret_key_version_check" CHECK(secret_key_version >= 1),
	CONSTRAINT "esign_connections_enabled_check" CHECK(enabled IN (0, 1)),
	CONSTRAINT "esign_connections_token_check" CHECK((token_ciphertext IS NULL AND token_key_version IS NULL AND token_key_fingerprint IS NULL AND token_expires_at IS NULL)
      OR (token_ciphertext IS NOT NULL AND token_key_version >= 1 AND token_key_fingerprint IS NOT NULL AND token_expires_at IS NOT NULL)),
	CONSTRAINT "esign_connections_stopped_check" CHECK((stopped_at IS NULL) = (stopped_reason IS NULL)
      AND (stopped_reason IS NULL OR length(stopped_reason) BETWEEN 1 AND 64)),
	CONSTRAINT "esign_connections_last_test_ok_check" CHECK(last_test_ok IS NULL OR last_test_ok IN (0, 1)),
	CONSTRAINT "esign_connections_config_version_check" CHECK(config_version >= 1)
);
--> statement-breakpoint
CREATE TABLE `esign_editor_sessions` (
	`org_id` text NOT NULL,
	`id` text NOT NULL,
	`purpose` text NOT NULL,
	`document_id` text,
	`template_id` text,
	`packet_id` text,
	`source_sha256` text NOT NULL,
	`page_count` integer NOT NULL,
	`connection_version` integer NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	PRIMARY KEY(`org_id`, `id`),
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`,`document_id`) REFERENCES `documents`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`,`template_id`) REFERENCES `esign_templates`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`,`packet_id`) REFERENCES `esign_packets`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "esign_editor_sessions_id_check" CHECK(length(id) BETWEEN 1 AND 200),
	CONSTRAINT "esign_editor_sessions_purpose_check" CHECK(purpose IN ('new_template', 'template', 'packet')),
	CONSTRAINT "esign_editor_sessions_target_check" CHECK(((purpose = 'new_template') = (document_id IS NOT NULL)) AND ((purpose = 'template') = (template_id IS NOT NULL)) AND ((purpose = 'packet') = (packet_id IS NOT NULL))),
	CONSTRAINT "esign_editor_sessions_source_sha256_check" CHECK(length(source_sha256) = 64 AND source_sha256 NOT GLOB '*[^0-9a-f]*'),
	CONSTRAINT "esign_editor_sessions_page_count_check" CHECK(page_count BETWEEN 1 AND 100)
);
--> statement-breakpoint
CREATE TABLE `esign_envelopes` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`security_id` text NOT NULL,
	`envelope_id` text NOT NULL,
	`template_id` text NOT NULL,
	`document_id` text NOT NULL,
	`parties` text NOT NULL,
	`company_signatory_id` text,
	`status` text DEFAULT 'IN_PROGRESS' NOT NULL,
	`tasks` text DEFAULT '[]' NOT NULL,
	`expires_on` text NOT NULL,
	`requested_by` text NOT NULL,
	`sent_at` integer NOT NULL,
	`checked_at` integer,
	`check_error` text,
	`finished_at` integer,
	`signed_document_id` text,
	`certificate_sha256` text,
	`resolution_note` text,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`requested_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`,`security_id`) REFERENCES `securities`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`,`document_id`) REFERENCES `documents`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`,`signed_document_id`) REFERENCES `documents`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`,`company_signatory_id`) REFERENCES `org_signatories`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "esign_envelopes_envelope_id_check" CHECK(length(envelope_id) BETWEEN 1 AND 200),
	CONSTRAINT "esign_envelopes_template_id_check" CHECK(length(template_id) BETWEEN 1 AND 200),
	CONSTRAINT "esign_envelopes_parties_check" CHECK(parties IN ('holder', 'company', 'holder,company')),
	CONSTRAINT "esign_envelopes_signatory_check" CHECK((parties = 'holder') = (company_signatory_id IS NULL)),
	CONSTRAINT "esign_envelopes_status_check" CHECK(status IN ('IN_PROGRESS', 'FINALIZING', 'COMPLETED', 'VOIDED', 'DECLINED', 'EXPIRED')),
	CONSTRAINT "esign_envelopes_tasks_check" CHECK(json_valid(tasks) AND json_type(tasks) = 'array'),
	CONSTRAINT "esign_envelopes_expires_on_check" CHECK(date(expires_on) IS expires_on),
	CONSTRAINT "esign_envelopes_check_error_check" CHECK(check_error IS NULL OR length(check_error) <= 200),
	CONSTRAINT "esign_envelopes_open_check" CHECK((status IN ('IN_PROGRESS', 'FINALIZING')) = (finished_at IS NULL)),
	CONSTRAINT "esign_envelopes_completed_check" CHECK((status = 'COMPLETED') = (signed_document_id IS NOT NULL AND certificate_sha256 IS NOT NULL)),
	CONSTRAINT "esign_envelopes_certificate_sha256_check" CHECK(certificate_sha256 IS NULL OR (length(certificate_sha256) = 64 AND certificate_sha256 NOT GLOB '*[^0-9a-f]*')),
	CONSTRAINT "esign_envelopes_resolution_note_check" CHECK(resolution_note IS NULL OR length(resolution_note) <= 600),
	CONSTRAINT "esign_envelopes_resolved_check" CHECK(status NOT IN ('VOIDED', 'DECLINED', 'EXPIRED') OR resolution_note IS NOT NULL),
	CONSTRAINT "esign_envelopes_version_check" CHECK(version >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `esign_envelopes_one_open` ON `esign_envelopes` (`org_id`,`security_id`) WHERE status IN ('IN_PROGRESS', 'FINALIZING');--> statement-breakpoint
CREATE INDEX `esign_envelopes_open` ON `esign_envelopes` (`checked_at`) WHERE status IN ('IN_PROGRESS', 'FINALIZING');--> statement-breakpoint
CREATE INDEX `esign_envelopes_security` ON `esign_envelopes` (`org_id`,`security_id`,`sent_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `esign_envelopes_org_id_id_unique` ON `esign_envelopes` (`org_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `esign_envelopes_org_id_envelope_id_unique` ON `esign_envelopes` (`org_id`,`envelope_id`);--> statement-breakpoint
CREATE TABLE `esign_executions` (
	`org_id` text NOT NULL,
	`esign_envelope_id` text NOT NULL,
	`status` text NOT NULL,
	`transaction_id` text,
	`refusal_code` text,
	`refusal_message` text,
	`recorded_at` integer NOT NULL,
	PRIMARY KEY(`org_id`, `esign_envelope_id`),
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`,`esign_envelope_id`) REFERENCES `esign_envelopes`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`,`transaction_id`) REFERENCES `transactions`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "esign_executions_status_check" CHECK(status IN ('executed', 'refused')),
	CONSTRAINT "esign_executions_executed_check" CHECK((status = 'executed') = (transaction_id IS NOT NULL)),
	CONSTRAINT "esign_executions_refused_check" CHECK((status = 'refused') = (refusal_code IS NOT NULL)),
	CONSTRAINT "esign_executions_refusal_code_check" CHECK(refusal_code IS NULL OR length(refusal_code) <= 80),
	CONSTRAINT "esign_executions_refusal_message_check" CHECK(refusal_message IS NULL OR length(refusal_message) <= 600)
);
--> statement-breakpoint
CREATE TABLE `esign_packet_documents` (
	`packet_id` text NOT NULL,
	`position` integer NOT NULL,
	`org_id` text NOT NULL,
	`document_id` text NOT NULL,
	`template_id` text,
	`first_page` integer NOT NULL,
	`page_count` integer NOT NULL,
	`signed_document_id` text,
	PRIMARY KEY(`packet_id`, `position`),
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`,`packet_id`) REFERENCES `esign_packets`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`,`document_id`) REFERENCES `documents`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`,`template_id`) REFERENCES `esign_templates`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`,`signed_document_id`) REFERENCES `documents`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "esign_packet_documents_position_check" CHECK(position BETWEEN 0 AND 9),
	CONSTRAINT "esign_packet_documents_first_page_check" CHECK(first_page BETWEEN 1 AND 100),
	CONSTRAINT "esign_packet_documents_page_count_check" CHECK(page_count BETWEEN 1 AND 100)
);
--> statement-breakpoint
CREATE TABLE `esign_packets` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`security_id` text NOT NULL,
	`parties` text NOT NULL,
	`page_count` integer NOT NULL,
	`byte_size` integer NOT NULL,
	`sha256` text NOT NULL,
	`fields` text NOT NULL,
	`esign_template_id` text NOT NULL,
	`connection_version` integer NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`esign_envelope_id` text,
	`sent_via` text,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`,`security_id`) REFERENCES `securities`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`,`esign_envelope_id`) REFERENCES `esign_envelopes`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "esign_packets_parties_check" CHECK(parties IN ('holder', 'company', 'holder,company')),
	CONSTRAINT "esign_packets_page_count_check" CHECK(page_count BETWEEN 1 AND 100),
	CONSTRAINT "esign_packets_byte_size_check" CHECK(byte_size > 0),
	CONSTRAINT "esign_packets_sha256_check" CHECK(length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
	CONSTRAINT "esign_packets_fields_check" CHECK(json_valid(fields) AND json_type(fields) = 'array'),
	CONSTRAINT "esign_packets_esign_template_id_check" CHECK(length(esign_template_id) BETWEEN 1 AND 200),
	CONSTRAINT "esign_packets_sent_via_check" CHECK(sent_via IS NULL OR sent_via IN ('browser', 'ai_app')),
	CONSTRAINT "esign_packets_sent_check" CHECK((esign_envelope_id IS NULL) = (sent_via IS NULL)),
	CONSTRAINT "esign_packets_version_check" CHECK(version >= 1)
);
--> statement-breakpoint
CREATE INDEX `esign_packets_security` ON `esign_packets` (`org_id`,`security_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `esign_packets_org_id_id_unique` ON `esign_packets` (`org_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `esign_packets_org_id_esign_envelope_id_unique` ON `esign_packets` (`org_id`,`esign_envelope_id`);--> statement-breakpoint
CREATE TABLE `esign_send_attempts` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`packet_id` text NOT NULL,
	`request_sha256` text NOT NULL,
	`request` text NOT NULL,
	`expires_on` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "esign_send_attempts_request_sha256_check" CHECK(length(request_sha256) = 64),
	CONSTRAINT "esign_send_attempts_request_check" CHECK(json_valid(request) AND json_type(request) = 'object'),
	CONSTRAINT "esign_send_attempts_expires_on_check" CHECK(date(expires_on) IS expires_on)
);
--> statement-breakpoint
CREATE INDEX `esign_send_attempts_created` ON `esign_send_attempts` (`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `esign_send_attempts_org_id_id_unique` ON `esign_send_attempts` (`org_id`,`id`);--> statement-breakpoint
CREATE TABLE `esign_signing_links` (
	`org_id` text NOT NULL,
	`signature_request_id` text NOT NULL,
	`esign_envelope_id` text NOT NULL,
	`task_id` text NOT NULL,
	`notification_id` text NOT NULL,
	`sent_at` integer NOT NULL,
	PRIMARY KEY(`org_id`, `signature_request_id`),
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`,`signature_request_id`) REFERENCES `signature_requests`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`,`esign_envelope_id`) REFERENCES `esign_envelopes`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "esign_signing_links_task_id_check" CHECK(length(task_id) BETWEEN 1 AND 200)
);
--> statement-breakpoint
CREATE INDEX `esign_signing_links_envelope` ON `esign_signing_links` (`org_id`,`esign_envelope_id`);--> statement-breakpoint
CREATE TABLE `esign_templates` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`name` text NOT NULL,
	`fields` text NOT NULL,
	`page_count` integer NOT NULL,
	`source_sha256` text NOT NULL,
	`esign_template_id` text,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` integer NOT NULL,
	`archived_at` integer,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "esign_templates_name_check" CHECK(length(name) BETWEEN 1 AND 120 AND name = trim(name)),
	CONSTRAINT "esign_templates_fields_check" CHECK(json_valid(fields) AND json_type(fields) = 'array' AND json_array_length(fields) BETWEEN 1 AND 200),
	CONSTRAINT "esign_templates_page_count_check" CHECK(page_count BETWEEN 1 AND 100),
	CONSTRAINT "esign_templates_source_sha256_check" CHECK(length(source_sha256) = 64 AND source_sha256 NOT GLOB '*[^0-9a-f]*'),
	CONSTRAINT "esign_templates_esign_template_id_check" CHECK(esign_template_id IS NULL OR length(esign_template_id) BETWEEN 1 AND 200),
	CONSTRAINT "esign_templates_version_check" CHECK(version >= 1)
);
--> statement-breakpoint
CREATE INDEX `esign_templates_org` ON `esign_templates` (`org_id`,`archived_at`,`name`);--> statement-breakpoint
CREATE UNIQUE INDEX `esign_templates_org_id_id_unique` ON `esign_templates` (`org_id`,`id`);--> statement-breakpoint
CREATE TABLE `export_leases` (
	`org_id` text PRIMARY KEY NOT NULL,
	`lease_id` text NOT NULL,
	`token_sha256` text NOT NULL,
	`user_id` text NOT NULL,
	`snapshot` text NOT NULL,
	`started_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "export_leases_token_check" CHECK(length(token_sha256) = 64 AND token_sha256 NOT GLOB '*[^0-9a-f]*'),
	CONSTRAINT "export_leases_snapshot_check" CHECK(json_valid(snapshot) AND json_type(snapshot) = 'object'),
	CONSTRAINT "export_leases_expires_check" CHECK(expires_at > started_at)
);
--> statement-breakpoint
CREATE TABLE `file_transfers` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`user_id` text NOT NULL,
	`direction` text NOT NULL,
	`path` text NOT NULL,
	`query` text NOT NULL,
	`headers` text NOT NULL,
	`byte_size` integer,
	`permissions` text NOT NULL,
	`token_hash` text,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`outcome` text,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "file_transfers_direction_check" CHECK(direction IN ('download', 'upload')),
	CONSTRAINT "file_transfers_path_check" CHECK(length(path) BETWEEN 1 AND 500 AND path LIKE '/api/orgs/%'),
	CONSTRAINT "file_transfers_query_check" CHECK(json_valid(query) AND json_type(query) = 'object'),
	CONSTRAINT "file_transfers_headers_check" CHECK(json_valid(headers) AND json_type(headers) = 'object'),
	CONSTRAINT "file_transfers_byte_size_check" CHECK((direction = 'upload') = (byte_size IS NOT NULL) AND (byte_size IS NULL OR byte_size BETWEEN 1 AND 10485760)),
	CONSTRAINT "file_transfers_token_check" CHECK((used_at IS NULL) = (token_hash IS NOT NULL) AND (token_hash IS NULL OR length(token_hash) = 64)),
	CONSTRAINT "file_transfers_expires_check" CHECK(expires_at > created_at),
	CONSTRAINT "file_transfers_outcome_check" CHECK(outcome IS NULL OR (used_at IS NOT NULL AND outcome IN ('completed', 'refused')))
);
--> statement-breakpoint
CREATE INDEX `file_transfers_expires` ON `file_transfers` (`expires_at`);--> statement-breakpoint
CREATE TABLE `job_cursors` (
	`job` text NOT NULL,
	`org_id` text DEFAULT '' NOT NULL,
	`last_local_date` text,
	`cursor` text,
	`lease_until` integer,
	`last_started_at` integer,
	`last_finished_at` integer,
	`last_status` text,
	`last_error` text,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`job`, `org_id`),
	CONSTRAINT "job_cursors_status_check" CHECK(last_status IS NULL OR last_status IN ('ok', 'error', 'cut_off')),
	CONSTRAINT "job_cursors_cursor_check" CHECK(cursor IS NULL OR json_valid(cursor)),
	CONSTRAINT "job_cursors_last_local_date_check" CHECK(date(last_local_date) IS last_local_date)
);
--> statement-breakpoint
CREATE TABLE `ledger_checkpoints` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`org_id` text NOT NULL,
	`local_date` text NOT NULL,
	`seq` integer NOT NULL,
	`head_hash` text,
	`audit_max_id` integer NOT NULL,
	`audit_digest` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ledger_checkpoints_seq_check" CHECK(seq >= 0),
	CONSTRAINT "ledger_checkpoints_local_date_check" CHECK(date(local_date) IS local_date),
	CONSTRAINT "ledger_checkpoints_head_check" CHECK((seq = 0) = (head_hash IS NULL) AND (head_hash IS NULL OR length(head_hash) = 64)),
	CONSTRAINT "ledger_checkpoints_audit_digest_check" CHECK(length(audit_digest) = 64 AND audit_digest NOT GLOB '*[^0-9a-f]*')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ledger_checkpoints_org_date` ON `ledger_checkpoints` (`org_id`,`local_date`);--> statement-breakpoint
CREATE TABLE `ledger_verifications` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`org_id` text NOT NULL,
	`kind` text NOT NULL,
	`local_date` text NOT NULL,
	`ok` integer NOT NULL,
	`ledger_seq` integer NOT NULL,
	`ledger_head_hash` text,
	`checks` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ledger_verifications_kind_check" CHECK(kind IN ('daily', 'on_demand')),
	CONSTRAINT "ledger_verifications_ok_check" CHECK(ok IN (0, 1)),
	CONSTRAINT "ledger_verifications_local_date_check" CHECK(date(local_date) IS local_date),
	CONSTRAINT "ledger_verifications_checks_check" CHECK(json_valid(checks))
);
--> statement-breakpoint
CREATE INDEX `ledger_verifications_org` ON `ledger_verifications` (`org_id`,`id`);--> statement-breakpoint
CREATE TABLE `notification_attempts` (
	`notification_id` text NOT NULL,
	`org_id` text NOT NULL,
	`attempt_no` integer NOT NULL,
	`lease_token` text NOT NULL,
	`started_at` integer NOT NULL,
	`finished_at` integer,
	`outcome` text,
	`error` text,
	`provider_message_id` text,
	PRIMARY KEY(`notification_id`, `attempt_no`),
	FOREIGN KEY (`notification_id`) REFERENCES `notifications`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "notification_attempts_attempt_no_check" CHECK(attempt_no >= 1),
	CONSTRAINT "notification_attempts_outcome_check" CHECK(outcome IS NULL OR outcome IN ('sent', 'failed', 'unknown', 'deferred')),
	CONSTRAINT "notification_attempts_error_check" CHECK(error IS NULL OR length(error) <= 500),
	CONSTRAINT "notification_attempts_provider_message_id_check" CHECK(provider_message_id IS NULL OR length(provider_message_id) <= 300)
);
--> statement-breakpoint
CREATE INDEX `notification_attempts_org_started` ON `notification_attempts` (`org_id`,`started_at`);--> statement-breakpoint
CREATE INDEX `notification_attempts_started` ON `notification_attempts` (`started_at`);--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`type` text NOT NULL,
	`to_email` text NOT NULL,
	`to_name` text,
	`template_version` integer DEFAULT 1 NOT NULL,
	`params` text NOT NULL,
	`dedupe_key` text NOT NULL,
	`message_id` text NOT NULL,
	`related_type` text,
	`related_id` text,
	`status` text NOT NULL,
	`held_reason` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer,
	`lease_token` text,
	`lease_until` integer,
	`last_error` text,
	`sent_at` integer,
	`released_by` text,
	`released_at` integer,
	`imported_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`released_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "notifications_type_check" CHECK(length(type) BETWEEN 3 AND 64),
	CONSTRAINT "notifications_to_email_check" CHECK(to_email = lower(to_email) AND length(to_email) <= 254 AND to_email LIKE '%_@_%._%'),
	CONSTRAINT "notifications_to_name_check" CHECK(to_name IS NULL OR length(to_name) <= 200),
	CONSTRAINT "notifications_params_check" CHECK(json_valid(params) AND length(params) <= 16384),
	CONSTRAINT "notifications_dedupe_key_check" CHECK(length(dedupe_key) BETWEEN 3 AND 300),
	CONSTRAINT "notifications_message_id_check" CHECK(length(message_id) BETWEEN 3 AND 300),
	CONSTRAINT "notifications_status_check" CHECK(status IN ('held', 'queued', 'sending', 'sent', 'failed', 'cancelled')),
	CONSTRAINT "notifications_held_reason_check" CHECK(held_reason IS NULL OR held_reason IN ('hold')),
	CONSTRAINT "notifications_attempts_check" CHECK(attempts BETWEEN 0 AND 5),
	CONSTRAINT "notifications_last_error_check" CHECK(last_error IS NULL OR length(last_error) <= 500),
	CONSTRAINT "notifications_sent_check" CHECK((status = 'sent') = (sent_at IS NOT NULL)),
	CONSTRAINT "notifications_lease_check" CHECK((status = 'sending') = (lease_token IS NOT NULL AND lease_until IS NOT NULL)),
	CONSTRAINT "notifications_held_check" CHECK((status = 'held') = (held_reason IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `notifications_org_dedupe` ON `notifications` (`org_id`,`dedupe_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `notifications_org_message` ON `notifications` (`org_id`,`message_id`);--> statement-breakpoint
CREATE INDEX `notifications_due` ON `notifications` (`status`,`next_attempt_at`);--> statement-breakpoint
CREATE INDEX `notifications_org_status` ON `notifications` (`org_id`,`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `notifications_recipient` ON `notifications` (`to_email`,`status`);--> statement-breakpoint
CREATE TABLE `payment_instruction_proposals` (
	`org_id` text NOT NULL,
	`id` text NOT NULL,
	`details` text NOT NULL,
	`status` text NOT NULL,
	`proposed_by` text NOT NULL,
	`proposed_at` integer NOT NULL,
	`decided_by` text,
	`decided_at` integer,
	`decision_note` text,
	`version` integer DEFAULT 1 NOT NULL,
	PRIMARY KEY(`org_id`, `id`),
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`proposed_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`decided_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "payment_instruction_proposals_details_check" CHECK(json_valid(details) AND json_type(details) = 'object' AND length(details) <= 8192),
	CONSTRAINT "payment_instruction_proposals_status_check" CHECK(status IN ('PROPOSED', 'ACTIVE', 'REJECTED', 'WITHDRAWN', 'SUPERSEDED')),
	CONSTRAINT "payment_instruction_proposals_decision_check" CHECK((status = 'PROPOSED' AND decided_by IS NULL AND decided_at IS NULL) OR (status <> 'PROPOSED' AND decided_by IS NOT NULL AND decided_at IS NOT NULL)),
	CONSTRAINT "payment_instruction_proposals_rejected_check" CHECK(status <> 'REJECTED' OR decided_by <> proposed_by),
	CONSTRAINT "payment_instruction_proposals_withdrawn_check" CHECK(status <> 'WITHDRAWN' OR decided_by = proposed_by),
	CONSTRAINT "payment_instruction_proposals_note_check" CHECK(decision_note IS NULL OR (status = 'REJECTED' AND length(decision_note) BETWEEN 1 AND 1000)),
	CONSTRAINT "payment_instruction_proposals_version_check" CHECK(version >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payment_instruction_proposals_one_active` ON `payment_instruction_proposals` (`org_id`) WHERE status = 'ACTIVE';--> statement-breakpoint
CREATE UNIQUE INDEX `payment_instruction_proposals_one_proposed` ON `payment_instruction_proposals` (`org_id`) WHERE status = 'PROPOSED';--> statement-breakpoint
CREATE INDEX `payment_instruction_proposals_proposed` ON `payment_instruction_proposals` (`org_id`,`proposed_at`);--> statement-breakpoint
CREATE TABLE `portal_visits` (
	`org_id` text NOT NULL,
	`user_id` text NOT NULL,
	`email` text NOT NULL,
	`first_visit_at` integer NOT NULL,
	`privacy_notice_document_id` text,
	`left_at` integer,
	PRIMARY KEY(`org_id`, `user_id`),
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "portal_visits_user_id_check" CHECK(length(user_id) BETWEEN 3 AND 80),
	CONSTRAINT "portal_visits_email_check" CHECK(email = lower(email) AND length(email) <= 254 AND email LIKE '%_@_%._%')
);
--> statement-breakpoint
CREATE INDEX `portal_visits_email` ON `portal_visits` (`org_id`,`email`);--> statement-breakpoint
CREATE TABLE `rate_counters` (
	`scope` text NOT NULL,
	`key_hash` text NOT NULL,
	`bucket` text NOT NULL,
	`count` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`scope`, `key_hash`, `bucket`),
	CONSTRAINT "rate_counters_scope_check" CHECK(scope IN ('download', 'export')),
	CONSTRAINT "rate_counters_key_hash_check" CHECK(length(key_hash) = 64 AND key_hash NOT GLOB '*[^0-9a-f]*'),
	CONSTRAINT "rate_counters_bucket_check" CHECK(bucket GLOB '[mh]:[0-9]*' AND substr(bucket, 3) NOT GLOB '*[^0-9]*'),
	CONSTRAINT "rate_counters_count_check" CHECK(count >= 0)
);
--> statement-breakpoint
CREATE INDEX `rate_counters_updated` ON `rate_counters` (`updated_at`);--> statement-breakpoint
CREATE TABLE `seen_members` (
	`org_id` text NOT NULL,
	`user_id` text NOT NULL,
	`email` text,
	`display_name` text,
	`app_role` text NOT NULL,
	`org_role` text,
	`first_seen_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	`access_changed_at` integer NOT NULL,
	`left_at` integer,
	PRIMARY KEY(`org_id`, `user_id`),
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "seen_members_user_id_check" CHECK(length(user_id) BETWEEN 3 AND 80),
	CONSTRAINT "seen_members_email_check" CHECK(email IS NULL OR (email = lower(email) AND length(email) <= 254 AND email LIKE '%_@_%._%')),
	CONSTRAINT "seen_members_display_name_check" CHECK(display_name IS NULL OR length(display_name) <= 200),
	CONSTRAINT "seen_members_app_role_check" CHECK(app_role IN ('ADMIN', 'EDITOR', 'VIEWER')),
	CONSTRAINT "seen_members_org_role_check" CHECK(org_role IS NULL OR org_role IN ('OWNER', 'ADMIN', 'EDITOR', 'VIEWER', 'APPS'))
);
--> statement-breakpoint
CREATE INDEX `seen_members_role` ON `seen_members` (`org_id`,`app_role`);--> statement-breakpoint
CREATE TABLE `stakeholder_tax_ids` (
	`org_id` text NOT NULL,
	`stakeholder_id` text NOT NULL,
	`kind` text NOT NULL,
	`ciphertext` text NOT NULL,
	`key_version` integer NOT NULL,
	`key_fingerprint` text NOT NULL,
	`last4` text NOT NULL,
	`source` text NOT NULL,
	`set_by` text,
	`set_at` integer NOT NULL,
	`replaced_at` integer,
	`version` integer NOT NULL,
	PRIMARY KEY(`org_id`, `stakeholder_id`),
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`set_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`,`stakeholder_id`) REFERENCES `stakeholders`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "stakeholder_tax_ids_kind_check" CHECK(kind IN ('SSN', 'ITIN')),
	CONSTRAINT "stakeholder_tax_ids_source_check" CHECK(source IN ('admin', 'csv', 'holder')),
	CONSTRAINT "stakeholder_tax_ids_last4_check" CHECK(length(last4) = 4 AND last4 NOT GLOB '*[^0-9]*'),
	CONSTRAINT "stakeholder_tax_ids_key_version_check" CHECK(key_version >= 1),
	CONSTRAINT "stakeholder_tax_ids_version_check" CHECK(version >= 1)
);
--> statement-breakpoint
CREATE TABLE `tax_form_consents` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`stakeholder_id` text NOT NULL,
	`action` text NOT NULL,
	`disclosure_version` text,
	`disclosure_sha256` text,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`,`stakeholder_id`) REFERENCES `stakeholders`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "tax_form_consents_action_check" CHECK(action IN ('consent', 'withdraw')),
	CONSTRAINT "tax_form_consents_disclosure_check" CHECK((action = 'consent') = (disclosure_sha256 IS NOT NULL) AND (disclosure_version IS NULL) = (disclosure_sha256 IS NULL))
);
--> statement-breakpoint
CREATE INDEX `tax_form_consents_stakeholder` ON `tax_form_consents` (`org_id`,`stakeholder_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `tax_form_records` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`tax_year` integer NOT NULL,
	`stakeholder_id` text NOT NULL,
	`exercise_transaction_id` text NOT NULL,
	`command_id` text NOT NULL,
	`option_security_id` text NOT NULL,
	`resulting_security_id` text NOT NULL,
	`account_number` text NOT NULL,
	`status` text NOT NULL,
	`corrects_id` text,
	`zeroed` integer NOT NULL,
	`content` text NOT NULL,
	`tin_last4` text,
	`non_us` integer NOT NULL,
	`checks` text NOT NULL,
	`copy_b_document_id` text,
	`delivery` text,
	`notified_at` integer,
	`mailed_at` integer,
	`mailed_by` text,
	`created_at` integer NOT NULL,
	`issued_at` integer,
	`issued_by` text,
	`version` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`mailed_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`issued_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`,`stakeholder_id`) REFERENCES `stakeholders`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`,`corrects_id`) REFERENCES `tax_form_records`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`,`copy_b_document_id`) REFERENCES `documents`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "tax_form_records_status_check" CHECK(status IN ('draft', 'issued', 'superseded')),
	CONSTRAINT "tax_form_records_account_number_check" CHECK(length(account_number) BETWEEN 1 AND 20 AND account_number NOT GLOB '*[^0-9A-Za-z]*'),
	CONSTRAINT "tax_form_records_content_check" CHECK(json_valid(content) AND json_type(content) = 'object'),
	CONSTRAINT "tax_form_records_checks_check" CHECK(json_valid(checks) AND json_type(checks) = 'array'),
	CONSTRAINT "tax_form_records_zeroed_check" CHECK(zeroed IN (0, 1) AND (zeroed = 0 OR corrects_id IS NOT NULL)),
	CONSTRAINT "tax_form_records_non_us_check" CHECK(non_us IN (0, 1)),
	CONSTRAINT "tax_form_records_draft_check" CHECK((status = 'draft') = (issued_at IS NULL) AND (status = 'draft') = (copy_b_document_id IS NULL) AND (status = 'draft') = (delivery IS NULL)),
	CONSTRAINT "tax_form_records_draft_head_check" CHECK(status <> 'draft' OR corrects_id IS NULL),
	CONSTRAINT "tax_form_records_delivery_check" CHECK(delivery IS NULL OR delivery IN ('electronic', 'paper')),
	CONSTRAINT "tax_form_records_mailed_check" CHECK((mailed_at IS NULL) = (mailed_by IS NULL) AND (mailed_at IS NULL OR delivery = 'paper')),
	CONSTRAINT "tax_form_records_version_check" CHECK(version >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tax_form_records_one_chain` ON `tax_form_records` (`org_id`,`exercise_transaction_id`,`resulting_security_id`) WHERE corrects_id IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `tax_form_records_account_number` ON `tax_form_records` (`org_id`,`account_number`) WHERE corrects_id IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `tax_form_records_one_correction` ON `tax_form_records` (`org_id`,`corrects_id`) WHERE corrects_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `tax_form_records_year` ON `tax_form_records` (`org_id`,`tax_year`);--> statement-breakpoint
CREATE UNIQUE INDEX `tax_form_records_org_id_id_unique` ON `tax_form_records` (`org_id`,`id`);--> statement-breakpoint
CREATE TABLE `tax_form_upload_records` (
	`org_id` text NOT NULL,
	`upload_id` text NOT NULL,
	`record_id` text NOT NULL,
	`result` text NOT NULL,
	`settled_note` text,
	`settled_by` text,
	`settled_at` integer,
	PRIMARY KEY(`upload_id`, `record_id`),
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`settled_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`,`upload_id`) REFERENCES `tax_form_uploads`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`,`record_id`) REFERENCES `tax_form_records`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "tax_form_upload_records_result_check" CHECK(result IN ('pending', 'accepted', 'error', 'rejected', 'not_uploaded')),
	CONSTRAINT "tax_form_upload_records_settled_check" CHECK((settled_at IS NULL) = (settled_note IS NULL) AND (settled_at IS NULL) = (settled_by IS NULL) AND (settled_at IS NULL OR result = 'error'))
);
--> statement-breakpoint
CREATE INDEX `tax_form_upload_records_record` ON `tax_form_upload_records` (`org_id`,`record_id`);--> statement-breakpoint
CREATE TABLE `tax_form_uploads` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`tax_year` integer NOT NULL,
	`kind` text NOT NULL,
	`record_count` integer NOT NULL,
	`state` text NOT NULL,
	`receipt_id` text,
	`note` text,
	`created_by` text,
	`created_at` integer NOT NULL,
	`updated_by` text,
	`updated_at` integer NOT NULL,
	`version` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "tax_form_uploads_kind_check" CHECK(kind IN ('export', 'correction')),
	CONSTRAINT "tax_form_uploads_state_check" CHECK(state IN ('pending', 'not_uploaded', 'submitted', 'accepted', 'accepted_with_errors', 'partly_accepted', 'rejected')),
	CONSTRAINT "tax_form_uploads_receipt_check" CHECK((state IN ('pending', 'not_uploaded')) = (receipt_id IS NULL)),
	CONSTRAINT "tax_form_uploads_count_check" CHECK(record_count >= 1 AND (kind = 'export' OR record_count = 1)),
	CONSTRAINT "tax_form_uploads_version_check" CHECK(version >= 1)
);
--> statement-breakpoint
CREATE INDEX `tax_form_uploads_year` ON `tax_form_uploads` (`org_id`,`tax_year`);--> statement-breakpoint
CREATE UNIQUE INDEX `tax_form_uploads_org_id_id_unique` ON `tax_form_uploads` (`org_id`,`id`);--> statement-breakpoint
CREATE TABLE `tax_year_marks` (
	`org_id` text NOT NULL,
	`tax_year` integer NOT NULL,
	`note` text NOT NULL,
	`kept` text NOT NULL,
	`named_holders` text NOT NULL,
	`marked_by` text,
	`marked_at` integer NOT NULL,
	`accepted_by` text,
	`accepted_at` integer,
	`accepted_note` text,
	`version` integer NOT NULL,
	PRIMARY KEY(`org_id`, `tax_year`),
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`marked_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`accepted_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "tax_year_marks_note_check" CHECK(length(note) BETWEEN 1 AND 1000),
	CONSTRAINT "tax_year_marks_kept_check" CHECK(json_valid(kept) AND json_type(kept) = 'array'),
	CONSTRAINT "tax_year_marks_named_check" CHECK(json_valid(named_holders) AND json_type(named_holders) = 'array'),
	CONSTRAINT "tax_year_marks_accepted_check" CHECK((accepted_at IS NULL) = (accepted_note IS NULL)),
	CONSTRAINT "tax_year_marks_version_check" CHECK(version >= 1)
);
--> statement-breakpoint
ALTER TABLE `document_collections` ADD `import_batch_id` text;--> statement-breakpoint
ALTER TABLE `document_collections` ADD `restricted_to_admins` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `documents` ADD `frozen_at` integer;--> statement-breakpoint
ALTER TABLE `documents` ADD `frozen_manifest_sha256` text;--> statement-breakpoint
ALTER TABLE `documents` ADD `import_batch_id` text;--> statement-breakpoint
ALTER TABLE `org_signatories` ADD `email` text;--> statement-breakpoint
ALTER TABLE `signature_requests` ADD `esign_envelope_id` text;--> statement-breakpoint
ALTER TABLE `signature_requests` ADD `last_reminder_at` integer;--> statement-breakpoint
CREATE INDEX `signature_requests_esign` ON `signature_requests` (`org_id`,`esign_envelope_id`) WHERE esign_envelope_id IS NOT NULL;--> statement-breakpoint
ALTER TABLE `stakeholder_emails` ADD `purpose` text;--> statement-breakpoint
ALTER TABLE `stakeholder_emails` ADD `verified_at` integer;--> statement-breakpoint
ALTER TABLE `stakeholder_emails` ADD `verified_via` text;--> statement-breakpoint
ALTER TABLE `stakeholder_emails` ADD `added_reason` text;--> statement-breakpoint
ALTER TABLE `stakeholder_emails` ADD `usable_from` integer;--> statement-breakpoint
ALTER TABLE `stakeholder_emails` ADD `invited_at` integer;--> statement-breakpoint
ALTER TABLE `users` ADD `imported_at` integer;