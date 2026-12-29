import { z } from "zod";
import { SOCIAL_FORMATS, type SocialFormat } from "@/lib/db/schema";
import type { Vocab } from "@/lib/industry";

/** UI labels; "{brand}" becomes the workspace's brand name (rule 9). Per-workspace formats come in Phase 3. */
const SOCIAL_FORMAT_LABEL_TEMPLATES: Record<SocialFormat, string> = {
  khoanh_khac: "Khoảnh khắc ở {brand}",
  goc_nhin: "Góc nhìn / kiến thức",
  tu_bai_seo: "Từ bài SEO",
};

/** Brand-neutral short names (validation messages). */
export const SOCIAL_FORMAT_SHORT: Record<SocialFormat, string> = {
  khoanh_khac: "khoảnh khắc",
  goc_nhin: "góc nhìn / kiến thức",
  tu_bai_seo: "từ bài SEO",
};

/** Short definitions sent to the planner (full rules live in the brand profile's social style); wording per industry. */
const socialFormatHintTemplates = (v: Vocab): Record<SocialFormat, string> => ({
  khoanh_khac: v.momentHint,
  goc_nhin: v.insightHint,
  tu_bai_seo: "bài chữ kèm link tới một bài SEO cùng tuần, lấy ý từ bài đó (dùng lại chủ đề của bài SEO đó)",
});

const fill = (templates: Record<SocialFormat, string>, brand: string) =>
  Object.fromEntries(Object.entries(templates).map(([k, v]) => [k, v.replaceAll("{brand}", brand)])) as Record<SocialFormat, string>;

export function socialFormatLabels(brandName: string): Record<SocialFormat, string> {
  return fill(SOCIAL_FORMAT_LABEL_TEMPLATES, brandName);
}

export function socialFormatHints(brandName: string, v: Vocab): Record<SocialFormat, string> {
  return fill(socialFormatHintTemplates(v), brandName);
}

export const weekConfigSchema = z
  .object({
    seo: z
      .array(z.object({ pillarId: z.number().int(), count: z.number().int().min(1).max(7) }))
      .max(5)
      .default([]),
    social: z
      .object({
        count: z.number().int().min(0).max(14),
        mix: z.object({
          khoanh_khac: z.number().int().min(0).max(14),
          goc_nhin: z.number().int().min(0).max(14),
          tu_bai_seo: z.number().int().min(0).max(14),
        }),
      })
      .default({ count: 4, mix: { khoanh_khac: 2, goc_nhin: 1, tu_bai_seo: 1 } }),
    targetKeywords: z.array(z.string().trim().min(1).max(120)).max(20).default([]),
    notes: z.string().trim().max(3000).default(""),
  })
  .superRefine((c, ctx) => {
    const mixSum = SOCIAL_FORMATS.reduce((s, f) => s + c.social.mix[f], 0);
    if (mixSum !== c.social.count) {
      ctx.addIssue({ code: "custom", path: ["social"], message: `Tổng định dạng social (${mixSum}) phải bằng số bài social (${c.social.count}).` });
    }
    const seoTotal = c.seo.reduce((s, x) => s + x.count, 0);
    if (c.social.mix.tu_bai_seo > seoTotal) {
      ctx.addIssue({ code: "custom", path: ["social"], message: "Mỗi bài \"từ bài SEO\" cần một bài SEO cùng tuần." });
    }
    const ids = c.seo.map((s) => s.pillarId);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: "custom", path: ["seo"], message: "Mỗi chủ đề chỉ chọn một lần." });
    }
    if (seoTotal + c.social.count === 0) {
      ctx.addIssue({ code: "custom", path: ["seo"], message: "Cần ít nhất một bài." });
    }
  });

export type WeekConfig = z.infer<typeof weekConfigSchema>;

/**
 * Default: 2 SEO across the first 2 pillars (1 each), 4 social (2 khoảnh khắc, 1 góc nhìn, 1 từ bài SEO).
 * The setup answers (bài SEO / bài Facebook mỗi tuần) replace the two counts when given (M5).
 */
export function defaultWeekConfig(pillarIds: number[], perWeek: { seo?: number | null; social?: number | null } = {}): WeekConfig {
  const seo: { pillarId: number; count: number }[] = perWeek.seo == null ? pillarIds.slice(0, 2).map((pillarId) => ({ pillarId, count: 1 })) : [];
  const seoWanted = perWeek.seo == null ? 0 : Math.max(0, Math.min(perWeek.seo, 14));
  for (let i = 0; i < seoWanted && pillarIds.length; i++) {
    const pillarId = pillarIds[i % pillarIds.length];
    const row = seo.find((s) => s.pillarId === pillarId);
    if (row) row.count = Math.min(7, row.count + 1);
    else seo.push({ pillarId, count: 1 });
  }
  const socialCount = Math.max(0, Math.min(perWeek.social ?? 4, 14));
  const fromSeo = socialCount > 0 && seo.length ? 1 : 0;
  const rest = socialCount - fromSeo;
  return {
    seo,
    social: { count: socialCount, mix: { khoanh_khac: Math.ceil(rest / 2), goc_nhin: Math.floor(rest / 2), tu_bai_seo: fromSeo } },
    targetKeywords: [],
    notes: "",
  };
}

export function parseWeekConfig(json: string, pillarIds: number[]): WeekConfig {
  try {
    const r = weekConfigSchema.safeParse(JSON.parse(json));
    if (r.success && (r.data.seo.length || r.data.social.count)) return r.data;
  } catch {
    /* fall through */
  }
  return defaultWeekConfig(pillarIds);
}
