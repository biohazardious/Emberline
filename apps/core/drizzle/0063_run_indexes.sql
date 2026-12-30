CREATE INDEX `runs_open_idx` ON `runs` (`created_at`) WHERE "runs"."ended_at" is null;--> statement-breakpoint
CREATE INDEX `runs_session_idx` ON `runs` (`ptyd_session_id`) WHERE "runs"."ptyd_session_id" is not null;--> statement-breakpoint
CREATE INDEX `runs_next_message_idx` ON `runs` (`id`) WHERE "runs"."next_message" is not null;--> statement-breakpoint
CREATE INDEX `runs_reminder_idx` ON `runs` (`id`) WHERE "runs"."reminder" is not null;