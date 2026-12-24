CREATE TABLE `assistant_requests` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`chat_id` text,
	`project_id` text,
	`ticket_ids` text NOT NULL,
	`merge` integer DEFAULT false NOT NULL,
	`push_to` text,
	`state` text DEFAULT 'open' NOT NULL,
	`told` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`chat_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `assistant_requests_state_idx` ON `assistant_requests` (`state`);--> statement-breakpoint
ALTER TABLE `assistant_messages` ADD `request_id` integer REFERENCES assistant_requests(id) ON UPDATE no action ON DELETE set null;--> statement-breakpoint
ALTER TABLE `assistant_messages` ADD `report` text;