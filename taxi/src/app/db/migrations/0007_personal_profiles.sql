CREATE TABLE `ai_reads` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`read_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ai_reads_org_at` ON `ai_reads` (`org_id`,`read_at`);--> statement-breakpoint
CREATE TABLE `profile_shares` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`profile_id` text NOT NULL,
	`email` text NOT NULL,
	`role` text NOT NULL,
	`invited_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`profile_id`) REFERENCES `households`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "profile_shares_role" CHECK(role IN ('ADMIN', 'EDITOR', 'VIEWER')),
	CONSTRAINT "profile_shares_not_owner" CHECK(email <> org_id),
	CONSTRAINT "profile_shares_email_length" CHECK(length(email) BETWEEN 3 AND 254)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `profile_shares_profile_email` ON `profile_shares` (`profile_id`,`email`);--> statement-breakpoint
CREATE INDEX `profile_shares_email` ON `profile_shares` (`email`);--> statement-breakpoint
CREATE INDEX `profile_shares_org` ON `profile_shares` (`org_id`);--> statement-breakpoint
ALTER TABLE `households` ADD `owner_name` text;