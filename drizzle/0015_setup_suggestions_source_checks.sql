CREATE TABLE `setup_suggestion` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`workspace_id` integer NOT NULL,
	`run_id` text NOT NULL,
	`kind` text NOT NULL,
	`payload` text NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`decided_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `setup_suggestion_ws` ON `setup_suggestion` (`workspace_id`,`status`);--> statement-breakpoint
CREATE TABLE `source_check` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`workspace_id` integer NOT NULL,
	`batch_id` text NOT NULL,
	`origin` text NOT NULL,
	`input` text NOT NULL,
	`domain` text,
	`status` text DEFAULT 'queued' NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`sitemap_url` text,
	`rss_url` text,
	`lang` text,
	`query` text DEFAULT '' NOT NULL,
	`checked_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `source_check_ws_batch` ON `source_check` (`workspace_id`,`batch_id`);