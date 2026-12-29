CREATE TABLE `content_fact_ref` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`workspace_id` integer NOT NULL,
	`content_item_id` integer NOT NULL,
	`fact_card_id` integer NOT NULL,
	`acknowledged_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`content_item_id`) REFERENCES `content_item`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`fact_card_id`) REFERENCES `fact_card`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `content_fact_ref_item_card` ON `content_fact_ref` (`content_item_id`,`fact_card_id`);--> statement-breakpoint
CREATE TABLE `content_version` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`workspace_id` integer NOT NULL,
	`content_item_id` integer NOT NULL,
	`author` text NOT NULL,
	`reason` text NOT NULL,
	`snapshot` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`content_item_id`) REFERENCES `content_item`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `content_version_item` ON `content_version` (`content_item_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `publish_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`workspace_id` integer NOT NULL,
	`content_item_id` integer NOT NULL,
	`channel` text NOT NULL,
	`adapter` text NOT NULL,
	`action` text NOT NULL,
	`ok` integer NOT NULL,
	`error` text,
	`external_id` text,
	`external_url` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`content_item_id`) REFERENCES `content_item`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `publish_log_item` ON `publish_log` (`content_item_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `source_fingerprint` (
	`source_id` integer PRIMARY KEY NOT NULL,
	`workspace_id` integer NOT NULL,
	`hashes` blob NOT NULL,
	`shingle_count` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `source`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `content_item` ADD `seo_brief` text;--> statement-breakpoint
ALTER TABLE `content_item` ADD `title` text;--> statement-breakpoint
ALTER TABLE `content_item` ADD `meta_description` text;--> statement-breakpoint
ALTER TABLE `content_item` ADD `slug` text;--> statement-breakpoint
ALTER TABLE `content_item` ADD `body_md` text;--> statement-breakpoint
ALTER TABLE `content_item` ADD `faq` text;--> statement-breakpoint
ALTER TABLE `content_item` ADD `seo_check` text;--> statement-breakpoint
ALTER TABLE `content_item` ADD `external_id` text;--> statement-breakpoint
ALTER TABLE `content_item` ADD `external_url` text;--> statement-breakpoint
ALTER TABLE `content_item` ADD `published_at` integer;--> statement-breakpoint
CREATE INDEX `content_item_ws_slug` ON `content_item` (`workspace_id`,`slug`);