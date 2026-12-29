/**
 * Social writing (Phase 3 §3.2): one Facebook draft per weekly slot, then "Viết lại" / "Viết lại đoạn".
 * The writer sees the brand profile, the workspace's social style rules and example posts, fact cards
 * (text + id), and for a post drawn from an SEO article that article's title, meta and headings only:
 * never raw source text (rule 4) and never the article body verbatim. Nothing here approves (rule 1).
 */
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { generateText, type AiProvider } from "../ai";
import { brandContext } from "../brand-context";
import { saveArticle } from "../content/versions";
import type { Db } from "../db/client";
import { brandProfile, contentFactRef, contentItem, examplePost, factCard, researchPack, source, type ContentItem, type SocialFormat } from "../db/schema";
import { isStoredCardExpired } from "../research/reuse";
import { keywordTokens, tokensVi } from "../research/text";
import { socialFormatLabels } from "@/features/week-plan/config";
import { getContentProfile, getSocialRules, getStrictMode } from "../workspace-settings";
import { withStrict } from "../content/strict";
import { LODGING_VOCAB, type Vocab } from "../industry";
import { candidateArticles, socialLink } from "./link";

export const SOCIAL_TIMEOUT_MS = 300_000;
export const MAX_SOCIAL_CARDS = 25;

export type SocialWriterDeps = { db: Db; provider?: AiProvider; jobId?: number | null; signal?: AbortSignal };

/** Vietnamese, user-facing, not retried. */
export class SocialWriterError extends Error {
  readonly retryable = false;
}

const WRITABLE: ContentItem["status"][] = ["idea", "draft", "in_review"];

export function loadWritableSocial(db: Db, itemId: number): ContentItem {
  const item = db.select().from(contentItem).where(eq(contentItem.id, itemId)).get();
  if (!item) throw new SocialWriterError(`Không tìm thấy bài #${itemId}.`);
  if (item.type !== "social") throw new SocialWriterError("Chỉ bài social mới viết bằng quy trình này.");
  if (!WRITABLE.includes(item.status)) throw new SocialWriterError("Bài đã duyệt, đã lên lịch hoặc đã đăng; trả về nháp trước khi viết lại.");
  if (!item.socialFormat) throw new SocialWriterError("Bài chưa có định dạng social.");
  if (item.researchPackId) {
    const pack = db.select({ status: researchPack.status }).from(researchPack).where(eq(researchPack.id, item.researchPackId)).get();
    if (pack && pack.status !== "done" && pack.status !== "failed") throw new SocialWriterError("Gói research của tuần chưa xong.");
  }
  return item;
}

/** "Từ bài SEO" needs its article: keep the one the plan chose, else take the best match of the week. */
export function ensureLinkedArticle(db: Db, item: ContentItem): ContentItem {
  if (item.socialFormat !== "tu_bai_seo" || item.linkedItemId) return item;
  const best = candidateArticles(db, item)[0];
  if (!best) throw new SocialWriterError("Bài \"Từ bài SEO\" cần một bài SEO trong cùng tuần.");
  db.update(contentItem).set({ linkedItemId: best.id }).where(eq(contentItem.id, item.id)).run();
  return { ...item, linkedItemId: best.id };
}

type CardRow = { id: number; text: string; domain: string };

/**
 * Active, unexpired fact cards of the post's own pack (only those count as sources, like SEO), best
 * topic match first; cards its linked article already cites rank higher.
 */
export function socialCards(db: Db, item: ContentItem, linked: ContentItem | null, now = new Date(), max = MAX_SOCIAL_CARDS): CardRow[] {
  if (!item.researchPackId) return [];
  const cited = linked
    ? db.select({ id: contentFactRef.factCardId }).from(contentFactRef).where(and(eq(contentFactRef.contentItemId, linked.id), eq(contentFactRef.workspaceId, item.workspaceId))).all().map((r) => r.id)
    : [];
  const rows = db
    .select({ id: factCard.id, kind: factCard.kind, text: factCard.text, expiresAt: factCard.expiresAt, needsCheck: factCard.needsCheck, domain: source.domain, fetchedAt: source.fetchedAt })
    .from(factCard)
    .innerJoin(source, eq(source.id, factCard.sourceId))
    .where(and(eq(factCard.workspaceId, item.workspaceId), eq(source.status, "active"), eq(factCard.researchPackId, item.researchPackId)))
    .orderBy(asc(factCard.id))
    .all()
    .filter((c) => c.kind === "fact" && !isStoredCardExpired(c, c.fetchedAt, now));
  const words = new Set(keywordTokens(`${item.topic} ${item.angle} ${linked?.mainKeyword ?? ""}`));
  const citedSet = new Set(cited);
  return rows
    .map((c, i) => ({ c, i, score: (citedSet.has(c.id) ? 3 : 0) + tokensVi(c.text).filter((t) => words.has(t)).length }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, max)
    .map(({ c }) => ({ id: c.id, text: c.text, domain: c.domain }));
}

const formatRules = (v: Vocab): Record<SocialFormat, string> => ({
  khoanh_khac: v.momentRule,
  goc_nhin:
    "Tiêu đề dạng câu hỏi gợi tò mò ở dòng đầu, bắt đầu từ một hình ảnh/địa điểm cụ thể, giải thích \"vì sao\", một quan sát riêng (có thể đùa nhẹ trong ngoặc), kết bằng một câu có sức nặng. Nhiều đoạn ngắn 1-3 câu. Không emoji. Không cần lời kêu gọi; nếu có thì chỉ một.",
  tu_bai_seo:
    "Bài chữ ngắn lấy MỘT ý hay nhất từ bài blog (không tóm tắt cả bài, không chép câu), mở bằng chi tiết cụ thể, rồi đúng MỘT câu mời đọc bài đầy đủ. KHÔNG viết URL trong bài: link được gắn riêng dưới bài.",
});

export const socialDraftSystem = (v: Vocab) => `Bạn viết bài Facebook tiếng Việt cho fanpage của thương hiệu trong phần "Thương hiệu", giọng người thật, xưng như quy tắc viết social yêu cầu.
Quy tắc bắt buộc:
- Viết từ chi tiết cụ thể, câu dài ngắn xen kẽ, từ ngữ đời thường. Không quảng cáo sáo rỗng, không bán hàng gắt, không tiêu đề phụ hay gạch đầu dòng trong caption.
- Không viết dòng tiêu đề IN HOA, không thêm khối chữ ký hay thông tin liên hệ (website, Zalo, hotline) ở cuối bài.
- Học cấu trúc và nhịp của bài mẫu, KHÔNG chép câu nào của bài mẫu.
- Mọi giá, giờ, địa chỉ, số điện thoại, ${v.socialNamedFacts} chỉ được lấy từ "Thẻ dữ kiện" và phải có dấu nguồn [[fc:<id>]] ngay sau câu đó. Không có thẻ thì không nêu con số đó. Không bịa.
- Không dùng các cụm từ trong "Cụm từ không được dùng". Không gạch ngang dài (—).
- Hashtag để riêng trong mảng "hashtags" (không đặt trong caption), không trùng nhau, tối đa theo giới hạn được cho.
Trả về JSON: {"caption": string, "hashtags": string[]}`;

/** Lodging wording (industry luu_tru). */
export const SOCIAL_DRAFT_SYSTEM = socialDraftSystem(LODGING_VOCAB);

const draftOutputSchema = z.object({
  caption: z.string().trim().min(20).max(8000),
  hashtags: z.array(z.string().trim().max(60)).max(30).default([]),
});

function parseJson<T>(text: string, schema: z.ZodType<T>, what: string): T {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error(`${what}: AI không trả về JSON hợp lệ.`);
  }
  const r = schema.safeParse(raw);
  if (!r.success) throw new Error(`${what}: kết quả AI sai cấu trúc (${r.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}).`);
  return r.data;
}

/** "#NhaGo", "nhago", "# Đà Lạt" -> "#NhaGo", "#nhago", "#ĐàLạt"; empty and duplicates dropped, at most `max`. */
export function normalizeHashtags(tags: string[], max: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tags) {
    const body = t.replace(/^#+/, "").replace(/[\s#]+/g, "").replace(/[^\p{L}\p{N}_]/gu, "");
    if (!body) continue;
    const key = body.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(`#${body}`);
    if (out.length >= max) break;
  }
  return out;
}

/** Caption + a final line of hashtags; long dashes become commas (style rule), "\r\n" -> "\n". */
export function assembleCaption(caption: string, hashtags: string[]): string {
  const text = caption
    .replace(/\r\n/g, "\n")
    .replace(/\s*—\s*/g, ", ")
    .replace(/(^|\n)\s*#[\p{L}\p{N}_]+(\s+#[\p{L}\p{N}_]+)*\s*$/u, "")
    .trim();
  return hashtags.length ? `${text}\n\n${hashtags.join(" ")}` : text;
}

function styleOf(db: Db, workspaceId: number) {
  const bp = db.select().from(brandProfile).where(eq(brandProfile.workspaceId, workspaceId)).get();
  return {
    rules: bp?.socialStyleRules ?? "",
    banned: (bp?.bannedPhrases ?? "")
      .split(/\r?\n/)
      .map((l) => l.replace(/^[-*]\s*/, "").trim())
      .filter(Boolean),
  };
}

/** The workspace's social example posts (at most 3), the one whose format label matches first. */
function examples(db: Db, workspaceId: number, label: string): string {
  const first = tokensVi(label)[0] ?? "";
  return db
    .select()
    .from(examplePost)
    .where(and(eq(examplePost.workspaceId, workspaceId), eq(examplePost.type, "social")))
    .all()
    .filter((r) => r.body?.trim())
    .sort((a, b) => Number(tokensVi(b.format ?? "")[0] === first) - Number(tokensVi(a.format ?? "")[0] === first) || a.id - b.id)
    .slice(0, 3)
    .map((r) => `### ${r.title}${r.format ? ` (${r.format})` : ""}\n${(r.body ?? "").slice(0, 2500)}`)
    .join("\n\n");
}

const ai = (deps: SocialWriterDeps, item: ContentItem, step: string) => ({
  db: deps.db,
  workspaceId: item.workspaceId,
  step,
  jobId: deps.jobId,
  contentItemId: item.id,
  provider: deps.provider,
  signal: deps.signal,
});

const cardLines = (cards: CardRow[]) => cards.map((c) => `[${c.id}] ${c.text} — ${c.domain}`).join("\n");

/** Headings of the linked article (ideas to draw from; never its body text). */
function articleOutline(article: ContentItem): string {
  const heads = (article.bodyMd ?? "")
    .split("\n")
    .filter((l) => /^#{2,3}\s/.test(l))
    .map((l) => `- ${l.replace(/^#+\s*/, "").replace(/\[\[[a-z]+:[^\]]+\]\]/g, "").trim()}`)
    .slice(0, 20);
  return [`Tiêu đề: ${article.title ?? article.topic}`, article.metaDescription && `Mô tả: ${article.metaDescription}`, heads.length ? `Các mục:\n${heads.join("\n")}` : ""]
    .filter(Boolean)
    .join("\n");
}

export function buildSocialPrompt(db: Db, item: ContentItem, cards: CardRow[], linked: ContentItem | null, hint?: string): string {
  const rules = getSocialRules(db, item.workspaceId);
  const format = item.socialFormat as SocialFormat;
  const brand = brandContext(db, item.workspaceId);
  const label = socialFormatLabels(brand.name)[format];
  const [min, max] = rules.lengthRanges[format];
  const style = styleOf(db, item.workspaceId);
  return [
    `## Thương hiệu\n${brand.text || brand.short || "(chưa có brand profile)"}`,
    `## Quy tắc viết social\n${style.rules || "(chưa có)"}`,
    `## Định dạng: ${label}\n${formatRules(getContentProfile(db, item.workspaceId).vocab)[format]}\nĐộ dài caption ${min}-${max} ký tự (kể cả hashtag). Tối đa ${rules.maxHashtags} hashtag.`,
    `## Bài mẫu (chỉ học cấu trúc, giọng)\n${examples(db, item.workspaceId, label) || "(không có)"}`,
    `## Cụm từ không được dùng\n${style.banned.length ? style.banned.map((b) => `- ${b}`).join("\n") : "- (không có)"}`,
    `## Đề tài\n${item.topic}${item.angle ? `\nGóc viết: ${item.angle}` : ""}`,
    linked ? `## Bài blog để lấy ý (không chép, không tóm tắt cả bài)\n${articleOutline(linked)}` : "",
    `## Thẻ dữ kiện (id, nội dung, nguồn)\n${cardLines(cards) || "(không có: không nêu giá, giờ, địa chỉ, số điện thoại)"}`,
    hint?.trim() ? `## Yêu cầu của chủ bài\n${hint.trim().slice(0, 500)}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export type SocialDraftResult = { versionId: number; cards: number; invalidMarkers: number[]; linkedItemId: number | null; chars: number };

/**
 * social.draft (also "Viết lại"): writes the caption, saves an AI version (title/meta/slug/faq stay
 * empty for social), status in_review. Checks and image positions run right after (job handler).
 */
export async function runSocialDraft(deps: SocialWriterDeps, itemId: number, hint?: string): Promise<SocialDraftResult> {
  const { db } = deps;
  let item = loadWritableSocial(db, itemId);
  item = ensureLinkedArticle(db, item);
  const linked = item.linkedItemId ? socialLink(db, item).article : null;
  // A post with no pack of its own uses its article's pack (social reuses the week's research, PLAN §5).
  if (!item.researchPackId && linked?.researchPackId) {
    db.update(contentItem).set({ researchPackId: linked.researchPackId }).where(eq(contentItem.id, item.id)).run();
    item = { ...item, researchPackId: linked.researchPackId };
  }
  const cards = socialCards(db, item, linked);
  const rules = getSocialRules(db, item.workspaceId);
  const r = await generateText(ai(deps, item, "social.draft"), {
    tier: "smart",
    system: withStrict(socialDraftSystem(getContentProfile(db, item.workspaceId).vocab), getStrictMode(db, item.workspaceId)),
    prompt: buildSocialPrompt(db, item, cards, linked, hint),
    json: true,
    timeoutMs: SOCIAL_TIMEOUT_MS,
  });
  const out = parseJson(r.text, draftOutputSchema, "Bài social");
  const body = assembleCaption(out.caption, normalizeHashtags(out.hashtags, rules.maxHashtags));
  const saved = saveArticle(db, item.workspaceId, item.id, { title: "", metaDescription: "", slug: "", bodyMd: body, faq: [] }, { author: "ai", reason: hint ? "rewrite" : "draft" });
  db.update(contentItem)
    .set({
      status: "in_review",
      postKind: item.postKind ?? (item.socialFormat === "tu_bai_seo" ? "link" : "photo"),
      lastError: null,
      updatedAt: new Date(),
    })
    .where(eq(contentItem.id, item.id))
    .run();
  return { versionId: saved.versionId, cards: cards.length, invalidMarkers: saved.invalidMarkers, linkedItemId: item.linkedItemId, chars: body.length };
}

export const SOCIAL_REWRITE_SYSTEM = `Bạn là biên tập viên tiếng Việt. Viết lại đoạn trong bài Facebook theo yêu cầu của chủ bài, giữ giọng người thật của bài.
- Giữ mọi dữ kiện có dấu nguồn [[fc:<id>]] cùng dấu nguồn; có thể bỏ bớt, nhưng không thêm con số, giá, giờ, địa chỉ mới ngoài các thẻ được cho (thêm thì phải có dấu nguồn).
- Không tiêu đề phụ, không gạch đầu dòng, không gạch ngang dài, không dùng cụm từ bị cấm, không thêm URL hay hashtag mới.
Trả về JSON: {"text": string}`;

const rewriteOutputSchema = z.object({ text: z.string().min(1).max(8000) });

/** social.rewrite ("Viết lại đoạn chọn"): a suggestion only; the owner applies it and saves. */
export async function runSocialRewrite(deps: SocialWriterDeps, itemId: number, passage: string, instruction: string): Promise<{ text: string }> {
  const { db } = deps;
  const item = loadWritableSocial(db, itemId);
  if (!passage.trim()) throw new SocialWriterError("Chưa chọn đoạn cần viết lại.");
  const linked = item.linkedItemId ? socialLink(db, item).article : null;
  const used = new Set([...passage.matchAll(/\[\[fc:(\d+)\]\]/g)].map((m) => Number(m[1])));
  const all = socialCards(db, item, linked, new Date(), 60);
  const cards = [...all.filter((c) => used.has(c.id)), ...all.filter((c) => !used.has(c.id)).slice(0, 15)];
  const style = styleOf(db, item.workspaceId);
  const prompt = [
    `## Thương hiệu\n${brandContext(db, item.workspaceId).short}`,
    `## Quy tắc viết social\n${style.rules || "(chưa có)"}`,
    `## Cụm từ không được dùng\n${style.banned.length ? style.banned.map((b) => `- ${b}`).join("\n") : "- (không có)"}`,
    `## Thẻ dữ kiện (id, nội dung, nguồn)\n${cardLines(cards) || "(không có)"}`,
    `## Yêu cầu của chủ bài\n${instruction.trim() || "Viết lại cho tự nhiên, gọn và giống người viết hơn."}`,
    `## Đoạn cần viết lại\n${passage}`,
  ].join("\n\n");
  const r = await generateText(ai(deps, item, "social.rewrite"), { tier: "smart", system: SOCIAL_REWRITE_SYSTEM, prompt, json: true, timeoutMs: SOCIAL_TIMEOUT_MS });
  return { text: parseJson(r.text, rewriteOutputSchema, "Đoạn viết lại").text.replace(/\r\n/g, "\n").replace(/\s*—\s*/g, ", ").trim() };
}
