/**
 * Checks one candidate source site before the owner adds it to the library (M4b): reachable, allowed
 * by robots.txt, has a sitemap or RSS, written in the workspace's content language, not a social
 * network, video site or search engine. Read-only; uses the polite fetcher (robots.txt, 1 request per
 * second per host). Nothing is added here.
 */
import { discoverRoots } from "./sitemap";
import { toDomain } from "./sites";
import { isSocialOrVideo } from "../research/url-filter";
import { WebError, type PoliteFetcher } from "../web/fetcher";

export type SiteCheckStatus = "ok" | "blocked" | "error";
export type SiteCheck = {
  domain: string | null;
  status: SiteCheckStatus;
  /** Vietnamese, shown to the owner. */
  reason: string;
  title: string;
  sitemapUrl: string | null;
  rssUrl: string | null;
  /** "vi", "en" or another html lang code; null when unknown. */
  lang: string | null;
};

/** Search engines and their result pages are never sources (hard rule 3). */
const SEARCH_HOSTS = ["google.", "bing.com", "coccoc.com", "yahoo.com", "duckduckgo.com", "yandex.", "baidu.com", "search.brave.com"];

const VI_CHARS = /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/gi;

/** "&#x1ECB;", "&#7883;", "&amp;" ... -> characters. */
export function decodeEntities(s: string): string {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return named[e.toLowerCase()] ?? m;
  });
}

/**
 * Language of a page. The visible text decides when there is enough of it (some Vietnamese sites
 * keep a template's lang="en"); otherwise the html lang attribute.
 */
export function detectLang(html: string): string | null {
  const text = decodeEntities(
    html
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  );
  const letters = (text.match(/\p{L}/gu) ?? []).length;
  if (letters >= 200) return (text.match(VI_CHARS) ?? []).length / letters >= 0.03 ? "vi" : (/<html\b[^>]*\blang=["']?([a-zA-Z]{2,3})/i.exec(html)?.[1]?.toLowerCase() ?? "en");
  return /<html\b[^>]*\blang=["']?([a-zA-Z]{2,3})/i.exec(html)?.[1]?.toLowerCase() ?? null;
}

export function titleOf(html: string): string {
  return decodeEntities(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
}

const result = (domain: string | null, status: SiteCheckStatus, reason: string, extra: Partial<SiteCheck> = {}): SiteCheck => ({
  domain,
  status,
  reason,
  title: "",
  sitemapUrl: null,
  rssUrl: null,
  lang: null,
  ...extra,
});

export async function checkSite(
  fetcher: PoliteFetcher,
  input: string,
  opts: { languages: string[]; ownDomains: string[]; inLibrary: (domain: string) => boolean },
): Promise<SiteCheck> {
  const domain = toDomain(input);
  if (!domain) return result(null, "error", "Địa chỉ không hợp lệ.");
  if (isSocialOrVideo(`https://${domain}/`)) return result(domain, "blocked", "Mạng xã hội hoặc trang video: không dùng làm nguồn.");
  if (SEARCH_HOSTS.some((h) => domain.includes(h))) return result(domain, "blocked", "Trang tìm kiếm: không dùng làm nguồn.");
  if (opts.ownDomains.some((d) => d && (domain === d || domain.endsWith(`.${d}`)))) return result(domain, "blocked", "Tên miền của chính bạn.");
  if (opts.inLibrary(domain)) return result(domain, "blocked", "Đã có trong thư viện nguồn.");

  const origin = `https://${domain}`;
  let html = "";
  try {
    html = (await fetcher.get(`${origin}/`)).body.toString("utf8");
  } catch (err) {
    if (err instanceof WebError && err.code === "robots_disallowed") {
      // robots.txt itself could not be read (no such site, network, 5xx): say so instead of "blocked"
      if (await fetcher.robotsUnreachable(`${origin}/`)) return result(domain, "error", "Không truy cập được (không đọc được robots.txt hoặc tên miền không tồn tại).");
      return result(domain, "blocked", "robots.txt không cho phép đọc trang chủ.");
    }
    if (err instanceof WebError && err.code === "http_error") return result(domain, "error", `Không truy cập được (HTTP ${err.status ?? "lỗi"}).`);
    if (err instanceof WebError && err.code === "timeout") return result(domain, "error", "Không truy cập được (quá thời gian chờ).");
    if (err instanceof WebError && err.code === "cross_site_redirect") return result(domain, "error", "Trang chủ chuyển sang một site khác.");
    return result(domain, "error", "Không truy cập được.");
  }
  const title = titleOf(html);
  const lang = detectLang(html);
  const langs = opts.languages.length ? opts.languages : ["vi"];
  if (lang && !langs.includes(lang)) return result(domain, "blocked", `Trang viết bằng "${lang}", không phải ngôn ngữ nội dung của workspace.`, { title, lang });

  const roots = await discoverRoots(fetcher, origin);
  if (roots.kind === "none") return result(domain, "blocked", "Không có sitemap hay RSS (hoặc robots.txt không cho phép đọc).", { title, lang });
  return result(domain, "ok", roots.kind === "sitemap" ? "Dùng được: có sitemap, robots.txt cho phép." : "Dùng được: có RSS, robots.txt cho phép.", {
    title,
    lang,
    sitemapUrl: roots.kind === "sitemap" ? roots.roots[0] : null,
    rssUrl: roots.kind === "feed" ? roots.roots[0] : null,
  });
}
