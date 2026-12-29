/** URL path helpers for the library: titles from slugs, search text, article-looking paths. */
import { normalizeVi } from "../research/text";

const FILE_EXT = /\.(html?|php|aspx?)$/i;
const NON_ARTICLE_FILE = /\.(pdf|docx?|xlsx?|pptx?|zip|rar|jpe?g|png|gif|webp|svg|mp4|mp3|xml|txt|css|js)$/i;
/** Path segments that mark listing/utility pages rather than articles. */
const NON_ARTICLE_SEGMENTS = new Set([
  "tag", "tags", "category", "categories", "danh-muc", "chuyen-muc", "page", "author", "tac-gia", "search", "tim-kiem",
  "cart", "gio-hang", "checkout", "thanh-toan", "account", "tai-khoan", "login", "dang-nhap", "register", "dang-ky",
  "product", "products", "san-pham", "shop", "wp-content", "wp-admin", "wp-json", "feed", "rss", "amp", "attachment",
  "lien-he", "contact", "gioi-thieu", "about", "privacy", "chinh-sach", "dieu-khoan", "terms",
]);
/** Generic segments that add nothing to the search text. */
const GENERIC_SEGMENTS = new Set(["vi", "en", "vn", "blog", "news", "post", "posts", "bai-viet", "tin-tuc", "article", "articles"]);

function segments(url: string): string[] {
  try {
    return new URL(url).pathname.split("/").filter(Boolean).map((s) => decodeURIComponent(s));
  } catch {
    return [];
  }
}

/** Words of the last path segment, without extension or trailing/leading numeric ids. */
export function slugWords(url: string): string[] {
  const last = segments(url).at(-1) ?? "";
  const base = last
    .replace(FILE_EXT, "")
    .replace(/^\d+[-_]/, "")
    .replace(/[-_.](id)?\d{3,}$/i, "")
    .replace(/[-_.]p?\d{3,}$/i, "");
  return base.split(/[-_.+\s]+/).filter((w) => w && !/^\d{5,}$/.test(w));
}

export function categoryWords(url: string): string[] {
  return segments(url)
    .slice(0, -1)
    .filter((s) => !GENERIC_SEGMENTS.has(s.toLowerCase()))
    .flatMap((s) => s.split(/[-_.]+/))
    .filter(Boolean);
}

export function titleFromSlug(url: string): string {
  const words = slugWords(url);
  if (!words.length) return url;
  const s = words.join(" ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Lowercase, no diacritics: title + slug words + path category. */
export function buildSearchText(title: string, url: string): string {
  const clean = (s: string) => normalizeVi(s).replace(/[^a-z0-9]+/g, " ").trim();
  const t = clean(title);
  const slug = clean(slugWords(url).join(" "));
  // A title derived from the slug already contains it; do not index the words twice.
  const parts = [t, slug && !` ${t} `.includes(` ${slug} `) ? slug : "", clean(categoryWords(url).join(" "))];
  return parts.filter(Boolean).join(" ");
}

/** Heuristic for sites without include patterns: a slug of at least 3 words, not a listing page. */
export function looksLikeArticle(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.search) return false;
  if (NON_ARTICLE_FILE.test(u.pathname)) return false;
  const segs = segments(url).map((s) => s.toLowerCase());
  if (segs.length === 0) return false;
  // Locale prefixes other than Vietnamese ("/en/", "/de-de/", "/fr/") mark foreign-language pages.
  if (/^[a-z]{2}(-[a-z]{2})?$/.test(segs[0]) && !segs[0].startsWith("vi") && segs.length > 1) return false;
  if (segs.some((s) => NON_ARTICLE_SEGMENTS.has(s))) return false;
  return slugWords(url).length >= 3;
}

/** "*" wildcard path pattern, matched against the URL path (anchored at the start). */
export function pathMatches(url: string, pattern: string): boolean {
  const p = pattern.trim();
  if (!p) return false;
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return false;
  }
  const re = new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}`, "i");
  return re.test(path);
}

export function parsePatterns(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

/** Include patterns win when set; otherwise the article heuristic. Exclude patterns always apply. */
export function keepUrl(url: string, include: string[], exclude: string[]): boolean {
  if (exclude.some((p) => pathMatches(url, p))) return false;
  if (include.length) return include.some((p) => pathMatches(url, p));
  return looksLikeArticle(url);
}
