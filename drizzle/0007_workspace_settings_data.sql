-- research.mode becomes a per-workspace setting: copy the global value to every workspace, then drop it.
INSERT OR IGNORE INTO `workspace_setting` (`workspace_id`, `key`, `value`)
SELECT `w`.`id`, 'research.mode', `s`.`value` FROM `workspace` `w` JOIN `setting` `s` ON `s`.`key` = 'research.mode';
--> statement-breakpoint
DELETE FROM `setting` WHERE `key` = 'research.mode';
