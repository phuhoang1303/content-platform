/** Loads an article and its context from the DB, runs the SEO checker, stores the result. */
import { and, eq, ne } from "drizzle-orm";
import type { Db } from "../db/client";
import { brandProfile, contentFactRef, contentItem, factCard, source } from "../db/schema";
import { extractFactMarkers } from "../content/fact-markers";
import { loadFingerprint } from "../content/fingerprint";
import { citedText, parseFaq } from "../content/versions";
import { imageMarkerKeys, listSlots } from "../images/slots";
import { getContentProfile, getSeoRules, getStrictMode, getWorkspaceSettings } from "../workspace-settings";
import { reviewHash } from "../content/review-hash";
import { parseBrief } from "./brief";
import { checkArticle, type CheckInput, type SeoCheck } from "./check";

export function parseCheck(json: string | null): SeoCheck | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as SeoCheck;
  } catch {
    return null;
  }
}

/** Cover and body positions (only markers still in the text) with whether an image is chosen. */
function imagePositions(db: Db, workspaceId: number, itemId: number, body: string): CheckInput["images"] {
  const slots = listSlots(db, workspaceId, itemId);
  const keys = imageMarkerKeys(body);
  const pos = (s: (typeof slots)[number]) => ({ selected: s.selectedImageId !== null, alt: s.alt });
  const cover = slots.find((s) => s.role === "cover");
  return {
    cover: cover ? pos(cover) : null,
    body: keys.map((k) => slots.find((s) => s.role === "body" && s.slotKey === k)).filter((s): s is (typeof slots)[number] => Boolean(s)).map(pos),
  };
}

/** Everything the checker needs for one item (workspace-scoped). */
export function buildCheckInput(db: Db, workspaceId: number, itemId: number): CheckInput {
  const item = db
    .select()
    .from(contentItem)
    .where(and(eq(contentItem.id, itemId), eq(contentItem.workspaceId, workspaceId)))
    .get();
  if (!item) throw new Error(`Không tìm thấy bài #${itemId}.`);
  const settings = getWorkspaceSettings(db, workspaceId);
  const rules = getSeoRules(db, workspaceId);
  const brief = parseBrief(item.seoBrief);
  const format = brief?.format ?? "listicle";
  const body = item.bodyMd ?? "";

  const refs = db
    .select({ id: factCard.id, text: factCard.text, needsCheck: factCard.needsCheck, ack: contentFactRef.acknowledgedAt })
    .from(contentFactRef)
    .innerJoin(factCard, eq(factCard.id, contentFactRef.factCardId))
    .where(and(eq(contentFactRef.workspaceId, workspaceId), eq(contentFactRef.contentItemId, itemId)))
    .all();
  const refIds = new Set(refs.map((r) => r.id));
  const sources = item.researchPackId
    ? db
        .select({ id: source.id, title: source.title, url: source.url })
        .from(source)
        .where(and(eq(source.researchPackId, item.researchPackId), eq(source.workspaceId, workspaceId), eq(source.status, "active")))
        .all()
        .map((s) => ({ id: s.id, title: s.title || s.url, hashes: loadFingerprint(db, s.id) }))
    : [];
  const otherSlugs = db
    .select({ slug: contentItem.slug })
    .from(contentItem)
    .where(and(eq(contentItem.workspaceId, workspaceId), ne(contentItem.id, itemId)))
    .all()
    .map((r) => r.slug)
    .filter((x): x is string => Boolean(x));
  const banned = (db.select({ b: brandProfile.bannedPhrases }).from(brandProfile).where(eq(brandProfile.workspaceId, workspaceId)).get()?.b ?? "")
    .split(/\r?\n/)
    .map((l) => l.replace(/^[-*]\s*/, "").trim())
    .filter(Boolean);

  return {
    title: item.title ?? "",
    metaDescription: item.metaDescription ?? "",
    slug: item.slug ?? "",
    bodyMd: body,
    faq: parseFaq(item.faq),
    mainKeyword: item.mainKeyword ?? "",
    format,
    lengthRange: getContentProfile(db, workspaceId).lengthCheck ? rules.lengthRanges[format] : null,
    internalLinkPaths: settings.internalLinks.map((l) => l.path),
    siteBaseUrl: settings.siteBaseUrl,
    otherSlugs,
    invalidMarkers: extractFactMarkers(citedText({ bodyMd: body, faq: parseFaq(item.faq) })).filter((id) => !refIds.has(id)),
    needsCheck: refs.filter((r) => r.needsCheck).map((r) => ({ id: r.id, text: r.text, acknowledged: Boolean(r.ack) })),
    sources,
    overlapThreshold: rules.overlapThreshold,
    bannedPhrases: banned,
    images: imagePositions(db, workspaceId, itemId, body),
    strict: strictInput(db, workspaceId, item),
  };
}

function strictInput(db: Db, workspaceId: number, item: { title: string | null; bodyMd: string | null; faq: string | null; expertReviewHash: string | null }): CheckInput["strict"] {
  const s = getStrictMode(db, workspaceId);
  if (!s.enabled) return null;
  const expertReview = !s.expertReview ? "off" : item.expertReviewHash && item.expertReviewHash === reviewHash(item) ? "done" : "missing";
  return { disclaimer: s.disclaimer, promisePhrases: s.promisePhrases, expertReview };
}

export function runSeoCheck(db: Db, workspaceId: number, itemId: number, now: Date = new Date()): SeoCheck {
  const check = checkArticle(buildCheckInput(db, workspaceId, itemId), now);
  db.update(contentItem)
    .set({ seoCheck: JSON.stringify(check) })
    .where(and(eq(contentItem.id, itemId), eq(contentItem.workspaceId, workspaceId)))
    .run();
  return check;
}
