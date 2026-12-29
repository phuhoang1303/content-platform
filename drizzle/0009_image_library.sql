CREATE TABLE `content_image_slot` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`workspace_id` integer NOT NULL,
	`content_item_id` integer NOT NULL,
	`slot_key` text NOT NULL,
	`role` text NOT NULL,
	`purpose` text DEFAULT '' NOT NULL,
	`subject` text DEFAULT '' NOT NULL,
	`kind_hint` text DEFAULT '' NOT NULL,
	`source_pref` text NOT NULL,
	`status` text DEFAULT 'no_candidates' NOT NULL,
	`selected_image_id` integer,
	`suggested` integer DEFAULT false NOT NULL,
	`alt` text DEFAULT '' NOT NULL,
	`candidates` text DEFAULT '[]' NOT NULL,
	`approved_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`content_item_id`) REFERENCES `content_item`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`selected_image_id`) REFERENCES `image`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `image_slot_item_key` ON `content_image_slot` (`content_item_id`,`slot_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `image_slot_item_image` ON `content_image_slot` (`content_item_id`,`selected_image_id`);--> statement-breakpoint
CREATE INDEX `image_slot_ws_status` ON `content_image_slot` (`workspace_id`,`status`);--> statement-breakpoint
CREATE TABLE `image` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`workspace_id` integer NOT NULL,
	`rel_path` text NOT NULL,
	`source` text NOT NULL,
	`group_name` text DEFAULT '' NOT NULL,
	`file_size` integer NOT NULL,
	`file_mtime` integer NOT NULL,
	`sha1` text,
	`width` integer,
	`height` integer,
	`status` text DEFAULT 'new' NOT NULL,
	`kind` text DEFAULT '' NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`alt_suggested` text DEFAULT '' NOT NULL,
	`label_origin` text,
	`credit_author` text,
	`credit_source` text,
	`credit_url` text,
	`error` text,
	`has_thumb` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `image_ws_path` ON `image` (`workspace_id`,`rel_path`);--> statement-breakpoint
CREATE INDEX `image_ws_source` ON `image` (`workspace_id`,`source`,`status`);--> statement-breakpoint
CREATE INDEX `image_ws_sha1` ON `image` (`workspace_id`,`sha1`);--> statement-breakpoint
CREATE TABLE `image_upload` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`workspace_id` integer NOT NULL,
	`image_id` integer NOT NULL,
	`target` text NOT NULL,
	`variant` text NOT NULL,
	`asset_id` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`image_id`) REFERENCES `image`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `image_upload_key` ON `image_upload` (`workspace_id`,`image_id`,`target`,`variant`);