CREATE TABLE `model_endpoints` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`base_url` text NOT NULL,
	`api_key` text,
	`apis` text NOT NULL,
	`models` text NOT NULL,
	`max_parallel` integer DEFAULT 1 NOT NULL,
	`last_check` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
