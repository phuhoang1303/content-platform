/**
 * Article -> Sanity `post` fields, written from the real schema of the first workspace's website dataset (read on
 * 2026-11-14 from the 13 existing posts): title/titleEn, excerpt/excerptEn, slug, body (Portable Text,
 * one language per document), categories (references), gradient, isFeatured, isPublished, publishedAt,
 * readTime. There is no meta or FAQ field and no language field.
 *
 * Owner decisions (2026-11-14):
 * - Vietnamese articles copy their title/meta into titleEn/excerptEn (the site uses the En fields for
 *   <title> and the meta description).
 * - "Xuất bản" sets isPublished = true (the site 404s unpublished posts) and publishedAt on first publish.
 * - New posts get the workspace's default category (set in Cài đặt › Kết nối › Sanity).
 * - The FAQ is appended to the body as an H2 "Câu hỏi thường gặp" with H3 questions.
 */
import type { FaqEntry } from "../content/versions";
import { SANITY_POST_PRESET_FULL, type SanityPostFields } from "../workspace-settings";
import { isTextBlock, markdownToPortableText, portableTextToPlain, type PtImage, type PtNode } from "./portable-text";

export const FAQ_HEADING = "Câu hỏi thường gặp";
export const WORDS_PER_MINUTE = 200;

export type PostInput = {
  docId: string;
  title: string;
  metaDescription: string;
  slug: string;
  bodyMd: string;
  faq: FaqEntry[];
  categoryId: string;
  gradient: string;
  now: Date;
  /** Uploaded images (Phase 2c): the cover and body blocks by slot key. */
  images?: PostImages;
};

/** Cover goes to a configured field; body images replace their `[[img:key]]` markers. */
export type PostImages = { coverField: string; cover: PtImageValue | null; body: Map<string, PtImage> };
export type PtImageValue = { _type: "image"; asset: { _type: "reference"; _ref: string } } & Record<string, unknown>;

/** Sanity documents are built from the workspace's field mapping (Cài đặt › Kết nối website). */
export type SanityDoc = Record<string, unknown>;

/** Body + FAQ as Portable Text. In-page #anchor links are unwrapped (the site does not give headings ids yet). */
export function postBody(bodyMd: string, faq: FaqEntry[], images?: Map<string, PtImage>): PtNode[] {
  const faqMd = faq.length ? `\n\n## ${FAQ_HEADING}\n\n${faq.map((f) => `### ${f.q}\n\n${f.a}`).join("\n\n")}` : "";
  return markdownToPortableText(`${bodyMd}${faqMd}`, images).map((b) => {
    if (!isTextBlock(b)) return b;
    const anchors = new Set(b.markDefs.filter((d) => d.href.startsWith("#")).map((d) => d._key));
    if (!anchors.size) return b;
    return { ...b, markDefs: b.markDefs.filter((d) => !anchors.has(d._key)), children: b.children.map((c) => ({ ...c, marks: c.marks.filter((m) => !anchors.has(m)) })) };
  });
}

export function readTimeMinutes(blocks: PtNode[]): number {
  const words = portableTextToPlain(blocks).split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / WORDS_PER_MINUTE));
}

/**
 * Article -> Sanity fields, by the workspace's mapping (2026-11-25; the full preset reproduces the
 * schema the app used before, checked against a golden fixture in the tests):
 * - create: set only when the document is created (Studio may change them later): type, category,
 *   gradient, featured flag;
 * - set: owned by the app and overwritten on every publish: title(s), description(s), slug, body, read
 *   time, visibility flag, cover;
 * - setIfMissing: the first publish date is kept on re-publish.
 * Optional fields that are "" in the mapping are not sent.
 */
export function mapArticleToPost(
  p: PostInput,
  f: SanityPostFields = { ...SANITY_POST_PRESET_FULL },
  opts: { draft?: boolean } = {},
): { create: SanityDoc; set: SanityDoc; setIfMissing: SanityDoc } {
  const body = postBody(p.bodyMd, p.faq, p.images?.body);
  const create: SanityDoc = { _id: p.docId, _type: f.docType };
  if (f.category) {
    const ref = { _type: "reference", _ref: p.categoryId };
    create[f.category] = f.categoryMode === "single" ? (p.categoryId ? ref : undefined) : p.categoryId ? [{ ...ref, _key: "cat0" }] : [];
    if (create[f.category] === undefined) delete create[f.category];
  }
  if (f.gradient && p.gradient) create[f.gradient] = p.gradient;
  if (f.featuredFlag) create[f.featuredFlag] = false;

  const set: SanityDoc = { [f.title]: p.title };
  if (f.titleAlt) set[f.titleAlt] = p.title;
  if (f.excerpt) set[f.excerpt] = p.metaDescription;
  if (f.excerptAlt) set[f.excerptAlt] = p.metaDescription;
  set[f.slug] = { _type: "slug", current: p.slug };
  set[f.body] = body;
  if (f.readTime) set[f.readTime] = readTimeMinutes(body);
  // a draft document is never public anyway; the flag is set on "Xuất bản"
  if (f.visibleFlag) set[f.visibleFlag] = !opts.draft;
  // the cover is app-owned like the body: re-publishing replaces it
  if (p.images?.cover) set[p.images.coverField] = p.images.cover;

  return { create, set, setIfMissing: f.publishedAt && !opts.draft ? { [f.publishedAt]: p.now.toISOString() } : {} };
}

/** Document id for a new post from the workspace's id pattern (default "post-{slug}"). */
export function newPostId(slug: string, pattern: string = SANITY_POST_PRESET_FULL.idPattern): string {
  return pattern.replace("{slug}", slug).slice(0, 120);
}
