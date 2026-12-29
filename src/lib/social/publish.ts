/**
 * Publishing a social post to the workspace's Facebook Page (Phase 3 §3.5). Called from the owner's
 * confirmed "Đăng ngay" / "Cập nhật trên Facebook" / "Xóa trên Facebook" clicks and, for an approved
 * post the owner scheduled, by the worker at that time (rule 1's only exception). Every attempt writes
 * publish_log (channel "facebook", adapter "facebook-graph").
 *
 * Anti-duplicate: `publish_attempt_at` is written right before the request that creates the post, the
 * Facebook post id is saved the moment it comes back, and only then is the post marked published. A
 * retry that finds `publish_attempt_at` still set never posts blindly: it looks for the post on the
 * Page first, and when it cannot be found after a crash it hands the decision to the owner.
 */
import { and, desc, eq, gte } from "drizzle-orm";
import { stripFactMarkers, unacknowledgedNeedsCheck } from "../content/fact-markers";
import { logPublish } from "../content/publish-log";
import type { Db } from "../db/client";
import { contentImageSlot, contentItem, image, publishLog, type ContentItem } from "../db/schema";
import { imageBlockers, listSlots } from "../images/slots";
import { readImageFile, type ReadFileFn } from "../images/scan";
import { FacebookApiError, fbErrorMessage, type FacebookClient } from "../publish/facebook-graph";
import { facebookMissing } from "../publish/facebook";
import { secretStatus } from "../secrets";
import { getFacebookSettings, getSocialPublishMode } from "../workspace-settings";
import { runSocialCheck } from "./check";
import { socialLink } from "./link";
import sharp from "sharp";

/** Vietnamese, user-facing. `retryable` tells the worker whether trying again can help. */
export class SocialPublishError extends Error {
  constructor(
    message: string,
    readonly retryable = false,
  ) {
    super(message);
  }
}

export const FB_PHOTO_MAX_EDGE = 2048;
export const FB_PHOTO_QUALITY = 85;
export const UNKNOWN_OUTCOME_MESSAGE =
  "Không chắc bài đã lên fanpage: app dừng giữa lúc đăng và không tìm thấy bài trên fanpage. Mở fanpage kiểm tra: nếu đã có bài thì bấm \"Đã thấy trên fanpage\", nếu chưa có thì bấm \"Đăng lại\".";

const ADAPTER = "facebook-graph";

function load(db: Db, workspaceId: number, itemId: number): ContentItem {
  const item = db.select().from(contentItem).where(and(eq(contentItem.id, itemId), eq(contentItem.workspaceId, workspaceId))).get();
  if (!item || item.type !== "social") throw new SocialPublishError("Không tìm thấy bài social này.");
  return item;
}

/** The caption as posted: fact markers removed, whitespace tidied. */
export function postMessage(item: Pick<ContentItem, "bodyMd">): string {
  return stripFactMarkers(item.bodyMd ?? "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const sameText = (a: string, b: string) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();

/**
 * Why a social post cannot go to Facebook now or at its scheduled time (empty = it can). Same list for
 * "Lên lịch", "Đăng ngay" and the worker.
 */
export function socialPublishBlockers(db: Db, workspaceId: number, itemId: number): string[] {
  const item = load(db, workspaceId, itemId);
  const out: string[] = [];
  if (item.status !== "approved" && item.status !== "scheduled") out.push("Bài chưa được duyệt.");
  if (!postMessage(item)) out.push("Bài chưa có nội dung.");
  const check = runSocialCheck(db, workspaceId, itemId);
  if (check.failed) out.push(`Còn ${check.failed} lỗi kiểm tra.`);
  const pending = unacknowledgedNeedsCheck(db, workspaceId, itemId).length;
  if (pending) out.push(`Còn ${pending} dữ kiện cần kiểm tra chưa xác nhận.`);
  out.push(...imageBlockers(db, workspaceId, itemId));
  if (item.postKind === "link") {
    const link = socialLink(db, item);
    if (!link.url) out.push("Bài kèm link chưa có bài SEO đi kèm hoặc website chưa cài đặt.");
    else if (!link.published) out.push("Bài SEO đi kèm chưa đăng trên website, link chưa mở được.");
  }
  // the manual publisher needs no connection: the owner posts by hand
  if (getSocialPublishMode(db, workspaceId) === "facebook") {
    const hasToken = Boolean(secretStatus(db, workspaceId).find((s) => s.key === "facebook.pageToken")?.present);
    const missing = facebookMissing(db, workspaceId, hasToken);
    if (missing.length) out.push(`Chưa cài đặt: ${missing.join(", ")}.`);
  }
  return out;
}

/** Approved images of a photo post, in order (the guards above already require them). */
export function approvedImages(db: Db, workspaceId: number, itemId: number) {
  return listSlots(db, workspaceId, itemId)
    .filter((s) => s.status === "approved" && s.selectedImageId)
    .map((s) => ({ slot: s, img: db.select().from(image).where(and(eq(image.id, s.selectedImageId!), eq(image.workspaceId, workspaceId))).get() }))
    .filter((x): x is { slot: typeof x.slot; img: NonNullable<typeof x.img> } => Boolean(x.img));
}

/** JPEG for Facebook: longest edge 2048px, quality 85, all metadata (EXIF/GPS) stripped. */
/** Facebook's Page photo limit is 4 MB for JPEG (Page photos reference, checked 2026-11-25); stay under it. */
export const FB_PHOTO_MAX_BYTES = 4 * 1024 * 1024 - 64 * 1024;

export async function prepareFacebookPhoto(buf: Buffer): Promise<Buffer> {
  // smaller steps only when a very detailed photo is still over the limit
  for (const [edge, quality] of [[FB_PHOTO_MAX_EDGE, FB_PHOTO_QUALITY], [FB_PHOTO_MAX_EDGE, 75], [1600, 75], [1280, 70]] as const) {
    const out = await sharp(buf).rotate().resize(edge, edge, { fit: "inside", withoutEnlargement: true }).jpeg({ quality, mozjpeg: true }).toBuffer();
    if (out.length <= FB_PHOTO_MAX_BYTES) return out;
  }
  throw new SocialPublishError("Ảnh quá lớn để đăng lên Facebook (giới hạn 4 MB) ngay cả sau khi thu nhỏ. Chọn ảnh khác.");
}

/** publish_log errors that start with this had no answer from Facebook (the post may exist). */
export const UNKNOWN_PREFIX = "Không rõ kết quả: ";

/**
 * True when the last attempt got an HTTP answer from Facebook (an error), so no post was created. A
 * crash leaves no log row; a network error or timeout is logged with UNKNOWN_PREFIX.
 */
function lastAttemptAnswered(db: Db, item: ContentItem): boolean {
  if (!item.publishAttemptAt) return false;
  const last = db
    .select({ error: publishLog.error })
    .from(publishLog)
    .where(and(eq(publishLog.contentItemId, item.id), eq(publishLog.channel, "facebook"), eq(publishLog.ok, false), gte(publishLog.createdAt, item.publishAttemptAt)))
    .orderBy(desc(publishLog.id))
    .get();
  return Boolean(last && !(last.error ?? "").startsWith(UNKNOWN_PREFIX));
}

export type SocialPublishResult = { externalId: string; url: string; action: "publish" | "update"; reconciled?: boolean; photos?: number };

function markPublished(db: Db, item: ContentItem, externalId: string, url: string, now: Date) {
  db.update(contentItem)
    .set({ status: "published", externalId, externalUrl: url, publishedAt: item.publishedAt ?? now, scheduledAt: null, publishAttemptAt: null, lastError: null, updatedAt: now })
    .where(eq(contentItem.id, item.id))
    .run();
}

function markFailed(db: Db, item: ContentItem, message: string, now: Date, keepAttempt: boolean) {
  db.update(contentItem)
    .set({ status: "failed", lastError: message, scheduledAt: null, updatedAt: now, ...(keepAttempt ? {} : { publishAttemptAt: null }) })
    .where(eq(contentItem.id, item.id))
    .run();
}

const fallbackUrl = (id: string) => `https://www.facebook.com/${encodeURIComponent(id)}`;

/**
 * Publishes (or, for a post already on the Page, updates the text of) an approved social post.
 * `final` = the worker's last attempt: a temporary failure then becomes `failed` instead of retrying.
 */
export async function publishSocialPost(
  db: Db,
  workspaceId: number,
  itemId: number,
  client: FacebookClient,
  now: Date = new Date(),
  opts: { readFile?: ReadFileFn; final?: boolean } = {},
): Promise<SocialPublishResult> {
  let item = load(db, workspaceId, itemId);
  const log = (ok: boolean, action: "publish" | "update", extra: { error?: string; externalId?: string; externalUrl?: string } = {}) =>
    logPublish(db, { workspaceId, contentItemId: itemId, channel: "facebook", adapter: ADAPTER, action, ok, ...extra });
  const message = postMessage(item);

  // 1. The post id was saved but the status was not (crash right after): finish, never post again.
  if (item.publishAttemptAt && item.externalId) {
    const url = item.externalUrl ?? (await client.permalink(item.externalId)) ?? fallbackUrl(item.externalId);
    markPublished(db, item, item.externalId, url, now);
    log(true, "publish", { externalId: item.externalId, externalUrl: url });
    return { externalId: item.externalId, url, action: "publish", reconciled: true };
  }

  // 2. Outcome unknown: look for the post on the Page before anything else.
  if (item.publishAttemptAt && !item.externalId) {
    let found: { id: string } | undefined;
    try {
      found = (await client.recentPosts(item.publishAttemptAt.getTime())).find((p) => sameText(p.message, message));
    } catch (err) {
      const msg = err instanceof FacebookApiError ? fbErrorMessage(err) : String(err);
      log(false, "publish", { error: `Không đọc được bài trên fanpage để đối chiếu: ${msg}` });
      if (err instanceof FacebookApiError && err.kind === "transient" && !opts.final) throw new SocialPublishError(msg, true);
      markFailed(db, item, `${UNKNOWN_OUTCOME_MESSAGE} (${msg})`, now, true);
      throw new SocialPublishError(UNKNOWN_OUTCOME_MESSAGE);
    }
    if (found) {
      db.update(contentItem).set({ externalId: found.id }).where(eq(contentItem.id, item.id)).run();
      const url = (await client.permalink(found.id)) ?? fallbackUrl(found.id);
      markPublished(db, item, found.id, url, now);
      log(true, "publish", { externalId: found.id, externalUrl: url });
      return { externalId: found.id, url, action: "publish", reconciled: true };
    }
    if (!lastAttemptAnswered(db, item)) {
      // no answer last time (the app stopped mid-request) and no post on the Page: the owner decides
      markFailed(db, item, UNKNOWN_OUTCOME_MESSAGE, now, true);
      log(false, "publish", { error: UNKNOWN_OUTCOME_MESSAGE });
      throw new SocialPublishError(UNKNOWN_OUTCOME_MESSAGE);
    }
    // Facebook answered with an error last time and the post is not on the Page: safe to try again.
    db.update(contentItem).set({ publishAttemptAt: null }).where(eq(contentItem.id, item.id)).run();
    item = load(db, workspaceId, itemId);
  }

  const blockers = socialPublishBlockers(db, workspaceId, itemId);
  if (blockers.length) {
    const msg = `Chưa đăng được: ${blockers.join(" ")}`;
    log(false, item.externalId ? "update" : "publish", { error: msg });
    throw new SocialPublishError(msg);
  }

  // 3. Already on the Page: only its text can change (Graph API limit).
  if (item.externalId) {
    try {
      await client.editPost(item.externalId, message);
    } catch (err) {
      const msg = err instanceof FacebookApiError ? fbErrorMessage(err) : `Facebook báo lỗi: ${err instanceof Error ? err.message : String(err)}`;
      log(false, "update", { error: msg, externalId: item.externalId });
      throw new SocialPublishError(msg, err instanceof FacebookApiError && err.kind === "transient" && !opts.final);
    }
    const url = item.externalUrl ?? fallbackUrl(item.externalId);
    markPublished(db, item, item.externalId, url, now);
    log(true, "update", { externalId: item.externalId, externalUrl: url });
    return { externalId: item.externalId, url, action: "update" };
  }

  // 4. New post.
  let postId: string | null = null;
  let photos = 0;
  const beginAttempt = () => db.update(contentItem).set({ publishAttemptAt: now, lastError: null }).where(eq(contentItem.id, item.id)).run();
  try {
    if (item.postKind === "photo") {
      const imgs = approvedImages(db, workspaceId, itemId);
      if (!imgs.length) throw new SocialPublishError("Bài có ảnh nhưng chưa có ảnh đã duyệt.");
      const files = [] as { data: Buffer; filename: string }[];
      for (const { img } of imgs) files.push({ data: await prepareFacebookPhoto(await readImageFile(db, workspaceId, img, opts.readFile)), filename: `anh-${img.id}.jpg` });
      photos = files.length;
      if (files.length === 1) {
        beginAttempt();
        const r = await client.uploadPhoto({ ...files[0], caption: message, published: true });
        postId = r.postId ?? r.id;
      } else {
        // unpublished uploads create no post, so they may be repeated safely
        const ids: string[] = [];
        for (const f of files) ids.push((await client.uploadPhoto({ ...f, published: false })).id);
        beginAttempt();
        postId = (await client.createFeedPost({ message, attachedMedia: ids })).id;
      }
    } else {
      const link = item.postKind === "link" ? socialLink(db, item).url : null;
      beginAttempt();
      postId = (await client.createFeedPost({ message, link: link ?? undefined })).id;
    }
    // saved the moment Facebook returns it, before anything else can fail
    db.update(contentItem).set({ externalId: postId }).where(eq(contentItem.id, item.id)).run();
  } catch (err) {
    if (err instanceof SocialPublishError) {
      log(false, "publish", { error: err.message });
      throw err;
    }
    const fb = err instanceof FacebookApiError ? err : null;
    const msg = fb ? fbErrorMessage(fb) : `Không đăng được: ${err instanceof Error ? err.message : String(err)}`;
    // no HTTP answer (network, timeout, a crash mid-request): Facebook may have created the post
    const unknown = !fb || fb.httpStatus == null;
    log(false, "publish", { error: unknown ? `${UNKNOWN_PREFIX}${msg}` : msg });
    if (!fb) throw err; // e.g. the image file is unreadable or the process died: the attempt marker stays
    const retry = fb.kind === "transient" && !opts.final;
    if (!retry) {
      // auth/permission/invalid answers mean no post was created; a final transient error leaves the
      // marker so a later "Đăng lại" still checks the Page first
      markFailed(db, item, msg, now, fb.kind === "transient");
    }
    throw new SocialPublishError(msg, retry);
  }

  const url = (await client.permalink(postId)) ?? fallbackUrl(postId);
  markPublished(db, load(db, workspaceId, itemId), postId, url, now);
  log(true, "publish", { externalId: postId, externalUrl: url });
  return { externalId: postId, url, action: "publish", photos };
}

/** "Xóa trên Facebook" (owner click, confirmed): removes the post from the Page; the item goes back to Đã duyệt. */
export async function deleteSocialPost(db: Db, workspaceId: number, itemId: number, client: FacebookClient, now: Date = new Date()): Promise<void> {
  const item = load(db, workspaceId, itemId);
  if (item.status !== "published" || !item.externalId) throw new SocialPublishError("Bài chưa có trên Facebook.");
  try {
    await client.deletePost(item.externalId);
  } catch (err) {
    const msg = err instanceof FacebookApiError ? fbErrorMessage(err) : String(err);
    logPublish(db, { workspaceId, contentItemId: itemId, channel: "facebook", adapter: ADAPTER, action: "delete", ok: false, error: msg, externalId: item.externalId });
    throw new SocialPublishError(msg);
  }
  logPublish(db, { workspaceId, contentItemId: itemId, channel: "facebook", adapter: ADAPTER, action: "delete", ok: true, externalId: item.externalId, externalUrl: item.externalUrl });
  db.update(contentItem).set({ status: "approved", externalId: null, externalUrl: null, publishedAt: null, publishAttemptAt: null, updatedAt: now }).where(eq(contentItem.id, itemId)).run();
}

/**
 * "Đăng lại" on a failed post (owner click): back to Đã duyệt so it can be published or scheduled.
 * The attempt marker stays when the outcome was unknown, so the next publish still checks the Page.
 */
export function retryFailedPost(db: Db, workspaceId: number, itemId: number, now: Date = new Date()): void {
  const item = load(db, workspaceId, itemId);
  if (item.status !== "failed") throw new SocialPublishError("Chỉ bài Thất bại mới đăng lại được.");
  db.update(contentItem).set({ status: "approved", lastError: null, updatedAt: now }).where(eq(contentItem.id, itemId)).run();
}

/** "Đã thấy trên fanpage" (owner click): the post is on the Page after all; optional link to it. */
export function markSeenOnPage(db: Db, workspaceId: number, itemId: number, url: string, now: Date = new Date()): void {
  const item = load(db, workspaceId, itemId);
  if (item.status !== "failed") throw new SocialPublishError("Chỉ dùng cho bài Thất bại.");
  let link: string | null = null;
  if (url.trim()) {
    try {
      const u = new URL(url.trim());
      if (!/(^|\.)facebook\.com$|(^|\.)fb\.com$/.test(u.hostname)) throw new Error("host");
      link = u.toString();
    } catch {
      throw new SocialPublishError("Link phải là link bài trên facebook.com.");
    }
  }
  db.update(contentItem)
    .set({ status: "published", externalUrl: link, publishedAt: item.publishedAt ?? now, publishAttemptAt: null, lastError: null, scheduledAt: null, updatedAt: now })
    .where(eq(contentItem.id, itemId))
    .run();
  logPublish(db, { workspaceId, contentItemId: itemId, channel: "facebook", adapter: "manual", action: "publish", ok: true, externalUrl: link });
}

/** For the confirmation dialog: which Page it goes to (name from the last check) and the link. No network call. */
export function socialPublishPlan(db: Db, workspaceId: number, itemId: number) {
  const item = load(db, workspaceId, itemId);
  const fb = getFacebookSettings(db, workspaceId);
  const photos = item.postKind === "photo" ? db.select({ id: contentImageSlot.id }).from(contentImageSlot).where(and(eq(contentImageSlot.contentItemId, itemId), eq(contentImageSlot.status, "approved"))).all().length : 0;
  return { pageId: fb.pageId, isUpdate: Boolean(item.externalId), link: item.postKind === "link" ? socialLink(db, item).url : null, photos, scheduledAt: item.scheduledAt };
}
