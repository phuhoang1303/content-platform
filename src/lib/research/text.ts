/** Vietnamese text helpers: diacritic-insensitive normalisation and tokens. */
import { HCM_DISTRICTS, HCM_PHRASES, OTHER_PLACES } from "../library/places";

export function normalizeVi(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
}

/** Words that carry no topic meaning in a keyword (already normalised). */
const STOPWORDS = new Set([
  "o",
  "tai",
  "va",
  "cua",
  "cho",
  "la",
  "nhung",
  "cac",
  "mot",
  "voi",
  "the",
  "nay",
  "khi",
  "de",
  "tu",
  "den",
  "trong",
  "co",
]);

export function tokensVi(s: string): string[] {
  return normalizeVi(s)
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** Every known city, province and named district (any workspace's area), longest first. */
const KNOWN_PLACES = [...HCM_PHRASES, ...HCM_DISTRICTS, ...OTHER_PLACES].sort((a, b) => b.length - a.length);

/**
 * Area phrases removed before matching: almost every source of a local brand mentions its own area,
 * so they say nothing about relevance (place fit is scored separately in library search). Covers any
 * workspace's area, not one city. Phrase-level on purpose: "pho" alone is phở and must stay.
 */
const AREA_PHRASES = [
  /\b(quan|phuong|huyen|q|p)\s*\.?\s*\d+\b/g,
  /\btp\s*\.?\s*(ho chi minh|hcm)\b/g,
  /\b(thanh pho|tp)\s+ho chi minh\b/g,
  new RegExp(`\\b(${KNOWN_PLACES.join("|")})\\b`, "g"),
  /\bthanh pho\b/g,
  /\bviet nam\b/g,
];

export function stripArea(normalized: string): string {
  return AREA_PHRASES.reduce((s, re) => s.replace(re, " "), normalized);
}

/** Meaningful tokens of a keyword/query: no stopwords, no area phrases (unless nothing else is left). */
export function keywordTokens(keyword: string): string[] {
  const clean = (s: string) => [
    ...new Set(
      s
        .split(/[^a-z0-9]+/)
        .filter(Boolean)
        .filter((t) => !STOPWORDS.has(t)),
    ),
  ];
  const n = normalizeVi(keyword);
  const withoutArea = clean(stripArea(n));
  return withoutArea.length ? withoutArea : clean(n);
}

/** How many keyword tokens a text must contain: all of them for 1-2 tokens, otherwise half. */
export function requiredMatches(tokenCount: number): number {
  return tokenCount <= 2 ? tokenCount : Math.ceil(tokenCount / 2);
}

/** Collapses markdown/whitespace into plain text. */
export function plainText(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_`|~-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function volatileNormalized(text: string): string {
  // "24/7" (always open) and full dates "12/11/2026" are not alley addresses like "12/3".
  return normalizeVi(text)
    .replace(/\b24\s*\/\s*7\b/g, " ")
    .replace(/\b\d{1,2}\/\d{1,2}\/\d{4}\b/g, " ");
}

/** A concrete price, time, street address or phone number (an actual value, not just the topic). */
function hasValue(n: string): boolean {
  return (
    /\d[\d.,]*\s*(d|dong|vnd|k|nghin|ngan|trieu|usd|\$)\b/.test(n) ||
    /\b\d{1,2}\s*(h|g|gio)\s*\d{0,2}\b/.test(n) ||
    /\b\d{1,2}:\d{2}\b/.test(n) ||
    // Street-level addresses only: "số 12", "12 đường/phố", "12/3", "hẻm 45".
    // A district or ward alone ("ở Quận 3") is not an address.
    /\b(so \d+|\d+[a-z]?(\/\d+[a-z]?)*\s+(duong|pho)|\d+[a-z]?\/\d+[a-z]?|hem \d+)\b/.test(n) ||
    /(\+84|\b0)\d{2,3}[\s.]?\d{3}[\s.]?\d{3,4}\b/.test(n)
  );
}

/**
 * Prices, opening hours, addresses, phone numbers: facts that go stale. Used to flag research fact
 * cards as needs_check, so a card that only talks about opening hours or an address counts too.
 */
export function looksVolatile(text: string): boolean {
  const n = volatileNormalized(text);
  return hasValue(n) || /\b(gio mo cua|mo cua|dong cua|gia ve|gia phong|gia tu|bang gia|dia chi)\b/.test(n);
}

/**
 * Article check (rule 4): the text states an actual price, time, street address or phone number.
 * "Hãy xác nhận giờ mở cửa trước khi đến" has no value and needs no source.
 */
export function statesVolatileValue(text: string): boolean {
  return hasValue(volatileNormalized(text));
}
