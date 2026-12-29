import { z } from "zod";
import { PROVIDER_NAMES, RESEARCH_MODES } from "@/lib/settings";

const text = (max: number) => z.string().trim().max(max, `Tối đa ${max} ký tự`);

/**
 * Brand Profile form (2026-12-05): no "Website" (it lives in Cài đặt › Website as site.baseUrl) and no
 * "Liên hệ" (no prompt or check read it). Those keys are absent on purpose, so saving the form never
 * overwrites the columns that still hold older values.
 */
export const brandProfileSchema = z.object({
  name: text(200).min(1, "Cần nhập tên thương hiệu"),
  tagline: text(300),
  location: text(500),
  description: text(5000),
  targetGuests: text(3000),
  rooms: text(5000),
  seoStyleRules: text(20000),
  socialStyleRules: text(20000),
  bannedPhrases: text(10000),
});
export type BrandProfileInput = z.infer<typeof brandProfileSchema>;

export const BRAND_FIELDS: {
  name: keyof BrandProfileInput;
  label: string;
  multiline?: boolean;
  rows?: number;
  hint?: string;
}[] = [
  { name: "name", label: "Tên thương hiệu" },
  { name: "tagline", label: "Tagline" },
  { name: "location", label: "Địa điểm" },
  { name: "description", label: "Mô tả", multiline: true, rows: 5 },
  { name: "targetGuests", label: "Khách mục tiêu", multiline: true, rows: 3 },
  { name: "rooms", label: "Phòng / sản phẩm", multiline: true, rows: 4 },
  { name: "seoStyleRules", label: "Quy tắc viết SEO", multiline: true, rows: 10 },
  { name: "socialStyleRules", label: "Quy tắc viết social", multiline: true, rows: 10 },
  {
    name: "bannedPhrases",
    label: "Cụm từ cấm",
    multiline: true,
    rows: 8,
    hint: "Mỗi dòng một cụm từ.",
  },
];

export const pillarNameSchema = text(120).min(1, "Cần nhập tên chủ đề");

export const examplePostSchema = z
  .object({
    /** Only social examples are read (social writer); new ones are always social. */
    type: z.literal("social"),
    title: text(200),
    format: text(100),
    body: text(20000),
  })
  .refine((v) => v.body, { message: "Dán nội dung bài mẫu", path: ["body"] });

export const aiSettingsSchema = z.object({
  provider: z.enum(PROVIDER_NAMES),
  monthlyPaidCapUsd: z.coerce
    .number({ message: "Hạn mức phải là số" })
    .min(0, "Hạn mức không được âm")
    .max(10_000, "Hạn mức quá lớn"),
});

/** Cài đặt › Website & liên kết nội bộ (per workspace). Internal links are parsed separately. */
export const workspaceSettingsSchema = z.object({
  siteBaseUrl: z.union([z.literal(""), z.url("URL website không hợp lệ (cần https://...)").max(300)]).transform((v) => v.replace(/\/+$/, "")),
  crawlerName: z.union([
    z.literal(""),
    z.string().regex(/^[A-Za-z][A-Za-z0-9-]{1,40}$/, "Chỉ chữ không dấu, số và dấu gạch ngang, 2-41 ký tự (vd: TenThuongHieuBot)"),
  ]),
  crawlerUrl: z.union([z.literal(""), z.url("URL liên hệ không hợp lệ").max(300)]),
  researchMode: z.enum(RESEARCH_MODES),
});

export type FormState = { ok?: boolean; message?: string; errors?: Record<string, string> };

export function zodErrors(err: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of err.issues) {
    const key = String(issue.path[0] ?? "_");
    out[key] ??= issue.message;
  }
  return out;
}

/** Cài đặt › Kết nối › Facebook (per workspace). The Page token is saved separately as an encrypted secret. */
export const facebookSettingsSchema = z.object({
  pageId: z.union([z.literal(""), z.string().regex(/^\d{5,25}$/, "Page ID chỉ gồm chữ số (xem trong phần Giới thiệu của fanpage)")]),
  apiVersion: z.string().regex(/^v\d{1,3}\.\d$/, "Dạng v27.0"),
  pageName: z.string().trim().max(200, "Quá dài"),
});

const charRangeField = (label: string) =>
  z
    .tuple([z.coerce.number().int().min(20, `${label}: tối thiểu 20`), z.coerce.number().int().max(10_000, `${label}: tối đa 10.000`)])
    .refine(([a, b]) => a < b, `${label}: số đầu phải nhỏ hơn số sau`);

export const socialRulesSchema = z.object({
  khoanh_khac: charRangeField("Khoảnh khắc"),
  goc_nhin: charRangeField("Góc nhìn"),
  tu_bai_seo: charRangeField("Từ bài SEO"),
  maxHashtags: z.coerce.number().int().min(0, "Từ 0 đến 30").max(30, "Từ 0 đến 30"),
  ctaPhrases: z.array(z.string().trim().min(2).max(80)).max(50, "Tối đa 50 cụm"),
  utmTemplate: z.string().trim().max(300, "Quá dài").refine((v) => !v || /^[A-Za-z0-9_.~{}=&%-]+$/.test(v), "Chỉ gồm tham số dạng a=b&c=d, có thể dùng {slug}"),
});

/** Cài đặt › Kết nối › Sanity (per workspace). The token is saved separately as an encrypted secret. */
export const sanitySettingsSchema = z.object({
  projectId: z.union([z.literal(""), z.string().regex(/^[a-z0-9]{4,32}$/, "Project ID chỉ gồm chữ thường và số (vd: abc123xy)")]),
  dataset: z.union([z.literal(""), z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, "Dataset không hợp lệ (vd: production)")]),
  apiVersion: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "API version dạng YYYY-MM-DD")]),
  postPath: z.union([z.literal(""), z.string().regex(/^\/[^\s]*\{slug\}[^\s]*$/, "Bắt đầu bằng / và có {slug}, vd: /blog/{slug}")]),
  categoryId: z.union([z.literal(""), z.string().regex(/^[A-Za-z0-9._-]{1,128}$/, "_id category không hợp lệ")]),
  gradient: z.string().trim().max(120, "Quá dài"),
});
