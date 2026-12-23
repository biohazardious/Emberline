CREATE TABLE `project_group_members` (
	`project_id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`role` text DEFAULT '' NOT NULL,
	`contract_file` text DEFAULT '' NOT NULL,
	`added_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`group_id`) REFERENCES `project_groups`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `project_group_members_group_idx` ON `project_group_members` (`group_id`);--> statement-breakpoint
CREATE TABLE `project_group_uses` (
	`project_id` text NOT NULL,
	`uses_id` text NOT NULL,
	PRIMARY KEY(`project_id`, `uses_id`),
	FOREIGN KEY (`project_id`) REFERENCES `project_group_members`(`project_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`uses_id`) REFERENCES `project_group_members`(`project_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `project_group_uses_uses_idx` ON `project_group_uses` (`uses_id`);--> statement-breakpoint
CREATE TABLE `project_groups` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL
);
