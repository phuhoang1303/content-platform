/**
 * Owner workflow for social posts (Phase 3): save caption, submit, approve (guarded), return to draft,
 * acknowledge needs_check facts, restore, change post kind or linked article. Called only from server
 * actions behind the owner's clicks; no job or AI path calls `approveSocialPost` (rule 1).
 */
import { and, eq } from "drizzle-orm";
import { acknowledgeFactRef, unacknowledgedNeedsCheck } from "../content/fact-markers";
import { restoreVersion, saveArticle } from "../content/versions";
import type { Db } from "../db/client";
import { contentItem, POST_KINDS, type ContentItem, type ContentStatus, type PostKind } from "../db/schema";
import { runSocialCheck, type SocialCheck } from "./check";
import { ensureSocialSlots } from "./images";

export type SocialWorkflowResult = { ok: true; status: ContentStatus; message: string; check?: SocialCheck } | { ok: false; message: string; blockers?: string[] };

export const CAPTION_MAX = 8000;

function load(db: Db, workspaceId: number, itemId: number): ContentItem | null {
  const item = db.select().from(contentItem).where(and(eq(contentItem.id, itemId), eq(contentItem.workspaceId, workspaceId))).get();
  return item && item.type === "social" ? item : null;
}

const NOT_FOUND = { ok: false as const, message: "Không tìm thấy bài social này." };

/** Leaving `scheduled` always drops the schedule. */
const setStatus = (db: Db, itemId: number, status: ContentStatus, extra: Partial<ContentItem> = {}) =>
  db
    .update(contentItem)
    .set({ status, updatedAt: new Date(), ...(status === "scheduled" ? {} : { scheduledAt: null }), ...extra })
    .where(eq(contentItem.id, itemId))
    .run();

/** An approved / scheduled / published / failed post needs approval again after an edit; an idea becomes a draft. */
function statusAfterEdit(current: ContentStatus): ContentStatus {
  if (current === "idea") return "draft";
  if (current === "approved" || current === "scheduled" || current === "published" || current === "failed") return "in_review";
  return current;
}

const reapproveNote = (before: ContentStatus, after: ContentStatus) =>
  after === "in_review" && before !== "in_review" && before !== "draft" && before !== "idea"
    ? before === "published"
      ? " Bài đã sửa nên cần duyệt lại, rồi bấm \"Cập nhật trên Facebook\" (chỉ sửa được chữ)."
      : " Bài đã sửa nên cần duyệt lại."
    : "";

/** "Lưu": saves the owner's caption as a version and re-runs the checks. */
export function saveSocialCaption(db: Db, workspaceId: number, itemId: number, caption: string, now?: Date): SocialWorkflowResult {
  const item = load(db, workspaceId, itemId);
  if (!item) return NOT_FOUND;
  const body = caption.replace(/\r\n/g, "\n").trim();
  if (body.length > CAPTION_MAX) return { ok: false, message: `Bài quá dài (tối đa ${CAPTION_MAX} ký tự).` };
  if (body === (item.bodyMd ?? "")) return { ok: true, status: item.status, message: "Không có thay đổi.", check: runSocialCheck(db, workspaceId, itemId) };
  saveArticle(db, workspaceId, itemId, { title: "", metaDescription: "", slug: "", bodyMd: body, faq: [] }, { author: "owner", reason: "manual", now });
  const status = statusAfterEdit(item.status);
  if (status !== item.status) setStatus(db, itemId, status);
  return { ok: true, status, message: `Đã lưu phiên bản mới.${reapproveNote(item.status, status)}`, check: runSocialCheck(db, workspaceId, itemId) };
}

/** "Gửi duyệt": draft -> in_review. */
export function submitSocialPost(db: Db, workspaceId: number, itemId: number): SocialWorkflowResult {
  const item = load(db, workspaceId, itemId);
  if (!item) return NOT_FOUND;
  if (item.status !== "draft") return { ok: false, message: "Chỉ gửi duyệt được bài đang ở trạng thái Nháp." };
  if (!item.bodyMd?.trim()) return { ok: false, message: "Bài chưa có nội dung." };
  setStatus(db, itemId, "in_review");
  return { ok: true, status: "in_review", message: "Đã chuyển sang Chờ duyệt.", check: runSocialCheck(db, workspaceId, itemId) };
}

/** Why the post cannot be approved now (empty = can approve). Always re-runs the checks. */
export function socialApprovalBlockers(db: Db, workspaceId: number, itemId: number): { blockers: string[]; check: SocialCheck | null } {
  const item = load(db, workspaceId, itemId);
  if (!item) return { blockers: [NOT_FOUND.message], check: null };
  const blockers: string[] = [];
  if (item.status !== "in_review") blockers.push("Bài phải ở trạng thái Chờ duyệt.");
  const check = runSocialCheck(db, workspaceId, itemId);
  for (const r of check.results) if (r.level === "fail") blockers.push(`${r.label}: ${r.detail}`);
  const pending = unacknowledgedNeedsCheck(db, workspaceId, itemId).length;
  if (pending) blockers.push(`Còn ${pending} dữ kiện cần kiểm tra chưa bấm "Đã kiểm tra".`);
  return { blockers, check };
}

/** "Duyệt": refused while any check fails (images included) or any needs_check fact is unconfirmed. */
export function approveSocialPost(db: Db, workspaceId: number, itemId: number): SocialWorkflowResult {
  const { blockers, check } = socialApprovalBlockers(db, workspaceId, itemId);
  if (blockers.length) return { ok: false, message: "Chưa duyệt được.", blockers };
  setStatus(db, itemId, "approved");
  return { ok: true, status: "approved", message: "Đã duyệt.", check: check ?? undefined };
}

/** "Trả về nháp": in_review or approved -> draft. */
export function returnSocialToDraft(db: Db, workspaceId: number, itemId: number): SocialWorkflowResult {
  const item = load(db, workspaceId, itemId);
  if (!item) return NOT_FOUND;
  if (item.status !== "in_review" && item.status !== "approved") return { ok: false, message: "Chỉ trả về nháp được bài Chờ duyệt hoặc Đã duyệt." };
  setStatus(db, itemId, "draft");
  return { ok: true, status: "draft", message: "Đã trả về Nháp." };
}

export function acknowledgeSocialFact(db: Db, workspaceId: number, itemId: number, factCardId: number): SocialWorkflowResult {
  const item = load(db, workspaceId, itemId);
  if (!item) return NOT_FOUND;
  if (!acknowledgeFactRef(db, workspaceId, itemId, factCardId)) return { ok: false, message: "Bài không dùng thẻ dữ kiện này." };
  return { ok: true, status: item.status, message: "Đã đánh dấu đã kiểm tra.", check: runSocialCheck(db, workspaceId, itemId) };
}

export function restoreSocialVersion(db: Db, workspaceId: number, itemId: number, versionId: number): SocialWorkflowResult {
  const item = load(db, workspaceId, itemId);
  if (!item) return NOT_FOUND;
  try {
    restoreVersion(db, workspaceId, itemId, versionId);
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Không khôi phục được." };
  }
  const status = statusAfterEdit(item.status);
  if (status !== item.status) setStatus(db, itemId, status);
  return { ok: true, status, message: `Đã khôi phục phiên bản.${reapproveNote(item.status, status)}`, check: runSocialCheck(db, workspaceId, itemId) };
}

/** Bài có ảnh / Bài kèm link / Bài chữ. Not after publishing (Facebook cannot change it). */
export function setPostKind(db: Db, workspaceId: number, itemId: number, kind: PostKind): SocialWorkflowResult {
  const item = load(db, workspaceId, itemId);
  if (!item) return NOT_FOUND;
  if (!(POST_KINDS as readonly string[]).includes(kind)) return { ok: false, message: "Loại bài không hợp lệ." };
  if (item.externalId) return { ok: false, message: "Bài đã có trên Facebook: không đổi được loại bài. Xóa trên Facebook rồi đăng lại." };
  if (kind === item.postKind) return { ok: true, status: item.status, message: "Không có thay đổi." };
  const status = statusAfterEdit(item.status);
  setStatus(db, itemId, status, { postKind: kind });
  if (kind === "photo") ensureSocialSlots(db, workspaceId, itemId);
  return { ok: true, status, message: `Đã đổi loại bài.${reapproveNote(item.status, status)}`, check: runSocialCheck(db, workspaceId, itemId) };
}

/** The SEO article a post draws from and links to (same workspace and week). */
export function setLinkedArticle(db: Db, workspaceId: number, itemId: number, articleId: number | null): SocialWorkflowResult {
  const item = load(db, workspaceId, itemId);
  if (!item) return NOT_FOUND;
  if (articleId !== null) {
    const a = db.select().from(contentItem).where(and(eq(contentItem.id, articleId), eq(contentItem.workspaceId, workspaceId))).get();
    if (!a || a.type !== "seo") return { ok: false, message: "Không tìm thấy bài SEO này." };
  }
  if (item.externalId && item.postKind === "link") return { ok: false, message: "Bài đã có trên Facebook: không đổi được link." };
  if (articleId === item.linkedItemId) return { ok: true, status: item.status, message: "Không có thay đổi." };
  const status = statusAfterEdit(item.status);
  setStatus(db, itemId, status, { linkedItemId: articleId });
  return { ok: true, status, message: `Đã đổi bài SEO đi kèm.${reapproveNote(item.status, status)}`, check: runSocialCheck(db, workspaceId, itemId) };
}
