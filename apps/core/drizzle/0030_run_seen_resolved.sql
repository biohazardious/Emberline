ALTER TABLE `runs` ADD `seen_at` integer;--> statement-breakpoint
ALTER TABLE `runs` ADD `resolved_at` integer;--> statement-breakpoint
ALTER TABLE `runs` ADD `resolution` text;--> statement-breakpoint
-- Runs that ended before the update were looked at in the old pages: only new results are announced.
UPDATE `runs` SET `seen_at` = `state_changed_at` WHERE `state` IN ('done', 'failed');--> statement-breakpoint
-- A finished run without a ticket had nowhere to be closed; without this, every old one would ask for a review.
UPDATE `runs` SET `resolved_at` = `state_changed_at`, `resolution` = 'dismissed' WHERE `state` = 'done' AND `ticket_id` IS NULL;
