ALTER TABLE `content_image_slot` ADD `room_ok` integer DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE `content_image_slot` SET `room_ok` = 1 WHERE `role` = 'cover';
