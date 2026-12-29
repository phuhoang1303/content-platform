/**
 * Code-only checks for a social post (Phase 3 §3.3). No AI. Same result shape as the SEO check so the
 * editor panel and the approve guard work the same way; stored in `content_item.seo_check`.
 * Any `fail` blocks approval and shows the reason.
 */
import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { brandProfile, contentFactRef, contentItem, factCard, type PostKind, type SocialFormat } from "../db/schema";
import { extractFactMarkers, stripFactMarkers } from "../content/fact-markers";
import { listSlots } from "../images/slots";
import { statesVolatileValue } from "../research/text";
import type { CheckLevel, CheckResult } from "../seo/check";
import { getSocialRules, getStrictMode } from "../workspace-settings";
import { findPromises } from "../content/strict";
import { socialLink } from "./link";

export const MAX_PHOTOS = 4;

export type SocialRuleId = "length" | "hashtags" | "banned" | "cta" | "sourced_facts" | "fact_values" | "markers" | "needs_check" | "images" | "link" | "strict_promises";

export type SocialCheckInput = {
  /** Caption with [[fc:<id>]] markers. */
  body: string;
  format: SocialFormat;
  postKind: PostKind;
  lengthRange: [number, number];
  maxHashtags: number;
  bannedPhrases: string[];
  ctaPhrases: string[];
  /** URL attached to the post (link posts), null if none can be built. */
  link: string | null;
  linkPublished: boolean;
  /** Text of each cited card, by id (cards of the post's pack only). */
  cards: Map<number, string>;
  invalidMarkers: number[];
  needsCheck: { id: number; acknowledged: boolean }[];
  /** Image positions of a photo post, in order. */
  images: { selected: boolean; approved: boolean; alt: string }[];
  /** Strict mode (M4a): phrases promising results; null when off. */
  promisePhrases?: string[] | null;
};

export type SocialCheck = {
  results: (Omit<CheckResult, "id"> & { id: SocialRuleId })[];
  passed: number;
  total: number;
  failed: number;
  warned: number;
  maxOverlap: number;
  wordCount: number;
  /** Characters of the caption as published (markers removed). */
  chars: number;
  checkedAt: string;
};

const HASHTAG = /#[\p{L}\p{N}_]+/gu;
const URL_RE = /\bhttps?:\/\/[^\s)]+|\bwww\.[^\s)]+/gi;
const short = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Lowercase NFC, diacritics kept ("ghé" must not match "ghế"), whitespace collapsed. */
function norm(s: string): string {
  return s.normalize("NFC").toLowerCase().replace(/\s+/g, " ");
}
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Phrase occurrences, whole words, case-insensitive with diacritics. "không chỉ ... mà còn ..." matches
 * the parts in order within one sentence.
 */
export function phraseCount(text: string, phrase: string): number {
  const parts = norm(phrase)
    .split(/\.{3}|…/)
    .map((p) => p.replace(/[?!.,:;"]+$/g, "").trim())
    .filter(Boolean);
  if (!parts.length) return 0;
  const W = "[\\p{L}\\p{N}]";
  const body = parts.map((p) => escapeRe(p).replace(/ /g, "\\s+")).join(`[^.!?\\n]*?`);
  const re = new RegExp(`(?<!${W})${body}(?!${W})`, "giu");
  return [...norm(text).matchAll(re)].length;
}

/** Paragraphs of a caption (blank-line separated, else lines). */
function paragraphs(text: string): string[] {
  return text
    .split(/\n\s*\n|\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/** Numbers with at least 2 digits in a text, separators removed ("650.000đ" -> "650000", "19:30" -> "1930"). */
export function numbersIn(text: string): string[] {
  return [...text.matchAll(/\d[\d.,:/]*\d|\d{2,}/g)].map((m) => m[0].replace(/[.,:/]/g, "")).filter((d) => d.length >= 2);
}

export function checkSocial(input: SocialCheckInput, now: Date = new Date()): SocialCheck {
  const results: SocialCheck["results"] = [];
  const add = (id: SocialRuleId, label: string, level: CheckLevel, detail: string) => results.push({ id, label, level, detail });
  const text = stripFactMarkers(input.body).replace(/[ \t]+\n/g, "\n").trim();
  const chars = [...text].length;

  // Length
  const [min, max] = input.lengthRange;
  add("length", `Độ dài ${min}-${max} ký tự`, chars < min || chars > max ? "fail" : "pass", `${chars} ký tự.`);

  // Hashtags: at most N, no duplicates, only on the last line
  const lines = text.split("\n");
  const last = lines[lines.length - 1] ?? "";
  const lastIsTags = /^(\s*#[\p{L}\p{N}_]+)+\s*$/u.test(last);
  const tags = [...text.matchAll(HASHTAG)].map((m) => m[0]);
  const inline = (lastIsTags ? lines.slice(0, -1).join("\n") : text).match(HASHTAG) ?? [];
  const dupes = tags.filter((t, i) => tags.findIndex((x) => x.toLowerCase() === t.toLowerCase()) !== i);
  const tagProblems = [
    tags.length > input.maxHashtags && `${tags.length} hashtag, tối đa ${input.maxHashtags}`,
    dupes.length && `trùng ${[...new Set(dupes)].join(", ")}`,
    inline.length && `hashtag nằm giữa bài (${inline.slice(0, 3).join(", ")}); chỉ để ở dòng cuối`,
  ].filter(Boolean);
  add("hashtags", `Tối đa ${input.maxHashtags} hashtag, không trùng, ở dòng cuối`, tagProblems.length ? "fail" : "pass", tagProblems.length ? `${tagProblems.join("; ")}.` : `${tags.length} hashtag.`);

  // Banned phrases (the workspace's list); long dashes are a banned pattern in the style rules
  const found = input.bannedPhrases.filter((p) => p.trim() && phraseCount(text, p) > 0);
  if (text.includes("—")) found.push("gạch ngang dài (—)");
  add("banned", "Không có cụm từ cấm", found.length ? "fail" : "pass", found.length ? `Có: ${found.slice(0, 5).map((p) => `"${short(p, 40)}"`).join(", ")}.` : "Đạt.");

  // One call to action or link at most; a "từ bài SEO" / link post needs exactly one link (attached)
  const urls = text.match(URL_RE) ?? [];
  const ctas = input.ctaPhrases.flatMap((p) => Array.from({ length: phraseCount(text, p) }, () => p));
  const ctaCount = ctas.length + urls.length;
  const needsLink = input.format === "tu_bai_seo" || input.postKind === "link";
  const ctaProblems = [
    ctaCount > 1 && `có ${ctaCount} lời kêu gọi/link (${[...ctas.map((c) => `"${c}"`), ...urls.map((u) => short(u, 40))].slice(0, 4).join(", ")})`,
    needsLink && urls.length && "link đã gắn riêng dưới bài, không viết URL trong bài",
  ].filter(Boolean);
  add(
    "cta",
    needsLink ? "Đúng một link, tối đa một lời kêu gọi" : "Tối đa một lời kêu gọi hoặc link",
    ctaProblems.length ? "fail" : "pass",
    ctaProblems.length ? `${ctaProblems.join("; ")}.` : ctaCount ? "Một lời kêu gọi." : "Không có lời kêu gọi.",
  );

  if (needsLink) {
    add(
      "link",
      "Link tới bài SEO",
      !input.link ? "fail" : input.linkPublished ? "pass" : "warn",
      !input.link ? "Chưa có bài SEO đi kèm hoặc website chưa cài đặt." : input.linkPublished ? short(input.link, 90) : `Bài SEO chưa đăng: ${short(input.link, 70)}. Cần đăng bài SEO trước giờ đăng bài này.`,
    );
  }

  // Facts: every price/time/address/phone has a marker, markers are cards of the pack, values match the cards
  const paras = paragraphs(input.body);
  const unsourced = paras.filter((p) => statesVolatileValue(stripFactMarkers(p)) && !/\[\[fc:\d+\]\]/.test(p));
  add("sourced_facts", "Giá, giờ, địa chỉ, số điện thoại đều có nguồn", unsourced.length ? "fail" : "pass", unsourced.length ? `${unsourced.length} đoạn chưa có thẻ dữ kiện: "${short(stripFactMarkers(unsourced[0]), 70)}".` : "Đạt.");
  add("markers", "Dẫn nguồn trỏ đúng thẻ dữ kiện", input.invalidMarkers.length ? "fail" : "pass", input.invalidMarkers.length ? `Không thuộc gói research của bài: ${input.invalidMarkers.join(", ")}.` : "Đạt.");
  const mismatched = paras
    .filter((p) => /\[\[fc:\d+\]\]/.test(p) && statesVolatileValue(stripFactMarkers(p)))
    .flatMap((p) => {
      const cited = extractFactMarkers(p).map((id) => input.cards.get(id) ?? "");
      const known = new Set(cited.flatMap(numbersIn));
      return numbersIn(stripFactMarkers(p).replace(HASHTAG, "")).filter((n) => !known.has(n));
    });
  add("fact_values", "Con số khớp thẻ dữ kiện", mismatched.length ? "fail" : "pass", mismatched.length ? `Không thấy trong thẻ được dẫn: ${[...new Set(mismatched)].slice(0, 5).join(", ")}.` : "Đạt.");
  const pending = input.needsCheck.filter((n) => !n.acknowledged);
  if (input.promisePhrases) {
    const promises = findPromises(stripFactMarkers(input.body), input.promisePhrases);
    add("strict_promises", "Không hứa hẹn kết quả", promises.length ? "fail" : "pass", promises.length ? `Có cụm từ hứa hẹn: ${promises.slice(0, 4).join(", ")}.` : "Đạt.");
  }
  add("needs_check", "Dữ kiện cần kiểm tra đã được xác nhận", pending.length ? "warn" : "pass", pending.length ? `Còn ${pending.length} dữ kiện chờ chủ bài xác nhận.` : "Đạt.");

  // Images: a photo post has 1-4 approved images, each with alt
  if (input.postKind === "photo") {
    const n = input.images.length;
    const problems = [
      n === 0 && "chưa có ảnh",
      n > MAX_PHOTOS && `${n} ảnh, tối đa ${MAX_PHOTOS}`,
      input.images.some((i) => !i.selected) && "còn vị trí chưa chọn ảnh",
      input.images.some((i) => i.selected && !i.alt.trim()) && "có ảnh thiếu alt",
      input.images.some((i) => i.selected && !i.approved) && "có ảnh chưa duyệt",
    ].filter(Boolean);
    add("images", `Ít nhất 1 ảnh đã duyệt (tối đa ${MAX_PHOTOS}), ảnh nào cũng có alt`, problems.length ? "fail" : "pass", problems.length ? `${problems.join("; ")}.` : `${n} ảnh.`);
  }

  const failed = results.filter((r) => r.level === "fail").length;
  const warned = results.filter((r) => r.level === "warn").length;
  return {
    results,
    passed: results.filter((r) => r.level === "pass").length,
    total: results.length,
    failed,
    warned,
    maxOverlap: 0,
    wordCount: text.split(/\s+/).filter(Boolean).length,
    chars,
    checkedAt: now.toISOString(),
  };
}

/** Loads a social post and its context (workspace-scoped), runs the checks, stores the result. */
export function runSocialCheck(db: Db, workspaceId: number, itemId: number, now: Date = new Date()): SocialCheck {
  const item = db.select().from(contentItem).where(and(eq(contentItem.id, itemId), eq(contentItem.workspaceId, workspaceId))).get();
  if (!item || item.type !== "social") throw new Error(`Không tìm thấy bài social #${itemId}.`);
  const rules = getSocialRules(db, workspaceId);
  const format = (item.socialFormat ?? "khoanh_khac") as SocialFormat;
  const body = item.bodyMd ?? "";
  const refs = db
    .select({ id: factCard.id, text: factCard.text, needsCheck: factCard.needsCheck, ack: contentFactRef.acknowledgedAt })
    .from(contentFactRef)
    .innerJoin(factCard, eq(factCard.id, contentFactRef.factCardId))
    .where(and(eq(contentFactRef.workspaceId, workspaceId), eq(contentFactRef.contentItemId, itemId)))
    .all();
  const cards = new Map(refs.map((r) => [r.id, r.text]));
  const banned = (db.select({ b: brandProfile.bannedPhrases }).from(brandProfile).where(eq(brandProfile.workspaceId, workspaceId)).get()?.b ?? "")
    .split(/\r?\n/)
    .map((l) => l.replace(/^[-*]\s*/, "").trim())
    .filter(Boolean);
  const link = socialLink(db, item);
  const check = checkSocial(
    {
      body,
      format,
      postKind: item.postKind ?? (format === "tu_bai_seo" ? "link" : "photo"),
      lengthRange: rules.lengthRanges[format] as [number, number],
      maxHashtags: rules.maxHashtags,
      bannedPhrases: banned,
      ctaPhrases: rules.ctaPhrases,
      link: link.url,
      linkPublished: link.published,
      cards,
      invalidMarkers: extractFactMarkers(body).filter((id) => !cards.has(id)),
      needsCheck: refs.filter((r) => r.needsCheck).map((r) => ({ id: r.id, acknowledged: Boolean(r.ack) })),
      images: listSlots(db, workspaceId, itemId).map((s) => ({ selected: s.selectedImageId !== null, approved: s.status === "approved", alt: s.alt })),
      promisePhrases: getStrictMode(db, workspaceId).enabled ? getStrictMode(db, workspaceId).promisePhrases : null,
    },
    now,
  );
  db.update(contentItem).set({ seoCheck: JSON.stringify(check) }).where(eq(contentItem.id, itemId)).run();
  return check;
}
