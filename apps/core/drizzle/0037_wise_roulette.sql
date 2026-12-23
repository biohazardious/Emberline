CREATE TABLE `run_usage` (
	`run_id` text PRIMARY KEY NOT NULL,
	`ticket_id` text NOT NULL,
	`agent` text NOT NULL,
	`billing` text NOT NULL,
	`measured` integer NOT NULL,
	`input_tokens` integer NOT NULL,
	`output_tokens` integer NOT NULL,
	`cache_read_tokens` integer NOT NULL,
	`cache_write_tokens` integer NOT NULL,
	`cost_usd` real,
	`measured_at` integer NOT NULL,
	FOREIGN KEY (`ticket_id`) REFERENCES `tickets`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `run_usage_ticket_idx` ON `run_usage` (`ticket_id`);