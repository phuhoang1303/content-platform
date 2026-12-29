/**
 * SEO writing steps (Phase 2 section 2): brief -> draft -> one revision. Runs in the worker.
 * Writers see the brief, fact cards (text + id) and the brand profile only; never raw source text (rule 4).
 * Nothing here approves or publishes (rule 1).
 */
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { generateText, type AiProvider } from "../ai";
import { brandContext } from "../brand-context";
import { loadFingerprint, saveFingerprint } from "../content/fingerprint";
import { saveArticle, snapshotOf, type ArticleSnapshot } from "../content/versions";
import type { Db } from "../db/client";
import { brandProfile, contentItem, contentVersion, factCard, researchPack, source, type ContentItem } from "../db/schema";
import { MIN_COVERAGE, packCoverage } from "../research/coverage";
import { createReadabilityExtractor, withExtractorLogging, type Extractor } from "../research/extractor";
import { runTopup } from "../research/pipeline";
import { isStoredCardExpired } from "../research/reuse";
import type { TavilyClient } from "../research/tavily";
import { keywordTokens, tokensVi } from "../research/text";
import { PoliteFetcher } from "../web/fetcher";
import { crawlerUserAgent, getContentProfile, getSeoRules, getStrictMode, getWorkspaceSettings } from "../workspace-settings";
import { appendDisclaimer, withStrict } from "../content/strict";
import { LOCAL_TEXT } from "../industry";
import { cleanSlug, parseBrief, seoBriefSchema, type SeoBrief } from "./brief";
import { revisableIssues, type CheckResult } from "./check";
import { runSeoCheck } from "./run-check";

/** Article drafts are long; give the model more time than the provider default. */
export const WRITE_TIMEOUT_MS = 600_000;
/** Most fact cards sent to the writer, best matches first. */
export const MAX_DRAFT_CARDS = 60;

export type WriterDeps = {
  db: Db;
  provider?: AiProvider;
  jobId?: number | null;
  signal?: AbortSignal;
  /** For the research top-up when the pack is thin (created lazily; may be missing a key). */
  tavily?: () => TavilyClient;
  /** Reads pages to fingerprint sources that have none yet (tests inject a fake). */
  readability?: Extractor;
};

/** Vietnamese, user-facing, not retried. */
export class WriterError extends Error {
  readonly retryable = false;
}

const WRITABLE: ContentItem["status"][] = ["idea", "draft", "in_review"];

export function loadWritableItem(db: Db, itemId: number): ContentItem & { researchPackId: number } {
  const item = db.select().from(contentItem).where(eq(contentItem.id, itemId)).get();
  if (!item) throw new WriterError(`Không tìm thấy bài #${itemId}.`);
  if (item.type !== "seo") throw new WriterError("Chỉ bài SEO mới viết bằng quy trình này.");
  if (!WRITABLE.includes(item.status)) throw new WriterError("Bài đã duyệt hoặc đã đăng; trả về nháp trước khi viết lại.");
  if (!item.mainKeyword?.trim()) throw new WriterError("Bài chưa có từ khoá chính.");
  if (!item.researchPackId) throw new WriterError("Bài chưa có gói research. Chốt tuần trước.");
  const pack = db.select({ status: researchPack.status }).from(researchPack).where(eq(researchPack.id, item.researchPackId)).get();
  if (pack?.status !== "done") throw new WriterError("Gói research của bài chưa xong.");
  return item as ContentItem & { researchPackId: number };
}

type CardRow = { id: number; kind: string; text: string; needsCheck: boolean; sourceId: number; domain: string; url: string };

/** Active, unexpired cards of the item's pack. */
function packCards(db: Db, workspaceId: number, packId: number, now = new Date()): CardRow[] {
  return db
    .select({
      id: factCard.id,
      kind: factCard.kind,
      text: factCard.text,
      needsCheck: factCard.needsCheck,
      expiresAt: factCard.expiresAt,
      sourceId: source.id,
      domain: source.domain,
      url: source.url,
      fetchedAt: source.fetchedAt,
    })
    .from(factCard)
    .innerJoin(source, eq(source.id, factCard.sourceId))
    .where(and(eq(factCard.researchPackId, packId), eq(factCard.workspaceId, workspaceId), eq(source.status, "active")))
    .orderBy(asc(factCard.id))
    .all()
    .filter((c) => !isStoredCardExpired(c, c.fetchedAt, now))
    .map(({ id, kind, text, needsCheck, sourceId, domain, url }) => ({ id, kind, text, needsCheck, sourceId, domain, url }));
}

/** Facts ranked by how many words of the keywords they share; ties keep pack order. */
export function selectFacts(cards: CardRow[], keywords: string[], max = MAX_DRAFT_CARDS): CardRow[] {
  const kw = new Set(keywords.flatMap((k) => keywordTokens(k)));
  return cards
    .filter((c) => c.kind === "fact")
    .map((c, i) => ({ c, i, score: tokensVi(c.text).filter((t) => kw.has(t)).length }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, max)
    .map((x) => x.c);
}

function styleRules(db: Db, workspaceId: number) {
  const bp = db.select().from(brandProfile).where(eq(brandProfile.workspaceId, workspaceId)).get();
  return {
    seo: bp?.seoStyleRules ?? "",
    banned: (bp?.bannedPhrases ?? "")
      .split(/\r?\n/)
      .map((l) => l.replace(/^[-*]\s*/, "").trim())
      .filter(Boolean),
  };
}

const ai = (deps: WriterDeps, item: ContentItem, step: string) => ({
  db: deps.db,
  workspaceId: item.workspaceId,
  step,
  jobId: deps.jobId,
  contentItemId: item.id,
  provider: deps.provider,
  signal: deps.signal,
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

// ---------------------------------------------------------------------------------------------
// seo.brief

export const briefSystem = (local: boolean) => `Bạn là biên tập viên SEO tiếng Việt. Lập brief cho một bài blog của thương hiệu trong phần "Thương hiệu".
Chỉ dựa trên: thông tin thương hiệu, quy tắc viết SEO, đề tài và từ khoá, và tài liệu research (dàn ý các bài đang xếp hạng, câu hỏi người đọc, điểm còn thiếu, dữ kiện).
${LOCAL_TEXT[local ? "on" : "off"].briefFormats}
- "outline": các H2 (và H3 nếu cần) theo quy tắc viết SEO; không lặp nguyên từ khoá chính ở mọi H2.
- "brand_details": chỉ lấy từ phần "Thương hiệu", không bịa thêm.
- "internal_links": 3-5 mục, "path" phải là một đường dẫn trong danh sách được cho, "anchor" là chữ gắn link.
- "title" tối đa 60 ký tự, có từ khoá chính; "meta_description" 140-160 ký tự; "slug" không dấu, chữ thường, nối bằng gạch, tối đa 60 ký tự.
Trả về JSON: {"search_intent": string, "format": "listicle"|"review"|"guide"|"explainer", "main_keyword": string, "secondary_keywords": string[], "outline": [{"h2": string, "h3": string[]}], "reader_questions": string[], "gaps": string[], "brand_details": string[], "internal_links": [{"path": string, "anchor": string}], "title": string, "meta_description": string, "slug": string}`;

/** Local wording (local rule on). */
export const BRIEF_SYSTEM = briefSystem(true);

export function buildBriefPrompt(p: {
  brand: string;
  styleRules: string;
  topic: string;
  keyword: string;
  angle: string;
  internalLinks: { path: string; label: string }[];
  cards: CardRow[];
}): string {
  const byKind = (k: string, n: number) => p.cards.filter((c) => c.kind === k).slice(0, n).map((c) => `- ${c.text.replace(/\n/g, " / ")} (${c.domain})`).join("\n");
  return [
    `## Thương hiệu\n${p.brand || "(chưa có brand profile)"}`,
    `## Quy tắc viết SEO\n${p.styleRules || "(chưa có)"}`,
    `## Bài cần viết\nĐề tài: ${p.topic}\nTừ khoá chính: ${p.keyword}\nGóc nhìn: ${p.angle || "(không có)"}`,
    `## Đường dẫn nội bộ được phép\n${p.internalLinks.length ? p.internalLinks.map((l) => `- ${l.path}${l.label ? ` (${l.label})` : ""}`).join("\n") : "- (chưa cấu hình: để internal_links rỗng)"}`,
    `## Dàn ý các bài đang xếp hạng\n${byKind("outline", 8) || "- (không có)"}`,
    `## Câu hỏi người đọc\n${byKind("question", 15) || "- (không có)"}`,
    `## Điểm các bài khác còn thiếu\n${byKind("gap", 10) || "- (không có)"}`,
    `## Một số dữ kiện có trong research\n${selectFacts(p.cards, [p.keyword], 25).map((c) => `- ${c.text}`).join("\n") || "- (không có)"}`,
  ].join("\n\n");
}

export type BriefResult = { brief: SeoBrief; topup: "not_needed" | "done" | "failed"; coverage: number; topupError?: string };

/** seo.brief: tops up thin packs first, then asks for the brief and stores it on the item. */
export async function runBrief(deps: WriterDeps, itemId: number): Promise<BriefResult> {
  const { db } = deps;
  const item = loadWritableItem(db, itemId);
  const keyword = item.mainKeyword!;

  let coverage = packCoverage(db, item.researchPackId, keyword);
  let topup: BriefResult["topup"] = "not_needed";
  let topupError: string | undefined;
  if (coverage < MIN_COVERAGE) {
    try {
      if (!deps.tavily) throw new Error("Không có Tavily.");
      await runTopup({ db, tavily: deps.tavily(), provider: deps.provider, jobId: deps.jobId, signal: deps.signal }, item.researchPackId, keyword);
      topup = "done";
    } catch (err) {
      // Writing can still go ahead with fewer cards; the result records why the top-up did not run.
      topup = "failed";
      topupError = err instanceof Error ? err.message : String(err);
    }
    coverage = packCoverage(db, item.researchPackId, keyword);
  }

  const settings = getWorkspaceSettings(db, item.workspaceId);
  const prompt = buildBriefPrompt({
    brand: brandContext(db, item.workspaceId).text,
    styleRules: styleRules(db, item.workspaceId).seo,
    topic: item.topic,
    keyword,
    angle: item.angle,
    internalLinks: settings.internalLinks,
    cards: packCards(db, item.workspaceId, item.researchPackId),
  });
  const r = await generateText(ai(deps, item, "seo.brief"), { tier: "smart", system: withStrict(briefSystem(getContentProfile(db, item.workspaceId).local), getStrictMode(db, item.workspaceId)), prompt, json: true, timeoutMs: WRITE_TIMEOUT_MS });
  const raw = parseJson(r.text, seoBriefSchema, "Brief");
  const allowed = new Set(settings.internalLinks.map((l) => l.path));
  const brief: SeoBrief = {
    ...raw,
    main_keyword: keyword,
    internal_links: raw.internal_links.filter((l) => allowed.has(l.path)).slice(0, 5),
    slug: cleanSlug(raw.slug, raw.title),
  };

  db.update(contentItem).set({ seoBrief: JSON.stringify(brief), updatedAt: new Date() }).where(eq(contentItem.id, item.id)).run();
  // A first brief also seeds title/meta/slug; an existing article body is never touched by a new brief.
  if (!item.bodyMd) {
    saveArticle(db, item.workspaceId, item.id, { ...snapshotOf(item), title: brief.title, metaDescription: brief.meta_description, slug: brief.slug }, { author: "ai", reason: "brief" });
  }
  return { brief, topup, coverage, topupError };
}

// ---------------------------------------------------------------------------------------------
// seo.draft / seo.revise share the article contract.

export const articleOutputSchema = z.object({
  title: z.string().trim().min(1).max(200),
  meta_description: z.string().trim().max(400),
  slug: z.string().trim().max(200).default(""),
  body_md: z.string().min(1).max(150_000),
  // More than 10 is cut (the checker still flags anything outside 3-5).
  faq: z
    .array(z.object({ q: z.string().trim().min(1).max(300), a: z.string().trim().min(1).max(2000) }))
    .default([])
    .transform((a) => a.slice(0, 10)),
});

const ARTICLE_RULES = `Quy tắc bắt buộc:
- Chỉ dùng dữ kiện trong danh sách "Thẻ dữ kiện" và thông tin trong phần "Thương hiệu". Không dùng hiểu biết riêng, không bịa.
- Sau mỗi câu dùng dữ kiện từ một thẻ, đặt dấu nguồn [[fc:<id>]] ngay sau dữ kiện đó (ví dụ: "Quán mở cửa từ 6 giờ [[fc:12]]."). Chỉ dùng id có trong danh sách.
- Mọi giá tiền, giờ mở cửa, địa chỉ, số điện thoại, con số cụ thể phải lấy từ một thẻ và có dấu nguồn. Không có thẻ thì không viết con số đó.
- Không viết khoảng cách hay thời gian đi bộ nếu không có thẻ nói rõ.
- Viết lại bằng lời của bạn, không chép câu của nguồn.
- Không chèn HTML. Nếu có mục lục, dùng danh sách link [Tên mục](#ten-muc) với "ten-muc" là H2 viết không dấu, chữ thường, nối bằng gạch.
- Thân bài bằng Markdown, KHÔNG có H1 (title là H1). Dùng H2 và H3 theo brief. Từ khoá chính xuất hiện trong title, trong 100 chữ đầu và ít nhất một H2; không nhồi từ khoá.
- Link nội bộ: chèn đúng các đường dẫn trong brief dạng [chữ gắn link](/duong-dan), 3-5 link.
- FAQ 3-5 câu đặt trong "faq", không lặp trong thân bài.
- "title" tối đa 60 ký tự; "meta_description" 140-160 ký tự; "slug" không dấu, chữ thường, gạch nối, tối đa 60 ký tự.
Trả về JSON: {"title": string, "meta_description": string, "slug": string, "body_md": string, "faq": [{"q": string, "a": string}]}`;

export const DRAFT_SYSTEM = `Bạn là người viết blog SEO tiếng Việt cho thương hiệu trong phần "Thương hiệu". Viết bài hoàn chỉnh theo brief, quy tắc viết SEO và thẻ dữ kiện được cho.
${ARTICLE_RULES}`;

export const REVISE_SYSTEM = `Bạn là biên tập viên SEO tiếng Việt. Sửa bài viết được cho để khắc phục đúng các lỗi trong danh sách, giữ nguyên phần còn lại càng nhiều càng tốt.
${ARTICLE_RULES}`;

/**
 * "[id] text — domain". needs_check is deliberately not shown: the owner confirms those facts in the
 * editor, and a label in the prompt was copied into a real draft as "(cần kiểm tra)".
 */
function cardLines(cards: CardRow[]): string {
  return cards.map((c) => `[${c.id}] ${c.text} — ${c.domain}`).join("\n");
}

/** Raw HTML the model may add (anchor tags for a table of contents); Markdown only. */
export function stripRawHtml(md: string): string {
  return md
    .replace(/^[ \t]*<a\s+(?:id|name)="[^"]*"\s*>\s*<\/a>[ \t]*\n?/gim, "")
    .replace(/<a\s+(?:id|name)="[^"]*"\s*>\s*<\/a>/gi, "")
    .replace(/\s*\(cần kiểm tra\)/g, "");
}

function sharedContext(db: Db, item: ContentItem, brief: SeoBrief, cards: CardRow[]): string[] {
  const rules = getSeoRules(db, item.workspaceId);
  const [min, max] = rules.lengthRanges[brief.format];
  const style = styleRules(db, item.workspaceId);
  return [
    `## Thương hiệu\n${brandContext(db, item.workspaceId).text || "(chưa có brand profile)"}`,
    `## Quy tắc viết SEO\n${style.seo || "(chưa có)"}`,
    `## Độ dài\n${min}-${max} chữ (định dạng ${brief.format}).`,
    `## Cụm từ không được dùng\n${style.banned.length ? style.banned.map((b) => `- ${b}`).join("\n") : "- (không có)"}`,
    `## Brief\n${JSON.stringify(brief, null, 2)}`,
    `## Thẻ dữ kiện (id, nội dung, nguồn)\n${cardLines(cards) || "(không có)"}`,
  ];
}

/** Strict mode: the disclaimer is added by code (the writer is told not to write it). */
function strictSnapshot(db: Db, workspaceId: number, snap: ArticleSnapshot): ArticleSnapshot {
  const strict = getStrictMode(db, workspaceId);
  return strict.enabled ? { ...snap, bodyMd: appendDisclaimer(snap.bodyMd, strict.disclaimer) } : snap;
}

function toSnapshot(out: z.infer<typeof articleOutputSchema>): ArticleSnapshot {
  return {
    title: out.title,
    metaDescription: out.meta_description,
    slug: cleanSlug(out.slug, out.title),
    bodyMd: stripRawHtml(out.body_md.replace(/\r\n/g, "\n")).trim(),
    faq: out.faq,
  };
}

/** Fingerprints sources of the selected cards that have none yet (free readability read, robots-aware). */
async function fingerprintMissing(deps: WriterDeps, item: ContentItem, cards: CardRow[]): Promise<{ added: number; failed: number }> {
  const bySource = new Map<number, string>();
  for (const c of cards) if (!bySource.has(c.sourceId) && !loadFingerprint(deps.db, c.sourceId)) bySource.set(c.sourceId, c.url);
  if (!bySource.size) return { added: 0, failed: 0 };
  const extractor = withExtractorLogging(
    deps.readability ?? createReadabilityExtractor(new PoliteFetcher({ userAgent: crawlerUserAgent(deps.db, item.workspaceId) })),
    { db: deps.db, workspaceId: item.workspaceId, step: "seo.fingerprint", jobId: deps.jobId },
  );
  const out = await extractor.extract([...bySource.values()]);
  let added = 0;
  for (const page of out.results) {
    for (const [sourceId, url] of bySource) {
      if (url === page.url) {
        saveFingerprint(deps.db, item.workspaceId, sourceId, page.rawContent);
        added++;
      }
    }
  }
  return { added, failed: bySource.size - added };
}

export type DraftResult = { versionId: number; cards: number; invalidMarkers: number[]; fingerprints: { added: number; failed: number } };

/** seo.draft: writes the article from the brief + selected cards, saves an AI version, status draft. */
export async function runDraft(deps: WriterDeps, itemId: number): Promise<DraftResult> {
  const { db } = deps;
  const item = loadWritableItem(db, itemId);
  const brief = parseBrief(item.seoBrief);
  if (!brief) throw new WriterError("Bài chưa có brief. Chạy bước brief trước.");
  const cards = selectFacts(packCards(db, item.workspaceId, item.researchPackId), [item.mainKeyword!, ...brief.secondary_keywords]);
  const fingerprints = await fingerprintMissing(deps, item, cards);

  const prompt = sharedContext(db, item, brief, cards).join("\n\n");
  const r = await generateText(ai(deps, item, "seo.draft"), { tier: "smart", system: withStrict(DRAFT_SYSTEM, getStrictMode(db, item.workspaceId)), prompt, json: true, timeoutMs: WRITE_TIMEOUT_MS });
  const snap = strictSnapshot(db, item.workspaceId, toSnapshot(parseJson(r.text, articleOutputSchema, "Bài nháp")));
  const saved = saveArticle(db, item.workspaceId, item.id, snap, { author: "ai", reason: "draft" });
  db.update(contentItem).set({ status: "draft" }).where(eq(contentItem.id, item.id)).run();
  runSeoCheck(db, item.workspaceId, item.id);
  return { versionId: saved.versionId, cards: cards.length, invalidMarkers: saved.invalidMarkers, fingerprints };
}

/** True when an automatic revision already followed the latest draft (never more than one). */
export function alreadyRevised(db: Db, workspaceId: number, itemId: number): boolean {
  const recent = db
    .select({ reason: contentVersion.reason })
    .from(contentVersion)
    .where(and(eq(contentVersion.workspaceId, workspaceId), eq(contentVersion.contentItemId, itemId), inArray(contentVersion.reason, ["draft", "revise"])))
    .orderBy(desc(contentVersion.createdAt), desc(contentVersion.id))
    .get();
  return recent?.reason === "revise";
}

export type ReviseResult = { revised: boolean; issues: CheckResult[]; remaining: CheckResult[]; versionId?: number };

/** seo.revise: one AI pass over the checker's failures and warnings, then status in_review. */
export async function runRevise(deps: WriterDeps, itemId: number): Promise<ReviseResult> {
  const { db } = deps;
  const item = loadWritableItem(db, itemId);
  if (!item.bodyMd) throw new WriterError("Bài chưa có nội dung để sửa.");
  const brief = parseBrief(item.seoBrief);
  if (!brief) throw new WriterError("Bài chưa có brief.");

  const before = runSeoCheck(db, item.workspaceId, item.id);
  const issues = revisableIssues(before);
  let versionId: number | undefined;
  let revised = false;
  if (issues.length && !alreadyRevised(db, item.workspaceId, item.id)) {
    const cards = selectFacts(packCards(db, item.workspaceId, item.researchPackId), [item.mainKeyword!, ...brief.secondary_keywords]);
    const current = snapshotOf(item);
    const prompt = [
      ...sharedContext(db, item, brief, cards),
      `## Lỗi cần sửa\n${issues.map((i) => `- ${i.label}: ${i.detail}`).join("\n")}`,
      `## Bài hiện tại\n${JSON.stringify({ title: current.title, meta_description: current.metaDescription, slug: current.slug, body_md: current.bodyMd, faq: current.faq }, null, 2)}`,
    ].join("\n\n");
    const r = await generateText(ai(deps, item, "seo.revise"), { tier: "smart", system: withStrict(REVISE_SYSTEM, getStrictMode(db, item.workspaceId)), prompt, json: true, timeoutMs: WRITE_TIMEOUT_MS });
    const snap = strictSnapshot(db, item.workspaceId, toSnapshot(parseJson(r.text, articleOutputSchema, "Bản sửa")));
    versionId = saveArticle(db, item.workspaceId, item.id, snap, { author: "ai", reason: "revise" }).versionId;
    revised = true;
  }
  const after = runSeoCheck(db, item.workspaceId, item.id);
  db.update(contentItem).set({ status: "in_review", updatedAt: new Date() }).where(eq(contentItem.id, item.id)).run();
  return { revised, issues, remaining: revisableIssues(after), versionId };
}

// ---------------------------------------------------------------------------------------------
// seo.rewrite ("Viết lại đoạn"): returns a suggestion only; the owner applies it in the editor and saves.

export const REWRITE_SYSTEM = `Bạn là biên tập viên tiếng Việt. Viết lại đoạn Markdown được cho theo yêu cầu của chủ bài, giữ ý chính và giọng văn của bài.
- Giữ mọi dữ kiện có dấu nguồn [[fc:<id>]] cùng dấu nguồn của nó; có thể bỏ bớt dữ kiện, nhưng không thêm dữ kiện, con số, giá, giờ, địa chỉ mới ngoài các thẻ được cho (thêm thì phải có dấu nguồn).
- Chỉ Markdown, không HTML, không thêm H1. Không dùng các cụm từ bị cấm.
Trả về JSON: {"text": string}`;

const rewriteOutputSchema = z.object({ text: z.string().min(1).max(20_000) });

export type RewriteResult = { text: string };

export async function runRewrite(deps: WriterDeps, itemId: number, passage: string, instruction: string): Promise<RewriteResult> {
  const { db } = deps;
  const item = loadWritableItem(db, itemId);
  if (!passage.trim()) throw new WriterError("Chưa chọn đoạn cần viết lại.");
  const brief = parseBrief(item.seoBrief);
  const style = styleRules(db, item.workspaceId);
  const all = packCards(db, item.workspaceId, item.researchPackId);
  const used = new Set([...passage.matchAll(/\[\[fc:(\d+)\]\]/g)].map((m) => Number(m[1])));
  const cards = [...all.filter((c) => used.has(c.id)), ...selectFacts(all.filter((c) => !used.has(c.id)), [item.mainKeyword!, ...(brief?.secondary_keywords ?? [])], 20)];
  const prompt = [
    `## Thương hiệu\n${brandContext(db, item.workspaceId).short}`,
    `## Quy tắc viết SEO\n${style.seo || "(chưa có)"}`,
    `## Cụm từ không được dùng\n${style.banned.length ? style.banned.map((b) => `- ${b}`).join("\n") : "- (không có)"}`,
    `## Từ khoá chính\n${item.mainKeyword}`,
    `## Thẻ dữ kiện (id, nội dung, nguồn)\n${cardLines(cards) || "(không có)"}`,
    `## Yêu cầu của chủ bài\n${instruction.trim() || "Viết lại cho tự nhiên, rõ ràng và gọn hơn."}`,
    `## Đoạn cần viết lại\n${passage}`,
  ].join("\n\n");
  const r = await generateText(ai(deps, item, "seo.rewrite"), { tier: "smart", system: REWRITE_SYSTEM, prompt, json: true, timeoutMs: WRITE_TIMEOUT_MS });
  return { text: stripRawHtml(parseJson(r.text, rewriteOutputSchema, "Đoạn viết lại").text.replace(/\r\n/g, "\n")).trim() };
}
