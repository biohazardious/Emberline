CREATE TABLE `deploy_servers` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`host` text NOT NULL,
	`port` integer NOT NULL,
	`user` text NOT NULL,
	`public_key` text NOT NULL,
	`private_key` text NOT NULL,
	`host_key_type` text,
	`host_key` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `deployments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` text NOT NULL,
	`job` text NOT NULL,
	`server_id` text,
	`server_name` text NOT NULL,
	`folder` text NOT NULL,
	`commit` text NOT NULL,
	`subject` text NOT NULL,
	`state` text NOT NULL,
	`phase` text,
	`left` text,
	`error` text,
	`log` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`finished_at` integer,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`server_id`) REFERENCES `deploy_servers`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `deployments_project_idx` ON `deployments` (`project_id`);--> statement-breakpoint
ALTER TABLE `assistant_messages` ADD `deployment_id` integer REFERENCES `deployments`(`id`) ON UPDATE no action ON DELETE set null;--> statement-breakpoint
ALTER TABLE `assistant_requests` ADD `deploy` integer DEFAULT false NOT NULL;