CREATE TABLE `costs` (
	`source` text NOT NULL,
	`month` text NOT NULL,
	`agent` text NOT NULL,
	`billing` text NOT NULL,
	`usd` real NOT NULL,
	`unpriced` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`source`, `month`, `agent`, `billing`)
);
--> statement-breakpoint
CREATE INDEX `costs_month_idx` ON `costs` (`month`);