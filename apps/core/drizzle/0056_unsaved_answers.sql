CREATE TABLE `unsaved_answers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`agent` text NOT NULL,
	`at` integer NOT NULL,
	`input` integer NOT NULL,
	`output` integer NOT NULL,
	`cache_read` integer NOT NULL,
	`cache_creation` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `unsaved_answers_at_idx` ON `unsaved_answers` (`at`);