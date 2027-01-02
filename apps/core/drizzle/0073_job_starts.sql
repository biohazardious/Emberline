CREATE TABLE `scheduled_job_starts` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`at` integer NOT NULL,
	`outcome` text NOT NULL,
	`run_id` text,
	`reason` text,
	FOREIGN KEY (`job_id`) REFERENCES `scheduled_jobs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `scheduled_job_starts_job_idx` ON `scheduled_job_starts` (`job_id`,`at`);--> statement-breakpoint
CREATE INDEX `scheduled_job_starts_run_idx` ON `scheduled_job_starts` (`run_id`);--> statement-breakpoint
INSERT INTO `scheduled_job_starts` (`id`, `job_id`, `at`, `outcome`, `run_id`) SELECT lower(hex(randomblob(16))), `id`, `last_run_at`, 'started', `last_run_id` FROM `scheduled_jobs` WHERE `last_run_id` IS NOT NULL AND `last_run_at` IS NOT NULL;
