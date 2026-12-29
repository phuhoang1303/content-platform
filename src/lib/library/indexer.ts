/** library.index_site: robots-aware sitemap/RSS indexing into site_article (URL + title + dates only). */
import { and, count, eq, inArray, notInArray, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { site, siteArticle } from "../db/schema";
import { normalizeUrl } from "../research/url-filter";
import { PoliteFetcher } from "../web/fetcher";
import { crawlerUserAgent } from "../workspace-settings";
import { crawlSitemaps, discoverRoots, parseSitemapXml } from "./sitemap";
import { buildSearchText, keepUrl, parsePatterns, titleFromSlug } from "./slug";

export type IndexResult = {
  siteId: number;
  domain: string;
  articles: number;
  upserted: number;
  gone: number;
  truncated: boolean;
  filesRead: number;
  error: string | null;
};

const sameDomain = (url: string, domain: string) => {
  try {
    const h = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
    return h === domain || h.endsWith(`.${domain}`);
  } catch {
    return false;
  }
};

export async function indexSite(
  deps: { db: Db; fetcher?: PoliteFetcher; now?: () => Date; log?: (m: string) => void },
  siteId: number,
): Promise<IndexResult> {
  const db = deps.db;
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? ((m) => console.log(m));
  const s = db.select().from(site).where(eq(site.id, siteId)).get();
  if (!s) throw Object.assign(new Error(`Không tìm thấy site #${siteId}.`), { retryable: false });
  if (s.status === "blocked") {
    return { siteId, domain: s.domain, articles: s.articlesCount, upserted: 0, gone: 0, truncated: false, filesRead: 0, error: "Site đang bị chặn." };
  }
  const fetcher = deps.fetcher ?? new PoliteFetcher({ log, userAgent: crawlerUserAgent(db, s.workspaceId) });
  const origin = `https://${s.domain}`;
  const include = parsePatterns(s.includePaths);
  const exclude = parsePatterns(s.excludePaths);

  let roots: string[] = [s.sitemapUrl, s.rssUrl].filter((u): u is string => Boolean(u));
  let discovered: { sitemap?: string; rss?: string } = {};
  if (!roots.length) {
    const d = await discoverRoots(fetcher, origin);
    roots = d.roots;
    if (d.kind === "sitemap") discovered = { sitemap: d.roots[0] };
    if (d.kind === "feed") discovered = { rss: d.roots[0] };
  }
  if (!roots.length) {
    const error = "Không tìm thấy sitemap hay RSS (hoặc robots.txt không cho phép).";
    db.update(site).set({ indexError: error, lastIndexedAt: now(), updatedAt: now() }).where(eq(site.id, siteId)).run();
    log(`[library] ${s.domain}: ${error}`);
    return { siteId, domain: s.domain, articles: s.articlesCount, upserted: 0, gone: 0, truncated: false, filesRead: 0, error };
  }

  const crawl = await crawlSitemaps(fetcher, roots, {
    keep: (url) => sameDomain(url, s.domain) && keepUrl(url, include, exclude),
  });

  const t = now();
  const seen: string[] = [];
  let upserted = 0;
  db.transaction((tx) => {
    for (const e of crawl.entries) {
      const url = normalizeUrl(e.url);
      if (!url) continue;
      seen.push(url);
      const title = (e.title || titleFromSlug(url)).slice(0, 300);
      const r = tx
        .insert(siteArticle)
        .values({
          workspaceId: s.workspaceId,
          siteId,
          url,
          title,
          searchText: buildSearchText(title, url),
          publishedAt: e.publishedAt,
          status: "active",
          indexedAt: t,
        })
        .onConflictDoUpdate({
          target: [siteArticle.siteId, siteArticle.url],
          set: {
            title,
            searchText: buildSearchText(title, url),
            publishedAt: e.publishedAt ?? sql`${siteArticle.publishedAt}`,
            status: "active",
            indexedAt: t,
          },
        })
        .returning({ id: siteArticle.id, indexedAt: siteArticle.indexedAt })
        .get();
      if (r) upserted++;
    }
  });

  // Only a complete crawl may declare missing URLs gone; a capped one did not see everything.
  let gone = 0;
  if (!crawl.truncated && crawl.errors.length === 0 && seen.length) {
    gone = db
      .update(siteArticle)
      .set({ status: "gone" })
      .where(and(eq(siteArticle.siteId, siteId), eq(siteArticle.status, "active"), notInArray(siteArticle.url, seen)))
      .run().changes;
  }

  // Articles that no longer pass the site's current rules (patterns or heuristics changed) are gone,
  // even when the crawl was capped.
  const stale = db
    .select({ id: siteArticle.id, url: siteArticle.url })
    .from(siteArticle)
    .where(and(eq(siteArticle.siteId, siteId), eq(siteArticle.status, "active")))
    .all()
    .filter((a) => !keepUrl(a.url, include, exclude))
    .map((a) => a.id);
  for (let i = 0; i < stale.length; i += 500) {
    gone += db.update(siteArticle).set({ status: "gone" }).where(inArray(siteArticle.id, stale.slice(i, i + 500))).run().changes;
  }

  const articles = db
    .select({ n: count() })
    .from(siteArticle)
    .where(and(eq(siteArticle.siteId, siteId), inArray(siteArticle.status, ["active"])))
    .get()!.n;
  const error = crawl.entries.length === 0 ? (crawl.errors[0] ?? "Sitemap không có URL nào giống bài viết.") : null;
  db.update(site)
    .set({
      articlesCount: articles,
      lastIndexedAt: t,
      indexError: error,
      sitemapUrl: s.sitemapUrl ?? discovered.sitemap ?? null,
      rssUrl: s.rssUrl ?? discovered.rss ?? null,
      updatedAt: t,
    })
    .where(eq(site.id, siteId))
    .run();
  log(
    `[library] ${s.domain}: ${articles} bài (${crawl.filesRead} file sitemap${crawl.truncated ? ", dừng ở giới hạn" : ""}${gone ? `, ${gone} bài không còn` : ""})`,
  );
  return { siteId, domain: s.domain, articles, upserted, gone, truncated: crawl.truncated, filesRead: crawl.filesRead, error };
}

export { parseSitemapXml };
