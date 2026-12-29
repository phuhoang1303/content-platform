/**
 * The link a social post carries (Phase 3): the URL of its linked SEO article on the workspace's own
 * website, with the workspace's UTM template. Nothing here is hard-coded per workspace (rule 9).
 */
import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { contentItem, type ContentItem } from "../db/schema";
import { keywordTokens, tokensVi } from "../research/text";
import { getSocialRules, ownDomainsOf, postUrl } from "../workspace-settings";

/** Adds `utm` (a=b&c=d with {slug}) to a URL of the workspace's own site; other URLs are returned as is. */
export function withUtm(url: string, utm: string, slug: string, ownDomains: string[]): string {
  if (!utm.trim()) return url;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  if (!ownDomains.includes(u.hostname.toLowerCase().replace(/^www\./, ""))) return url;
  const params = new URLSearchParams(utm.replaceAll("{slug}", encodeURIComponent(slug)));
  for (const [k, v] of params) if (!u.searchParams.has(k)) u.searchParams.set(k, v);
  return u.toString();
}

export function linkedArticle(db: Db, item: Pick<ContentItem, "workspaceId" | "linkedItemId">): ContentItem | null {
  if (!item.linkedItemId) return null;
  return db.select().from(contentItem).where(and(eq(contentItem.id, item.linkedItemId), eq(contentItem.workspaceId, item.workspaceId))).get() ?? null;
}

/**
 * URL the post links to: the published URL of its SEO article, else the URL it will have (so drafts and
 * previews show it), with UTM. Null when the post has no linked article or the website is not set up.
 */
export function socialLink(db: Db, item: Pick<ContentItem, "workspaceId" | "linkedItemId">): { url: string | null; published: boolean; article: ContentItem | null } {
  const article = linkedArticle(db, item);
  if (!article) return { url: null, published: false, article: null };
  const base = article.externalUrl ?? (article.slug ? postUrl(db, item.workspaceId, article.slug) : null);
  if (!base) return { url: null, published: false, article };
  const rules = getSocialRules(db, item.workspaceId);
  return { url: withUtm(base, rules.utmTemplate, article.slug ?? "", ownDomainsOf(db, item.workspaceId)), published: isLive(article), article };
}

/** The article is on the website (published once; it may be re-approved or rescheduled since, the old version stays live). */
export function isLive(article: Pick<ContentItem, "externalUrl" | "publishedAt">): boolean {
  return Boolean(article.externalUrl && article.publishedAt);
}

/** SEO items of the same week, best topic match first (to pick the article a post draws from). */
export function candidateArticles(db: Db, item: Pick<ContentItem, "workspaceId" | "weekPlanId" | "topic" | "angle">): ContentItem[] {
  const words = new Set(keywordTokens(`${item.topic} ${item.angle}`));
  return db
    .select()
    .from(contentItem)
    .where(and(eq(contentItem.workspaceId, item.workspaceId), eq(contentItem.weekPlanId, item.weekPlanId), eq(contentItem.type, "seo")))
    .all()
    .map((a) => ({ a, score: tokensVi(`${a.title ?? ""} ${a.topic} ${a.mainKeyword ?? ""}`).filter((t) => words.has(t)).length }))
    .sort((x, y) => y.score - x.score || x.a.id - y.a.id)
    .map((x) => x.a);
}
