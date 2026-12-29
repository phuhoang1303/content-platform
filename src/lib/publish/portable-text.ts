/**
 * Markdown -> Portable Text (Sanity block content). Covers what the editor produces: paragraphs,
 * H2/H3, bullet and numbered lists (nested), blockquotes, bold/italic, links. Fact markers are removed;
 * an image position `[[img:<key>]]` on its own line becomes the image block given for that key (or
 * disappears when none is given).
 * Keys are deterministic so re-publishing the same text yields the same blocks.
 */
import MarkdownIt from "markdown-it";
import type Token from "markdown-it/lib/token.mjs";
import { stripFactMarkers } from "../content/fact-markers";

export type PtSpan = { _type: "span"; _key: string; text: string; marks: string[] };
export type PtLinkDef = { _type: "link"; _key: string; href: string };
export type PtBlock = {
  _type: "block";
  _key: string;
  style: "normal" | "h2" | "h3" | "blockquote";
  children: PtSpan[];
  markDefs: PtLinkDef[];
  listItem?: "bullet" | "number";
  level?: number;
};

/** Image block; field names for alt/credit come from workspace settings, so extra keys are open. */
export type PtImage = { _type: string; _key: string; asset: { _type: "reference"; _ref: string } } & Record<string, unknown>;
export type PtNode = PtBlock | PtImage;
export const isTextBlock = (n: PtNode): n is PtBlock => n._type === "block" && Array.isArray((n as PtBlock).children);

const IMG_LINE = /^\[\[img:([a-z0-9-]{1,40})\]\]$/;

const md = new MarkdownIt({ html: false, linkify: false, typographer: false });

/** Links we write: site-relative paths, #anchors, http(s), mailto/tel. Anything else is dropped (text kept). */
function safeHref(href: string): string | null {
  if (/^(\/|#)/.test(href)) return href;
  if (/^(https?:|mailto:|tel:)/i.test(href)) return href;
  return null;
}

export function markdownToPortableText(markdown: string, images?: Map<string, PtImage>): PtNode[] {
  const tokens = md.parse(stripFactMarkers(markdown), {});
  const blocks: PtNode[] = [];
  const lists: ("bullet" | "number")[] = [];
  let quote = 0;
  let pending: { style: PtBlock["style"] } | null = null;

  for (const t of tokens) {
    switch (t.type) {
      case "bullet_list_open":
        lists.push("bullet");
        break;
      case "ordered_list_open":
        lists.push("number");
        break;
      case "bullet_list_close":
      case "ordered_list_close":
        lists.pop();
        break;
      case "blockquote_open":
        quote++;
        break;
      case "blockquote_close":
        quote--;
        break;
      case "heading_open":
        pending = { style: t.tag === "h2" ? "h2" : t.tag === "h1" ? "h2" : "h3" };
        break;
      case "paragraph_open":
        pending = { style: quote > 0 ? "blockquote" : "normal" };
        break;
      case "inline": {
        if (!pending) break;
        const block = inlineBlock(t.children ?? [], blocks.length, pending.style);
        if (lists.length && pending.style === "normal") {
          block.listItem = lists[lists.length - 1];
          block.level = lists.length;
        }
        const img = !lists.length && pending.style === "normal" ? IMG_LINE.exec(block.children.map((c) => c.text).join("").trim()) : null;
        if (img) {
          const image = images?.get(img[1]);
          if (image) blocks.push(image);
        } else if (block.children.some((c) => c.text.trim())) blocks.push(block);
        pending = null;
        break;
      }
      default:
        break;
    }
  }
  return blocks;
}

function inlineBlock(children: Token[], index: number, style: PtBlock["style"]): PtBlock {
  const key = `b${index}`;
  const spans: PtSpan[] = [];
  const markDefs: PtLinkDef[] = [];
  const active: string[] = [];
  const push = (text: string) => {
    if (!text) return;
    const last = spans.at(-1);
    const marks = [...active];
    if (last && last.marks.join() === marks.join()) last.text += text;
    else spans.push({ _type: "span", _key: `${key}s${spans.length}`, text, marks });
  };
  for (const c of children) {
    switch (c.type) {
      case "text":
      case "code_inline":
        push(c.content);
        break;
      case "softbreak":
        push(" ");
        break;
      case "hardbreak":
        push("\n");
        break;
      case "strong_open":
        active.push("strong");
        break;
      case "em_open":
        active.push("em");
        break;
      case "strong_close":
      case "em_close": {
        const mark = c.type === "strong_close" ? "strong" : "em";
        const i = active.lastIndexOf(mark);
        if (i >= 0) active.splice(i, 1);
        break;
      }
      case "link_open": {
        const href = safeHref(c.attrGet("href") ?? "");
        if (href) {
          const defKey = `${key}l${markDefs.length}`;
          markDefs.push({ _type: "link", _key: defKey, href });
          active.push(defKey);
        } else active.push("__nolink");
        break;
      }
      case "link_close": {
        const i = active.findLastIndex((m) => m.startsWith(`${key}l`) || m === "__nolink");
        if (i >= 0) active.splice(i, 1);
        break;
      }
      default:
        break;
    }
  }
  for (const s of spans) s.marks = s.marks.filter((m) => m !== "__nolink");
  // Trim edges left by removed markers.
  if (spans.length) {
    spans[0].text = spans[0].text.replace(/^\s+/, "");
    spans[spans.length - 1].text = spans[spans.length - 1].text.replace(/\s+$/, "");
  }
  return { _type: "block", _key: key, style, children: spans.filter((s) => s.text !== ""), markDefs };
}

/** Plain text of blocks (word counts, previews). */
export function portableTextToPlain(blocks: PtNode[]): string {
  return blocks
    .filter(isTextBlock)
    .map((b) => b.children.map((c) => c.text).join(""))
    .join("\n\n");
}
