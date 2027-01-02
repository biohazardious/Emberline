ALTER TABLE `analyses` ADD `commit` text;--> statement-breakpoint
ALTER TABLE `analyses` ADD `scope` text DEFAULT 'full' NOT NULL;--> statement-breakpoint
ALTER TABLE `analysis_findings` ADD `left_reason` text;--> statement-breakpoint
ALTER TABLE `analysis_findings` ADD `fresh` integer;--> statement-breakpoint
CREATE INDEX `analysis_findings_ticket_idx` ON `analysis_findings` (`ticket_id`);--> statement-breakpoint
UPDATE `analysis_findings` SET `fresh` = NOT EXISTS (
  SELECT 1 FROM `analysis_findings` AS `o` JOIN `analyses` AS `a` ON `a`.`id` = `o`.`analysis_id`
  WHERE `o`.`mark` = `analysis_findings`.`mark` AND `a`.`id` < `analysis_findings`.`analysis_id`
    AND `a`.`project_id` = (SELECT `project_id` FROM `analyses` WHERE `id` = `analysis_findings`.`analysis_id`)
)
WHERE EXISTS (
  SELECT 1 FROM `analyses` AS `a`
  WHERE `a`.`id` < `analysis_findings`.`analysis_id`
    AND `a`.`project_id` = (SELECT `project_id` FROM `analyses` WHERE `id` = `analysis_findings`.`analysis_id`)
    AND `a`.`steps` LIKE '%"topic":"' || `analysis_findings`.`topic` || '","state":"done"%'
);
