ALTER TABLE `scheduled_jobs` ADD `agent` text;--> statement-breakpoint
ALTER TABLE `scheduled_jobs` ADD `model` text DEFAULT 'auto' NOT NULL;--> statement-breakpoint
ALTER TABLE `scheduled_jobs` ADD `on_schedule` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `scheduled_jobs` ADD `hook_secret_hash` text;--> statement-breakpoint
ALTER TABLE `scheduled_jobs` ADD `hook_last_used_at` integer;