/**
 * Sanity adapter (Phase 2 section 6; configurable per workspace since 2026-11-25). Server-side only.
 * Project, dataset, API version and the `post` field mapping are workspace settings; the write token is
 * the workspace's encrypted secret. "Gửi bản nháp" writes a `drafts.<id>` document (never public);
 * "Xuất bản" happens only from the owner's confirmed click on an approved article (rule 1) or at the time
 * the owner scheduled. Every attempt writes publish_log.
 */
import { createClient } from "@sanity/client";
import { and, eq } from "drizzle-orm";
import { logPublish } from "../content/publish-log";
import { snapshotOf } from "../content/versions";
import type { Db } from "../db/client";
import { contentItem } from "../db/schema";
import { getSecret, SecretsError } from "../secrets";
import { getSanityPostFields, getSanitySettings, postUrl, type SanityPostFields } from "../workspace-settings";
import { imageBlockers } from "../images/slots";
import type { ReadFileFn } from "../images/scan";
import { normalizeVi } from "../research/text";
import { buildPostImages } from "./sanity-assets";
import { mapArticleToPost, newPostId } from "./sanity-mapping";

export type SanityMutation =
  | { createIfNotExists: Record<string, unknown> & { _id: string; _type: string } }
  | { patch: { id: string; set?: Record<string, unknown>; setIfMissing?: Record<string, unknown> } }
  | { delete: { id: string } };

/** What the adapter needs from Sanity; tests use the in-memory fake. */
export interface SanityWriter {
  fetch<T>(query: string, params?: Record<string, unknown>): Promise<T>;
  mutate(mutations: SanityMutation[]): Promise<void>;
  /** Uploads an image asset (JPEG bytes); Sanity returns the asset document. */
  uploadImage(data: Buffer, filename: string): Promise<{ _id: string }>;
}

export function createSanityWriter(cfg: { projectId: string; dataset: string; apiVersion: string; token: string }): SanityWriter {
  const client = createClient({ ...cfg, useCdn: false, perspective: "raw" });
  return {
    fetch: (query, params) => client.fetch(query, params ?? {}),
    async mutate(mutations) {
      await client.mutate(mutations as never, { visibility: "sync" });
    },
    async uploadImage(data, filename) {
      const asset = await client.assets.upload("image", data, { filename, contentType: "image/jpeg" });
      return { _id: asset._id };
    },
  };
}

export class PublishError extends Error {}

/** GROQ for the mapped fields. Field names are validated by the settings schema (letters, digits, "_"). */
export const q = {
  byId: `*[_id == $id][0]{_id}`,
  slugTaken: (f: SanityPostFields) => `count(*[_type == $type && ${f.slug}.current == $slug && !(_id in [$id, "drafts." + $id])])`,
  titles: (f: SanityPostFields) => `*[_type == $type && !(_id in [$id, "drafts." + $id])][0...2000]{_id, "t": ${f.title}}`,
  count: `count(*[_type == $type])`,
  sample: `*[_type == $type && !(_id in path("drafts.**"))] | order(_updatedAt desc)[0]`,
  types: `array::unique(*[!(_id in path("drafts.**"))][0...2000]._type)`,
};

export type PublishPlan = { docId: string; slug: string; url: string | null; isUpdate: boolean };

/** What "Xuất bản" will do (shown in the confirmation dialog). No network call. */
export function planPublish(db: Db, workspaceId: number, itemId: number): PublishPlan {
  const item = db.select().from(contentItem).where(and(eq(contentItem.id, itemId), eq(contentItem.workspaceId, workspaceId))).get();
  if (!item || item.type !== "seo") throw new PublishError("Không tìm thấy bài SEO này.");
  const slug = item.slug ?? "";
  const fields = getSanityPostFields(db, workspaceId);
  return { docId: item.externalId ?? newPostId(slug, fields.idPattern), slug, url: postUrl(db, workspaceId, slug), isUpdate: Boolean(item.externalId) };
}

/** Builds the writer from workspace settings + secret, or explains what is missing. */
export function writerFor(db: Db, workspaceId: number): SanityWriter {
  const s = getSanitySettings(db, workspaceId);
  const missing = [!s.projectId && "Project ID", !s.dataset && "Dataset", !s.apiVersion && "API version"].filter(Boolean);
  if (missing.length) throw new PublishError(`Chưa cài đặt Sanity: thiếu ${missing.join(", ")} (Cài đặt › Kết nối website).`);
  let token: string | null;
  try {
    token = getSecret(db, workspaceId, "sanity.token");
  } catch (err) {
    throw new PublishError(err instanceof SecretsError ? err.message : "Không đọc được token Sanity.");
  }
  if (!token) throw new PublishError("Chưa có Sanity write token (Cài đặt › Kết nối website).");
  return createSanityWriter({ projectId: s.projectId, dataset: s.dataset, apiVersion: s.apiVersion, token });
}

const sameTitle = (a: string, b: string) => normalizeVi(a).replace(/[^a-z0-9]+/g, " ").trim() === normalizeVi(b).replace(/[^a-z0-9]+/g, " ").trim();

export type PublishConflicts = { slugTaken: boolean; sameTitle: { id: string; title: string }[] };

/**
 * Before "Gửi bản nháp" / "Xuất bản": is the slug used by another document of the type (blocks), and do
 * other documents have the same title, ignoring case and diacritics (warning in the dialog)? Read-only.
 */
export async function checkPublishConflicts(db: Db, workspaceId: number, itemId: number, writer: SanityWriter): Promise<PublishConflicts> {
  const plan = planPublish(db, workspaceId, itemId);
  const item = db.select().from(contentItem).where(eq(contentItem.id, itemId)).get()!;
  const f = getSanityPostFields(db, workspaceId);
  const params = { type: f.docType, slug: plan.slug, id: plan.docId };
  const taken = await writer.fetch<number>(q.slugTaken(f), params);
  const rows = await writer.fetch<{ _id: string; t: unknown }[]>(q.titles(f), params);
  const title = item.title ?? "";
  return {
    slugTaken: taken > 0,
    sameTitle: title ? rows.filter((r) => typeof r.t === "string" && sameTitle(r.t, title)).map((r) => ({ id: r._id, title: String(r.t) })) : [],
  };
}

export type PublishResult = { externalId: string; url: string; action: "publish" | "update" | "draft"; images: { uploaded: number; reused: number } };

/**
 * Sends an article to Sanity. `draft: true` ("Gửi bản nháp") writes/updates `drafts.<id>` only: the live
 * post (if any) is untouched and the item's status does not change. Otherwise ("Xuất bản", re-publish,
 * scheduled time): checks the slug is free, creates the post if needed, overwrites only the fields the app
 * owns, removes the app's draft, and marks the item published. Re-publishing updates the same document.
 */
export async function publishArticle(
  db: Db,
  workspaceId: number,
  itemId: number,
  writer: SanityWriter,
  now: Date = new Date(),
  opts: { readFile?: ReadFileFn; draft?: boolean } = {},
): Promise<PublishResult> {
  // A scheduled article is still an approved one: the worker publishes it at its time, and "Đăng ngay"
  // publishes it early (its schedule is cleared on success).
  const item = db.select().from(contentItem).where(and(eq(contentItem.id, itemId), eq(contentItem.workspaceId, workspaceId))).get();
  if (!item || item.type !== "seo") throw new PublishError("Không tìm thấy bài SEO này.");
  const draft = Boolean(opts.draft);
  const action = draft ? "draft" : item.externalId ? "update" : "publish";
  const log = (ok: boolean, extra: { error?: string; externalId?: string; externalUrl?: string } = {}) =>
    logPublish(db, { workspaceId, contentItemId: itemId, channel: "website", adapter: "sanity", action, ok, ...extra });
  try {
    if (draft) {
      if (!["in_review", "approved", "scheduled", "published"].includes(item.status)) throw new PublishError("Chỉ gửi bản nháp được bài Chờ duyệt hoặc Đã duyệt.");
    } else if (item.status !== "approved" && item.status !== "scheduled") throw new PublishError("Chỉ xuất bản được bài Đã duyệt.");
    // Phase 2c: the owner must have approved the cover and every image position (server-side guard)
    const imgBlock = imageBlockers(db, workspaceId, itemId);
    if (imgBlock.length) throw new PublishError(`Chưa ${draft ? "gửi bản nháp" : "xuất bản"} được vì ảnh: ${imgBlock.join(" ")}`);
    const snap = snapshotOf(item);
    if (!snap.slug || !snap.title || !snap.bodyMd.trim()) throw new PublishError("Bài thiếu title, slug hoặc nội dung.");
    const s = getSanitySettings(db, workspaceId);
    const f = getSanityPostFields(db, workspaceId);
    const url = postUrl(db, workspaceId, snap.slug);
    if (!url) throw new PublishError("Chưa cài đặt Website hoặc đường dẫn bài (Cài đặt › Website và › Kết nối website).");
    const docId = item.externalId ?? newPostId(snap.slug, f.idPattern);

    if (!item.externalId) {
      // A different document already using this id (e.g. a hand-made post) is never overwritten.
      const existing = await writer.fetch<{ _id: string } | null>(q.byId, { id: docId });
      if (existing) throw new PublishError(`Trên website đã có bài với id "${docId}". Đổi slug rồi duyệt lại.`);
    }
    const taken = await writer.fetch<number>(q.slugTaken(f), { type: f.docType, slug: snap.slug, id: docId });
    if (taken > 0) throw new PublishError(`Slug "${snap.slug}" đã được bài khác trên website dùng. Đổi slug rồi duyệt lại.`);

    const imgs = await buildPostImages(db, workspaceId, itemId, snap.bodyMd, writer, { readFile: opts.readFile });
    const doc = mapArticleToPost({ docId, ...snap, categoryId: s.categoryId, gradient: s.gradient, now, images: imgs.images }, f, { draft });
    const target = draft ? `drafts.${docId}` : docId;
    const create = { ...doc.create, _id: target } as Record<string, unknown> & { _id: string; _type: string };
    const patch = { id: target, set: doc.set, ...(Object.keys(doc.setIfMissing).length ? { setIfMissing: doc.setIfMissing } : {}) };
    await writer.mutate(draft ? [{ createIfNotExists: create }, { patch }] : [{ createIfNotExists: create }, { patch }, { delete: { id: `drafts.${docId}` } }]);

    if (!draft) {
      db.update(contentItem)
        .set({ status: "published", externalId: docId, externalUrl: url, publishedAt: item.publishedAt ?? now, scheduledAt: null, updatedAt: now })
        .where(eq(contentItem.id, itemId))
        .run();
    }
    log(true, { externalId: target, externalUrl: draft ? undefined : url });
    return { externalId: target, url, action, images: { uploaded: imgs.uploaded, reused: imgs.reused } };
  } catch (err) {
    const message = err instanceof PublishError ? err.message : `Sanity báo lỗi: ${err instanceof Error ? err.message : String(err)}`;
    log(false, { error: message });
    throw new PublishError(message);
  }
}

export type FieldIssue = { field: keyof SanityPostFields; level: "missing" | "type"; message: string };
export type ConnectionCheck = {
  ok: boolean;
  message: string;
  /** True when the sample post matches the saved mapping exactly (nothing to change). */
  matched?: boolean;
  posts?: number;
  /** Mapping proposed from a sample document (the owner confirms or edits it). */
  proposal?: SanityPostFields;
  issues?: FieldIssue[];
  sampleFields?: string[];
  types?: string[];
};

type Sample = Record<string, unknown>;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isSlug = (v: unknown) => isObj(v) && v._type === "slug";
const isPortableText = (v: unknown) => Array.isArray(v) && v.some((b) => isObj(b) && b._type === "block");
const isRef = (v: unknown) => isObj(v) && typeof v._ref === "string";
const isDateLike = (v: unknown) => typeof v === "string" && !Number.isNaN(Date.parse(v)) && /\d{4}-\d{2}-\d{2}/.test(v);

/**
 * Proposes a field mapping from one sample document: keeps the current name when the sample has it with
 * the right kind of value, else picks the best candidate. Pure (tested without Sanity).
 */
export function proposeMapping(sample: Sample, current: SanityPostFields, docType: string): { proposal: SanityPostFields; issues: FieldIssue[] } {
  const keys = Object.keys(sample).filter((k) => !k.startsWith("_"));
  const pick = (cur: string, ok: (v: unknown, k: string) => boolean, names: RegExp): string => {
    if (cur && cur in sample && ok(sample[cur], cur)) return cur;
    return keys.find((k) => names.test(k) && ok(sample[k], k)) ?? keys.find((k) => ok(sample[k], k) && names.test(k.toLowerCase())) ?? "";
  };
  const str = (v: unknown) => typeof v === "string";
  const title = pick(current.title, str, /^(title|name|heading|headline)$/i);
  const titleAlt = pick(current.titleAlt, (v, k) => str(v) && k !== title, new RegExp(`^${title || "title"}(en|_en|vi|_vi|alt)$`, "i"));
  const slug = pick(current.slug, isSlug, /slug/i) || keys.find((k) => isSlug(sample[k])) || "";
  const excerpt = pick(current.excerpt, str, /^(excerpt|description|summary|metadescription|seodescription|lead)$/i);
  const excerptAlt = pick(current.excerptAlt, (v, k) => str(v) && k !== excerpt, new RegExp(`^${excerpt || "excerpt"}(en|_en|vi|_vi|alt)$`, "i"));
  const body = pick(current.body, isPortableText, /^(body|content|text|blocks)$/i) || keys.find((k) => isPortableText(sample[k])) || "";
  const publishedAt = pick(current.publishedAt, isDateLike, /^(publishedat|published_at|date|publishdate|publishedon)$/i);
  const catArray = (v: unknown) => Array.isArray(v) && v.length > 0 && v.every(isRef);
  const category = pick(current.category, (v) => catArray(v) || isRef(v), /categor|topic|section/i);
  const visibleFlag = pick(current.visibleFlag, (v) => typeof v === "boolean", /^(ispublished|published|visible|isvisible|active)$/i);
  const featuredFlag = pick(current.featuredFlag, (v) => typeof v === "boolean", /^(isfeatured|featured)$/i);
  const readTime = pick(current.readTime, (v) => typeof v === "number", /read/i);
  const gradient = pick(current.gradient, str, /gradient/i);
  const proposal: SanityPostFields = {
    docType,
    idPattern: current.idPattern,
    title: title || current.title,
    titleAlt,
    slug: slug || current.slug,
    excerpt,
    excerptAlt,
    body: body || current.body,
    publishedAt,
    category,
    categoryMode: category && isRef(sample[category]) ? "single" : "array",
    visibleFlag,
    featuredFlag,
    readTime,
    gradient,
  };
  const issues: FieldIssue[] = [];
  const need = (field: keyof SanityPostFields, found: string, label: string, typeOk: (v: unknown) => boolean, typeMsg: string) => {
    if (found) return;
    const cur = current[field] as string;
    if (cur && cur in sample && !typeOk(sample[cur])) issues.push({ field, level: "type", message: `Trường "${cur}" có nhưng ${typeMsg}.` });
    else issues.push({ field, level: "missing", message: `Không thấy trường ${label} trong bài mẫu.` });
  };
  need("title", title, "tiêu đề (chuỗi)", str, "không phải chuỗi");
  need("slug", slug, "slug (kiểu slug)", isSlug, "không phải kiểu slug {current}");
  need("body", body, "thân bài (Portable Text)", isPortableText, "không phải Portable Text (mảng block): app chưa ghi được kiểu này");
  return { proposal, issues };
}

/**
 * "Kiểm tra kết nối" (read-only, 2026-11-25): counts documents of the mapped type, reads the newest one and
 * proposes a mapping from its fields, reporting missing fields and fields of another type. Writes nothing.
 */
/** Sanity's English errors, in words the owner can act on (found in the trial run, M5). */
export function sanityErrorVi(err: unknown): string {
  const m = err instanceof Error ? err.message : String(err);
  if (/project user not found|unauthorized|invalid token|session not found|401/i.test(m)) return "token không thuộc project này hoặc đã bị thu hồi. Tạo token Editor trong đúng project trên sanity.io/manage rồi dán lại.";
  if (/insufficient permissions|permission|403/i.test(m)) return "token không có quyền cần thiết (cần quyền Editor).";
  if (/dataset not found|404/i.test(m)) return "không có dataset này trong project. Kiểm tra lại tên dataset.";
  if (/project.*not found/i.test(m)) return "không tìm thấy project. Kiểm tra lại Project ID.";
  return m;
}

export async function checkSanityConnection(writer: SanityWriter, current: SanityPostFields): Promise<ConnectionCheck> {
  let posts: number;
  try {
    posts = await writer.fetch<number>(q.count, { type: current.docType });
  } catch (err) {
    return { ok: false, message: `Không đọc được dữ liệu Sanity: ${sanityErrorVi(err)}` };
  }
  if (posts === 0) {
    const types = (await writer.fetch<string[]>(q.types).catch(() => [])).filter((t) => !t.startsWith("sanity.") && !t.startsWith("system."));
    return {
      ok: false,
      posts,
      types,
      message: `Đọc được dataset nhưng không có tài liệu kiểu "${current.docType}". Các kiểu đang có: ${types.slice(0, 12).join(", ") || "(không thấy)"}. Chọn đúng kiểu bài viết trong ánh xạ.`,
    };
  }
  const sample = await writer.fetch<Sample | null>(q.sample, { type: current.docType });
  if (!sample) return { ok: false, posts, message: "Không đọc được bài mẫu." };
  const { proposal, issues } = proposeMapping(sample, current, current.docType);
  const changed = (Object.keys(proposal) as (keyof SanityPostFields)[]).filter((k) => proposal[k] !== current[k]);
  const blocking = issues.length > 0;
  return {
    ok: !blocking,
    matched: !blocking && changed.length === 0,
    posts,
    proposal,
    issues,
    sampleFields: Object.keys(sample).filter((k) => !k.startsWith("_")).sort(),
    message: blocking
      ? `Đọc được ${posts} bài "${current.docType}" nhưng ánh xạ chưa khớp: ${issues.map((i) => i.message).join(" ")}`
      : changed.length
        ? `Đọc được ${posts} bài "${current.docType}". Đề xuất đổi ánh xạ: ${changed.map((k) => `${k}: "${current[k]}" → "${proposal[k]}"`).join(", ")}. Bấm "Dùng đề xuất" để áp dụng. Không ghi gì lên Sanity.`
        : `Đọc được ${posts} bài "${current.docType}"; ánh xạ hiện tại khớp với bài mẫu. Không ghi gì lên Sanity.`,
  };
}
