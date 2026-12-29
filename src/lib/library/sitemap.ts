/** Sitemap / sitemap index / RSS / Atom discovery and parsing. Stores no page bodies. */
import { gunzipSync } from "node:zlib";
import { XMLParser } from "fast-xml-parser";
import type { PoliteFetcher } from "../web/fetcher";

export type LibraryEntry = { url: string; title: string | null; publishedAt: Date | null };

export type ParsedXml =
  | { type: "index"; sitemaps: { loc: string; lastmod: Date | null }[] }
  | { type: "urlset"; entries: LibraryEntry[] }
  | { type: "feed"; entries: LibraryEntry[] }
  | { type: "unknown" };

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true,
  textNodeName: "#text",
  isArray: (name) => ["url", "sitemap", "item", "entry", "link"].includes(name),
});

const arr = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

function text(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "string" || typeof v === "number") return String(v).trim();
  if (typeof v === "object" && "#text" in (v as Record<string, unknown>)) return String((v as Record<string, unknown>)["#text"]).trim();
  return "";
}

function date(v: unknown): Date | null {
  const s = text(v);
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Gunzips when the body starts with the gzip magic bytes (works for .xml.gz and gzip-served files). */
export function decodeBody(body: Buffer): string {
  if (body.length > 2 && body[0] === 0x1f && body[1] === 0x8b) return gunzipSync(body).toString("utf8");
  return body.toString("utf8");
}

export function parseSitemapXml(xml: string): ParsedXml {
  let doc: Record<string, unknown>;
  try {
    doc = parser.parse(xml) as Record<string, unknown>;
  } catch {
    return { type: "unknown" };
  }
  const idx = doc.sitemapindex as { sitemap?: unknown } | undefined;
  if (idx) {
    return {
      type: "index",
      sitemaps: arr(idx.sitemap as Record<string, unknown>[])
        .map((s) => ({ loc: text(s.loc), lastmod: date(s.lastmod) }))
        .filter((s) => s.loc),
    };
  }
  if ("urlset" in doc) {
    const urlset = (doc.urlset || {}) as { url?: unknown };
    return {
      type: "urlset",
      entries: arr(urlset.url as Record<string, unknown>[])
        .map((u) => {
          const news = u.news as Record<string, unknown> | undefined;
          return {
            url: text(u.loc),
            title: text(news?.title) || null,
            publishedAt: date(news?.publication_date) ?? date(u.lastmod),
          };
        })
        .filter((e) => e.url),
    };
  }
  const rss = doc.rss as { channel?: { item?: unknown } } | undefined;
  if (rss?.channel) {
    return {
      type: "feed",
      entries: arr(rss.channel.item as Record<string, unknown>[])
        .map((i) => ({ url: text(arr(i.link as unknown[])[0]), title: text(i.title) || null, publishedAt: date(i.pubDate) }))
        .filter((e) => e.url),
    };
  }
  const feed = doc.feed as { entry?: unknown } | undefined;
  if (feed) {
    return {
      type: "feed",
      entries: arr(feed.entry as Record<string, unknown>[])
        .map((e) => {
          const links = arr(e.link as Record<string, unknown>[]);
          const alt = links.find((l) => !l["@_rel"] || l["@_rel"] === "alternate") ?? links[0];
          return { url: String(alt?.["@_href"] ?? ""), title: text(e.title) || null, publishedAt: date(e.published) ?? date(e.updated) };
        })
        .filter((e) => e.url),
    };
  }
  return { type: "unknown" };
}

/** Feed URL from <link rel="alternate" type="application/rss+xml|atom+xml" href="..."> in a homepage. */
export function feedLinkFromHtml(html: string, baseUrl: string): string | null {
  const re = /<link\b[^>]*>/gi;
  for (const tag of html.match(re) ?? []) {
    if (!/rel=["']?alternate/i.test(tag) || !/type=["']?application\/(rss|atom)\+xml/i.test(tag)) continue;
    const href = /href=["']([^"']+)["']/i.exec(tag)?.[1];
    if (href) {
      try {
        return new URL(href, baseUrl).toString();
      } catch {
        /* ignore */
      }
    }
  }
  return null;
}

const PREFERRED = /(post|news|blog|article|tin|bai-viet|wonderpedia|review|cam-nang|kinh-nghiem)/i;
const SKIPPED = /(product|san-pham|tag|category|categor|author|page-sitemap|image|video|attachment|shop|store|location|branch)/i;

/** Child sitemaps worth reading first: article-like names, newest lastmod; skip product/tag/author maps. */
export function orderChildSitemaps(list: { loc: string; lastmod: Date | null }[]) {
  return list
    .filter((s) => !SKIPPED.test(s.loc) || PREFERRED.test(s.loc))
    .sort((a, b) => {
      const pa = PREFERRED.test(a.loc) ? 1 : 0;
      const pb = PREFERRED.test(b.loc) ? 1 : 0;
      if (pa !== pb) return pb - pa;
      return (b.lastmod?.getTime() ?? 0) - (a.lastmod?.getTime() ?? 0);
    });
}

export type CrawlResult = {
  entries: LibraryEntry[];
  /** True when a cap stopped the crawl, so missing URLs must not be marked gone. */
  truncated: boolean;
  filesRead: number;
  errors: string[];
};

/**
 * Reads sitemap/feed roots recursively. Caps: depth `maxDepth` (3), `maxUrls` kept URLs (5,000),
 * `maxFiles` sitemap files per run. `keep` filters URLs (site include/exclude rules).
 */
export async function crawlSitemaps(
  fetcher: PoliteFetcher,
  roots: string[],
  opts: { keep: (url: string) => boolean; maxDepth?: number; maxUrls?: number; maxFiles?: number },
): Promise<CrawlResult> {
  const maxDepth = opts.maxDepth ?? 3;
  const maxUrls = opts.maxUrls ?? 5000;
  const maxFiles = opts.maxFiles ?? 40;
  const seenFiles = new Set<string>();
  const seenUrls = new Set<string>();
  const entries: LibraryEntry[] = [];
  const errors: string[] = [];
  let truncated = false;
  let filesRead = 0;

  async function visit(url: string, depth: number): Promise<void> {
    if (entries.length >= maxUrls) return void (truncated = true);
    if (depth > maxDepth) return void (truncated = true);
    if (seenFiles.has(url)) return;
    if (filesRead >= maxFiles) return void (truncated = true);
    seenFiles.add(url);
    filesRead++;
    let xml: string;
    try {
      xml = decodeBody((await fetcher.get(url)).body);
    } catch (err) {
      errors.push(`${url}: ${(err as Error).message}`);
      return;
    }
    const parsed = parseSitemapXml(xml);
    if (parsed.type === "index") {
      for (const child of orderChildSitemaps(parsed.sitemaps)) {
        await visit(child.loc, depth + 1);
        if (entries.length >= maxUrls || filesRead >= maxFiles) {
          truncated = true;
          return;
        }
      }
    } else if (parsed.type === "urlset" || parsed.type === "feed") {
      for (const e of parsed.entries) {
        if (seenUrls.has(e.url) || !opts.keep(e.url)) continue;
        if (entries.length >= maxUrls) {
          truncated = true;
          break;
        }
        seenUrls.add(e.url);
        entries.push(e);
      }
    } else {
      errors.push(`${url}: không phải sitemap hay RSS`);
    }
  }

  for (const r of roots) await visit(r, 1);
  return { entries, truncated, filesRead, errors };
}

/**
 * Sitemap roots for a site: Sitemap lines in robots.txt, else /sitemap.xml, /sitemap_index.xml.
 * Falls back to an RSS/Atom feed (homepage <link rel=alternate>, then /feed).
 */
export async function discoverRoots(fetcher: PoliteFetcher, origin: string): Promise<{ roots: string[]; kind: "sitemap" | "feed" | "none" }> {
  const fromRobots = (await fetcher.sitemapsFromRobots(`${origin}/`)).filter((u) => {
    try {
      return new URL(u).hostname.replace(/^www\./, "") === new URL(origin).hostname.replace(/^www\./, "");
    } catch {
      return false;
    }
  });
  if (fromRobots.length) return { roots: fromRobots, kind: "sitemap" };

  for (const path of ["/sitemap.xml", "/sitemap_index.xml"]) {
    try {
      const res = await fetcher.get(`${origin}${path}`);
      const t = parseSitemapXml(decodeBody(res.body)).type;
      if (t === "index" || t === "urlset") return { roots: [res.url], kind: "sitemap" };
    } catch {
      /* try next */
    }
  }

  try {
    const home = await fetcher.get(`${origin}/`);
    const feed = feedLinkFromHtml(home.body.toString("utf8"), home.url);
    if (feed) return { roots: [feed], kind: "feed" };
  } catch {
    /* ignore */
  }
  try {
    const res = await fetcher.get(`${origin}/feed`);
    if (parseSitemapXml(decodeBody(res.body)).type === "feed") return { roots: [res.url], kind: "feed" };
  } catch {
    /* ignore */
  }
  return { roots: [], kind: "none" };
}
