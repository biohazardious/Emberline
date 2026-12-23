CREATE TABLE `removed_runs` (
	`run_id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`ticket_id` text,
	`agent` text NOT NULL,
	`persona` text,
	`state` text NOT NULL,
	`predecessor_run_id` text,
	`created_at` integer NOT NULL,
	`input_tokens` integer NOT NULL,
	`output_tokens` integer NOT NULL,
	`cached_tokens` integer NOT NULL,
	`tool_calls` integer NOT NULL,
	`duration_sec` integer NOT NULL,
	`is_estimated` integer NOT NULL,
	`summary_length` integer,
	`merge_note` text,
	`merge_note_at` integer,
	`last_message` text,
	`outcome` text,
	`outcome_at` integer,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `removed_runs_project_created_idx` ON `removed_runs` (`project_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `removed_runs_outcome_idx` ON `removed_runs` (`outcome_at`);