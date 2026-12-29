/**
 * Manual publisher (owner decision 2026-11-25): used while the workspace has no Facebook connection.
 * The app never posts. When an approved post's time comes it is listed under "Đến giờ đăng thủ công";
 * the owner copies the text, downloads the approved photos, posts by hand and clicks "Đánh dấu đã đăng"
 * (optionally with the post's link). Nothing here changes the Page.
 */
import { and, eq, lte } from "drizzle-orm";
import { zipSync } from "fflate";
import { logPublish } from "../content/publish-log";
import type { Db } from "../db/client";
import { contentItem, workspace, type ContentItem } from "../db/schema";
import { readImageFile, type ReadFileFn } from "../images/scan";
import { getSocialPublishMode } from "../workspace-settings";
import { socialLink } from "./link";
import { approvedImages, postMessage, prepareFacebookPhoto, socialPublishBlockers, SocialPublishError } from "./publish";

export const MANUAL_ADAPTER = "manual";

function load(db: Db, workspaceId: number, itemId: number): ContentItem {
  const item = db.select().from(contentItem).where(and(eq(contentItem.id, itemId), eq(contentItem.workspaceId, workspaceId))).get();
  if (!item || item.type !== "social") throw new SocialPublishError("Không tìm thấy bài social này.");
  return item;
}

/**
 * Text to paste on Facebook: the caption without fact markers; a link post gets its link (with UTM) on
 * the last line so Facebook builds the preview from it.
 */
export function manualPostText(db: Db, workspaceId: number, itemId: number): string {
  const item = load(db, workspaceId, itemId);
  const text = postMessage(item);
  const link = item.postKind === "link" ? socialLink(db, item).url : null;
  return link && !text.includes(link) ? `${text}\n\n${link}` : text;
}

/** Approved photos of a photo post as a zip (anh-1.jpg ...), resized, without EXIF/GPS; null when there are none. */
export async function manualImagesZip(db: Db, workspaceId: number, itemId: number, opts: { readFile?: ReadFileFn } = {}): Promise<{ zip: Uint8Array; count: number } | null> {
  const item = load(db, workspaceId, itemId);
  if (item.postKind !== "photo") return null;
  const imgs = approvedImages(db, workspaceId, itemId);
  if (!imgs.length) return null;
  const files: Record<string, Uint8Array> = {};
  let n = 0;
  for (const { img } of imgs) files[`anh-${++n}.jpg`] = new Uint8Array(await prepareFacebookPhoto(await readImageFile(db, workspaceId, img, opts.readFile)));
  logPublish(db, { workspaceId, contentItemId: itemId, channel: "facebook", adapter: MANUAL_ADAPTER, action: "export", ok: true });
  return { zip: zipSync(files, { level: 0 }), count: n };
}

/** A facebook.com / fb.com link, or "" (the owner may leave it empty). */
export function parsePostLink(url: string): string {
  const t = url.trim();
  if (!t) return "";
  try {
    const u = new URL(t);
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("protocol");
    if (!/(^|\.)facebook\.com$|(^|\.)fb\.com$|(^|\.)fb\.watch$/.test(u.hostname.toLowerCase())) throw new Error("host");
    return u.toString();
  } catch {
    throw new SocialPublishError("Link phải là link bài trên facebook.com (hoặc để trống).");
  }
}

/**
 * "Đánh dấu đã đăng" (owner click): the approved post is on the Page. Same guards as publishing (approved,
 * checks, facts, images, link article live). A post marked before keeps its link and first date
 * ("Đánh dấu đã cập nhật" after an edit and re-approval).
 */
export function markPostedManually(db: Db, workspaceId: number, itemId: number, url: string, now: Date = new Date()): { action: "publish" | "update"; url: string | null } {
  const item = load(db, workspaceId, itemId);
  const link = parsePostLink(url) || item.externalUrl || null;
  const blockers = socialPublishBlockers(db, workspaceId, itemId);
  if (blockers.length) throw new SocialPublishError(`Chưa đánh dấu đã đăng được: ${blockers.join(" ")}`);
  const action = item.publishedAt ? "update" : "publish";
  db.update(contentItem)
    .set({ status: "published", externalUrl: link, publishedAt: item.publishedAt ?? now, scheduledAt: null, publishAttemptAt: null, lastError: null, updatedAt: now })
    .where(eq(contentItem.id, itemId))
    .run();
  logPublish(db, { workspaceId, contentItemId: itemId, channel: "facebook", adapter: MANUAL_ADAPTER, action, ok: true, externalUrl: link });
  return { action, url: link };
}

/** Workspaces whose social posts are posted by hand (the worker never queues those). */
export function manualWorkspaceIds(db: Db): Set<number> {
  return new Set(
    db
      .select({ id: workspace.id })
      .from(workspace)
      .all()
      .map((w) => w.id)
      .filter((id) => getSocialPublishMode(db, id) === "manual"),
  );
}

/** "Đến giờ đăng thủ công": approved, scheduled social posts whose time has come (manual mode only). */
export function manualDueItems(db: Db, workspaceId: number, now: Date = new Date()): ContentItem[] {
  if (getSocialPublishMode(db, workspaceId) !== "manual") return [];
  return db
    .select()
    .from(contentItem)
    .where(and(eq(contentItem.workspaceId, workspaceId), eq(contentItem.type, "social"), eq(contentItem.status, "scheduled"), lte(contentItem.scheduledAt, now)))
    .all()
    .sort((a, b) => (a.scheduledAt?.getTime() ?? 0) - (b.scheduledAt?.getTime() ?? 0));
}
