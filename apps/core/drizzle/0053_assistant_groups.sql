ALTER TABLE `assistant_messages` ADD `group_id` text REFERENCES project_groups(id) ON DELETE cascade;--> statement-breakpoint
ALTER TABLE `assistant_messages` ADD `request_ids` text;--> statement-breakpoint
CREATE INDEX `assistant_messages_group_idx` ON `assistant_messages` (`group_id`);--> statement-breakpoint
ALTER TABLE `assistant_requests` ADD `chat_group_id` text REFERENCES project_groups(id) ON DELETE set null;