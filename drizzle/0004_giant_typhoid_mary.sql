CREATE TABLE `site` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`workspace_id` integer NOT NULL,
	`domain` text NOT NULL,
	`name` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`origin` text DEFAULT 'auto' NOT NULL,
	`sitemap_url` text,
	`rss_url` text,
	`include_paths` text DEFAULT '' NOT NULL,
	`exclude_paths` text DEFAULT '' NOT NULL,
	`last_indexed_at` integer,
	`articles_count` integer DEFAULT 0 NOT NULL,
	`index_error` text,
	`notes` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `site_ws_domain` ON `site` (`workspace_id`,`domain`);--> statement-breakpoint
CREATE TABLE `site_article` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`workspace_id` integer NOT NULL,
	`site_id` integer NOT NULL,
	`url` text NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`search_text` text DEFAULT '' NOT NULL,
	`published_at` integer,
	`status` text DEFAULT 'active' NOT NULL,
	`indexed_at` integer,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`site_id`) REFERENCES `site`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `site_article_site_url` ON `site_article` (`site_id`,`url`);--> statement-breakpoint
CREATE INDEX `site_article_ws` ON `site_article` (`workspace_id`,`status`);--> statement-breakpoint
ALTER TABLE `fact_card` ADD `expires_at` integer;--> statement-breakpoint
ALTER TABLE `source` ADD `site_id` integer REFERENCES site(id);--> statement-breakpoint
ALTER TABLE `source` ADD `discovery` text;