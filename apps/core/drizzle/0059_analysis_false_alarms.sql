ALTER TABLE `analysis_findings` ADD `places` integer;--> statement-breakpoint
ALTER TABLE `analysis_findings` ADD `false_alarm` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `analysis_findings` ADD `judge` text;--> statement-breakpoint
ALTER TABLE `analysis_findings` ADD `alarm_reason` text;