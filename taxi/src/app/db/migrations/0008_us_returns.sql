ALTER TABLE `returns` ADD `state` text;--> statement-breakpoint
ALTER TABLE `tax_years` ADD `country` text DEFAULT 'ca' NOT NULL;--> statement-breakpoint
ALTER TABLE `tax_years` ADD `filing_status` text;