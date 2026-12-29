import { and, asc, count, eq } from "drizzle-orm";
import { z } from "zod";
import { AiError, generateText, type AiProvider } from "../ai";
import type { Db } from "../db/client";
import {
  contentItem,
  EXCERPT_MAX,
  factCard,
  pillar,
  researchPack,
  site,
  source,
  weekPlan,
  type FactCardKind,
  type ResearchPack,
  type SourceDiscovery,
} from "../db/schema";
import { brandContext } from "../brand-context";
import { saveFingerprint } from "../content/fingerprint";
import type { ResearchMode } from "../settings";
import { crawlerUserAgent, getContentProfile, getResearchMode, getSetupProfile, getStrictMode, ownDomainsOf } from "../workspace-settings";
import { profileBlock } from "../setup-profile";
import { LOCAL_TEXT } from "../industry";
import { MAX_PER_SITE, searchLibrary } from "../library/search";
import { siteIdForUrl } from "../library/sites";
import { PoliteFetcher } from "../web/fetcher";
import { packCoverage } from "./coverage";
import {
  createReadabilityExtractor,
  createTavilyExtractor,
  withExtractorLogging,
  type ExtractedPage,
  type Extractor,
} from "./extractor";
import { summarisePage, type PageSummary } from "./summarise";
import type { TavilyClient } from "./tavily";
import { withTavilyLogging } from "./tavily-usage";
import { cardExpiresAt, copySourceToPack, findReusableSource } from "./reuse";
import { plainText } from "./text";
import { domainOf, isSocialOrVideo, normalizeUrl, rankCandidates, type Candidate } from "./url-filter";

export const MIN_SOURCES_DONE = 8;
export const MAX_SOURCES = 15;
export const RESULTS_PER_QUERY = 8;
export const EXTRACT_BATCH = 5;
export const TOPUP_PAGES = 5;
export const PASTED_PRIORITY = 100;
/** library_first: this many relevant library candidates means no Tavily search at all. */
export const LIBRARY_ENOUGH = 10;
/** When Tavily tops up, aim for this many candidates in total (buffer for unreadable pages). */
export const TAVILY_TOPUP_TARGET = 12;
const SUMMARISE_CONCURRENCY = 3;

export type ResearchDeps = {
  db: Db;
  /** Raw client; the pipeline wraps it so every call is logged to ai_usage. */
  tavily: TavilyClient;
  provider?: AiProvider;
  jobId?: number | null;
  signal?: AbortSignal;
  /** Defaults to the Cài đặt setting (library_first). */
  mode?: ResearchMode;
  /** Own extractor (tests inject a fake); defaults to readability over PoliteFetcher. */
  readability?: Extractor;
  /** Add domains of new sources to the library as pending (default true). */
  autoAddSites?: boolean;
};

/** Error with a Vietnamese message that should not be retried by the job runner. */
export class ResearchError extends Error {
  readonly retryable = false;
}

type PackContext = {
  pack: ResearchPack;
  pillarName: string;
  topics: string[];
  keywords: string[];
  ownDomains: string[];
  focus: string;
  /** One line about the workspace's brand, for query prompts. */
  brand: string;
};

export function loadPackContext(db: Db, packId: number): PackContext {
  const pack = db.select().from(researchPack).where(eq(researchPack.id, packId)).get();
  if (!pack) throw new ResearchError(`Không tìm thấy gói research #${packId}.`);
  const p = db.select().from(pillar).where(eq(pillar.id, pack.pillarId)).get();
  const plan = db.select().from(weekPlan).where(eq(weekPlan.id, pack.weekPlanId)).get();
  const items = db
    .select()
    .from(contentItem)
    .where(and(eq(contentItem.weekPlanId, pack.weekPlanId), eq(contentItem.pillarId, pack.pillarId)))
    .orderBy(asc(contentItem.sortOrder))
    .all();
  const seo = items.filter((i) => i.type === "seo");
  const topics = (seo.length ? seo : items).map((i) => i.topic).filter(Boolean);
  const keywords = seo.map((i) => i.mainKeyword ?? "").filter(Boolean);
  let configKeywords: string[] = [];
  try {
    const cfg = JSON.parse(plan?.config ?? "{}") as { targetKeywords?: unknown };
    if (Array.isArray(cfg.targetKeywords)) configKeywords = cfg.targetKeywords.map(String);
  } catch {
    /* ignore */
  }
  const pillarName = p?.name ?? "";
  return {
    pack,
    pillarName,
    topics,
    keywords: [...new Set([...keywords, ...configKeywords])],
    ownDomains: ownDomainsOf(db, pack.workspaceId),
    focus: [pillarName, ...topics].filter(Boolean).join(" · "),
    brand: brandContext(db, pack.workspaceId).short,
  };
}

const queriesSchema = z.object({ queries: z.array(z.string().trim().min(3).max(150)).min(1) });

export const queriesSystem = (local: boolean) => `${LOCAL_TEXT[local ? "on" : "off"].queriesIntro}
Viết 3 đến 4 truy vấn ngắn (3-8 từ), mỗi truy vấn một góc khác nhau, bao phủ các chủ đề và từ khoá được cho. Ưu tiên cách người Việt thực sự gõ tìm kiếm. Không dùng dấu ngoặc kép hay toán tử.
Trả về JSON: {"queries": string[]}`;

/** Local wording (local rule on). */
export const QUERIES_SYSTEM = queriesSystem(true);

/** The setup profile (M4a) under the query prompt; empty for a workspace without one. */
function profileLines(db: Db, workspaceId: number): string {
  const block = profileBlock(getSetupProfile(db, workspaceId));
  return block ? `\n${block}` : "";
}

async function generateQueries(deps: ResearchDeps, ctx: PackContext): Promise<string[]> {
  const prompt = `Thương hiệu: ${ctx.brand}
Chủ đề (pillar): ${ctx.pillarName}
Các bài SEO tuần này: ${ctx.topics.join("; ") || "(chưa có)"}
Từ khoá: ${ctx.keywords.join("; ") || "(không có)"}${profileLines(deps.db, ctx.pack.workspaceId)}`;
  const r = await generateText(
    {
      db: deps.db,
      workspaceId: ctx.pack.workspaceId,
      step: "research.queries",
      jobId: deps.jobId,
      provider: deps.provider,
      signal: deps.signal,
    },
    { tier: "fast", system: queriesSystem(getContentProfile(deps.db, ctx.pack.workspaceId).local), prompt, json: true },
  );
  const parsed = queriesSchema.safeParse(JSON.parse(r.text));
  const fromAi = [...new Set(parsed.success ? parsed.data.queries : [])];
  // Pad with keywords/topics only when the model gave fewer than 3 queries.
  const fallback = [...ctx.keywords, ...ctx.topics, ctx.pillarName].filter(Boolean);
  const out = (fromAi.length >= 3 ? fromAi : [...new Set([...fromAi, ...fallback])].slice(0, 3)).slice(0, 4);
  if (out.length === 0) throw new ResearchError("Không tạo được truy vấn tìm kiếm cho gói này.");
  return out;
}

function packUrls(db: Db, packId: number): Set<string> {
  return new Set(
    db
      .select({ url: source.url })
      .from(source)
      .where(eq(source.researchPackId, packId))
      .all()
      .map((r) => r.url),
  );
}

export function countPackSources(db: Db, packId: number, discovery?: SourceDiscovery): number {
  return (
    db
      .select({ n: count() })
      .from(source)
      .where(and(eq(source.researchPackId, packId), discovery ? eq(source.discovery, discovery) : undefined))
      .get()?.n ?? 0
  );
}

function excerptOf(text: string): string {
  return plainText(text).slice(0, EXCERPT_MAX);
}

/** Saves one source and its cards. Returns false if the URL is already in the pack. */
function saveSource(
  db: Db,
  pack: ResearchPack,
  page: {
    url: string;
    title: string;
    rawText: string;
    origin: "auto" | "pasted";
    priority: number;
    discovery: SourceDiscovery;
    siteId: number | null;
  },
  s: PageSummary,
): boolean {
  const fetchedAt = new Date();
  // strict mode (sensitive fields): a fact from a site the owner has not marked trusted needs a check
  const untrusted =
    getStrictMode(db, pack.workspaceId).enabled &&
    !(page.siteId && db.select({ status: site.status }).from(site).where(eq(site.id, page.siteId)).get()?.status === "trusted");
  return db.transaction((tx) => {
    const row = tx
      .insert(source)
      .values({
        workspaceId: pack.workspaceId,
        researchPackId: pack.id,
        url: page.url,
        title: (s.title || page.title || page.url).slice(0, 300),
        domain: domainOf(page.url),
        origin: page.origin,
        priority: page.priority,
        summary: s.summary,
        excerpt: excerptOf(page.rawText),
        fetchedAt,
        discovery: page.discovery,
        siteId: page.siteId,
      })
      .onConflictDoNothing()
      .returning({ id: source.id })
      .get();
    if (!row) return false;
    const base = { workspaceId: pack.workspaceId, researchPackId: pack.id, sourceId: row.id };
    const card = (kind: FactCardKind, text: string, needsCheck: boolean) => ({
      ...base,
      kind,
      text,
      needsCheck,
      expiresAt: cardExpiresAt(fetchedAt, needsCheck),
    });
    const cards = [
      ...s.facts.map((f) => card("fact", f.text, f.needs_check || untrusted)),
      ...s.questions.map((q) => card("question", q, false)),
      ...(s.outline.length ? [card("outline", s.outline.join("\n"), false)] : []),
      ...s.gaps.map((g) => card("gap", g, false)),
    ];
    if (cards.length) tx.insert(factCard).values(cards).run();
    // Shingle hashes for the overlap check; the page text itself is not stored.
    saveFingerprint(tx as unknown as Db, pack.workspaceId, row.id, page.rawText);
    return true;
  });
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

/** Errors that mean "stop the whole job" rather than "skip this page". */
function isFatal(err: unknown): boolean {
  if (err instanceof AiError) return err.code !== "bad_output" && !err.retryable;
  return Boolean(err && typeof err === "object" && "retryable" in err && (err as { retryable: boolean }).retryable === false);
}

function saveCandidates(db: Db, packId: number, candidates: Candidate[]) {
  db.update(researchPack)
    .set({ candidates: JSON.stringify(candidates), updatedAt: new Date() })
    .where(eq(researchPack.id, packId))
    .run();
}

/**
 * Turns pending candidates into sources:
 * 1. URLs already in the pack are skipped; URLs extracted in the last 30 days are copied (no fetch).
 * 2. The rest are extracted in batches of 5: our readability extractor first (library_first), Tavily
 *    extract as fallback. Automatic candidates never fall back to Tavily when robots.txt forbids us.
 * 3. Each page is summarised (raw text discarded right after); candidate states are persisted after
 *    every batch so a retry resumes.
 */
async function processCandidates(
  deps: ResearchDeps,
  ctx: PackContext,
  ex: Extractors,
  candidates: Candidate[],
  origin: "auto" | "pasted",
): Promise<{ saved: number; extracted: number; reused: number; failed: number; library: number }> {
  let saved = 0;
  let failed = 0;
  let reused = 0;
  let library = 0;
  const known = packUrls(deps.db, ctx.pack.id);
  for (const c of candidates) if (c.state === "pending" && known.has(c.url)) c.state = "done";

  // URLs extracted in the last 30 days are copied from the earlier extraction: no fetch, no AI call.
  const priority = origin === "pasted" ? PASTED_PRIORITY : 0;
  for (const c of candidates) {
    if (c.state !== "pending") continue;
    const prev = findReusableSource(deps.db, ctx.pack.workspaceId, c.url, ctx.pack.id);
    if (prev && copySourceToPack(deps.db, ctx.pack, prev, { origin, priority })) {
      Object.assign(c, { state: "done", reused: true });
      reused++;
      if (prev.discovery === "library") library++;
    }
  }
  if (reused) saveCandidates(deps.db, ctx.pack.id, candidates);

  const pending = candidates.filter((c) => c.state === "pending");
  for (let i = 0; i < pending.length; i += EXTRACT_BATCH) {
    const batch = pending.slice(i, i + EXTRACT_BATCH);
    const pages = await extractBatch(ex, batch, origin);
    await mapLimit(pages, SUMMARISE_CONCURRENCY, async (page) => {
      const c = batch.find((b) => b.url === page.url);
      if (!c) return;
      try {
        const summary = await summarisePage(
          { db: deps.db, workspaceId: ctx.pack.workspaceId, jobId: deps.jobId, provider: deps.provider, signal: deps.signal },
          { url: page.url, title: page.title || c.title, text: page.rawContent, focus: ctx.focus },
        );
        if (!summary.summary && summary.facts.length === 0) {
          Object.assign(c, { state: "failed", error: "không có dữ kiện" });
          failed++;
          return;
        }
        const discovery: SourceDiscovery = c.discovery ?? (origin === "pasted" ? "pasted" : "tavily");
        // Every domain that yields a source joins the library (as pending if new).
        const siteId = c.siteId ?? siteIdForUrl(deps.db, ctx.pack.workspaceId, c.url, deps.autoAddSites !== false);
        const ok = saveSource(
          deps.db,
          ctx.pack,
          { url: c.url, title: page.title || c.title, rawText: page.rawContent, origin, priority, discovery, siteId },
          summary,
        );
        c.state = "done";
        if (ok) {
          saved++;
          if (discovery === "library") library++;
        }
      } catch (err) {
        if (isFatal(err)) throw err;
        Object.assign(c, { state: "failed", error: (err as Error).message.slice(0, 200) });
        failed++;
      }
    });
    for (const c of batch) if (c.state === "pending") Object.assign(c, { state: "failed", error: c.error ?? "không có nội dung" });
    failed += batch.filter((c) => c.state === "failed").length;
    saveCandidates(deps.db, ctx.pack.id, candidates);
  }
  return { saved: saved + reused, extracted: saved, reused, failed, library };
}

type Extractors = { primary: Extractor; fallback: Extractor | null };

/** Primary extractor, then the fallback for failures (never for robots.txt refusals of automatic URLs). */
async function extractBatch(ex: Extractors, batch: Candidate[], origin: "auto" | "pasted"): Promise<ExtractedPage[]> {
  const first = await ex.primary.extract(batch.map((c) => c.url));
  const pages = [...first.results];
  const retry: string[] = [];
  for (const f of first.failed) {
    const c = batch.find((b) => b.url === f.url);
    if (c) Object.assign(c, { error: f.error.slice(0, 200) });
    const robotsRefused = f.code === "robots_disallowed";
    if (ex.fallback && (!robotsRefused || origin === "pasted")) retry.push(f.url);
    else if (c) c.state = "failed";
  }
  if (retry.length && ex.fallback) {
    const second = await ex.fallback.extract(retry);
    pages.push(...second.results);
    for (const f of second.failed) {
      const c = batch.find((b) => b.url === f.url);
      if (c) Object.assign(c, { state: "failed", error: f.error.slice(0, 200) });
    }
  }
  return pages;
}

function extractorsFor(deps: ResearchDeps, mode: ResearchMode, tavily: TavilyClient, ctx: PackContext, step: string): Extractors {
  const tavilyEx = createTavilyExtractor(tavily);
  if (mode === "tavily_only") return { primary: tavilyEx, fallback: null };
  const readability = withExtractorLogging(deps.readability ?? createReadabilityExtractor(new PoliteFetcher({ userAgent: crawlerUserAgent(deps.db, ctx.pack.workspaceId) })), {
    db: deps.db,
    workspaceId: ctx.pack.workspaceId,
    step,
    jobId: deps.jobId,
  });
  return { primary: readability, fallback: tavilyEx };
}

/** Relevant library candidates for the queries, merged by URL, at most 3 per site, best first. */
export function libraryCandidates(
  db: Db,
  workspaceId: number,
  queries: string[],
  opts: { exclude: Iterable<string>; limit: number },
): Candidate[] {
  const exclude = new Set(opts.exclude);
  const best = new Map<string, Candidate & { siteKey: number }>();
  for (const q of queries) {
    for (const h of searchLibrary(db, workspaceId, q, { limit: 30, excludeUrls: exclude })) {
      if (!h.relevant) continue;
      const cur = best.get(h.url);
      if (!cur || h.score > cur.score) {
        best.set(h.url, { url: h.url, title: h.title, score: h.score, state: "pending", discovery: "library", siteId: h.siteId, siteKey: h.siteId });
      }
    }
  }
  const perSite = new Map<number, number>();
  const out: Candidate[] = [];
  for (const c of [...best.values()].sort((a, b) => b.score - a.score)) {
    const n = perSite.get(c.siteKey) ?? 0;
    if (n >= MAX_PER_SITE) continue;
    perSite.set(c.siteKey, n + 1);
    const { siteKey: _drop, ...cand } = c;
    void _drop;
    out.push(cand);
    if (out.length >= opts.limit) break;
  }
  return out;
}

export type PackResult = {
  status: "done" | "failed";
  sources: number;
  queries: string[];
  message: string;
  fromLibrary: number;
  tavilySearches: number;
};

/**
 * research.pack. library_first: library search for every query; if it yields at least 10 relevant
 * candidates only those are used, otherwise Tavily search tops up the shortfall query by query.
 * tavily_only: the Phase 1 flow. Resumable: saved candidates are reused on retries.
 */
export async function runResearchPack(
  deps: ResearchDeps,
  packId: number,
  opts: { fresh?: boolean } = {},
): Promise<PackResult> {
  const ctx = loadPackContext(deps.db, packId);
  const mode = deps.mode ?? getResearchMode(deps.db, ctx.pack.workspaceId);
  const tavily = withTavilyLogging(deps.tavily, {
    db: deps.db,
    workspaceId: ctx.pack.workspaceId,
    step: "research.pack",
    jobId: deps.jobId,
  });
  deps.db
    .update(researchPack)
    .set({ status: "running", error: null, updatedAt: new Date() })
    .where(eq(researchPack.id, packId))
    .run();

  let queries: string[] = JSON.parse(ctx.pack.queries);
  let candidates: Candidate[] = JSON.parse(ctx.pack.candidates);
  let tavilySearches = 0;

  if (opts.fresh || queries.length === 0) {
    queries = await generateQueries(deps, ctx);
    deps.db.update(researchPack).set({ queries: JSON.stringify(queries) }).where(eq(researchPack.id, packId)).run();
  }

  if (opts.fresh || candidates.length === 0) {
    const have = countPackSources(deps.db, packId);
    const want = Math.max(TOPUP_PAGES, MAX_SOURCES - have);
    const exclude = () => [...packUrls(deps.db, packId), ...candidates.map((c) => c.url)];
    let fresh: Candidate[] = [];
    if (mode === "library_first") {
      fresh = libraryCandidates(deps.db, ctx.pack.workspaceId, queries, { exclude: exclude(), limit: want });
    }
    if (mode === "tavily_only" || fresh.length < LIBRARY_ENOUGH) {
      // Top up with Tavily search, one query at a time, stopping once the target is reached.
      const target = mode === "tavily_only" ? want : Math.min(want, Math.max(LIBRARY_ENOUGH, TAVILY_TOPUP_TARGET) - fresh.length);
      const sets = [];
      for (const q of queries) {
        sets.push((await tavily.search({ query: q, maxResults: RESULTS_PER_QUERY })).results);
        tavilySearches++;
        const ranked = rankCandidates(sets, {
          ownDomains: ctx.ownDomains,
          exclude: [...exclude(), ...fresh.map((c) => c.url)],
          limit: target,
        });
        if (mode === "library_first" && ranked.length >= target) break;
      }
      const fromTavily = rankCandidates(sets, {
        ownDomains: ctx.ownDomains,
        exclude: [...exclude(), ...fresh.map((c) => c.url)],
        limit: target,
      }).map((c) => ({ ...c, discovery: "tavily" as const }));
      fresh = [...fresh, ...fromTavily];
    }
    candidates = [...candidates, ...fresh];
    saveCandidates(deps.db, packId, candidates);
  }

  const ex = extractorsFor(deps, mode, tavily, ctx, "research.pack");
  await processCandidates(deps, ctx, ex, candidates, "auto");

  const sources = countPackSources(deps.db, packId);
  const fromLibrary = countPackSources(deps.db, packId, "library");
  const done = sources >= MIN_SOURCES_DONE;
  const message = done
    ? `Xong: ${sources} nguồn (${fromLibrary} từ thư viện).`
    : `Chỉ lấy được ${sources}/${MIN_SOURCES_DONE} nguồn cần thiết. Thử "Chạy lại" để tìm thêm hoặc dán URL.`;
  deps.db
    .update(researchPack)
    .set({ status: done ? "done" : "failed", error: done ? null : message, updatedAt: new Date() })
    .where(eq(researchPack.id, packId))
    .run();
  if (!done) throw new ResearchError(message);
  return { status: "done", sources, queries, message, fromLibrary, tavilySearches };
}

/** research.source: one pasted URL, high priority. Social URLs only if an extractor returns text. */
export async function runPastedSource(deps: ResearchDeps, packId: number, rawUrl: string) {
  const ctx = loadPackContext(deps.db, packId);
  const url = normalizeUrl(rawUrl);
  if (!url) throw new ResearchError("URL không hợp lệ.");
  if (packUrls(deps.db, packId).has(url)) return { url, added: false, message: "URL này đã có trong gói." };

  const tavily = withTavilyLogging(deps.tavily, {
    db: deps.db,
    workspaceId: ctx.pack.workspaceId,
    step: "research.source",
    jobId: deps.jobId,
  });
  const mode = deps.mode ?? getResearchMode(deps.db, ctx.pack.workspaceId);
  const c: Candidate = { url, title: "", score: 1, state: "pending", discovery: "pasted" };
  const r = await processCandidates(deps, ctx, extractorsFor(deps, mode, tavily, ctx, "research.source"), [c], "pasted");
  if (!r.saved) {
    throw new ResearchError(
      isSocialOrVideo(url)
        ? "Không đọc được nội dung URL mạng xã hội này. Chúng mình không lấy nội dung mạng xã hội bằng cách khác."
        : `Không đọc được nội dung URL này${c.error ? ` (${c.error})` : ""}.`,
    );
  }
  const sources = countPackSources(deps.db, packId);
  const pack = deps.db.select().from(researchPack).where(eq(researchPack.id, packId)).get();
  if (pack?.status === "failed" && sources >= MIN_SOURCES_DONE) {
    deps.db.update(researchPack).set({ status: "done", error: null }).where(eq(researchPack.id, packId)).run();
  }
  return {
    url,
    added: true,
    reused: r.reused > 0,
    message: r.reused ? "Đã thêm nguồn (dùng lại bản extract trong 30 ngày qua)." : "Đã thêm nguồn.",
  };
}

/** research.topup: library first, then one Tavily query for the rest; up to 5 new pages. */
export async function runTopup(deps: ResearchDeps, packId: number, keyword: string) {
  const ctx = loadPackContext(deps.db, packId);
  const mode = deps.mode ?? getResearchMode(deps.db, ctx.pack.workspaceId);
  const tavily = withTavilyLogging(deps.tavily, {
    db: deps.db,
    workspaceId: ctx.pack.workspaceId,
    step: "research.topup",
    jobId: deps.jobId,
  });
  const before = packCoverage(deps.db, packId, keyword);
  const existing: Candidate[] = JSON.parse(ctx.pack.candidates);
  const exclude = [...packUrls(deps.db, packId), ...existing.map((c) => c.url)];
  let fresh =
    mode === "library_first" ? libraryCandidates(deps.db, ctx.pack.workspaceId, [keyword], { exclude, limit: TOPUP_PAGES }) : [];
  if (fresh.length < TOPUP_PAGES) {
    const found = await tavily.search({ query: keyword, maxResults: RESULTS_PER_QUERY });
    fresh = [
      ...fresh,
      ...rankCandidates([found.results], {
        ownDomains: ctx.ownDomains,
        exclude: [...exclude, ...fresh.map((c) => c.url)],
        limit: TOPUP_PAGES - fresh.length,
      }).map((c) => ({ ...c, discovery: "tavily" as const })),
    ];
  }
  const all = [...existing, ...fresh];
  saveCandidates(deps.db, packId, all);
  const r = await processCandidates(
    deps,
    { ...ctx, focus: `${ctx.focus} · ${keyword}` },
    extractorsFor(deps, mode, tavily, ctx, "research.topup"),
    all,
    "auto",
  );
  return { keyword, added: r.saved, reused: r.reused, coverageBefore: before, coverageAfter: packCoverage(deps.db, packId, keyword) };
}
