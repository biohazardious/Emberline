-- Projects from before this version could all use the Docker engine: they keep that, and a person can
-- turn it off for each. A new project may use it once a person allows it.
INSERT INTO `project_settings` (`project_id`, `settings`) SELECT `id`, '{}' FROM `projects` WHERE `id` NOT IN (SELECT `project_id` FROM `project_settings`);--> statement-breakpoint
UPDATE `project_settings` SET `settings` = json_set(`settings`, '$.docker', json('true')) WHERE json_valid(`settings`) AND json_type(`settings`) = 'object';
