CREATE TABLE `run_transcript_usage` (
	`run_id` text PRIMARY KEY NOT NULL,
	`file` text NOT NULL,
	`ino` integer NOT NULL,
	`read_to` integer NOT NULL,
	`so_far` text NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE cascade
);
