/**
 * "Gợi ý thiết lập" (M4b). Claude reads the workspace's brand and setup profile and proposes pillars,
 * keywords, a voice paragraph, banned phrases, image groups and the local/strict switches. Sources are
 * never taken from the model's memory: it only writes search queries; Tavily finds real pages, and
 * each domain is checked (robots.txt, sitemap/RSS, language) before it is shown. Nothing is applied
 * until the owner accepts an item (accept* below).
 */
import { randomUUID } from "node:crypto";
import { and, asc, eq, max } from "drizzle-orm";
import { z } from "zod";
import { generateText, type AiProvider } from "../ai";
import { brandContext } from "../brand-context";
import type { Db } from "../db/client";
import { brandProfile, pillar, setupSuggestion, site, type SetupSuggestion, type SuggestionKind } from "../db/schema";
import { industryLabel } from "../industry";
import { toDomain } from "../library/sites";
import type { TavilyClient } from "../research/tavily";
import { isJunk } from "../research/url-filter";
import { emptySetupProfile, profileBlock } from "../setup-profile";
import {
  getContentProfile,
  getImageGroups,
  getSetupProfile,
  getStrictMode,
  IMAGE_ROLES,
  ownDomainsOf,
  setWorkspaceSetting,
  type ImageGroup,
} from "../workspace-settings";
import { queueSourceChecks } from "./source-checks";

export const SETUP_SUGGEST_JOB = "setup.suggest";
export const LIBRARY_DISCOVER_SOURCES_JOB = "library.discover_sources";
export const MAX_QUERIES = 5;
export const RESULTS_PER_QUERY = 8;
export const MAX_SUGGESTED_SITES = 15;

export class SuggestError extends Error {
  readonly retryable = false;
}

export const SUGGEST_SYSTEM = `Bạn là chuyên gia nội dung giúp thiết lập một workspace viết blog SEO tiếng Việt và bài Facebook cho thương hiệu trong phần "Thương hiệu".
Dựa CHỈ trên thông tin thương hiệu, hồ sơ workspace và hiện trạng được cho, đề xuất:
- pillars: 3-6 chủ đề nội dung lớn (tên ngắn 2-8 từ), khác các chủ đề đã có, tránh các chủ đề "KHÔNG được viết".
- keywords: 5-12 cụm từ khóa người Việt thực sự tìm (2-6 từ), sát khách hàng mục tiêu.
- voice: một đoạn 3-6 câu mô tả giọng văn nên dùng (xưng hô, nhịp câu, điều nên và không nên), hoặc null nếu quy tắc hiện có đã đủ.
- banned: 3-10 cụm từ sáo rỗng hoặc rủi ro nên cấm trong lĩnh vực này, chưa có trong danh sách hiện tại.
- image_groups: các nhóm ảnh nên có (folder: tên thư mục ngắn, role: "room" = ảnh thật của thương hiệu, "area" = ảnh bối cảnh, "stock" = ảnh stock có nguồn; note: thư mục chứa gì), chỉ khi khác nhóm hiện có.
- local_rules: bật khi thương hiệu phục vụ khách tại một khu vực cụ thể.
- strict: bật khi lĩnh vực nhạy cảm (sức khỏe, tài chính, pháp lý, an toàn) hoặc dễ khiến người đọc ra quyết định quan trọng.
- search_queries: 3-${MAX_QUERIES} truy vấn tìm kiếm tiếng Việt (3-8 từ) để tìm các website tin tức, blog, tạp chí uy tín viết thường xuyên về lĩnh vực này. KHÔNG nêu tên website hay URL nào: nguồn sẽ được tìm bằng công cụ tìm kiếm.
Mỗi mục có "reason": một câu ngắn vì sao. Không bịa thông tin về thương hiệu.
Trả về JSON: {"pillars": [{"name","reason"}], "keywords": [{"keyword","reason"}], "voice": {"rules","reason"}|null, "banned": [{"phrase","reason"}], "image_groups": [{"folder","role","note","reason"}], "local_rules": {"enabled","reason"}, "strict": {"enabled","reason"}, "search_queries": string[]}`;

const t = (n: number) => z.string().trim().min(1).max(n);
const reason = z.string().trim().max(300).default("");
export const suggestOutputSchema = z.object({
  pillars: z.array(z.object({ name: t(80), reason })).max(8).default([]),
  keywords: z.array(z.object({ keyword: t(100), reason })).max(15).default([]),
  voice: z.object({ rules: t(1200), reason }).nullable().default(null),
  banned: z.array(z.object({ phrase: z.string().trim().min(2).max(80), reason })).max(12).default([]),
  image_groups: z.array(z.object({ folder: t(100), role: z.enum(IMAGE_ROLES), note: z.string().trim().max(160).default(""), reason })).max(6).default([]),
  local_rules: z.object({ enabled: z.boolean(), reason }).nullable().default(null),
  strict: z.object({ enabled: z.boolean(), reason }).nullable().default(null),
  search_queries: z.array(z.string().trim().min(3).max(120)).max(10).default([]),
});
export type SuggestOutput = z.infer<typeof suggestOutputSchema>;

/** Payload of each kind (also what the owner may edit before accepting). */
export const PAYLOAD_SCHEMAS = {
  pillar: z.object({ name: t(80) }),
  keyword: z.object({ keyword: t(100) }),
  voice: z.object({ rules: t(1200) }),
  banned: z.object({ phrase: z.string().trim().min(2).max(80) }),
  image_group: z.object({ folder: t(100).regex(/^[^\\/:*?"<>|]+$/, "Tên thư mục không hợp lệ"), role: z.enum(IMAGE_ROLES), note: z.string().trim().max(160) }),
  local_rules: z.object({ enabled: z.boolean() }),
  strict: z.object({ enabled: z.boolean() }),
} satisfies Record<SuggestionKind, z.ZodType>;

const norm = (s: string) => s.normalize("NFC").trim().toLowerCase();

export function buildSuggestPrompt(db: Db, workspaceId: number): string {
  const p = getContentProfile(db, workspaceId);
  const bp = db.select().from(brandProfile).where(eq(brandProfile.workspaceId, workspaceId)).get();
  const pillars = db.select({ name: pillar.name }).from(pillar).where(eq(pillar.workspaceId, workspaceId)).orderBy(asc(pillar.sortOrder)).all();
  const groups = getImageGroups(db, workspaceId);
  const brand = brandContext(db, workspaceId);
  return [
    `## Thương hiệu\n${brand.text || brand.short || "(chưa có brand profile)"}`,
    profileBlock(getSetupProfile(db, workspaceId)) ? "" : "## Hồ sơ workspace\n(chưa trả lời bộ câu hỏi thiết lập)",
    `## Lĩnh vực\n${industryLabel(p.industry)}`,
    `## Chủ đề đã có\n${pillars.map((x) => `- ${x.name}`).join("\n") || "- (chưa có)"}`,
    `## Quy tắc viết hiện có (trích)\n${(bp?.socialStyleRules ?? "").slice(0, 1500) || "(chưa có)"}`,
    `## Cụm từ cấm hiện có\n${(bp?.bannedPhrases ?? "").split(/\r?\n/).filter(Boolean).map((l) => `- ${l}`).join("\n") || "- (chưa có)"}`,
    `## Nhóm ảnh hiện có\n${groups.map((g) => `- ${g.folder} (${g.role})`).join("\n")}`,
    `## Hiện trạng quy tắc\nQuy tắc địa phương: ${p.local ? "bật" : "tắt"}. Chế độ chặt: ${getStrictMode(db, workspaceId).enabled ? "bật" : "tắt"}.`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Rows for the owner: only what would change something (an existing pillar or the same switch value is skipped). */
export function suggestionRows(db: Db, workspaceId: number, out: SuggestOutput): { kind: SuggestionKind; payload: object; reason: string }[] {
  const pillars = new Set(db.select({ name: pillar.name }).from(pillar).where(eq(pillar.workspaceId, workspaceId)).all().map((x) => norm(x.name)));
  const keywords = new Set((getSetupProfile(db, workspaceId)?.keywords ?? []).map(norm));
  const banned = new Set((db.select({ b: brandProfile.bannedPhrases }).from(brandProfile).where(eq(brandProfile.workspaceId, workspaceId)).get()?.b ?? "").split(/\r?\n/).map(norm));
  const folders = new Set(getImageGroups(db, workspaceId).map((g) => norm(g.folder)));
  const p = getContentProfile(db, workspaceId);
  const strict = getStrictMode(db, workspaceId).enabled;
  const rows: { kind: SuggestionKind; payload: object; reason: string }[] = [];
  const seen = new Set<string>();
  const push = (kind: SuggestionKind, key: string, payload: object, reason: string) => {
    if (seen.has(`${kind}:${key}`)) return;
    seen.add(`${kind}:${key}`);
    rows.push({ kind, payload, reason });
  };
  for (const x of out.pillars) if (!pillars.has(norm(x.name))) push("pillar", norm(x.name), { name: x.name }, x.reason);
  for (const x of out.keywords) if (!keywords.has(norm(x.keyword))) push("keyword", norm(x.keyword), { keyword: x.keyword }, x.reason);
  if (out.voice) push("voice", "voice", { rules: out.voice.rules }, out.voice.reason);
  for (const x of out.banned) if (!banned.has(norm(x.phrase))) push("banned", norm(x.phrase), { phrase: x.phrase }, x.reason);
  for (const x of out.image_groups) if (!folders.has(norm(x.folder))) push("image_group", norm(x.folder), { folder: x.folder, role: x.role, note: x.note }, x.reason);
  if (out.local_rules && out.local_rules.enabled !== p.local) push("local_rules", "local", { enabled: out.local_rules.enabled }, out.local_rules.reason);
  if (out.strict && out.strict.enabled !== strict) push("strict", "strict", { enabled: out.strict.enabled }, out.strict.reason);
  return rows;
}

export type SuggestDeps = { db: Db; provider?: AiProvider; jobId?: number | null; signal?: AbortSignal };

/** setup.suggest: replaces the pending suggestions with a new run, then queues the source search. */
export async function runSetupSuggest(deps: SuggestDeps, workspaceId: number): Promise<{ runId: string; suggestions: number; queries: string[] }> {
  const { db } = deps;
  const r = await generateText(
    { db, workspaceId, step: "setup.suggest", jobId: deps.jobId, provider: deps.provider, signal: deps.signal },
    { tier: "smart", system: SUGGEST_SYSTEM, prompt: buildSuggestPrompt(db, workspaceId), json: true },
  );
  let out: SuggestOutput;
  try {
    out = suggestOutputSchema.parse(JSON.parse(r.text));
  } catch {
    throw new SuggestError("AI trả về gợi ý không đúng cấu trúc. Hãy bấm Tạo gợi ý lại.");
  }
  const runId = randomUUID();
  const rows = suggestionRows(db, workspaceId, out);
  db.transaction((tx) => {
    tx.delete(setupSuggestion).where(and(eq(setupSuggestion.workspaceId, workspaceId), eq(setupSuggestion.status, "pending"))).run();
    for (const row of rows) tx.insert(setupSuggestion).values({ workspaceId, runId, kind: row.kind, payload: JSON.stringify(row.payload), reason: row.reason.slice(0, 300) }).run();
  });
  const queries = [...new Set(out.search_queries.map((q) => q.trim()))].slice(0, MAX_QUERIES);
  return { runId, suggestions: rows.length, queries };
}

/**
 * library.discover_sources: Tavily searches (real pages only), one candidate per domain, minus junk,
 * the owner's own site and sites already in the library; then a check batch for the worker.
 */
export async function discoverSources(db: Db, workspaceId: number, queries: string[], tavily: TavilyClient): Promise<{ batchId: string | null; candidates: number; searches: number }> {
  const own = ownDomainsOf(db, workspaceId);
  const library = new Set(db.select({ d: site.domain }).from(site).where(eq(site.workspaceId, workspaceId)).all().map((s) => s.d));
  const found = new Map<string, { input: string; query: string }>();
  let searches = 0;
  for (const query of queries.slice(0, MAX_QUERIES)) {
    const res = await tavily.search({ query, maxResults: RESULTS_PER_QUERY });
    searches++;
    for (const hit of res.results) {
      if (isJunk(hit.url, own)) continue;
      const domain = toDomain(hit.url);
      if (!domain || library.has(domain) || found.has(domain)) continue;
      found.set(domain, { input: `https://${domain}/`, query });
      if (found.size >= MAX_SUGGESTED_SITES) break;
    }
    if (found.size >= MAX_SUGGESTED_SITES) break;
  }
  if (!found.size) return { batchId: null, candidates: 0, searches };
  const { batchId } = queueSourceChecks(db, workspaceId, [...found.values()], "suggested");
  return { batchId, candidates: found.size, searches };
}

function loadPending(db: Db, workspaceId: number, id: number): SetupSuggestion {
  const s = db.select().from(setupSuggestion).where(and(eq(setupSuggestion.id, id), eq(setupSuggestion.workspaceId, workspaceId))).get();
  if (!s) throw new SuggestError("Không tìm thấy gợi ý này.");
  if (s.status !== "pending") throw new SuggestError("Gợi ý này đã được xử lý.");
  return s;
}

/**
 * The owner accepts one suggestion (optionally edited): applied through the same settings and rows
 * the Cài đặt screens write. Never called by the worker or the assistant.
 */
export function acceptSuggestion(db: Db, workspaceId: number, id: number, edited?: unknown, now: Date = new Date()): string {
  const s = loadPending(db, workspaceId, id);
  const parsed = PAYLOAD_SCHEMAS[s.kind].safeParse(edited ?? JSON.parse(s.payload));
  if (!parsed.success) throw new SuggestError(parsed.error.issues[0]?.message ?? "Nội dung gợi ý không hợp lệ.");
  const v = parsed.data as Record<string, unknown>;
  let message: string;
  switch (s.kind) {
    case "pillar": {
      const next = (db.select({ m: max(pillar.sortOrder) }).from(pillar).where(eq(pillar.workspaceId, workspaceId)).get()?.m ?? -1) + 1;
      db.insert(pillar).values({ workspaceId, name: String(v.name), sortOrder: next }).onConflictDoNothing().run();
      message = `Đã thêm chủ đề "${v.name}".`;
      break;
    }
    case "keyword": {
      const p = getSetupProfile(db, workspaceId) ?? emptySetupProfile();
      if (!p.keywords.map(norm).includes(norm(String(v.keyword)))) setWorkspaceSetting(db, workspaceId, "profile.setup", { ...p, keywords: [...p.keywords, String(v.keyword)].slice(0, 40) });
      message = `Đã thêm từ khóa "${v.keyword}" vào hồ sơ.`;
      break;
    }
    case "voice": {
      const bp = db.select().from(brandProfile).where(eq(brandProfile.workspaceId, workspaceId)).get();
      if (!bp) throw new SuggestError("Chưa có Brand Profile để thêm giọng văn.");
      const block = `\n\n## Giọng văn (gợi ý đã duyệt ${now.toISOString().slice(0, 10)})\n${String(v.rules)}`;
      db.update(brandProfile)
        .set({ seoStyleRules: `${bp.seoStyleRules.trimEnd()}${block}`.trim(), socialStyleRules: `${bp.socialStyleRules.trimEnd()}${block}`.trim(), updatedAt: now })
        .where(eq(brandProfile.id, bp.id))
        .run();
      message = "Đã thêm đoạn giọng văn vào quy tắc viết SEO và social.";
      break;
    }
    case "banned": {
      const bp = db.select().from(brandProfile).where(eq(brandProfile.workspaceId, workspaceId)).get();
      if (!bp) throw new SuggestError("Chưa có Brand Profile để thêm cụm từ cấm.");
      const lines = bp.bannedPhrases.split(/\r?\n/).filter((l) => l.trim());
      if (!lines.map(norm).includes(norm(String(v.phrase)))) db.update(brandProfile).set({ bannedPhrases: [...lines, String(v.phrase)].join("\n"), updatedAt: now }).where(eq(brandProfile.id, bp.id)).run();
      message = `Đã thêm cụm từ cấm "${v.phrase}".`;
      break;
    }
    case "image_group": {
      const groups = getImageGroups(db, workspaceId);
      const g = v as ImageGroup;
      if (!groups.some((x) => norm(x.folder) === norm(g.folder))) setWorkspaceSetting(db, workspaceId, "images.groups", [...groups, g].slice(0, 12));
      message = `Đã thêm nhóm ảnh "${g.folder}". Tạo thư mục này trong thư mục ảnh rồi bấm Quét lại.`;
      break;
    }
    case "local_rules":
      setWorkspaceSetting(db, workspaceId, "seo.localRules", Boolean(v.enabled));
      message = v.enabled ? "Đã bật quy tắc địa phương." : "Đã tắt quy tắc địa phương.";
      break;
    case "strict":
      setWorkspaceSetting(db, workspaceId, "content.strict", { ...getStrictMode(db, workspaceId), enabled: Boolean(v.enabled) });
      message = v.enabled ? "Đã bật chế độ chặt." : "Đã tắt chế độ chặt.";
      break;
  }
  db.update(setupSuggestion).set({ status: "accepted", payload: JSON.stringify(v), decidedAt: now }).where(eq(setupSuggestion.id, s.id)).run();
  return message;
}

export function rejectSuggestion(db: Db, workspaceId: number, id: number, now: Date = new Date()): void {
  const s = loadPending(db, workspaceId, id);
  db.update(setupSuggestion).set({ status: "rejected", decidedAt: now }).where(eq(setupSuggestion.id, s.id)).run();
}
