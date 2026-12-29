"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { contentItem, POST_KINDS, type PostKind } from "@/lib/db/schema";
import { enqueue } from "@/lib/jobs/queue";
import { isSocialWriting, queueSocialDraft, SOCIAL_REWRITE_JOB } from "@/lib/jobs/handlers/social";
import { facebookClientFor, FacebookSetupError } from "@/lib/publish/facebook";
import { cancelSchedule, scheduleItem, ScheduleError } from "@/lib/schedule";
import { formatVnDateTime, parseVnLocal } from "@/lib/schedule/time";
import { addSocialSlot, removeSocialSlot } from "@/lib/social/images";
import { deleteSocialPost, markSeenOnPage, retryFailedPost, SocialPublishError } from "@/lib/social/publish";
import { manualPostText, markPostedManually } from "@/lib/social/manual";
import { publisherFor } from "@/lib/social/publishers";
import {
  acknowledgeSocialFact,
  approveSocialPost,
  restoreSocialVersion,
  returnSocialToDraft,
  saveSocialCaption,
  setLinkedArticle,
  setPostKind,
  submitSocialPost,
  type SocialWorkflowResult,
} from "@/lib/social/workflow";
import { loadWritableSocial, SocialWriterError } from "@/lib/social/writer";
import { runSocialCheck } from "@/lib/social/check";
import { SlotError } from "@/lib/images/slots";
import { getCurrentWorkspace } from "@/features/workspace/server";

export type SocialActionResult = { ok: boolean; message: string; blockers?: string[]; jobId?: number };

const NOT_FOUND: SocialActionResult = { ok: false, message: "Không tìm thấy bài social này." };

function refresh(itemId: number) {
  revalidatePath(`/bai-social/${itemId}`);
  revalidatePath("/bai-social");
  revalidatePath("/ke-hoach-tuan");
  revalidatePath("/anh");
  revalidatePath("/");
}

function done(itemId: number, r: SocialWorkflowResult): SocialActionResult {
  refresh(itemId);
  return r.ok ? { ok: true, message: r.message } : { ok: false, message: r.message, blockers: r.blockers };
}

async function ownedItem(itemId: number) {
  const ws = await getCurrentWorkspace();
  const item = getDb()
    .select({ id: contentItem.id })
    .from(contentItem)
    .where(and(eq(contentItem.id, itemId), eq(contentItem.workspaceId, ws.id), eq(contentItem.type, "social")))
    .get();
  return item ? ws : null;
}

/** "Viết bài" / "Viết lại" (whole post, optional hint). Runs in the worker. */
export async function writeSocialAction(itemId: number, hint?: string): Promise<SocialActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return NOT_FOUND;
  const db = getDb();
  try {
    loadWritableSocial(db, itemId);
  } catch (err) {
    return { ok: false, message: err instanceof SocialWriterError ? err.message : "Chưa viết được." };
  }
  if (isSocialWriting(db, itemId)) return { ok: false, message: "Bài này đang được viết." };
  const jobId = queueSocialDraft(db, ws.id, itemId, hint?.slice(0, 500));
  refresh(itemId);
  return { ok: true, message: "Đang viết bài (chạy nền).", jobId };
}

/** "Viết lại đoạn chọn": a suggestion only; nothing changes until the owner applies it and saves. */
export async function rewriteSocialAction(itemId: number, passage: string, instruction: string): Promise<SocialActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return NOT_FOUND;
  if (!passage.trim()) return { ok: false, message: "Chọn đoạn cần viết lại trước." };
  if (passage.length > 8000) return { ok: false, message: "Đoạn chọn quá dài." };
  const db = getDb();
  try {
    loadWritableSocial(db, itemId);
  } catch (err) {
    return { ok: false, message: err instanceof SocialWriterError ? err.message : "Chưa viết lại được." };
  }
  const j = enqueue(db, { workspaceId: ws.id, type: SOCIAL_REWRITE_JOB, payload: { itemId, passage, instruction: instruction.slice(0, 500) }, maxAttempts: 1 });
  return { ok: true, message: "Đang viết lại đoạn...", jobId: j.id };
}

export async function saveSocialAction(itemId: number, caption: string): Promise<SocialActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return NOT_FOUND;
  if (typeof caption !== "string") return { ok: false, message: "Dữ liệu không hợp lệ." };
  return done(itemId, saveSocialCaption(getDb(), ws.id, itemId, caption));
}

export async function submitSocialAction(itemId: number): Promise<SocialActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return NOT_FOUND;
  return done(itemId, submitSocialPost(getDb(), ws.id, itemId));
}

/** "Duyệt": the owner's click; the guard refuses while checks fail (images included) or facts are unconfirmed. */
export async function approveSocialAction(itemId: number): Promise<SocialActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return NOT_FOUND;
  return done(itemId, approveSocialPost(getDb(), ws.id, itemId));
}

export async function returnSocialToDraftAction(itemId: number): Promise<SocialActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return NOT_FOUND;
  return done(itemId, returnSocialToDraft(getDb(), ws.id, itemId));
}

export async function acknowledgeSocialFactAction(itemId: number, factCardId: number): Promise<SocialActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return NOT_FOUND;
  return done(itemId, acknowledgeSocialFact(getDb(), ws.id, itemId, factCardId));
}

export async function restoreSocialAction(itemId: number, versionId: number): Promise<SocialActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return NOT_FOUND;
  return done(itemId, restoreSocialVersion(getDb(), ws.id, itemId, versionId));
}

export async function setPostKindAction(itemId: number, kind: string): Promise<SocialActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return NOT_FOUND;
  if (!(POST_KINDS as readonly string[]).includes(kind)) return { ok: false, message: "Loại bài không hợp lệ." };
  return done(itemId, setPostKind(getDb(), ws.id, itemId, kind as PostKind));
}

export async function setLinkedArticleAction(itemId: number, articleId: number | null): Promise<SocialActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return NOT_FOUND;
  return done(itemId, setLinkedArticle(getDb(), ws.id, itemId, articleId));
}

export async function addSocialImageAction(itemId: number): Promise<SocialActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return NOT_FOUND;
  try {
    addSocialSlot(getDb(), ws.id, itemId);
    runSocialCheck(getDb(), ws.id, itemId);
  } catch (err) {
    return { ok: false, message: err instanceof SlotError ? err.message : "Không thêm được ảnh." };
  }
  refresh(itemId);
  return { ok: true, message: "Đã thêm vị trí ảnh." };
}

export async function removeSocialImageAction(itemId: number, slotId: number): Promise<SocialActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return NOT_FOUND;
  try {
    removeSocialSlot(getDb(), ws.id, slotId);
    runSocialCheck(getDb(), ws.id, itemId);
  } catch (err) {
    return { ok: false, message: err instanceof SlotError ? err.message : "Không xoá được ảnh." };
  }
  refresh(itemId);
  return { ok: true, message: "Đã xoá vị trí ảnh." };
}

/** "Đánh dấu đã đăng" (manual posting): the owner posted by hand; optional link to the post. */
export async function markPostedManualAction(itemId: number, url: string): Promise<SocialActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return NOT_FOUND;
  try {
    const r = markPostedManually(getDb(), ws.id, itemId, typeof url === "string" ? url : "");
    refresh(itemId);
    return { ok: true, message: `${r.action === "update" ? "Đã ghi nhận bài đã cập nhật" : "Đã ghi nhận bài đã đăng"}${r.url ? `: ${r.url}` : "."}` };
  } catch (err) {
    return { ok: false, message: err instanceof SocialPublishError ? err.message : "Không đánh dấu được." };
  }
}

/** Text to paste on Facebook (markers removed, link post: link on the last line). */
export async function manualTextAction(itemId: number): Promise<{ ok: boolean; text?: string; message?: string }> {
  const ws = await ownedItem(itemId);
  if (!ws) return NOT_FOUND;
  try {
    return { ok: true, text: manualPostText(getDb(), ws.id, itemId) };
  } catch (err) {
    return { ok: false, message: err instanceof SocialPublishError ? err.message : "Không lấy được nội dung." };
  }
}

/** "Đăng ngay" / "Cập nhật trên Facebook" after the owner confirmed the dialog (through the workspace's publisher). */
export async function publishSocialAction(itemId: number): Promise<SocialActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return NOT_FOUND;
  const db = getDb();
  try {
    const r = await publisherFor(db, ws.id).publish(db, ws.id, itemId);
    refresh(itemId);
    return { ok: true, message: `${r.action === "update" ? "Đã cập nhật chữ trên Facebook" : r.reconciled ? "Bài đã có trên fanpage (đã đối chiếu, không đăng lại)" : "Đã đăng lên Facebook"}: ${r.url}` };
  } catch (err) {
    refresh(itemId);
    return { ok: false, message: err instanceof SocialPublishError || err instanceof FacebookSetupError ? err.message : `Không đăng được: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/** "Xóa trên Facebook" after the owner confirmed (never via chat, rule 11). */
export async function deleteSocialAction(itemId: number): Promise<SocialActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return NOT_FOUND;
  const db = getDb();
  try {
    await deleteSocialPost(db, ws.id, itemId, facebookClientFor(db, ws.id));
  } catch (err) {
    return { ok: false, message: err instanceof SocialPublishError || err instanceof FacebookSetupError ? err.message : "Không xóa được." };
  }
  refresh(itemId);
  return { ok: true, message: "Đã xóa bài trên Facebook. Bài trở về Đã duyệt." };
}

export async function retryFailedAction(itemId: number): Promise<SocialActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return NOT_FOUND;
  try {
    retryFailedPost(getDb(), ws.id, itemId);
  } catch (err) {
    return { ok: false, message: err instanceof SocialPublishError ? err.message : "Không thực hiện được." };
  }
  refresh(itemId);
  return { ok: true, message: "Bài trở về Đã duyệt: bấm Đăng ngay hoặc Lên lịch. App vẫn đối chiếu với fanpage trước khi đăng." };
}

export async function markSeenAction(itemId: number, url: string): Promise<SocialActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return NOT_FOUND;
  try {
    markSeenOnPage(getDb(), ws.id, itemId, url);
  } catch (err) {
    return { ok: false, message: err instanceof SocialPublishError ? err.message : "Không thực hiện được." };
  }
  refresh(itemId);
  return { ok: true, message: "Đã ghi nhận bài đã có trên fanpage." };
}

/** "Lên lịch" / "Dời lịch" in Vietnam time; same guards as publishing. */
export async function scheduleSocialAction(itemId: number, local: string): Promise<SocialActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return NOT_FOUND;
  const at = parseVnLocal(local);
  if (!at) return { ok: false, message: "Giờ đăng không hợp lệ." };
  try {
    scheduleItem(getDb(), ws.id, itemId, at);
  } catch (err) {
    return { ok: false, message: err instanceof ScheduleError ? err.message : "Không lên lịch được." };
  }
  refresh(itemId);
  return { ok: true, message: `Đã lên lịch đăng lúc ${formatVnDateTime(at)}.` };
}

export async function cancelSocialScheduleAction(itemId: number): Promise<SocialActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return NOT_FOUND;
  try {
    cancelSchedule(getDb(), ws.id, itemId);
  } catch (err) {
    return { ok: false, message: err instanceof ScheduleError ? err.message : "Không hủy được lịch." };
  }
  refresh(itemId);
  return { ok: true, message: "Đã hủy lịch. Bài trở về Đã duyệt." };
}
