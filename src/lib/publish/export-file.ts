/**
 * export-file adapter (Phase 2 section 5): a zip with `<slug>.md` (YAML front matter + Markdown body)
 * and `<slug>.html` (standalone page with Article + FAQ JSON-LD). Works without Sanity. Fact markers are
 * stripped; the sources the article used are listed in the front matter. Does not change the status.
 */
import { and, eq } from "drizzle-orm";
import { zipSync, strToU8 } from "fflate";
import MarkdownIt from "markdown-it";
import { brandContext } from "../brand-context";
import { extractFactMarkers, stripFactMarkers } from "../content/fact-markers";
import { citedText, snapshotOf, type FaqEntry } from "../content/versions";
import type { Db } from "../db/client";
import { contentFactRef, contentItem, factCard, source } from "../db/schema";
import { slugify } from "../seo/brief";
import { image as imageTable, type Image } from "../db/schema";
import { readImageFile, type ReadFileFn } from "../images/scan";
import { imageBlockers, imageMarkerKeys, listSlots } from "../images/slots";
import { prepareForUpload } from "./sanity-assets";

export type ExportBundle = { slug: string; zipName: string; files: { name: string; content: string | Uint8Array }[] };

export type ExportImage = { slotKey: string; role: "cover" | "body"; file: string; alt: string; credit: string | null; bytes: Uint8Array };

const imageCredit = (img: Image): string | null =>
  img.source === "stock" && img.creditAuthor ? `Ảnh: ${img.creditAuthor} / ${img.creditSource === "unsplash" ? "Unsplash" : "Pexels"}` : null;

/** Approved images of the article, resized like the Sanity upload, named in reading order. */
async function exportImages(db: Db, workspaceId: number, itemId: number, bodyMd: string, readFile?: ReadFileFn): Promise<ExportImage[]> {
  const keys = imageMarkerKeys(bodyMd);
  const slots = listSlots(db, workspaceId, itemId).filter((s) => s.status === "approved" && s.selectedImageId && (s.role === "cover" || keys.includes(s.slotKey)));
  const ordered = [...slots].sort((a, b) => (a.role === "cover" ? -1 : keys.indexOf(a.slotKey)) - (b.role === "cover" ? -1 : keys.indexOf(b.slotKey)));
  const out: ExportImage[] = [];
  let n = 0;
  for (const s of ordered) {
    const img = db.select().from(imageTable).where(and(eq(imageTable.id, s.selectedImageId as number), eq(imageTable.workspaceId, workspaceId))).get();
    if (!img) continue;
    const bytes = await prepareForUpload(await readImageFile(db, workspaceId, img, readFile));
    const file = s.role === "cover" ? "images/anh-bia.jpg" : `images/anh-${String(++n).padStart(2, "0")}.jpg`;
    out.push({ slotKey: s.slotKey, role: s.role, file, alt: s.alt, credit: imageCredit(img), bytes: new Uint8Array(bytes) });
  }
  return out;
}

const mdEsc = (s: string) => s.replace(/[[\]]/g, "");

/** Replaces `[[img:key]]` lines with Markdown images (and a credit line for stock). */
export function withImageMarkdown(bodyMd: string, images: ExportImage[]): string {
  const byKey = new Map(images.filter((i) => i.role === "body").map((i) => [i.slotKey, i]));
  return bodyMd
    .replace(/^[ \t]*\[\[img:([a-z0-9-]{1,40})\]\][ \t]*$/gm, (_m, key: string) => {
      const i = byKey.get(key);
      return i ? `![${mdEsc(i.alt)}](${i.file})${i.credit ? `\n\n*${i.credit}*` : ""}` : "";
    })
    .replace(/\n{3,}/g, "\n\n");
}

const md = new MarkdownIt({ html: false, linkify: false, typographer: false });
// Headings get ids (slug of their text) so table-of-contents links like (#ten-muc) resolve.
md.renderer.rules.heading_open = (tokens, idx, options, _env, self) => {
  const text = tokens[idx + 1]?.content ?? "";
  const id = slugify(text, 80);
  if (id) tokens[idx].attrSet("id", id);
  return self.renderToken(tokens, idx, options);
};

/** Article body Markdown -> HTML (raw HTML in the Markdown is escaped, not rendered). */
export function markdownToHtml(markdown: string): string {
  return md.render(markdown);
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** JSON that is safe inside <script>. */
const jsonForScript = (v: unknown) => JSON.stringify(v, null, 2).replace(/</g, "\\u003c");
/** A YAML double-quoted scalar (JSON string syntax is valid YAML). */
const y = (s: string) => JSON.stringify(s);

export function frontMatter(p: {
  title: string;
  metaDescription: string;
  slug: string;
  keyword: string;
  status: string;
  exportedAt: string;
  faq: FaqEntry[];
  sources: { title: string; url: string }[];
  cover?: { file: string; alt: string } | null;
}): string {
  const lines = [
    "---",
    `title: ${y(p.title)}`,
    `meta_description: ${y(p.metaDescription)}`,
    `slug: ${y(p.slug)}`,
    `keyword: ${y(p.keyword)}`,
    `status: ${y(p.status)}`,
    `exported_at: ${y(p.exportedAt)}`,
    ...(p.cover ? [`cover: ${y(p.cover.file)}`, `cover_alt: ${y(p.cover.alt)}`] : []),
    p.faq.length ? "faq:" : "faq: []",
    ...p.faq.flatMap((f) => [`  - q: ${y(f.q)}`, `    a: ${y(f.a)}`]),
    p.sources.length ? "sources:" : "sources: []",
    ...p.sources.flatMap((s) => [`  - title: ${y(s.title)}`, `    url: ${y(s.url)}`]),
    "---",
  ];
  return lines.join("\n");
}

export function htmlPage(p: { title: string; metaDescription: string; bodyHtml: string; faq: FaqEntry[]; brandName: string; cover?: { file: string; alt: string } | null }): string {
  const jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "Article",
      headline: p.title,
      description: p.metaDescription,
      ...(p.cover ? { image: p.cover.file } : {}),
      inLanguage: "vi",
      author: { "@type": "Organization", name: p.brandName },
      publisher: { "@type": "Organization", name: p.brandName },
    },
    ...(p.faq.length
      ? [
          {
            "@context": "https://schema.org",
            "@type": "FAQPage",
            mainEntity: p.faq.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
          },
        ]
      : []),
  ];
  const faqHtml = p.faq.length
    ? `<section class="faq">\n<h2 id="cau-hoi-thuong-gap">Câu hỏi thường gặp</h2>\n${p.faq.map((f) => `<h3>${esc(f.q)}</h3>\n<p>${esc(f.a)}</p>`).join("\n")}\n</section>\n`
    : "";
  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(p.title)}</title>
<meta name="description" content="${esc(p.metaDescription)}">
<script type="application/ld+json">
${jsonForScript(jsonLd)}
</script>
</head>
<body>
<article>
<h1>${esc(p.title)}</h1>
${p.cover ? `<img src="${esc(p.cover.file)}" alt="${esc(p.cover.alt)}">\n` : ""}${p.bodyHtml}${faqHtml}</article>
</body>
</html>
`;
}

/** Sources of the cards the article cites, in order of first citation, unique by URL. */
function citedSources(db: Db, workspaceId: number, itemId: number, bodyMd: string): { title: string; url: string }[] {
  const rows = db
    .select({ cardId: factCard.id, title: source.title, url: source.url, domain: source.domain })
    .from(contentFactRef)
    .innerJoin(factCard, eq(factCard.id, contentFactRef.factCardId))
    .innerJoin(source, eq(source.id, factCard.sourceId))
    .where(and(eq(contentFactRef.workspaceId, workspaceId), eq(contentFactRef.contentItemId, itemId)))
    .all();
  const byCard = new Map(rows.map((r) => [r.cardId, r]));
  const out: { title: string; url: string }[] = [];
  const seen = new Set<string>();
  for (const id of extractFactMarkers(bodyMd)) {
    const r = byCard.get(id);
    if (!r || seen.has(r.url)) continue;
    seen.add(r.url);
    out.push({ title: r.title || r.domain, url: r.url });
  }
  return out;
}

/**
 * Builds the export files for one SEO item of the workspace (throws a Vietnamese message if impossible).
 * Like publishing, it needs the cover and every image position approved (Phase 2c).
 */
export async function buildExport(db: Db, workspaceId: number, itemId: number, now: Date = new Date(), opts: { readFile?: ReadFileFn } = {}): Promise<ExportBundle> {
  const item = db.select().from(contentItem).where(and(eq(contentItem.id, itemId), eq(contentItem.workspaceId, workspaceId))).get();
  if (!item || item.type !== "seo") throw new Error("Không tìm thấy bài SEO này.");
  const snap = snapshotOf(item);
  if (!snap.bodyMd.trim()) throw new Error("Bài chưa có nội dung để xuất.");
  const blockers = imageBlockers(db, workspaceId, itemId);
  if (blockers.length) throw new Error(`Chưa xuất file được vì ảnh: ${blockers.join(" ")}`);
  const slug = snap.slug || slugify(snap.title) || `bai-${item.id}`;
  const images = await exportImages(db, workspaceId, itemId, snap.bodyMd, opts.readFile);
  const coverImg = images.find((i) => i.role === "cover");
  const cover = coverImg ? { file: coverImg.file, alt: coverImg.alt } : null;
  const body = withImageMarkdown(stripFactMarkers(snap.bodyMd), images).trim();
  // Markers are stripped everywhere they can appear (the model also cites cards in FAQ answers).
  const faq = snap.faq.map((f) => ({ q: stripFactMarkers(f.q).trim(), a: stripFactMarkers(f.a).trim() }));
  const sources = citedSources(db, workspaceId, itemId, citedText(snap));
  const fm = frontMatter({
    title: snap.title,
    metaDescription: snap.metaDescription,
    slug,
    keyword: item.mainKeyword ?? "",
    status: item.status,
    exportedAt: now.toISOString(),
    faq,
    sources,
    cover,
  });
  return {
    slug,
    zipName: `${slug}.zip`,
    files: [
      { name: `${slug}.md`, content: `${fm}\n\n${body}\n` },
      {
        name: `${slug}.html`,
        content: htmlPage({ title: snap.title, metaDescription: snap.metaDescription, bodyHtml: markdownToHtml(body), faq, brandName: brandContext(db, workspaceId).name, cover }),
      },
      ...images.map((i) => ({ name: i.file, content: i.bytes })),
    ],
  };
}

export function zipBundle(bundle: ExportBundle, now: Date = new Date()): Uint8Array {
  return zipSync(Object.fromEntries(bundle.files.map((f) => [f.name, [typeof f.content === "string" ? strToU8(f.content) : f.content, { mtime: now }]])), { level: 6 });
}
