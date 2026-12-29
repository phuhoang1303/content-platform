CREATE TABLE `assistant_action` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`workspace_id` integer NOT NULL,
	`message_id` integer NOT NULL,
	`type` text NOT NULL,
	`params` text NOT NULL,
	`card` text NOT NULL,
	`status` text DEFAULT 'proposed' NOT NULL,
	`result` text,
	`error` text,
	`confirmed_at` integer,
	`finished_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`message_id`) REFERENCES `assistant_message`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `assistant_action_ws` ON `assistant_action` (`workspace_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `assistant_action_message` ON `assistant_action` (`message_id`);--> statement-breakpoint
CREATE TABLE `assistant_message` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`workspace_id` integer NOT NULL,
	`role` text NOT NULL,
	`text` text NOT NULL,
	`screen` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `assistant_message_ws` ON `assistant_message` (`workspace_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `content_item` ADD `scheduled_at` integer;