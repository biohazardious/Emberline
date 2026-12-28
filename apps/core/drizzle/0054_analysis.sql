CREATE TABLE `analyses` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` text NOT NULL,
	`state` text DEFAULT 'running' NOT NULL,
	`steps` text NOT NULL,
	`route` text,
	`closed` integer,
	`tokens` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`finished_at` integer,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `analyses_project_idx` ON `analyses` (`project_id`);--> statement-breakpoint
CREATE INDEX `analyses_state_idx` ON `analyses` (`state`);--> statement-breakpoint
CREATE TABLE `analysis_findings` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`analysis_id` integer NOT NULL,
	`topic` text NOT NULL,
	`area` text NOT NULL,
	`level` text NOT NULL,
	`problem` text NOT NULL,
	`fix` text NOT NULL,
	`why` text NOT NULL,
	`file` text,
	`line` integer,
	`detail` text NOT NULL,
	`by` text NOT NULL,
	`mark` text NOT NULL,
	`hidden` integer DEFAULT false NOT NULL,
	`ticket_id` text,
	`issue_number` integer,
	`issue_url` text,
	FOREIGN KEY (`analysis_id`) REFERENCES `analyses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`ticket_id`) REFERENCES `tickets`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `analysis_findings_analysis_idx` ON `analysis_findings` (`analysis_id`);