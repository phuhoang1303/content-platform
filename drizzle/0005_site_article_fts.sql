-- Phase 1b: full-text index over site_article.search_text (external content, kept in sync by triggers).
CREATE VIRTUAL TABLE `site_article_fts` USING fts5(search_text, content='site_article', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
--> statement-breakpoint
INSERT INTO `site_article_fts`(rowid, search_text) SELECT id, search_text FROM `site_article`;
--> statement-breakpoint
CREATE TRIGGER `site_article_fts_ai` AFTER INSERT ON `site_article` BEGIN
  INSERT INTO `site_article_fts`(rowid, search_text) VALUES (new.id, new.search_text);
END;
--> statement-breakpoint
CREATE TRIGGER `site_article_fts_ad` AFTER DELETE ON `site_article` BEGIN
  INSERT INTO `site_article_fts`(`site_article_fts`, rowid, search_text) VALUES ('delete', old.id, old.search_text);
END;
--> statement-breakpoint
CREATE TRIGGER `site_article_fts_au` AFTER UPDATE OF search_text ON `site_article` BEGIN
  INSERT INTO `site_article_fts`(`site_article_fts`, rowid, search_text) VALUES ('delete', old.id, old.search_text);
  INSERT INTO `site_article_fts`(rowid, search_text) VALUES (new.id, new.search_text);
END;
--> statement-breakpoint
-- Backfill fact_card.expires_at from the source's fetch date (30 days if needs_check, else 90).
UPDATE `fact_card` SET `expires_at` = (
  SELECT s.fetched_at + (CASE WHEN `fact_card`.needs_check THEN 30 ELSE 90 END) * 86400000
  FROM `source` s WHERE s.id = `fact_card`.source_id
) WHERE `expires_at` IS NULL;
--> statement-breakpoint
-- Phase 1 sources were found by Tavily or pasted by the owner.
UPDATE `source` SET `discovery` = CASE WHEN `origin` = 'pasted' THEN 'pasted' ELSE 'tavily' END WHERE `discovery` IS NULL;
