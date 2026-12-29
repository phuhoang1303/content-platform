import { sql } from "drizzle-orm";
import { blob, index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

const createdAt = () =>
  integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(cast(unixepoch('subsec') * 1000 as integer))`);

const updatedAt = () =>
  integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(cast(unixepoch('subsec') * 1000 as integer))`);

export const workspace = sqliteTable("workspace", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  createdAt: createdAt(),
  /** Archived (2026-11-25): hidden from the menu, skipped by the worker; can be unarchived. */
  archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
});

export const brandProfile = sqliteTable("brand_profile", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  workspaceId: integer("workspace_id")
    .notNull()
    .unique()
    .references(() => workspace.id, { onDelete: "cascade" }),
  name: text("name").notNull().default(""),
  tagline: text("tagline").notNull().default(""),
  website: text("website").notNull().default(""),
  location: text("location").notNull().default(""),
  description: text("description").notNull().default(""),
  targetGuests: text("target_guests").notNull().default(""),
  rooms: text("rooms").notNull().default(""),
  contact: text("contact").notNull().default(""),
  seoStyleRules: text("seo_style_rules").notNull().default(""),
  socialStyleRules: text("social_style_rules").notNull().default(""),
  /** One phrase per line. */
  bannedPhrases: text("banned_phrases").notNull().default(""),
  updatedAt: updatedAt(),
});

export const EXAMPLE_POST_TYPES = ["social", "seo"] as const;
export type ExamplePostType = (typeof EXAMPLE_POST_TYPES)[number];

export const examplePost = sqliteTable(
  "example_post",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: integer("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    type: text("type", { enum: EXAMPLE_POST_TYPES }).notNull(),
    title: text("title").notNull(),
    format: text("format"),
    body: text("body"),
    url: text("url"),
    /** Stable key for seeded rows so the seed can upsert; null for user-added rows. */
    seedKey: text("seed_key"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("example_post_ws_seed_key").on(t.workspaceId, t.seedKey)],
);

export const pillar = sqliteTable(
  "pillar",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: integer("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("pillar_ws_name").on(t.workspaceId, t.name)],
);

export const JOB_STATUSES = ["queued", "running", "done", "failed"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const job = sqliteTable(
  "job",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: integer("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    status: text("status", { enum: JOB_STATUSES }).notNull().default("queued"),
    /** JSON */
    payload: text("payload").notNull().default("{}"),
    /** JSON */
    result: text("result"),
    error: text("error"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    runAfter: integer("run_after", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(cast(unixepoch('subsec') * 1000 as integer))`),
    startedAt: integer("started_at", { mode: "timestamp_ms" }),
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("job_status_run_after").on(t.status, t.runAfter),
    index("job_ws_created").on(t.workspaceId, t.createdAt),
  ],
);

export const aiUsage = sqliteTable(
  "ai_usage",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: integer("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    /** What the call was for, e.g. "ai_test", "research.summarise". */
    step: text("step").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    inputChars: integer("input_chars").notNull().default(0),
    outputChars: integer("output_chars").notNull().default(0),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    costUsd: real("cost_usd").notNull().default(0),
    /** Tavily credits used by this call (null for AI calls). */
    credits: integer("credits"),
    /** True when the call is billed outside a subscription/free tier and counts toward the cap. */
    isPaid: integer("is_paid", { mode: "boolean" }).notNull().default(false),
    ok: integer("ok", { mode: "boolean" }).notNull().default(true),
    error: text("error"),
    durationMs: integer("duration_ms"),
    jobId: integer("job_id").references(() => job.id, { onDelete: "set null" }),
    /** Related content item (table arrives in a later phase). */
    contentItemId: integer("content_item_id"),
    createdAt: createdAt(),
  },
  (t) => [index("ai_usage_ws_created").on(t.workspaceId, t.createdAt)],
);

/** Per-workspace key/value settings (JSON values), typed in `src/lib/workspace-settings.ts`. */
export const workspaceSetting = sqliteTable(
  "workspace_setting",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: integer("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    value: text("value").notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("workspace_setting_ws_key").on(t.workspaceId, t.key)],
);

/**
 * Per-workspace secrets (Sanity token, Facebook page token, Google refresh token), AES-256-GCM with
 * APP_ENCRYPTION_KEY. Only ciphertext is stored; see `src/lib/secrets.ts`.
 */
export const workspaceSecret = sqliteTable(
  "workspace_secret",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: integer("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    /** base64 */
    ciphertext: text("ciphertext").notNull(),
    /** base64, 12 random bytes per write */
    iv: text("iv").notNull(),
    /** base64 GCM auth tag */
    tag: text("tag").notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("workspace_secret_ws_key").on(t.workspaceId, t.key)],
);

/** Platform-wide key/value settings (JSON values): AI provider mode, paid cap. The only table without workspace_id. */
export const setting = sqliteTable("setting", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: updatedAt(),
});

// ---------------------------------------------------------------------------
// Phase 1: weekly plan + research
// ---------------------------------------------------------------------------

export const WEEK_PLAN_STATUSES = ["draft", "locked"] as const;
export type WeekPlanStatus = (typeof WEEK_PLAN_STATUSES)[number];

export const weekPlan = sqliteTable(
  "week_plan",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: integer("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    /** Monday of the week, YYYY-MM-DD in Asia/Ho_Chi_Minh. */
    weekStart: text("week_start").notNull(),
    status: text("status", { enum: WEEK_PLAN_STATUSES }).notNull().default("draft"),
    /** JSON, see WeekConfig in src/features/week-plan/config.ts */
    config: text("config").notNull().default("{}"),
    lockedAt: integer("locked_at", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("week_plan_ws_week").on(t.workspaceId, t.weekStart)],
);

export const CONTENT_TYPES = ["seo", "social"] as const;
export type ContentType = (typeof CONTENT_TYPES)[number];

export const SOCIAL_FORMATS = ["khoanh_khac", "goc_nhin", "tu_bai_seo"] as const;
export type SocialFormat = (typeof SOCIAL_FORMATS)[number];

/** Phase 3: how a social post goes to Facebook. */
export const POST_KINDS = ["photo", "link", "text"] as const;
export type PostKind = (typeof POST_KINDS)[number];

/** PLAN section 3. Only a user action moves an item to approved and beyond. */
export const CONTENT_STATUSES = [
  "idea",
  "draft",
  "in_review",
  "approved",
  "scheduled",
  "published",
  /** Social only (Phase 3): a Facebook publish failed or its outcome is unknown; waits for the owner. */
  "failed",
] as const;
export type ContentStatus = (typeof CONTENT_STATUSES)[number];

export const RESEARCH_PACK_STATUSES = ["queued", "running", "done", "failed"] as const;
export type ResearchPackStatus = (typeof RESEARCH_PACK_STATUSES)[number];

export const researchPack = sqliteTable(
  "research_pack",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: integer("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    weekPlanId: integer("week_plan_id")
      .notNull()
      .references(() => weekPlan.id, { onDelete: "cascade" }),
    pillarId: integer("pillar_id")
      .notNull()
      .references(() => pillar.id, { onDelete: "restrict" }),
    status: text("status", { enum: RESEARCH_PACK_STATUSES }).notNull().default("queued"),
    /** JSON string[] */
    queries: text("queries").notNull().default("[]"),
    /**
     * JSON Candidate[] (url, title, score, state pending/done/failed). Lets a retried job resume
     * without paying for the searches again.
     */
    candidates: text("candidates").notNull().default("[]"),
    error: text("error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("research_pack_week_pillar").on(t.weekPlanId, t.pillarId)],
);

export const contentItem = sqliteTable(
  "content_item",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: integer("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    weekPlanId: integer("week_plan_id")
      .notNull()
      .references(() => weekPlan.id, { onDelete: "cascade" }),
    type: text("type", { enum: CONTENT_TYPES }).notNull(),
    pillarId: integer("pillar_id").references(() => pillar.id, { onDelete: "set null" }),
    topic: text("topic").notNull().default(""),
    mainKeyword: text("main_keyword"),
    angle: text("angle").notNull().default(""),
    socialFormat: text("social_format", { enum: SOCIAL_FORMATS }),
    /** YYYY-MM-DD */
    publishDate: text("publish_date").notNull(),
    status: text("status", { enum: CONTENT_STATUSES }).notNull().default("idea"),
    reason: text("reason").notNull().default(""),
    sortOrder: integer("sort_order").notNull().default(0),
    researchPackId: integer("research_pack_id").references(() => researchPack.id, {
      onDelete: "set null",
    }),
    // --- SEO article (Phase 2). Markdown is the canonical body; fact markers [[fc:<id>]] stay in it
    // and are stripped only from what is published.
    /** JSON: the SEO brief (see `seoBriefSchema`). */
    seoBrief: text("seo_brief"),
    title: text("title"),
    metaDescription: text("meta_description"),
    /** Uniqueness within the workspace is a checker rule, not a constraint, so drafts can still be saved. */
    slug: text("slug"),
    bodyMd: text("body_md"),
    /** JSON: [{ q, a }] (3-5). */
    faq: text("faq"),
    /** JSON: result of the last SEO check. */
    seoCheck: text("seo_check"),
    externalId: text("external_id"),
    externalUrl: text("external_url"),
    publishedAt: integer("published_at", { mode: "timestamp_ms" }),
    /** Phase 2b: when the worker publishes this approved item (status `scheduled`). Never published late. */
    scheduledAt: integer("scheduled_at", { mode: "timestamp_ms" }),
    // --- Social post (Phase 3). The caption is body_md (with [[fc:<id>]] markers, stripped on publish).
    /** The SEO article this post draws from and links to. */
    linkedItemId: integer("linked_item_id"),
    postKind: text("post_kind", { enum: POST_KINDS }),
    /** Last publish error shown to the owner (Vietnamese). */
    lastError: text("last_error"),
    /**
     * Set right before a Facebook request that creates the post, cleared when the outcome is known.
     * If it is still set on a retry, the outcome is unknown: reconcile, never re-post blindly.
     */
    publishAttemptAt: integer("publish_attempt_at", { mode: "timestamp_ms" }),
    /** Strict mode (M4a): hash of title, body and FAQ when the owner ticked "Chuyên gia đã xem"; editing any of them needs a new review. */
    expertReviewHash: text("expert_review_hash"),
    expertReviewedAt: integer("expert_reviewed_at", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("content_item_week").on(t.weekPlanId, t.publishDate),
    index("content_item_ws_created").on(t.workspaceId, t.createdAt),
    index("content_item_ws_slug").on(t.workspaceId, t.slug),
  ],
);

/** Which fact cards an article uses (from its [[fc:<id>]] markers). */
export const contentFactRef = sqliteTable(
  "content_fact_ref",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: integer("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    contentItemId: integer("content_item_id")
      .notNull()
      .references(() => contentItem.id, { onDelete: "cascade" }),
    factCardId: integer("fact_card_id")
      .notNull()
      .references(() => factCard.id, { onDelete: "cascade" }),
    /** Owner clicked "Đã kiểm tra" for a needs_check card. Required before approval. */
    acknowledgedAt: integer("acknowledged_at", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("content_fact_ref_item_card").on(t.contentItemId, t.factCardId)],
);

export const VERSION_AUTHORS = ["ai", "owner"] as const;
export type VersionAuthor = (typeof VERSION_AUTHORS)[number];
export const VERSION_REASONS = ["brief", "draft", "revise", "rewrite", "manual", "restore", "images"] as const;
export type VersionReason = (typeof VERSION_REASONS)[number];

/** Snapshot of an article (title, meta, slug, body_md, faq) at each AI step or owner save. */
export const contentVersion = sqliteTable(
  "content_version",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: integer("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    contentItemId: integer("content_item_id")
      .notNull()
      .references(() => contentItem.id, { onDelete: "cascade" }),
    author: text("author", { enum: VERSION_AUTHORS }).notNull(),
    reason: text("reason", { enum: VERSION_REASONS }).notNull(),
    /** JSON: { title, metaDescription, slug, bodyMd, faq } */
    snapshot: text("snapshot").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("content_version_item").on(t.contentItemId, t.createdAt)],
);

/**
 * Hashed 8-word shingles of a source's extracted text (computed at extract time). Hashes only, never
 * text: a packed little-endian Uint32Array, sorted and de-duplicated.
 */
export const sourceFingerprint = sqliteTable("source_fingerprint", {
  sourceId: integer("source_id")
    .primaryKey()
    .references(() => source.id, { onDelete: "cascade" }),
  workspaceId: integer("workspace_id")
    .notNull()
    .references(() => workspace.id, { onDelete: "cascade" }),
  hashes: blob("hashes", { mode: "buffer" }).notNull(),
  shingleCount: integer("shingle_count").notNull(),
  createdAt: createdAt(),
});

export const PUBLISH_ACTIONS = ["draft", "publish", "update", "export", "delete"] as const;
export type PublishAction = (typeof PUBLISH_ACTIONS)[number];

/** One row per publish/export attempt (adapter calls and file exports). */
export const publishLog = sqliteTable(
  "publish_log",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: integer("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    contentItemId: integer("content_item_id")
      .notNull()
      .references(() => contentItem.id, { onDelete: "cascade" }),
    /** "website" for SEO; "facebook" for social. */
    channel: text("channel").notNull(),
    /** "sanity" | "export-file" | "manual" | "facebook-graph" */
    adapter: text("adapter").notNull(),
    action: text("action", { enum: PUBLISH_ACTIONS }).notNull(),
    ok: integer("ok", { mode: "boolean" }).notNull(),
    error: text("error"),
    externalId: text("external_id"),
    externalUrl: text("external_url"),
    createdAt: createdAt(),
  },
  (t) => [index("publish_log_item").on(t.contentItemId, t.createdAt)],
);

// ---------------------------------------------------------------------------
// Phase 1b: source library + local index
// ---------------------------------------------------------------------------

export const SITE_STATUSES = ["pending", "trusted", "blocked"] as const;
export type SiteStatus = (typeof SITE_STATUSES)[number];
export const SITE_ORIGINS = ["auto", "manual", "seed"] as const;

export const site = sqliteTable(
  "site",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: integer("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    /** Lowercase host without www. */
    domain: text("domain").notNull(),
    name: text("name").notNull().default(""),
    status: text("status", { enum: SITE_STATUSES }).notNull().default("pending"),
    origin: text("origin", { enum: SITE_ORIGINS }).notNull().default("auto"),
    sitemapUrl: text("sitemap_url"),
    rssUrl: text("rss_url"),
    /** One path pattern per line ("*" wildcard). */
    includePaths: text("include_paths").notNull().default(""),
    excludePaths: text("exclude_paths").notNull().default(""),
    lastIndexedAt: integer("last_indexed_at", { mode: "timestamp_ms" }),
    articlesCount: integer("articles_count").notNull().default(0),
    indexError: text("index_error"),
    notes: text("notes").notNull().default(""),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("site_ws_domain").on(t.workspaceId, t.domain)],
);

export const SITE_ARTICLE_STATUSES = ["active", "gone"] as const;

/** Library entry: URL + title + dates only, never page bodies. FTS5 index: site_article_fts. */
export const siteArticle = sqliteTable(
  "site_article",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: integer("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    siteId: integer("site_id")
      .notNull()
      .references(() => site.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    title: text("title").notNull().default(""),
    /** Lowercase, no diacritics: title + slug words + path category. */
    searchText: text("search_text").notNull().default(""),
    publishedAt: integer("published_at", { mode: "timestamp_ms" }),
    status: text("status", { enum: SITE_ARTICLE_STATUSES }).notNull().default("active"),
    indexedAt: integer("indexed_at", { mode: "timestamp_ms" }),
  },
  (t) => [uniqueIndex("site_article_site_url").on(t.siteId, t.url), index("site_article_ws").on(t.workspaceId, t.status)],
);

export const SOURCE_DISCOVERY = ["library", "tavily", "pasted"] as const;
export type SourceDiscovery = (typeof SOURCE_DISCOVERY)[number];

export const SOURCE_ORIGINS = ["auto", "pasted"] as const;
export const SOURCE_STATUSES = ["active", "dropped"] as const;
export const EXCERPT_MAX = 500;

/** Never stores full page text: only summary + a short excerpt. */
export const source = sqliteTable(
  "source",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: integer("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    researchPackId: integer("research_pack_id")
      .notNull()
      .references(() => researchPack.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    title: text("title").notNull().default(""),
    domain: text("domain").notNull().default(""),
    origin: text("origin", { enum: SOURCE_ORIGINS }).notNull().default("auto"),
    /** Higher = more important. Pasted URLs get a high priority. */
    priority: integer("priority").notNull().default(0),
    status: text("status", { enum: SOURCE_STATUSES }).notNull().default("active"),
    summary: text("summary").notNull().default(""),
    /** At most EXCERPT_MAX characters. */
    excerpt: text("excerpt").notNull().default(""),
    /** When the page was extracted. Copied unchanged when a source is reused, so card expiry keeps counting. */
    fetchedAt: integer("fetched_at", { mode: "timestamp_ms" }),
    /** Set when this row was copied from an earlier extraction of the same URL (the original source id). */
    reusedFromSourceId: integer("reused_from_source_id"),
    /** Library site of this URL's domain (Phase 1b). */
    siteId: integer("site_id").references(() => site.id, { onDelete: "set null" }),
    /** How the URL was found: own library, Tavily search, or pasted by the owner. */
    discovery: text("discovery", { enum: SOURCE_DISCOVERY }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("source_pack_url").on(t.researchPackId, t.url),
    index("source_ws_url").on(t.workspaceId, t.url),
  ],
);

export const FACT_CARD_KINDS = ["fact", "question", "outline", "gap"] as const;
export type FactCardKind = (typeof FACT_CARD_KINDS)[number];

export const factCard = sqliteTable(
  "fact_card",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: integer("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    researchPackId: integer("research_pack_id")
      .notNull()
      .references(() => researchPack.id, { onDelete: "cascade" }),
    sourceId: integer("source_id")
      .notNull()
      .references(() => source.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: FACT_CARD_KINDS }).notNull(),
    text: text("text").notNull(),
    needsCheck: integer("needs_check", { mode: "boolean" }).notNull().default(false),
    /** fetched_at + 30 days (needs_check) or + 90 days. Copied unchanged on reuse. */
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("fact_card_pack").on(t.researchPackId), index("fact_card_source").on(t.sourceId)],
);

export type Workspace = typeof workspace.$inferSelect;
export type Site = typeof site.$inferSelect;
export type SiteArticle = typeof siteArticle.$inferSelect;
export type BrandProfile = typeof brandProfile.$inferSelect;
export type ExamplePost = typeof examplePost.$inferSelect;
export type Pillar = typeof pillar.$inferSelect;
export type Job = typeof job.$inferSelect;
export type AiUsage = typeof aiUsage.$inferSelect;
export type WeekPlan = typeof weekPlan.$inferSelect;
export type ContentItem = typeof contentItem.$inferSelect;
export type ResearchPack = typeof researchPack.$inferSelect;
export type Source = typeof source.$inferSelect;
export type FactCard = typeof factCard.$inferSelect;
export type ContentFactRef = typeof contentFactRef.$inferSelect;
export type ContentVersion = typeof contentVersion.$inferSelect;
export type PublishLog = typeof publishLog.$inferSelect;

// ---------------------------------------------------------------------------
// Phase 2c: image library (synced Drive folder) + image positions in articles
// ---------------------------------------------------------------------------

export const IMAGE_SOURCES = ["room", "area", "stock"] as const;
export type ImageSource = (typeof IMAGE_SOURCES)[number];
export const IMAGE_STATUSES = ["new", "labeled", "unavailable", "missing_credit", "error", "missing"] as const;
export type ImageStatus = (typeof IMAGE_STATUSES)[number];
export const IMAGE_LABEL_ORIGINS = ["ai", "folder", "owner"] as const;
export type ImageLabelOrigin = (typeof IMAGE_LABEL_ORIGINS)[number];

/** One photo found under the workspace's image folder. Known files are never re-processed. */
export const image = sqliteTable(
  "image",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: integer("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    /** Path relative to `images.rootPath`, forward slashes, NFC. */
    relPath: text("rel_path").notNull(),
    source: text("source", { enum: IMAGE_SOURCES }).notNull(),
    /** Second-level folder: room or place name ("" when the file sits directly in the source folder). */
    groupName: text("group_name").notNull().default(""),
    fileSize: integer("file_size").notNull(),
    /** File mtime in ms. */
    fileMtime: integer("file_mtime").notNull(),
    sha1: text("sha1"),
    width: integer("width"),
    height: integer("height"),
    status: text("status", { enum: IMAGE_STATUSES }).notNull().default("new"),
    kind: text("kind").notNull().default(""),
    description: text("description").notNull().default(""),
    altSuggested: text("alt_suggested").notNull().default(""),
    labelOrigin: text("label_origin", { enum: IMAGE_LABEL_ORIGINS }),
    creditAuthor: text("credit_author"),
    /** "pexels" | "unsplash" */
    creditSource: text("credit_source"),
    creditUrl: text("credit_url"),
    /** Vietnamese, user-facing. */
    error: text("error"),
    hasThumb: integer("has_thumb", { mode: "boolean" }).notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("image_ws_path").on(t.workspaceId, t.relPath),
    index("image_ws_source").on(t.workspaceId, t.source, t.status),
    index("image_ws_sha1").on(t.workspaceId, t.sha1),
  ],
);

export const IMAGE_SLOT_ROLES = ["cover", "body"] as const;
export type ImageSlotRole = (typeof IMAGE_SLOT_ROLES)[number];
export const IMAGE_SLOT_STATUSES = ["no_candidates", "candidates", "selected", "approved"] as const;
export type ImageSlotStatus = (typeof IMAGE_SLOT_STATUSES)[number];
export const IMAGE_SLOT_PREFS = ["room", "area"] as const;
export type ImageSlotPref = (typeof IMAGE_SLOT_PREFS)[number];

/** An image position in an article: the cover, or a `[[img:<slotKey>]]` marker in the body. */
export const contentImageSlot = sqliteTable(
  "content_image_slot",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: integer("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    contentItemId: integer("content_item_id")
      .notNull()
      .references(() => contentItem.id, { onDelete: "cascade" }),
    /** "cover" or "img-<n>"; the body marker is [[img:<slotKey>]]. */
    slotKey: text("slot_key").notNull(),
    role: text("role", { enum: IMAGE_SLOT_ROLES }).notNull(),
    purpose: text("purpose").notNull().default(""),
    subject: text("subject").notNull().default(""),
    kindHint: text("kind_hint").notNull().default(""),
    sourcePref: text("source_pref", { enum: IMAGE_SLOT_PREFS }).notNull(),
    /**
     * Room photos are also allowed here although the position is not about a room: the cover, and
     * positions in the section about staying at the brand (owner decision 2026-11-15).
     */
    roomOk: integer("room_ok", { mode: "boolean" }).notNull().default(false),
    status: text("status", { enum: IMAGE_SLOT_STATUSES }).notNull().default("no_candidates"),
    selectedImageId: integer("selected_image_id").references(() => image.id, { onDelete: "set null" }),
    /** True while the selection is the code's suggestion (the owner has not picked). */
    suggested: integer("suggested", { mode: "boolean" }).notNull().default(false),
    alt: text("alt").notNull().default(""),
    /** JSON: image ids, best first (2-3). */
    candidates: text("candidates").notNull().default("[]"),
    approvedAt: integer("approved_at", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("image_slot_item_key").on(t.contentItemId, t.slotKey),
    // an image at most once per article (NULLs do not collide in SQLite)
    uniqueIndex("image_slot_item_image").on(t.contentItemId, t.selectedImageId),
    index("image_slot_ws_status").on(t.workspaceId, t.status),
  ],
);

/** Assets already uploaded for an image, so re-publishing never uploads twice. */
export const imageUpload = sqliteTable(
  "image_upload",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: integer("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    imageId: integer("image_id")
      .notNull()
      .references(() => image.id, { onDelete: "cascade" }),
    /** e.g. "sanity:<projectId>/<dataset>" */
    target: text("target").notNull(),
    /** Resize settings, e.g. "w1600q80". */
    variant: text("variant").notNull(),
    assetId: text("asset_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("image_upload_key").on(t.workspaceId, t.imageId, t.target, t.variant)],
);

export type Image = typeof image.$inferSelect;
export type ContentImageSlot = typeof contentImageSlot.$inferSelect;
export type ImageUpload = typeof imageUpload.$inferSelect;

// ---------------------------------------------------------------------------
// Phase 2b: assistant chat (the model interprets; the owner confirms; the app executes)
// ---------------------------------------------------------------------------

export const ASSISTANT_ROLES = ["user", "assistant"] as const;
export type AssistantRole = (typeof ASSISTANT_ROLES)[number];

export const assistantMessage = sqliteTable(
  "assistant_message",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: integer("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    role: text("role", { enum: ASSISTANT_ROLES }).notNull(),
    text: text("text").notNull(),
    /** Screen the owner was on, e.g. "/bai-seo/1". */
    screen: text("screen").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [index("assistant_message_ws").on(t.workspaceId, t.createdAt)],
);

export const ASSISTANT_ACTION_TYPES = ["publish_now", "reschedule", "regenerate_topic", "write_draft", "rewrite_section", "research_topup", "apply_rewrite"] as const;
export type AssistantActionType = (typeof ASSISTANT_ACTION_TYPES)[number];
export const ASSISTANT_ACTION_STATUSES = ["proposed", "confirmed", "cancelled", "executed", "failed"] as const;
export type AssistantActionStatus = (typeof ASSISTANT_ACTION_STATUSES)[number];

export const assistantAction = sqliteTable(
  "assistant_action",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: integer("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    /** The assistant message that proposed it. */
    messageId: integer("message_id")
      .notNull()
      .references(() => assistantMessage.id, { onDelete: "cascade" }),
    type: text("type", { enum: ASSISTANT_ACTION_TYPES }).notNull(),
    /** JSON: typed params of the action. */
    params: text("params").notNull(),
    /** JSON: what the confirmation card shows (title, item, effects, url). */
    card: text("card").notNull(),
    status: text("status", { enum: ASSISTANT_ACTION_STATUSES }).notNull().default("proposed"),
    /** JSON result (job id, url, suggestion text) or a Vietnamese error. */
    result: text("result"),
    error: text("error"),
    confirmedAt: integer("confirmed_at", { mode: "timestamp_ms" }),
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("assistant_action_ws").on(t.workspaceId, t.createdAt), index("assistant_action_message").on(t.messageId)],
);

export type AssistantMessage = typeof assistantMessage.$inferSelect;
export type AssistantAction = typeof assistantAction.$inferSelect;

// M4b: setup suggestions (approved by the owner item by item) and source site checks.

export const SUGGESTION_KINDS = ["pillar", "keyword", "voice", "banned", "image_group", "local_rules", "strict"] as const;
export type SuggestionKind = (typeof SUGGESTION_KINDS)[number];
export const SUGGESTION_STATUSES = ["pending", "accepted", "rejected"] as const;
export type SuggestionStatus = (typeof SUGGESTION_STATUSES)[number];

/** One AI suggestion for setting up a workspace. Nothing is applied until the owner accepts it. */
export const setupSuggestion = sqliteTable(
  "setup_suggestion",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: integer("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    /** The "Tạo gợi ý" run it came from. */
    runId: text("run_id").notNull(),
    kind: text("kind", { enum: SUGGESTION_KINDS }).notNull(),
    /** JSON, typed per kind (see src/lib/setup/suggest.ts). */
    payload: text("payload").notNull(),
    reason: text("reason").notNull().default(""),
    status: text("status", { enum: SUGGESTION_STATUSES }).notNull().default("pending"),
    decidedAt: integer("decided_at", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
  },
  (t) => [index("setup_suggestion_ws").on(t.workspaceId, t.status)],
);

export const SOURCE_CHECK_ORIGINS = ["suggested", "bulk"] as const;
export const SOURCE_CHECK_STATUSES = ["queued", "ok", "blocked", "error", "added", "dismissed"] as const;
export type SourceCheckStatus = (typeof SOURCE_CHECK_STATUSES)[number];

/** A candidate source site, checked (robots.txt, sitemap/RSS, language) before the owner adds it. */
export const sourceCheck = sqliteTable(
  "source_check",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: integer("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    batchId: text("batch_id").notNull(),
    origin: text("origin", { enum: SOURCE_CHECK_ORIGINS }).notNull(),
    /** What the owner pasted or the search found. */
    input: text("input").notNull(),
    domain: text("domain"),
    status: text("status", { enum: SOURCE_CHECK_STATUSES }).notNull().default("queued"),
    reason: text("reason").notNull().default(""),
    title: text("title").notNull().default(""),
    sitemapUrl: text("sitemap_url"),
    rssUrl: text("rss_url"),
    lang: text("lang"),
    /** Search query that found it (suggested sources). */
    query: text("query").notNull().default(""),
    checkedAt: integer("checked_at", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
  },
  (t) => [index("source_check_ws_batch").on(t.workspaceId, t.batchId)],
);

export type SetupSuggestion = typeof setupSuggestion.$inferSelect;
export type SourceCheck = typeof sourceCheck.$inferSelect;
