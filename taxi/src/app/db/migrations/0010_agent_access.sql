ALTER TABLE `ai_reads` ADD `access_via` text DEFAULT 'browser' NOT NULL;--> statement-breakpoint
ALTER TABLE `audit_events` ADD `client_id` text;