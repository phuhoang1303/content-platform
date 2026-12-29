/**
 * Per-workspace settings (rule 9: no workspace value is hard-coded). Platform-wide values stay in
 * `src/lib/settings.ts` (AI provider mode, paid cap).
 */
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "./db/client";
import { brandProfile, workspaceSetting } from "./db/schema";
import { RESEARCH_MODES, type ResearchMode } from "./settings";
import { defaultLocal, defaultStrict, INDUSTRY_KEYS, vocabFor, type Industry, type Vocab } from "./industry";
import { setupProfileSchema, type SetupProfile } from "./setup-profile";

export const internalLinkSchema = z.object({
  path: z.string().trim().regex(/^\/[^\s]*$/, "Đường dẫn phải bắt đầu bằng /").max(300),
  label: z.string().trim().max(120),
});
export type InternalLink = z.infer<typeof internalLinkSchema>;

const lengthRange = z.tuple([z.number().int().min(100), z.number().int().max(20_000)]).refine(([a, b]) => a < b, "min < max");

/** seo-style.md: listicle 1,500-2,500, single review 800-1,200; guide = listicle, explainer = review. */
export const DEFAULT_LENGTH_RANGES = {
  listicle: [1500, 2500],
  review: [800, 1200],
  guide: [1500, 2500],
  explainer: [800, 1200],
} as const satisfies Record<string, readonly [number, number]>;
export const DEFAULT_OVERLAP_THRESHOLD = 0.15;

const charRange = z.tuple([z.number().int().min(20), z.number().int().max(10_000)]).refine(([a, b]) => a < b, "min < max");

export const SOCIAL_PUBLISH_MODES = ["manual", "facebook"] as const;
export type SocialPublishMode = (typeof SOCIAL_PUBLISH_MODES)[number];

/** Graph API version pinned on 2026-11-21 (latest per Meta's changelog, released 2026-11-04). */
export const DEFAULT_FACEBOOK_API_VERSION = "v27.0";

/**
 * social-style.md: khoảnh khắc 3-5 sentences, góc nhìn 10-18 short paragraphs; "từ bài SEO" is a short
 * text post with a link. Characters include hashtags.
 */
export const DEFAULT_SOCIAL_RULES = {
  lengthRanges: { khoanh_khac: [150, 700], goc_nhin: [700, 2500], tu_bai_seo: [200, 1000] },
  maxHashtags: 4,
  ctaPhrases: ["đặt ngay", "liên hệ", "nhắn tin", "inbox", "đọc thêm", "xem thêm", "đọc bài", "xem bài", "ghé thăm", "gọi ngay", "book"],
  utmTemplate: "utm_source=facebook&utm_medium=social&utm_campaign={slug}",
} as const;

const folderName = z.string().trim().min(1).max(100).regex(/^[^\\/:*?"<>|]+$/, "Tên thư mục không hợp lệ");
const sanityField = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/, "Tên trường không hợp lệ");
/** Optional Sanity field: "" = the site has no such field (not sent). */
const optField = z.union([z.literal(""), sanityField]);
/** Document id pattern: must contain {slug}; Sanity ids allow letters, digits, ".", "_", "-". */
export const ID_PATTERN_RE = /^[A-Za-z0-9._-]*\{slug\}[A-Za-z0-9._-]*$/;

/** Lodging workspaces add this to the default call-to-action phrases (part of the default list before M3). */
export const LODGING_CTA_PHRASES = ["đặt phòng"] as const;

/**
 * Image groups (M3): each first-level folder of the image folder has a role. "room" = the brand's own
 * real photos (rooms, products, premises; rule 5: never AI), "area" = context photos, "stock" =
 * credited Pexels/Unsplash. The stored image.source is the role.
 */
export const IMAGE_ROLES = ["room", "area", "stock"] as const;
const imageGroupSchema = z.object({ folder: folderName, role: z.enum(IMAGE_ROLES), note: z.string().trim().max(160) });
export type ImageGroup = z.infer<typeof imageGroupSchema>;
export const DEFAULT_SANITY_IMAGE_FIELDS = { coverField: "featuredImage", blockType: "image", altField: "alt", creditField: "credit" } as const;

/** How SEO articles reach the website (2026-11-25): Sanity, or only the export file + "Đánh dấu đã đăng". */
/**
 * Minimal mapping a new workspace starts with (found in the M5 trial run: new workspaces used to get
 * the full preset's fields such as titleEn, isFeatured, gradient). A site that has them sets them explicitly.
 */
export const SANITY_POST_PRESET_NEUTRAL = {
  docType: "post",
  idPattern: "post-{slug}",
  title: "title",
  titleAlt: "",
  slug: "slug",
  excerpt: "excerpt",
  excerptAlt: "",
  body: "body",
  publishedAt: "publishedAt",
  category: "",
  categoryMode: "array",
  visibleFlag: "",
  featuredFlag: "",
  readTime: "",
  gradient: "",
} as const;

export const WEBSITE_KINDS = ["sanity", "export"] as const;
export type WebsiteKind = (typeof WEBSITE_KINDS)[number];

/**
 * Sanity `post` field names (2026-11-25). Optional fields are "" when the site has none and are then
 * not sent. The full preset (second language, flags, gradient) is the schema the app used until then.
 */
export const SANITY_POST_PRESET_FULL = {
  docType: "post",
  /** New document ids; {slug} is replaced. */
  idPattern: "post-{slug}",
  title: "title",
  titleAlt: "titleEn",
  slug: "slug",
  excerpt: "excerpt",
  excerptAlt: "excerptEn",
  body: "body",
  publishedAt: "publishedAt",
  category: "categories",
  categoryMode: "array",
  visibleFlag: "isPublished",
  featuredFlag: "isFeatured",
  readTime: "readTime",
  gradient: "gradient",
} as const;

const WORKSPACE_SETTING_SCHEMAS = {
  /** Website root, e.g. https://ten-thuong-hieu.vn (no trailing slash). */
  "site.baseUrl": z.union([z.literal(""), z.url().max(300)]),
  /** Paths SEO articles may link to (rooms, availability, guide, blog). */
  "seo.internalLinks": z.array(internalLinkSchema).max(50),
  /** Former "distance from ..." origin: no code read it, removed from Cài đặt on 2026-12-05; kept so stored values still parse. */
  "place.originAddress": z.string().trim().max(300),
  /** Product token in the crawler User-Agent, e.g. TenThuongHieuBot. */
  "crawler.name": z.union([z.literal(""), z.string().regex(/^[A-Za-z][A-Za-z0-9-]{1,40}$/)]),
  /** Contact URL in the crawler User-Agent. */
  "crawler.url": z.union([z.literal(""), z.url().max(300)]),
  "research.mode": z.enum(RESEARCH_MODES),
  /** Word ranges per SEO article format (from the style rules; guide/explainer per owner decision 2026-11-12). */
  "seo.lengthRanges": z.object({
    listicle: lengthRange,
    review: lengthRange,
    guide: lengthRange,
    explainer: lengthRange,
  }),
  /** Max share of an article's 8-word shingles found in any single source (fail above). */
  "seo.overlapThreshold": z.number().min(0.01).max(0.9),
  /** Sanity (website adapter). The write token is a workspace secret, not a setting. */
  "sanity.projectId": z.union([z.literal(""), z.string().regex(/^[a-z0-9]{4,32}$/)]),
  "sanity.dataset": z.union([z.literal(""), z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/)]),
  "sanity.apiVersion": z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]),
  /** Path of a post on the website, with {slug}, e.g. /blog/{slug}. */
  "sanity.postPath": z.union([z.literal(""), z.string().regex(/^\/[^\s]*\{slug\}[^\s]*$/)]),
  /** _id of the category document new posts reference. */
  "sanity.categoryId": z.union([z.literal(""), z.string().regex(/^[A-Za-z0-9._-]{1,128}$/)]),
  /** Card gradient (Tailwind classes) set when a post is first created; Studio can change it later. */
  "sanity.gradient": z.string().trim().max(120),
  /** Absolute path of the image folder (a Google Drive folder synced to this PC). */
  "images.rootPath": z.string().trim().max(500),
  /** Names of the first-level subfolders: real room photos, area photos, credited stock. */
  "images.folders": z.object({ room: folderName, area: folderName, stock: folderName }),
  /** Image groups with their role (replaces images.folders, which is still read when this is missing). */
  "images.groups": z
    .array(imageGroupSchema)
    .min(1, "Cần ít nhất một nhóm ảnh")
    .max(12)
    .refine((g) => new Set(g.map((x) => x.folder.normalize("NFC").toLowerCase())).size === g.length, "Hai nhóm trùng tên thư mục"),
  /** Industry of the workspace (M3); drives wording and the local-rules default. */
  "profile.industry": z.object({ key: z.enum(INDUSTRY_KEYS), custom: z.string().trim().max(80) }),
  /** Local-business rules: place matching in library search, area wording in prompts, distance origin. */
  "seo.localRules": z.boolean(),
  /** Word-count check per SEO format (warn only); the target range is still given to the writer. */
  "seo.lengthCheck": z.boolean(),
  /** Answers of the setup questions (M4a), given to the writing prompts as "Hồ sơ workspace". */
  "profile.setup": setupProfileSchema,
  /** Strict mode for sensitive fields (M4a): stricter prompts, disclaimer, promise phrases, expert review. */
  "content.strict": z.object({
    enabled: z.boolean(),
    disclaimer: z.string().trim().max(500),
    promisePhrases: z.array(z.string().trim().min(2).max(80)).max(60),
    expertReview: z.boolean(),
  }),
  /** Result of the last read-only "Kiểm tra kết nối" Sanity check (for the setup checklist). */
  "sanity.lastCheck": z.object({ at: z.number(), ok: z.boolean(), matched: z.boolean(), message: z.string().max(500) }),
  /** Sanity image fields (assumed until the website's post schema is known). */
  "sanity.imageFields": z.object({ coverField: sanityField, blockType: sanityField, altField: sanityField, creditField: sanityField }),
  "website.kind": z.enum(WEBSITE_KINDS),
  "sanity.postFields": z.object({
    docType: sanityField,
    idPattern: z.string().regex(ID_PATTERN_RE, "Phải có {slug}, chỉ chữ, số, dấu . _ -").max(80),
    title: sanityField,
    titleAlt: optField,
    slug: sanityField,
    excerpt: optField,
    excerptAlt: optField,
    body: sanityField,
    publishedAt: optField,
    category: optField,
    categoryMode: z.enum(["array", "single"]),
    visibleFlag: optField,
    featuredFlag: optField,
    readTime: optField,
    gradient: optField,
  }),
  /** Facebook Page of this workspace (not secret: shown so the owner sees which Page is connected). The token is a secret. */
  "facebook.pageId": z.union([z.literal(""), z.string().regex(/^\d{5,25}$/, "Page ID chỉ gồm chữ số")]),
  /** Name of the workspace's main Page (owner's words), to tell it apart from a test Page. */
  "facebook.pageName": z.string().trim().max(200),
  /** Graph API version, e.g. v27.0 (docs/meta-graph-api.md). */
  "facebook.apiVersion": z.string().regex(/^v\d{1,3}\.\d$/, "Dạng v27.0"),
  /** Result of the last "Kiểm tra kết nối" (never the token). Times are epoch ms; 0 = no expiry. */
  "facebook.tokenInfo": z.object({
    checkedAt: z.number(),
    ok: z.boolean(),
    pageId: z.string().max(30),
    pageName: z.string().max(200),
    message: z.string().max(500),
    expiresAt: z.number().nullable(),
    dataAccessExpiresAt: z.number().nullable(),
  }),
  /** How social posts reach the Page: "manual" (owner posts by hand, app reminds) or "facebook" (Graph API). */
  "social.publishMode": z.enum(SOCIAL_PUBLISH_MODES),
  /** Code-only checks for social posts (Phase 3). */
  "social.rules": z.object({
    /** Characters per format, [min, max]. */
    lengthRanges: z.object({ khoanh_khac: charRange, goc_nhin: charRange, tu_bai_seo: charRange }),
    maxHashtags: z.number().int().min(0).max(30),
    /** Phrases that count as a call to action (a link counts too). */
    ctaPhrases: z.array(z.string().trim().min(2).max(80)).max(50),
    /** Query string added to links to the workspace's own site, with {slug}; empty = no UTM. */
    utmTemplate: z.string().trim().max(300),
  }),
} as const;

export type WorkspaceSettingKey = keyof typeof WORKSPACE_SETTING_SCHEMAS;
export type WorkspaceSettingValue<K extends WorkspaceSettingKey> = z.infer<(typeof WORKSPACE_SETTING_SCHEMAS)[K]>;
export const WORKSPACE_SETTING_KEYS = Object.keys(WORKSPACE_SETTING_SCHEMAS) as WorkspaceSettingKey[];

export function parseWorkspaceSetting<K extends WorkspaceSettingKey>(key: K, value: unknown) {
  return WORKSPACE_SETTING_SCHEMAS[key].safeParse(value);
}

export function getWorkspaceSetting<K extends WorkspaceSettingKey>(
  db: Db,
  workspaceId: number,
  key: K,
): WorkspaceSettingValue<K> | undefined {
  const row = db
    .select()
    .from(workspaceSetting)
    .where(and(eq(workspaceSetting.workspaceId, workspaceId), eq(workspaceSetting.key, key)))
    .get();
  if (!row) return undefined;
  try {
    const parsed = WORKSPACE_SETTING_SCHEMAS[key].safeParse(JSON.parse(row.value));
    return parsed.success ? (parsed.data as WorkspaceSettingValue<K>) : undefined;
  } catch {
    return undefined;
  }
}

export function setWorkspaceSetting<K extends WorkspaceSettingKey>(
  db: Db,
  workspaceId: number,
  key: K,
  value: WorkspaceSettingValue<K>,
): void {
  const json = JSON.stringify(WORKSPACE_SETTING_SCHEMAS[key].parse(value));
  db.insert(workspaceSetting)
    .values({ workspaceId, key, value: json })
    .onConflictDoUpdate({
      target: [workspaceSetting.workspaceId, workspaceSetting.key],
      set: { value: json, updatedAt: sql`(cast(unixepoch('subsec') * 1000 as integer))` },
    })
    .run();
}

export type WorkspaceSettings = {
  siteBaseUrl: string;
  internalLinks: InternalLink[];
  crawlerName: string;
  crawlerUrl: string;
  researchMode: ResearchMode;
};

export function getWorkspaceSettings(db: Db, workspaceId: number): WorkspaceSettings {
  return {
    siteBaseUrl: getWorkspaceSetting(db, workspaceId, "site.baseUrl") ?? "",
    internalLinks: getWorkspaceSetting(db, workspaceId, "seo.internalLinks") ?? [],
    crawlerName: getWorkspaceSetting(db, workspaceId, "crawler.name") ?? "",
    crawlerUrl: getWorkspaceSetting(db, workspaceId, "crawler.url") ?? "",
    researchMode: getWorkspaceSetting(db, workspaceId, "research.mode") ?? "library_first",
  };
}

export type LengthRanges = { listicle: [number, number]; review: [number, number]; guide: [number, number]; explainer: [number, number] };

export function getSeoRules(db: Db, workspaceId: number): { lengthRanges: LengthRanges; overlapThreshold: number } {
  const d = DEFAULT_LENGTH_RANGES;
  return {
    lengthRanges: getWorkspaceSetting(db, workspaceId, "seo.lengthRanges") ?? {
      listicle: [...d.listicle],
      review: [...d.review],
      guide: [...d.guide],
      explainer: [...d.explainer],
    },
    overlapThreshold: getWorkspaceSetting(db, workspaceId, "seo.overlapThreshold") ?? DEFAULT_OVERLAP_THRESHOLD,
  };
}

export type SanitySettings = { projectId: string; dataset: string; apiVersion: string; postPath: string; categoryId: string; gradient: string };

export function getSanitySettings(db: Db, workspaceId: number): SanitySettings {
  return {
    projectId: getWorkspaceSetting(db, workspaceId, "sanity.projectId") ?? "",
    dataset: getWorkspaceSetting(db, workspaceId, "sanity.dataset") ?? "",
    apiVersion: getWorkspaceSetting(db, workspaceId, "sanity.apiVersion") ?? "",
    postPath: getWorkspaceSetting(db, workspaceId, "sanity.postPath") ?? "",
    categoryId: getWorkspaceSetting(db, workspaceId, "sanity.categoryId") ?? "",
    gradient: getWorkspaceSetting(db, workspaceId, "sanity.gradient") ?? "",
  };
}

/** What a workspace is about: industry, local rules, length check and the wording that follows. */
export type ContentProfile = { industry: Industry | null; local: boolean; lengthCheck: boolean; vocab: Vocab };

export function getContentProfile(db: Db, workspaceId: number): ContentProfile {
  const industry = getWorkspaceSetting(db, workspaceId, "profile.industry") ?? null;
  return {
    industry,
    local: getWorkspaceSetting(db, workspaceId, "seo.localRules") ?? defaultLocal(industry),
    lengthCheck: getWorkspaceSetting(db, workspaceId, "seo.lengthCheck") ?? true,
    vocab: vocabFor(industry),
  };
}

export function getSetupProfile(db: Db, workspaceId: number): SetupProfile | null {
  return getWorkspaceSetting(db, workspaceId, "profile.setup") ?? null;
}

export const DEFAULT_DISCLAIMER = "Thông tin trong bài chỉ để tham khảo, không thay thế tư vấn của chuyên gia. Hãy hỏi ý kiến người có chuyên môn trước khi quyết định.";
/** Promises a sensitive-field article must not make (normalised matching, diacritics ignored). */
export const DEFAULT_PROMISE_PHRASES = [
  "chữa khỏi", "khỏi hẳn", "khỏi hoàn toàn", "dứt điểm", "trị tận gốc", "không tác dụng phụ", "an toàn tuyệt đối",
  "cam kết lợi nhuận", "lãi suất cam kết", "chắc chắn lãi", "không rủi ro", "lợi nhuận đảm bảo",
  "chắc chắn thắng", "thắng kiện 100%", "đảm bảo 100%", "cam kết 100%", "hiệu quả 100%",
];

export type StrictMode = WorkspaceSettingValue<"content.strict">;

/** The setting, else on for health/finance/legal (with the default disclaimer and phrases), else off. */
export function getStrictMode(db: Db, workspaceId: number): StrictMode {
  return (
    getWorkspaceSetting(db, workspaceId, "content.strict") ?? {
      enabled: defaultStrict(getContentProfile(db, workspaceId).industry),
      disclaimer: DEFAULT_DISCLAIMER,
      promisePhrases: [...DEFAULT_PROMISE_PHRASES],
      expertReview: true,
    }
  );
}

/** Default folder names per wording (lodging keeps Phòng / Khu vực / Stock). */
export function defaultImageGroups(v: Vocab): ImageGroup[] {
  return IMAGE_ROLES.map((role) => ({ folder: v.roleShort[role], role, note: "" }));
}

export type ImageSettings = { rootPath: string; groups: ImageGroup[] };

/** Groups: the setting, else the three folders of the pre-M3 setting, else the defaults of the wording. */
export function getImageGroups(db: Db, workspaceId: number): ImageGroup[] {
  const groups = getWorkspaceSetting(db, workspaceId, "images.groups");
  if (groups) return groups;
  const legacy = getWorkspaceSetting(db, workspaceId, "images.folders");
  if (legacy) return IMAGE_ROLES.map((role) => ({ folder: legacy[role], role, note: "" }));
  return defaultImageGroups(getContentProfile(db, workspaceId).vocab);
}

export function getImageSettings(db: Db, workspaceId: number): ImageSettings {
  return { rootPath: getWorkspaceSetting(db, workspaceId, "images.rootPath") ?? "", groups: getImageGroups(db, workspaceId) };
}

/** The note the AI gets for an image of this group (the group's own note, else the role's default). */
export function groupNote(groups: ImageGroup[], vocab: Vocab, role: ImageGroup["role"], folder: string): string {
  const g = groups.find((x) => x.role === role && x.folder.normalize("NFC").toLowerCase() === folder.normalize("NFC").toLowerCase());
  return g?.note || vocab.roleNote[role];
}

export type SanityImageFields = { coverField: string; blockType: string; altField: string; creditField: string };

export type SanityPostFields = WorkspaceSettingValue<"sanity.postFields">;

export function getSanityPostFields(db: Db, workspaceId: number): SanityPostFields {
  return getWorkspaceSetting(db, workspaceId, "sanity.postFields") ?? { ...SANITY_POST_PRESET_NEUTRAL };
}

/** Explicit choice, else Sanity when a project ID is set (workspaces from before 2026-11-25), else export only. */
export function getWebsiteKind(db: Db, workspaceId: number): WebsiteKind {
  return getWorkspaceSetting(db, workspaceId, "website.kind") ?? (getWorkspaceSetting(db, workspaceId, "sanity.projectId") ? "sanity" : "export");
}

export function getSanityImageFields(db: Db, workspaceId: number): SanityImageFields {
  return getWorkspaceSetting(db, workspaceId, "sanity.imageFields") ?? { ...DEFAULT_SANITY_IMAGE_FIELDS };
}

export type FacebookSettings = { pageId: string; apiVersion: string; pageName: string };

export function getFacebookSettings(db: Db, workspaceId: number): FacebookSettings {
  return {
    pageId: getWorkspaceSetting(db, workspaceId, "facebook.pageId") ?? "",
    apiVersion: getWorkspaceSetting(db, workspaceId, "facebook.apiVersion") ?? DEFAULT_FACEBOOK_API_VERSION,
    pageName: getWorkspaceSetting(db, workspaceId, "facebook.pageName") ?? "",
  };
}

/** Manual until the owner switches Facebook on (owner decision 2026-11-25). */
export function getSocialPublishMode(db: Db, workspaceId: number): SocialPublishMode {
  return getWorkspaceSetting(db, workspaceId, "social.publishMode") ?? "manual";
}

export type FacebookTokenInfo = WorkspaceSettingValue<"facebook.tokenInfo">;
export type SocialRules = WorkspaceSettingValue<"social.rules">;

export function getSocialRules(db: Db, workspaceId: number): SocialRules {
  const d = DEFAULT_SOCIAL_RULES;
  return (
    getWorkspaceSetting(db, workspaceId, "social.rules") ?? {
      lengthRanges: { khoanh_khac: [...d.lengthRanges.khoanh_khac], goc_nhin: [...d.lengthRanges.goc_nhin], tu_bai_seo: [...d.lengthRanges.tu_bai_seo] },
      maxHashtags: d.maxHashtags,
      ctaPhrases: getContentProfile(db, workspaceId).industry?.key === "luu_tru" ? [...LODGING_CTA_PHRASES, ...d.ctaPhrases] : [...d.ctaPhrases],
      utmTemplate: d.utmTemplate,
    }
  );
}

/** Final URL of a post: website base + post path with the slug, or null if either is missing. */
export function postUrl(db: Db, workspaceId: number, slug: string): string | null {
  const base = getWorkspaceSettings(db, workspaceId).siteBaseUrl;
  const path = getWorkspaceSetting(db, workspaceId, "sanity.postPath");
  return base && path ? `${base}${path.replace("{slug}", encodeURIComponent(slug))}` : null;
}

export function getResearchMode(db: Db, workspaceId: number): ResearchMode {
  return getWorkspaceSetting(db, workspaceId, "research.mode") ?? "library_first";
}

/** Generic token used when a workspace has not named its crawler yet. */
export const DEFAULT_CRAWLER_NAME = "ContentPlatformBot";

/** `<name>/0.1 (+<url>)` from the workspace's crawler settings (falls back to the website URL). */
export function crawlerUserAgent(db: Db, workspaceId: number): string {
  const s = getWorkspaceSettings(db, workspaceId);
  const name = s.crawlerName || DEFAULT_CRAWLER_NAME;
  const url = s.crawlerUrl || s.siteBaseUrl;
  return url ? `${name}/0.1 (+${url})` : `${name}/0.1`;
}

/**
 * Hostnames of the workspace's own website (never researched, never added to the library): the
 * "site.baseUrl" setting, else the first URL in the brand profile's website field.
 */
export function ownDomainsOf(db: Db, workspaceId: number): string[] {
  const base =
    getWorkspaceSetting(db, workspaceId, "site.baseUrl") ||
    db.select({ website: brandProfile.website }).from(brandProfile).where(eq(brandProfile.workspaceId, workspaceId)).get()?.website.match(/https?:\/\/[^\s)]+/)?.[0];
  if (!base) return [];
  try {
    return [new URL(base).hostname.toLowerCase().replace(/^www\./, "")];
  } catch {
    return [];
  }
}

/** "/phong | Phòng" lines -> links; invalid lines are reported by line number. */
export function parseInternalLinks(text: string): { links: InternalLink[]; errors: string[] } {
  const links: InternalLink[] = [];
  const errors: string[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const t = line.trim();
    if (!t) return;
    const [path, ...rest] = t.split("|");
    const parsed = internalLinkSchema.safeParse({ path: path.trim(), label: rest.join("|").trim() });
    if (parsed.success) links.push(parsed.data);
    else errors.push(`Dòng ${i + 1}: ${parsed.error.issues[0]?.message ?? "không hợp lệ"}`);
  });
  return { links, errors };
}

export function formatInternalLinks(links: InternalLink[]): string {
  return links.map((l) => (l.label ? `${l.path} | ${l.label}` : l.path)).join("\n");
}
