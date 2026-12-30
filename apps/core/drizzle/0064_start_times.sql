ALTER TABLE `costs` ADD `project_id` text;--> statement-breakpoint
UPDATE `costs` SET `project_id` = (SELECT `project_id` FROM `runs` WHERE `runs`.`id` = `costs`.`source`);--> statement-breakpoint
ALTER TABLE `scheduled_jobs` ADD `persona` text DEFAULT 'coder' NOT NULL;--> statement-breakpoint
ALTER TABLE `tickets` ADD `start_at` integer;