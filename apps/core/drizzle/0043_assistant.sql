CREATE TABLE `assistant_messages` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` text,
	`role` text NOT NULL,
	`state` text NOT NULL,
	`text` text NOT NULL,
	`by` text,
	`proposal` text,
	`refused` text,
	`decision` text,
	`ticket_ids` text,
	`start_error` text,
	`local_only` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `assistant_messages_project_idx` ON `assistant_messages` (`project_id`);