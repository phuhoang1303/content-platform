ALTER TABLE `content_item` ADD `linked_item_id` integer;--> statement-breakpoint
ALTER TABLE `content_item` ADD `post_kind` text;--> statement-breakpoint
ALTER TABLE `content_item` ADD `last_error` text;--> statement-breakpoint
ALTER TABLE `content_item` ADD `publish_attempt_at` integer;--> statement-breakpoint
UPDATE `content_item` SET `social_format` = 'tu_bai_seo' WHERE `social_format` = 'carousel';--> statement-breakpoint
UPDATE `content_item` SET `post_kind` = CASE WHEN `social_format` = 'tu_bai_seo' THEN 'link' ELSE 'photo' END WHERE `type` = 'social';--> statement-breakpoint
UPDATE `week_plan` SET `config` = replace(`config`, '"carousel"', '"tu_bai_seo"') WHERE `config` LIKE '%"carousel"%';
