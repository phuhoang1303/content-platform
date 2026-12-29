/** The SEO brief (content_item.seo_brief) and slug helpers. */
import { z } from "zod";
import { normalizeVi } from "../research/text";
import { SEO_FORMATS } from "./check";

const s = (max: number) => z.string().trim().max(max);
const clip = (max: number) => z.string().trim().transform((v) => v.slice(0, max));
/** Models sometimes return a few more items than asked: keep the first `max` instead of failing. */
const upTo = <T extends z.ZodType>(item: T, max: number) =>
  z
    .array(item)
    .default([])
    .transform((a) => a.slice(0, max));

export const seoBriefSchema = z.object({
  search_intent: clip(400),
  format: z.enum(SEO_FORMATS).catch("listicle"),
  main_keyword: s(120),
  secondary_keywords: upTo(clip(120), 12),
  outline: z
    .array(z.object({ h2: clip(200), h3: upTo(clip(200), 8) }))
    .min(1)
    .transform((a) => a.slice(0, 20)),
  reader_questions: upTo(clip(300), 10),
  gaps: upTo(clip(300), 8),
  /** Facts about the brand to include, taken from the brand profile only. */
  brand_details: upTo(clip(300), 8),
  /** Must be paths from Cài đặt › Website (others are dropped in code). */
  internal_links: upTo(z.object({ path: clip(300), anchor: clip(120) }), 8),
  title: clip(120),
  meta_description: clip(300),
  slug: clip(120),
});
export type SeoBrief = z.infer<typeof seoBriefSchema>;

export function parseBrief(json: string | null): SeoBrief | null {
  if (!json) return null;
  try {
    const r = seoBriefSchema.safeParse(JSON.parse(json));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

/** ASCII, lowercase, hyphenated, at most `max` characters, cut at a word boundary. */
export function slugify(text: string, max = 60): string {
  const base = normalizeVi(text)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (base.length <= max) return base;
  const cut = base.slice(0, max + 1);
  const i = cut.lastIndexOf("-");
  return (i > 20 ? cut.slice(0, i) : base.slice(0, max)).replace(/-+$/g, "");
}

/** A valid slug from the model's suggestion, falling back to the title. */
export function cleanSlug(suggested: string, title: string): string {
  return slugify(suggested) || slugify(title);
}
