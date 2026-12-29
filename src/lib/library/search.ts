/** Local search over the source library (SQLite FTS5 + bm25). */
import type { Db } from "../db/client";
import { keywordTokens, normalizeVi, requiredMatches } from "../research/text";
import { PLACE_WEIGHT, placeFit, placePhrases, placesIn, type PlaceFit } from "./places";
import { getContentProfile } from "../workspace-settings";

export type LibraryHit = {
  articleId: number;
  url: string;
  title: string;
  siteId: number;
  domain: string;
  siteStatus: "trusted" | "pending";
  publishedAt: Date | null;
  /** Higher is better. */
  score: number;
  /** Query tokens found in the article's search text. */
  matched: number;
  /** How the article's places fit the query's ("conflict" = about another district or city). */
  place: PlaceFit;
  /** Adjacent query word pairs ("ca phe", "biet thu") found as phrases in the article. */
  pairs: number;
  /**
   * Counts as a relevant candidate: enough tokens matched, at least one word pair when the query
   * has two or more words (diacritics are stripped, so single words collide: "cà" = "cá"),
   * and not about another district or city.
   */
  relevant: boolean;
};

export const TRUSTED_BOOST = 1.5;
export const MAX_PER_SITE = 3;

/** Extra weight for recent articles: up to +30%, halving roughly every year. */
export function recencyBoost(publishedAt: Date | null, now: Date): number {
  if (!publishedAt) return 1;
  const ageDays = Math.max(0, (now.getTime() - publishedAt.getTime()) / 86_400_000);
  return 1 + 0.3 * Math.exp(-ageDays / 365);
}

type Row = {
  id: number;
  url: string;
  title: string;
  search_text: string;
  published_at: number | null;
  site_id: number;
  domain: string;
  site_status: "trusted" | "pending";
  rank: number;
};

/**
 * Searches active articles of non-blocked sites. Query is normalised like the index (no diacritics,
 * area phrases such as "quận 3" removed). Ranked by bm25, boosted for trusted sites, recency and
 * articles naming the query's district; articles about another district or city are not relevant.
 * At most 3 results per site.
 */
export function searchLibrary(
  db: Db,
  workspaceId: number,
  query: string,
  opts: { limit?: number; now?: Date; excludeUrls?: Iterable<string> } = {},
): LibraryHit[] {
  const tokens = keywordTokens(query);
  if (!tokens.length) return [];
  const now = opts.now ?? new Date();
  const exclude = new Set(opts.excludeUrls ?? []);
  // place awareness is a local rule: off, every article is "neutral" about places
  const queryPlaces = getContentProfile(db, workspaceId).local ? placesIn(normalizeVi(query)) : { districts: new Set<string>(), cities: new Set<string>() };
  const match = [...tokens, ...placePhrases(queryPlaces)].map((t) => `"${t.replace(/"/g, "")}"`).join(" OR ");
  const rows = db.$client
    .prepare(
      `SELECT a.id, a.url, a.title, a.search_text, a.published_at, s.id AS site_id, s.domain, s.status AS site_status,
              bm25(site_article_fts) AS rank
         FROM site_article_fts
         JOIN site_article a ON a.id = site_article_fts.rowid
         JOIN site s ON s.id = a.site_id
        WHERE site_article_fts MATCH ?
          AND a.workspace_id = ?
          AND a.status = 'active'
          AND s.status IN ('trusted', 'pending')
        ORDER BY rank
        LIMIT 300`,
    )
    .all(match, workspaceId) as Row[];

  const need = requiredMatches(tokens.length);
  const pairs = tokens.slice(1).map((t, i) => ` ${tokens[i]} ${t} `);
  const scored = rows
    .filter((r) => !exclude.has(r.url))
    .map((r) => {
      const words = new Set(r.search_text.split(" "));
      const matched = tokens.filter((t) => words.has(t)).length;
      const padded = ` ${r.search_text} `;
      const pairHits = pairs.filter((p) => padded.includes(p)).length;
      const publishedAt = r.published_at ? new Date(r.published_at) : null;
      // bm25() is negative (lower = better); flip it and add a per-matched-token bonus.
      const base = -r.rank + matched + pairHits;
      const place = placeFit(queryPlaces, placesIn(r.search_text));
      const score =
        base * (r.site_status === "trusted" ? TRUSTED_BOOST : 1) * recencyBoost(publishedAt, now) * PLACE_WEIGHT[place];
      return {
        articleId: r.id,
        url: r.url,
        title: r.title,
        siteId: r.site_id,
        domain: r.domain,
        siteStatus: r.site_status,
        publishedAt,
        score: Number(score.toFixed(4)),
        matched,
        place,
        pairs: pairHits,
        relevant: matched >= need && (pairs.length === 0 || pairHits > 0) && place !== "conflict",
      } satisfies LibraryHit;
    })
    .sort((a, b) => Number(b.relevant) - Number(a.relevant) || b.score - a.score);

  const perSite = new Map<number, number>();
  const out: LibraryHit[] = [];
  for (const h of scored) {
    const n = perSite.get(h.siteId) ?? 0;
    if (n >= MAX_PER_SITE) continue;
    perSite.set(h.siteId, n + 1);
    out.push(h);
    if (out.length >= (opts.limit ?? 20)) break;
  }
  return out;
}
