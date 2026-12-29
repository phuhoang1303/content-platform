/**
 * Workspace setup profile (M4a): the answers of the "Thiết lập workspace" questions, stored as the
 * `profile.setup` setting and given to every writing prompt as one "Hồ sơ workspace" block. Pure and
 * client-safe. Every field is optional: each step can be skipped and edited later.
 */
import { z } from "zod";

export const OPERATING_MODELS = [
  { key: "tai_cho", label: "Phục vụ khách tại chỗ (cửa hàng, cơ sở)" },
  { key: "online", label: "Chỉ bán hoặc phục vụ online" },
  { key: "ca_hai", label: "Cả tại chỗ và online" },
] as const;
export const SCOPES = [
  { key: "khu_vuc", label: "Một khu vực (quận, thành phố)" },
  { key: "toan_quoc", label: "Toàn quốc" },
  { key: "quoc_te", label: "Cả khách nước ngoài" },
] as const;
export const LANGUAGES = [
  { key: "vi", label: "Tiếng Việt" },
  { key: "en", label: "Tiếng Anh" },
] as const;
export const GOALS = [
  { key: "traffic", label: "Tăng lượt tìm thấy trên Google" },
  { key: "ban_hang", label: "Tăng khách hỏi mua, đặt chỗ" },
  { key: "uy_tin", label: "Xây uy tín chuyên môn" },
  { key: "giu_chan", label: "Giữ chân khách cũ" },
  { key: "thuong_hieu", label: "Kể câu chuyện thương hiệu" },
] as const;
export const TONES = [
  { key: "than_mat", label: "Thân mật, gần gũi" },
  { key: "chuyen_nghiep", label: "Chuyên nghiệp, rõ ràng" },
  { key: "truyen_cam_hung", label: "Truyền cảm hứng" },
  { key: "hai_huoc", label: "Hài hước nhẹ" },
  { key: "tinh_te", label: "Tinh tế, chậm rãi" },
] as const;

const short = (n: number) => z.string().trim().max(n);
const list = (n: number, max = 30) => z.array(z.string().trim().min(1).max(n)).max(max);
const keyOf = <T extends readonly { key: string }[]>(items: T) => z.enum(items.map((i) => i.key) as [T[number]["key"], ...T[number]["key"][]]);

export const setupProfileSchema = z.object({
  /** Step 1: one sentence about the brand (the industry itself is `profile.industry`). */
  summary: short(300).default(""),
  /** Step 2. */
  model: z.union([z.literal(""), keyOf(OPERATING_MODELS)]).default(""),
  scope: z.union([z.literal(""), keyOf(SCOPES)]).default(""),
  scopeNote: short(200).default(""),
  /** Step 3. */
  audience: short(1000).default(""),
  languages: z.array(keyOf(LANGUAGES)).max(2).default([]),
  /** Step 4: keys of GOALS plus the owner's own words. */
  goals: list(120, 10).default([]),
  /** Step 5. */
  seoPerWeek: z.number().int().min(0).max(14).nullable().default(null),
  socialPerWeek: z.number().int().min(0).max(14).nullable().default(null),
  facebook: z.boolean().nullable().default(null),
  /** Step 6. */
  tones: list(80, 8).default([]),
  avoid: short(1000).default(""),
  exampleLinks: list(500, 10).default([]),
  /** Step 7. */
  topicsWant: list(160).default([]),
  topicsAvoid: list(160).default([]),
  /** Step 8: written down only. Fanpages are never fetched (hard rule 3). */
  competitors: list(300, 20).default([]),
  fanpages: list(300, 10).default([]),
  keywords: list(120, 40).default([]),
  /** Step 9 (the groups themselves are `images.groups`). */
  hasImages: z.union([z.literal(""), z.literal("co"), z.literal("chua")]).default(""),
  imagesNote: short(500).default(""),
  /** Steps the owner saved or skipped (1-9), for the progress shown on the screens. */
  done: z.array(z.number().int().min(1).max(9)).max(9).default([]),
  skipped: z.array(z.number().int().min(1).max(9)).max(9).default([]),
});
export type SetupProfile = z.infer<typeof setupProfileSchema>;
/**
 * Core steps (2026-12-05, owner): 1 Khách hàng và phạm vi, 2 Giọng văn, 3 Chủ đề và từ khoá,
 * 4 Số bài mỗi tuần. The rest is one optional "Hoàn thiện sau" group (model, goals, languages,
 * competitors). Fields no code read (fanpage, example links, reference fanpages, images yes/no and
 * note) and the duplicates (industry, summary, audience: they live in Cài đặt and Brand Profile) are no
 * longer asked; the schema still accepts them so older answers keep parsing. Older profiles saved
 * `done` numbers of the former 9 steps; only 1-4 count now.
 */
export const SETUP_STEPS = 4;
export const CORE_STEP_TITLES = ["Khách hàng và phạm vi", "Giọng văn", "Chủ đề và từ khoá", "Số bài mỗi tuần"] as const;

/** Core steps answered (not skipped), counting only 1..SETUP_STEPS. */
export function coreStepsDone(p: SetupProfile | null | undefined): number {
  return p ? new Set(p.done.filter((d) => d >= 1 && d <= SETUP_STEPS)).size : 0;
}

export function emptySetupProfile(): SetupProfile {
  return setupProfileSchema.parse({});
}

const labelOf = (items: readonly { key: string; label: string }[], key: string) => items.find((i) => i.key === key)?.label ?? key;

/**
 * "Hồ sơ workspace" block for prompts: only the answered fields, one line each. Empty string when
 * nothing is answered (so a workspace without a profile sends only its Brand Profile).
 */
export function profileBlock(
  p: SetupProfile | null | undefined,
  /** What the Brand Profile already sends in the same prompt (brandContext): those lines are not repeated. */
  brand: { description?: string; targetGuests?: string } = {},
): string {
  if (!p) return "";
  const lines = [
    p.summary && !brand.description?.trim() && `Mô tả ngắn: ${p.summary}`,
    p.model && `Mô hình hoạt động: ${labelOf(OPERATING_MODELS, p.model)}`,
    (p.scope || p.scopeNote) && `Phạm vi: ${[p.scope && labelOf(SCOPES, p.scope), p.scopeNote].filter(Boolean).join(", ")}`,
    p.audience && !brand.targetGuests?.trim() && `Khách hàng mục tiêu: ${p.audience}`,
    p.languages.length > 0 && `Ngôn ngữ nội dung: ${p.languages.map((l) => labelOf(LANGUAGES, l)).join(", ")}`,
    p.goals.length > 0 && `Mục tiêu nội dung: ${p.goals.map((g) => labelOf(GOALS, g)).join("; ")}`,
    p.tones.length > 0 && `Giọng văn: ${p.tones.map((t) => labelOf(TONES, t)).join("; ")}`,
    p.avoid && `Điều cần tránh khi viết: ${p.avoid}`,
    p.topicsWant.length > 0 && `Chủ đề muốn viết: ${p.topicsWant.join("; ")}`,
    p.topicsAvoid.length > 0 && `Chủ đề KHÔNG được viết: ${p.topicsAvoid.join("; ")}`,
    p.keywords.length > 0 && `Từ khóa quan tâm: ${p.keywords.join("; ")}`,
    p.competitors.length > 0 && `Đối thủ (chỉ để hiểu thị trường, không nhắc tên trong bài): ${p.competitors.join("; ")}`,
  ].filter(Boolean);
  return lines.length ? `Hồ sơ workspace:\n${lines.map((l) => `- ${l}`).join("\n")}` : "";
}

/** True when the owner wants content in a language the app does not write yet (only Vietnamese today). */
export function wantsOtherLanguage(p: SetupProfile | null | undefined): boolean {
  return Boolean(p?.languages.some((l) => l !== "vi"));
}
