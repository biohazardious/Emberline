CREATE TABLE `group_plans` (
	`ticket_id` text PRIMARY KEY NOT NULL,
	`group_id` text,
	`tasks` text,
	`decision` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`ticket_id`) REFERENCES `tickets`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`group_id`) REFERENCES `project_groups`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `group_plans_group_idx` ON `group_plans` (`group_id`);