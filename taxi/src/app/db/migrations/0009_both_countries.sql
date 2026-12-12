DROP INDEX `tax_years_household_year`;--> statement-breakpoint
CREATE UNIQUE INDEX `tax_years_household_year_country` ON `tax_years` (`household_id`,`year`,`country`);