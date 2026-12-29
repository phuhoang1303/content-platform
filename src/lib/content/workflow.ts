/**
 * Owner workflow for SEO articles: save, submit, approve (guarded), return to draft, acknowledge
 * needs_check facts, restore. Called only from server actions behind the owner's clicks; no job or AI
 * path calls `approveArticle` (rule 1).
 */
import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { contentImageSlot, contentItem, type ContentItem, type ContentStatus } from "../db/schema";
import { runSeoCheck } from "../seo/run-check";
import type { SeoCheck } from "../seo/check";
import { acknowledgeFactRef, unacknowledgedNeedsCheck } from "./fact-markers";
import { imageBlockers, syncSlotsWithBody } from "../images/slots";
import { logPublish } from "./publish-log";
import { restoreVersion, saveArticle, snapshotOf, type ArticleSnapshot } from "./versions";

export type WorkflowResult = { ok: true; status: ContentStatus; message: string; check?: SeoCheck } | { ok: false; message: string; blockers?: string[] };

function load(db: Db, workspaceId: number, itemId: number): ContentItem | null {
  const item = db.select().from(contentItem).where(and(eq(contentItem.id, itemId), eq(contentItem.workspaceId, workspaceId))).get();
  return item && item.type === "seo" ? item : null;
}

/** Leaving `scheduled` always drops the schedule (an edited article is never published at the old time). */
const setStatus = (db: Db, itemId: number, status: ContentStatus) =>
  db
    .update(contentItem)
    .set({ status, updatedAt: new Date(), ...(status === "scheduled" ? {} : { scheduledAt: null }) })
    .where(eq(contentItem.id, itemId))
    .run();

const sameSnapshot = (a: ArticleSnapshot, b: ArticleSnapshot) => JSON.stringify(a) === JSON.stringify(b);

/** Status after an owner edit: an approved/published article needs approval again; an idea becomes a draft. */
function statusAfterEdit(current: ContentStatus, changed: boolean): ContentStatus {
  if (!changed) return current;
  if (current === "idea") return "draft";
  if (current === "approved" || current === "scheduled" || current === "published") return "in_review";
  return current;
}

/** "Lưu": saves the owner's version and re-runs the checker. */
export function saveOwnerEdit(db: Db, workspaceId: number, itemId: number, snap: ArticleSnapshot, now?: Date): WorkflowResult {
  const item = load(db, workspaceId, itemId);
  if (!item) return { ok: false, message: "Không tìm thấy bài SEO này." };
  const changed = !sameSnapshot(snapshotOf(item), snap);
  if (changed) saveArticle(db, workspaceId, itemId, snap, { author: "owner", reason: "manual", now });
  // image positions whose marker the owner deleted go away with it
  syncSlotsWithBody(db, workspaceId, itemId, snap.bodyMd);
  const status = statusAfterEdit(item.status, changed);
  if (status !== item.status) setStatus(db, itemId, status);
  const check = runSeoCheck(db, workspaceId, itemId);
  const reapprove = status === "in_review" && item.status !== "in_review" && item.status !== "draft" && item.status !== "idea";
  return {
    ok: true,
    status,
    check,
    message: !changed ? "Không có thay đổi." : reapprove ? "Đã lưu. Bài đã sửa nên cần duyệt lại." : "Đã lưu phiên bản mới.",
  };
}

/**
 * "Bỏ vị trí ảnh" (found in the M5 trial run: a position no image fits blocked the draft and publish,
 * and the editor had no way to remove it). Removes the position's [[img:key]] marker from the body and
 * saves like "Lưu": a new owner version, the position goes with its marker, an approved or published
 * article needs approval again, the check runs again. The cover cannot be removed (a cover is required).
 */
export function removeImagePosition(db: Db, workspaceId: number, slotId: number, now?: Date): WorkflowResult {
  const slot = db
    .select()
    .from(contentImageSlot)
    .where(and(eq(contentImageSlot.id, slotId), eq(contentImageSlot.workspaceId, workspaceId)))
    .get();
  if (!slot) return { ok: false, message: "Không tìm thấy vị trí ảnh này." };
  if (slot.role !== "body") return { ok: false, message: "Ảnh bìa là bắt buộc nên không bỏ được; hãy thêm ảnh vào thư viện rồi chọn." };
  const item = load(db, workspaceId, slot.contentItemId);
  if (!item) return { ok: false, message: "Chỉ bỏ được vị trí ảnh trong bài SEO." };
  const marker = `[[img:${slot.slotKey}]]`;
  const body = item.bodyMd ?? "";
  if (!body.includes(marker)) {
    // a position whose marker is already gone: just drop it
    db.delete(contentImageSlot).where(eq(contentImageSlot.id, slot.id)).run();
    return { ok: true, status: item.status, message: "Đã bỏ vị trí ảnh.", check: runSeoCheck(db, workspaceId, item.id) };
  }
  const bodyMd = body
    .split(marker)
    .join("")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const r = saveOwnerEdit(db, workspaceId, item.id, { ...snapshotOf(item), bodyMd }, now);
  if (!r.ok) return r;
  return { ...r, message: r.message === "Đã lưu. Bài đã sửa nên cần duyệt lại." ? "Đã bỏ vị trí ảnh. Bài đã sửa nên cần duyệt lại." : "Đã bỏ vị trí ảnh." };
}

/** "Gửi duyệt": draft -> in_review. */
export function submitForReview(db: Db, workspaceId: number, itemId: number): WorkflowResult {
  const item = load(db, workspaceId, itemId);
  if (!item) return { ok: false, message: "Không tìm thấy bài SEO này." };
  if (item.status !== "draft") return { ok: false, message: "Chỉ gửi duyệt được bài đang ở trạng thái Nháp." };
  if (!item.bodyMd?.trim()) return { ok: false, message: "Bài chưa có nội dung." };
  setStatus(db, itemId, "in_review");
  return { ok: true, status: "in_review", message: "Đã chuyển sang Chờ duyệt.", check: runSeoCheck(db, workspaceId, itemId) };
}

/** Why the article cannot be approved now (empty = can approve). Always re-runs the checker. */
export function approvalBlockers(db: Db, workspaceId: number, itemId: number): { blockers: string[]; check: SeoCheck | null } {
  const item = load(db, workspaceId, itemId);
  if (!item) return { blockers: ["Không tìm thấy bài SEO này."], check: null };
  const blockers: string[] = [];
  if (item.status !== "in_review") blockers.push("Bài phải ở trạng thái Chờ duyệt.");
  const check = runSeoCheck(db, workspaceId, itemId);
  for (const r of check.results) if (r.level === "fail") blockers.push(`${r.label}: ${r.detail}`);
  const pending = unacknowledgedNeedsCheck(db, workspaceId, itemId).length;
  if (pending) blockers.push(`Còn ${pending} dữ kiện cần kiểm tra chưa bấm "Đã kiểm tra".`);
  return { blockers, check };
}

/**
 * "Duyệt": the server-side approve guard. Refused while any check fails or any needs_check fact is
 * unacknowledged. Only the owner's click reaches this function.
 */
export function approveArticle(db: Db, workspaceId: number, itemId: number): WorkflowResult {
  const { blockers, check } = approvalBlockers(db, workspaceId, itemId);
  if (blockers.length) return { ok: false, message: "Chưa duyệt được.", blockers };
  setStatus(db, itemId, "approved");
  return { ok: true, status: "approved", message: "Đã duyệt.", check: check ?? undefined };
}

/** "Trả về nháp": in_review or approved -> draft. */
export function returnToDraft(db: Db, workspaceId: number, itemId: number): WorkflowResult {
  const item = load(db, workspaceId, itemId);
  if (!item) return { ok: false, message: "Không tìm thấy bài SEO này." };
  if (item.status !== "in_review" && item.status !== "approved") return { ok: false, message: "Chỉ trả về nháp được bài Chờ duyệt hoặc Đã duyệt." };
  setStatus(db, itemId, "draft");
  return { ok: true, status: "draft", message: "Đã trả về Nháp." };
}

/** "Đã kiểm tra" on one needs_check fact used by the article. */
export function acknowledgeFact(db: Db, workspaceId: number, itemId: number, factCardId: number): WorkflowResult {
  const item = load(db, workspaceId, itemId);
  if (!item) return { ok: false, message: "Không tìm thấy bài SEO này." };
  if (!acknowledgeFactRef(db, workspaceId, itemId, factCardId)) return { ok: false, message: "Bài không dùng thẻ dữ kiện này." };
  return { ok: true, status: item.status, message: "Đã đánh dấu đã kiểm tra.", check: runSeoCheck(db, workspaceId, itemId) };
}

/** "Khôi phục": a past version becomes the current article (as a new owner version). */
export function restoreArticleVersion(db: Db, workspaceId: number, itemId: number, versionId: number): WorkflowResult {
  const item = load(db, workspaceId, itemId);
  if (!item) return { ok: false, message: "Không tìm thấy bài SEO này." };
  try {
    restoreVersion(db, workspaceId, itemId, versionId);
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Không khôi phục được." };
  }
  const status = statusAfterEdit(item.status, true);
  if (status !== item.status) setStatus(db, itemId, status);
  return { ok: true, status, message: "Đã khôi phục phiên bản.", check: runSeoCheck(db, workspaceId, itemId) };
}

/**
 * "Đánh dấu đã đăng": the owner posted the exported file themselves. Only approved articles; records
 * the live URL and a publish_log row (adapter "manual"). Never called by a job.
 */
export function markPublishedManually(db: Db, workspaceId: number, itemId: number, url: string, now: Date = new Date()): WorkflowResult {
  const item = load(db, workspaceId, itemId);
  if (!item) return { ok: false, message: "Không tìm thấy bài SEO này." };
  if (item.status !== "approved") return { ok: false, message: "Chỉ đánh dấu đã đăng được bài Đã duyệt." };
  const imgBlock = imageBlockers(db, workspaceId, itemId);
  if (imgBlock.length) return { ok: false, message: `Chưa đánh dấu đã đăng được vì ảnh: ${imgBlock.join(" ")}`, blockers: imgBlock };
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return { ok: false, message: "URL bài đã đăng không hợp lệ." };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return { ok: false, message: "URL phải bắt đầu bằng https://" };
  db.update(contentItem)
    .set({ status: "published", externalUrl: parsed.toString(), publishedAt: now, updatedAt: now })
    .where(eq(contentItem.id, itemId))
    .run();
  logPublish(db, { workspaceId, contentItemId: itemId, channel: "website", adapter: "manual", action: "publish", ok: true, externalUrl: parsed.toString() });
  return { ok: true, status: "published", message: "Đã đánh dấu bài đã đăng." };
}
