/**
 * SEO checker (Phase 2 section 3). Code only, no AI. Pure: everything it needs is in `CheckInput`.
 * Each rule is pass / warn / fail; any fail blocks approval (with unacknowledged needs_check facts).
 */
import { normalizeVi, statesVolatileValue } from "../research/text";
import { overlapRatio } from "../content/fingerprint";
import { blocks, containsPhrase, countPhrase, firstWords, headings, links, plain, wordCount } from "./markdown";
import { findPromises, hasDisclaimer } from "../content/strict";

export const SEO_FORMATS = ["listicle", "review", "guide", "explainer"] as const;
export type SeoFormat = (typeof SEO_FORMATS)[number];

export const TITLE_MAX = 60;
export const META_MIN = 140;
export const META_MAX = 160;
export const SLUG_MAX = 60;
export const DENSITY_MAX = 0.025;
export const INTERNAL_LINKS_MIN = 3;
export const INTERNAL_LINKS_MAX = 5;
export const FAQ_MIN = 3;
export const FAQ_MAX = 5;

export type CheckLevel = "pass" | "warn" | "fail";
export type CheckRuleId =
  | "title"
  | "meta"
  | "slug"
  | "slug_unique"
  | "no_h1"
  | "headings"
  | "keyword"
  | "density"
  | "internal_links"
  | "faq"
  | "length"
  | "sourced_facts"
  | "markers"
  | "overlap"
  | "banned"
  | "needs_check"
  | "cover_image"
  | "body_images"
  | "image_alt"
  | "alt_title"
  | "strict_disclaimer"
  | "strict_promises"
  | "expert_review";

export type CheckResult = { id: CheckRuleId; label: string; level: CheckLevel; detail: string };

export type CheckInput = {
  title: string;
  metaDescription: string;
  slug: string;
  bodyMd: string;
  faq: { q: string; a: string }[];
  mainKeyword: string;
  format: SeoFormat;
  /** [min, max] words for this format; null when the workspace turned the length check off. */
  lengthRange: [number, number] | null;
  /** Configured internal link paths ("/phong"). */
  internalLinkPaths: string[];
  /** Website root; absolute links to it count as internal. */
  siteBaseUrl: string;
  /** Slugs of the workspace's other items. */
  otherSlugs: string[];
  /** Marker ids that are not cards of the item's pack. */
  invalidMarkers: number[];
  /** needs_check cards the article uses. */
  needsCheck: { id: number; text: string; acknowledged: boolean }[];
  /** Active sources of the pack with their fingerprint (null = not fingerprinted yet). */
  sources: { id: number; title: string; hashes: Uint32Array | null }[];
  overlapThreshold: number;
  bannedPhrases: string[];
  /** Image positions (Phase 2c): the cover and the body markers present in the text, with the chosen image and alt. */
  images: { cover: ImagePosition | null; body: ImagePosition[] };
  /** Strict mode (M4a, sensitive fields); null when off. */
  strict?: { disclaimer: string; promisePhrases: string[]; expertReview: "off" | "missing" | "done" } | null;
};

export type ImagePosition = { selected: boolean; alt: string };
export const MIN_BODY_IMAGES = 2;

export type SeoCheck = {
  results: CheckResult[];
  passed: number;
  total: number;
  failed: number;
  warned: number;
  /** Highest overlap with a single source (0-1). */
  maxOverlap: number;
  wordCount: number;
  checkedAt: string;
};

const pct = (r: number) => `${(r * 100).toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%`;
const short = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Path of an internal link, or null when it points elsewhere. */
function internalPath(url: string, siteBaseUrl: string): string | null {
  if (url.startsWith("/") && !url.startsWith("//")) return url;
  if (!siteBaseUrl) return null;
  try {
    const u = new URL(url);
    const base = new URL(siteBaseUrl);
    return u.hostname.replace(/^www\./, "") === base.hostname.replace(/^www\./, "") ? u.pathname : null;
  } catch {
    return null;
  }
}

const cleanPath = (p: string) => (p.split(/[?#]/)[0].replace(/\/+$/, "") || "/").toLowerCase();

export function matchesInternalPath(path: string, configured: string[]): boolean {
  const p = cleanPath(path);
  return configured.some((c) => {
    const cp = cleanPath(c);
    return p === cp || (cp !== "/" && p.startsWith(`${cp}/`));
  });
}

export function checkArticle(input: CheckInput, now: Date = new Date()): SeoCheck {
  const r: CheckResult[] = [];
  const add = (id: CheckRuleId, label: string, level: CheckLevel, detail: string) => r.push({ id, label, level, detail });
  const title = input.title.trim();
  const meta = input.metaDescription.trim();
  const body = input.bodyMd;
  const kw = input.mainKeyword.trim();

  // Title
  if (!title) add("title", `Title ≤ ${TITLE_MAX} ký tự`, "fail", "Chưa có title.");
  else add("title", `Title ≤ ${TITLE_MAX} ký tự`, title.length <= TITLE_MAX ? "pass" : "fail", `${title.length}/${TITLE_MAX} ký tự.`);

  // Meta description
  const metaOk = meta.length >= META_MIN && meta.length <= META_MAX;
  add("meta", `Meta ${META_MIN}–${META_MAX} ký tự`, metaOk ? "pass" : "fail", meta ? `${meta.length} ký tự.` : "Chưa có meta description.");

  // Slug format + uniqueness
  const slugOk = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(input.slug) && input.slug.length <= SLUG_MAX;
  add(
    "slug",
    "Slug không dấu, chữ thường, gạch nối",
    slugOk ? "pass" : "fail",
    !input.slug ? "Chưa có slug." : slugOk ? `${input.slug.length}/${SLUG_MAX} ký tự.` : `"${short(input.slug, 40)}" chỉ được dùng a-z, 0-9 và dấu gạch nối, tối đa ${SLUG_MAX} ký tự.`,
  );
  const clash = input.slug !== "" && input.otherSlugs.includes(input.slug);
  add("slug_unique", "Slug không trùng bài khác", clash ? "fail" : "pass", clash ? "Một bài khác trong workspace đã dùng slug này." : "Không trùng.");

  // Headings
  const hs = headings(body);
  const h1 = hs.filter((h) => h.level === 1);
  add("no_h1", "Không có H1 trong thân bài", h1.length ? "fail" : "pass", h1.length ? `Title đã là H1; bỏ "# ${short(h1[0].text, 40)}".` : "Đạt.");
  const problems: string[] = [];
  let seenH2 = false;
  let prev = 1;
  for (const h of hs.filter((x) => x.level > 1)) {
    if (h.level === 2) seenH2 = true;
    else if (!seenH2) problems.push(`H${h.level} "${short(h.text, 30)}" đứng trước H2 đầu tiên`);
    if (h.level > prev + 1 && prev >= 2) problems.push(`nhảy từ H${prev} xuống H${h.level} ở "${short(h.text, 30)}"`);
    if (h.level > 3) problems.push(`H${h.level} "${short(h.text, 30)}" (chỉ dùng H2/H3)`);
    prev = h.level;
  }
  const h2s = hs.filter((h) => h.level === 2);
  if (!h2s.length) problems.push("chưa có H2 nào");
  add("headings", "Cấu trúc H2/H3 hợp lệ", problems.length ? "warn" : "pass", problems.length ? `${problems.slice(0, 2).join("; ")}.` : `${h2s.length} H2.`);

  // Keyword placement
  if (!kw) add("keyword", "Keyword trong title, 100 chữ đầu, H2", "fail", "Bài chưa có từ khoá chính.");
  else {
    const missing = [
      !containsPhrase(title, kw) && "title",
      !containsPhrase(firstWords(body, 100), kw) && "100 chữ đầu",
      !h2s.some((h) => containsPhrase(h.text, kw)) && "ít nhất một H2",
    ].filter(Boolean);
    add("keyword", "Keyword trong title, 100 chữ đầu, H2", missing.length ? "fail" : "pass", missing.length ? `Thiếu "${kw}" ở: ${missing.join(", ")}.` : "Đạt.");
  }

  // Density
  const total = wordCount(body);
  if (kw && total) {
    const density = (countPhrase(plain(body), kw) * kw.split(/\s+/).length) / total;
    add("density", `Mật độ keyword < ${pct(DENSITY_MAX)}`, density < DENSITY_MAX ? "pass" : "fail", `${pct(density)}.`);
  } else add("density", `Mật độ keyword < ${pct(DENSITY_MAX)}`, "warn", "Chưa đủ dữ liệu để tính.");

  // Internal links
  if (!input.internalLinkPaths.length) {
    add("internal_links", `Link nội bộ ${INTERNAL_LINKS_MIN}–${INTERNAL_LINKS_MAX}`, "warn", "Chưa cấu hình đường dẫn nội bộ trong Cài đặt › Website.");
  } else {
    const internal = links(body)
      .map((l) => internalPath(l.url, input.siteBaseUrl))
      .filter((p): p is string => p !== null && matchesInternalPath(p, input.internalLinkPaths));
    const n = internal.length;
    const ok = n >= INTERNAL_LINKS_MIN && n <= INTERNAL_LINKS_MAX;
    add("internal_links", `Link nội bộ ${INTERNAL_LINKS_MIN}–${INTERNAL_LINKS_MAX}`, ok ? "pass" : "warn", `${n} link tới các trang đã cấu hình.`);
  }

  // FAQ
  const faqOk = input.faq.length >= FAQ_MIN && input.faq.length <= FAQ_MAX;
  add("faq", `FAQ ${FAQ_MIN}–${FAQ_MAX} câu`, faqOk ? "pass" : "fail", `${input.faq.length} câu.`);

  // Length (the workspace can turn this check off in Cài đặt › SEO)
  if (input.lengthRange) {
    const [min, max] = input.lengthRange;
    add(
      "length",
      `Độ dài ${min.toLocaleString("vi-VN")}–${max.toLocaleString("vi-VN")} chữ (${input.format})`,
      total >= min && total <= max ? "pass" : "warn",
      `${total.toLocaleString("vi-VN")} chữ.`,
    );
  }

  // Every price / time / phone / address paragraph carries a fact marker
  // FAQ answers are checked like body paragraphs.
  const unsourced = [...blocks(body), ...input.faq.map((f) => f.a)].filter((b) => statesVolatileValue(plain(b)) && !/\[\[fc:\d+\]\]/.test(b));
  add(
    "sourced_facts",
    "Giá, giờ, địa chỉ, số điện thoại đều có nguồn",
    unsourced.length ? "fail" : "pass",
    unsourced.length ? `${unsourced.length} đoạn chưa có thẻ dữ kiện, ví dụ: "${short(plain(unsourced[0]), 70)}".` : "Đạt.",
  );

  // Markers must point at cards of the item's pack
  add(
    "markers",
    "Dẫn nguồn trỏ đúng thẻ dữ kiện",
    input.invalidMarkers.length ? "fail" : "pass",
    input.invalidMarkers.length ? `Không có thẻ: ${input.invalidMarkers.slice(0, 5).map((id) => `#${id}`).join(", ")}.` : "Đạt.",
  );

  // Overlap with any single source
  let maxOverlap = 0;
  let worst = "";
  const missingPrints = input.sources.filter((s) => !s.hashes);
  for (const s of input.sources) {
    if (!s.hashes) continue;
    const o = overlapRatio(body, s.hashes);
    if (o > maxOverlap) {
      maxOverlap = o;
      worst = s.title;
    }
  }
  const overLimit = maxOverlap > input.overlapThreshold;
  add(
    "overlap",
    `Trùng câu chữ với nguồn ≤ ${pct(input.overlapThreshold)}`,
    overLimit ? "fail" : missingPrints.length ? "warn" : "pass",
    `${pct(maxOverlap)}${worst && maxOverlap > 0 ? ` (${short(worst, 40)})` : ""}${missingPrints.length ? `; ${missingPrints.length} nguồn chưa có dữ liệu so trùng` : ""}.`,
  );

  // Banned phrases
  const text = `${title}\n${meta}\n${plain(body)}\n${input.faq.map((f) => `${f.q} ${f.a}`).join("\n")}`;
  const found = input.bannedPhrases.filter((p) => p.trim() && containsPhrase(text, p));
  add("banned", "Không dùng cụm từ bị cấm", found.length ? "warn" : "pass", found.length ? `Có: ${found.slice(0, 5).map((p) => `"${p}"`).join(", ")}.` : "Đạt.");

  // needs_check facts the owner must confirm
  const pending = input.needsCheck.filter((c) => !c.acknowledged);
  add(
    "needs_check",
    "Dữ kiện cần kiểm tra đã được xác nhận",
    pending.length ? "warn" : "pass",
    pending.length ? `${pending.length}/${input.needsCheck.length} dữ kiện chưa bấm "Đã kiểm tra".` : input.needsCheck.length ? "Đã xác nhận hết." : "Không có.",
  );

  // Images (Phase 2c)
  const cover = input.images.cover;
  add("cover_image", "Có ảnh bìa", cover?.selected ? "pass" : "fail", cover?.selected ? "Đạt." : "Chưa chọn ảnh bìa (mở tab Ảnh hoặc bảng Ảnh bên phải).");
  const bodyChosen = input.images.body.filter((b) => b.selected).length;
  add(
    "body_images",
    `Ít nhất ${MIN_BODY_IMAGES} ảnh trong bài`,
    bodyChosen >= MIN_BODY_IMAGES ? "pass" : "warn",
    `${bodyChosen} ảnh đã chọn${input.images.body.length > bodyChosen ? ` / ${input.images.body.length} vị trí` : ""}.`,
  );
  const chosen = [...(cover?.selected ? [cover] : []), ...input.images.body.filter((b) => b.selected)];
  const noAlt = chosen.filter((c) => !c.alt.trim()).length;
  add("image_alt", "Mọi ảnh có alt", noAlt ? "fail" : "pass", noAlt ? `${noAlt} ảnh thiếu alt.` : chosen.length ? "Đạt." : "Chưa có ảnh.");
  const normTitle = normalizeVi(title).replace(/[^a-z0-9]+/g, " ").trim();
  const sameAsTitle = chosen.filter((c) => c.alt.trim() && normalizeVi(c.alt).replace(/[^a-z0-9]+/g, " ").trim() === normTitle).length;
  add("alt_title", "Alt không trùng tiêu đề bài", sameAsTitle ? "warn" : "pass", sameAsTitle ? `${sameAsTitle} ảnh có alt trùng tiêu đề: hãy mô tả nội dung ảnh.` : "Đạt.");

  // Strict mode (sensitive fields): disclaimer, no promises, an expert has read this exact text
  if (input.strict) {
    const s = input.strict;
    if (s.disclaimer.trim()) {
      const ok = hasDisclaimer(body, s.disclaimer);
      add("strict_disclaimer", "Có dòng miễn trừ trách nhiệm", ok ? "pass" : "fail", ok ? "Đạt." : "Thiếu dòng miễn trừ ở cuối bài (Cài đặt › Lĩnh vực).");
    }
    const promises = findPromises([title, meta, plain(body), ...input.faq.map((f) => `${f.q} ${f.a}`)].join(" "), s.promisePhrases);
    add("strict_promises", "Không hứa hẹn kết quả", promises.length ? "fail" : "pass", promises.length ? `Có cụm từ hứa hẹn: ${promises.slice(0, 4).join(", ")}.` : "Đạt.");
    if (s.expertReview !== "off") {
      add(
        "expert_review",
        "Chuyên gia đã xem lại",
        s.expertReview === "done" ? "pass" : "fail",
        s.expertReview === "done" ? "Đạt." : 'Cần người có chuyên môn đọc bản này rồi bấm "Chuyên gia đã xem" (sửa bài thì phải xem lại).',
      );
    }
  }

  const passed = r.filter((x) => x.level === "pass").length;
  return {
    results: r,
    passed,
    total: r.length,
    failed: r.filter((x) => x.level === "fail").length,
    warned: r.filter((x) => x.level === "warn").length,
    maxOverlap,
    wordCount: total,
    checkedAt: now.toISOString(),
  };
}

/** Issues a revision should fix (fails and warns), excluding what only the owner can do. */
export function revisableIssues(check: SeoCheck): CheckResult[] {
  return check.results.filter(
    (x) =>
      x.level !== "pass" &&
      x.id !== "needs_check" &&
      // only a person can review; the disclaimer is added by code
      x.id !== "expert_review" &&
      x.id !== "strict_disclaimer" &&
      // images are chosen by the owner from the library, never by the writer
      !["cover_image", "body_images", "image_alt", "alt_title"].includes(x.id) &&
      !(x.id === "internal_links" && /Chưa cấu hình/.test(x.detail)) &&
      // a warn here only means some sources have no fingerprint yet; rewriting cannot fix that
      !(x.id === "overlap" && x.level === "warn"),
  );
}
