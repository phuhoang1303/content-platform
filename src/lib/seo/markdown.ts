/** Small Markdown readers for the SEO checker (headings, links, blocks, words). No full parser needed. */
import { normalizeVi } from "../research/text";

/** Fact markers and image position markers carry no words. */
const MARKER = /\[\[(?:fc:\d+|img:[a-z0-9-]{1,40})\]\]/g;

export type Heading = { level: number; text: string; line: number };

export function headings(md: string): Heading[] {
  const out: Heading[] = [];
  let inFence = false;
  md.split(/\r?\n/).forEach((line, i) => {
    if (/^\s*```/.test(line)) inFence = !inFence;
    if (inFence) return;
    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) out.push({ level: m[1].length, text: m[2].replace(MARKER, "").trim(), line: i + 1 });
  });
  return out;
}

/** Markdown links (not images): [text](url "title"). */
export function links(md: string): { text: string; url: string }[] {
  return [...md.matchAll(/(?<!!)\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)].map((m) => ({ text: m[1], url: m[2] }));
}

/** Text without Markdown syntax or fact markers. */
export function plain(md: string): string {
  return md
    .replace(MARKER, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/[*_`~|]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Lowercase words without diacritics or punctuation (for counting and phrase matching). */
export function words(text: string): string[] {
  return normalizeVi(text).replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
}

export function wordCount(md: string): number {
  return words(plain(md)).length;
}

/** Whole-phrase, diacritic-insensitive containment ("Bánh mì Quận 3" in "... banh mi quan 3 ..."). */
export function containsPhrase(text: string, phrase: string): boolean {
  const p = words(phrase).join(" ");
  return p.length > 0 && ` ${words(text).join(" ")} `.includes(` ${p} `);
}

export function countPhrase(text: string, phrase: string): number {
  const w = words(text);
  const p = words(phrase);
  if (!p.length) return 0;
  let n = 0;
  for (let i = 0; i + p.length <= w.length; i++) if (p.every((t, j) => w[i + j] === t)) n++;
  return n;
}

/**
 * Content blocks to check for sourcing: paragraphs, and each list item / table row on its own line.
 * Headings and code fences are skipped. Returns the raw Markdown of each block.
 */
export function blocks(md: string): string[] {
  const out: string[] = [];
  let para: string[] = [];
  let inFence = false;
  const flush = () => {
    if (para.length) out.push(para.join(" "));
    para = [];
  };
  for (const line of md.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      flush();
      continue;
    }
    if (inFence) continue;
    if (!line.trim()) flush();
    else if (/^\s{0,3}#{1,6}\s/.test(line)) flush();
    else if (/^\s*([-*+]|\d+[.)])\s+/.test(line) || /^\s*\|/.test(line)) {
      flush();
      out.push(line);
    } else para.push(line.trim());
  }
  flush();
  return out;
}

/** First n words of the body text (headings included, as readers see them). */
export function firstWords(md: string, n: number): string {
  return words(plain(md)).slice(0, n).join(" ");
}
