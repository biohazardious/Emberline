CREATE TABLE `group_instructions` (
	`id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`name` text NOT NULL,
	`content` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`group_id`) REFERENCES `project_groups`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `group_instructions_name_idx` ON `group_instructions` (`group_id`,`name`);--> statement-breakpoint
CREATE TABLE `group_skills` (
	`id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`listing` text NOT NULL,
	`files` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`group_id`) REFERENCES `project_groups`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `group_skills_name_idx` ON `group_skills` (`group_id`,`name`);--> statement-breakpoint
INSERT INTO `group_instructions` (`id`, `group_id`, `name`, `content`, `enabled`, `created_at`)
SELECT lower(hex(randomblob(16))), `id`, 'notes.md', `notes`, true, `created_at` FROM `project_groups` WHERE trim(`notes`) <> '';--> statement-breakpoint
ALTER TABLE `project_groups` DROP COLUMN `notes`;