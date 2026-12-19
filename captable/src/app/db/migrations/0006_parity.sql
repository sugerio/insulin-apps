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
CREATE INDEX `ledger_verifications_org` ON `ledger_verifications` (`org_id`,`id`);