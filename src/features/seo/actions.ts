"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { contentImageSlot, contentItem } from "@/lib/db/schema";
import { isItemWriting, queueWriting, SEO_REWRITE_JOB } from "@/lib/jobs/handlers/seo";
import { enqueue } from "@/lib/jobs/queue";
import { articleSnapshotSchema } from "@/lib/content/versions";
import {
  acknowledgeFact,
  approveArticle,
  markPublishedManually,
  removeImagePosition,
  restoreArticleVersion,
  returnToDraft,
  saveOwnerEdit,
  submitForReview,
  type WorkflowResult,
} from "@/lib/content/workflow";
import { cleanSlug, seoBriefSchema } from "@/lib/seo/brief";
import { loadWritableItem, WriterError } from "@/lib/seo/writer";
import { getWorkspaceSettings } from "@/lib/workspace-settings";
import { checkPublishConflicts, publishArticle, PublishError, writerFor } from "@/lib/publish/sanity";
import { cancelSchedule, scheduleItem, ScheduleError } from "@/lib/schedule";
import { formatVnDateTime, parseVnLocal } from "@/lib/schedule/time";
import { getCurrentWorkspace } from "@/features/workspace/server";
import { markExpertReviewed } from "@/lib/content/expert-review";

export type SeoActionResult = { ok: boolean; message: string; blockers?: string[]; jobId?: number };

function done(itemId: number, r: WorkflowResult): SeoActionResult {
  revalidatePath(`/bai-seo/${itemId}`);
  revalidatePath("/bai-seo");
  revalidatePath("/ke-hoach-tuan");
  return r.ok ? { ok: true, message: r.message } : { ok: false, message: r.message, blockers: r.blockers };
}

async function ownedItem(itemId: number) {
  const ws = await getCurrentWorkspace();
  const item = getDb()
    .select({ id: contentItem.id })
    .from(contentItem)
    .where(and(eq(contentItem.id, itemId), eq(contentItem.workspaceId, ws.id), eq(contentItem.type, "seo")))
    .get();
  return item ? ws : null;
}

/** "Lưu" (owner version). */
export async function saveArticleAction(itemId: number, raw: unknown): Promise<SeoActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return { ok: false, message: "Không tìm thấy bài SEO này." };
  const parsed = articleSnapshotSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ." };
  const snap = { ...parsed.data, slug: parsed.data.slug.trim(), title: parsed.data.title.trim(), metaDescription: parsed.data.metaDescription.trim() };
  return done(itemId, saveOwnerEdit(getDb(), ws.id, itemId, snap));
}

export async function submitAction(itemId: number): Promise<SeoActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return { ok: false, message: "Không tìm thấy bài SEO này." };
  return done(itemId, submitForReview(getDb(), ws.id, itemId));
}

/** "Duyệt": the owner's click. The guard in approveArticle refuses while checks fail or facts are unconfirmed. */
export async function approveAction(itemId: number): Promise<SeoActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return { ok: false, message: "Không tìm thấy bài SEO này." };
  return done(itemId, approveArticle(getDb(), ws.id, itemId));
}

export async function returnToDraftAction(itemId: number): Promise<SeoActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return { ok: false, message: "Không tìm thấy bài SEO này." };
  return done(itemId, returnToDraft(getDb(), ws.id, itemId));
}

export async function acknowledgeAction(itemId: number, factCardId: number): Promise<SeoActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return { ok: false, message: "Không tìm thấy bài SEO này." };
  return done(itemId, acknowledgeFact(getDb(), ws.id, itemId, factCardId));
}

/** "Bỏ vị trí ảnh" of a body image position (the owner's click; the cover stays). */
export async function removeImagePositionAction(slotId: number): Promise<SeoActionResult> {
  const ws = await getCurrentWorkspace();
  const db = getDb();
  const itemId = db.select({ id: contentImageSlot.contentItemId }).from(contentImageSlot).where(and(eq(contentImageSlot.id, slotId), eq(contentImageSlot.workspaceId, ws.id))).get()?.id;
  if (!itemId) return { ok: false, message: "Không tìm thấy vị trí ảnh này." };
  revalidatePath("/anh");
  return done(itemId, removeImagePosition(db, ws.id, slotId));
}

/** Strict mode: "Chuyên gia đã xem" for the current text (not an approval). */
export async function expertReviewedAction(itemId: number): Promise<SeoActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return { ok: false, message: "Không tìm thấy bài SEO này." };
  const r = markExpertReviewed(getDb(), ws.id, itemId);
  revalidatePath(`/bai-seo/${itemId}`);
  return r;
}

export async function restoreAction(itemId: number, versionId: number): Promise<SeoActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return { ok: false, message: "Không tìm thấy bài SEO này." };
  return done(itemId, restoreArticleVersion(getDb(), ws.id, itemId, versionId));
}

/** "Viết lại đoạn": queues a suggestion; nothing changes until the owner applies it and saves. */
export async function rewriteAction(itemId: number, passage: string, instruction: string): Promise<SeoActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return { ok: false, message: "Không tìm thấy bài SEO này." };
  if (!passage.trim()) return { ok: false, message: "Chọn đoạn cần viết lại trước." };
  if (passage.length > 20_000) return { ok: false, message: "Đoạn chọn quá dài." };
  const db = getDb();
  try {
    loadWritableItem(db, itemId);
  } catch (err) {
    return { ok: false, message: err instanceof WriterError ? err.message : "Chưa viết lại được." };
  }
  const j = enqueue(db, { workspaceId: ws.id, type: SEO_REWRITE_JOB, payload: { itemId, passage, instruction: instruction.slice(0, 500) }, maxAttempts: 1 });
  return { ok: true, message: "Đang viết lại đoạn...", jobId: j.id };
}

/** "Viết lại từ brief": draft + one revision from the current (possibly edited) brief. */
export async function redraftAction(itemId: number): Promise<SeoActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return { ok: false, message: "Không tìm thấy bài SEO này." };
  const db = getDb();
  try {
    loadWritableItem(db, itemId);
  } catch (err) {
    return { ok: false, message: err instanceof WriterError ? err.message : "Chưa viết lại được." };
  }
  if (isItemWriting(db, itemId)) return { ok: false, message: "Bài này đang được viết." };
  const jobId = queueWriting(db, ws.id, itemId, "draft");
  revalidatePath(`/bai-seo/${itemId}`);
  return { ok: true, message: "Đang viết lại từ brief: bản nháp mới rồi một lượt sửa.", jobId };
}

/** Owner edits to the brief (used by "Viết lại từ brief"). Internal links must be configured paths. */
export async function saveBriefAction(itemId: number, raw: unknown): Promise<SeoActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return { ok: false, message: "Không tìm thấy bài SEO này." };
  const db = getDb();
  const item = db.select().from(contentItem).where(eq(contentItem.id, itemId)).get()!;
  const parsed = seoBriefSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Brief không hợp lệ." };
  const allowed = new Set(getWorkspaceSettings(db, ws.id).internalLinks.map((l) => l.path));
  const dropped = parsed.data.internal_links.filter((l) => !allowed.has(l.path)).map((l) => l.path);
  const brief = {
    ...parsed.data,
    main_keyword: item.mainKeyword ?? parsed.data.main_keyword,
    internal_links: parsed.data.internal_links.filter((l) => allowed.has(l.path)),
    slug: cleanSlug(parsed.data.slug, parsed.data.title),
  };
  db.update(contentItem).set({ seoBrief: JSON.stringify(brief), updatedAt: new Date() }).where(eq(contentItem.id, itemId)).run();
  revalidatePath(`/bai-seo/${itemId}`);
  return {
    ok: true,
    message: dropped.length ? `Đã lưu brief. Bỏ đường dẫn chưa cấu hình: ${dropped.join(", ")}.` : "Đã lưu brief. Bấm \"Viết lại từ brief\" để viết theo brief mới.",
  };
}

/** "Đánh dấu đã đăng" after posting the exported file by hand (approved articles only). */
export async function markPublishedAction(itemId: number, url: string): Promise<SeoActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return { ok: false, message: "Không tìm thấy bài SEO này." };
  return done(itemId, markPublishedManually(getDb(), ws.id, itemId, url));
}

/**
 * "Xuất bản" after the owner confirmed the dialog: publishes the approved article to the workspace's
 * Sanity (creates or updates the post) and marks it published.
 */
export async function publishAction(itemId: number): Promise<SeoActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return { ok: false, message: "Không tìm thấy bài SEO này." };
  const db = getDb();
  try {
    const r = await publishArticle(db, ws.id, itemId, writerFor(db, ws.id));
    revalidatePath(`/bai-seo/${itemId}`);
    revalidatePath("/bai-seo");
    revalidatePath("/ke-hoach-tuan");
    const imgs = r.images.uploaded + r.images.reused;
    const imgNote = imgs ? ` (${imgs} ảnh: tải lên ${r.images.uploaded}, dùng lại ${r.images.reused})` : "";
    revalidatePath("/anh");
    return { ok: true, message: `${r.action === "update" ? "Đã cập nhật" : "Đã xuất bản"}: ${r.url}${imgNote}` };
  } catch (err) {
    revalidatePath(`/bai-seo/${itemId}`);
    return { ok: false, message: err instanceof PublishError ? err.message : "Không xuất bản được." };
  }
}

/** "Lên lịch" / "Dời lịch": local Vietnam time "YYYY-MM-DDTHH:mm". Same guards as publishing. */
export async function scheduleAction(itemId: number, local: string): Promise<SeoActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return { ok: false, message: "Không tìm thấy bài SEO này." };
  const at = parseVnLocal(local);
  if (!at) return { ok: false, message: "Giờ đăng không hợp lệ." };
  try {
    scheduleItem(getDb(), ws.id, itemId, at);
  } catch (err) {
    return { ok: false, message: err instanceof ScheduleError ? err.message : "Không lên lịch được." };
  }
  refreshSchedule(itemId);
  return { ok: true, message: `Đã lên lịch đăng lúc ${formatVnDateTime(at)}.` };
}

export async function cancelScheduleAction(itemId: number): Promise<SeoActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return { ok: false, message: "Không tìm thấy bài SEO này." };
  try {
    cancelSchedule(getDb(), ws.id, itemId);
  } catch (err) {
    return { ok: false, message: err instanceof ScheduleError ? err.message : "Không hủy được lịch." };
  }
  refreshSchedule(itemId);
  return { ok: true, message: "Đã hủy lịch. Bài trở về Đã duyệt." };
}

function refreshSchedule(itemId: number) {
  revalidatePath(`/bai-seo/${itemId}`);
  revalidatePath("/bai-seo");
  revalidatePath("/ke-hoach-tuan");
  revalidatePath("/");
}

/** "Gửi bản nháp lên website": a Sanity draft (drafts.<id>, not public); the item's status does not change. */
export async function sendDraftAction(itemId: number): Promise<SeoActionResult> {
  const ws = await ownedItem(itemId);
  if (!ws) return { ok: false, message: "Không tìm thấy bài SEO này." };
  const db = getDb();
  try {
    const writer = writerFor(db, ws.id);
    const c = await checkPublishConflicts(db, ws.id, itemId, writer);
    const r = await publishArticle(db, ws.id, itemId, writer, new Date(), { draft: true });
    revalidatePath(`/bai-seo/${itemId}`);
    const warn = c.sameTitle.length ? ` Lưu ý: website đã có ${c.sameTitle.length} bài cùng tiêu đề (${c.sameTitle.map((t) => t.id).slice(0, 3).join(", ")}).` : "";
    return { ok: true, message: `Đã gửi bản nháp lên Sanity (${r.externalId}); bài chưa hiện công khai.${warn}` };
  } catch (err) {
    revalidatePath(`/bai-seo/${itemId}`);
    return { ok: false, message: err instanceof PublishError ? err.message : "Không gửi được bản nháp." };
  }
}

/** For the publish dialog: slug already used (blocks) and same titles (warning). Read-only. */
export async function checkConflictsAction(itemId: number): Promise<{ ok: boolean; message?: string; slugTaken?: boolean; sameTitle?: { id: string; title: string }[] }> {
  const ws = await ownedItem(itemId);
  if (!ws) return { ok: false, message: "Không tìm thấy bài SEO này." };
  const db = getDb();
  try {
    const c = await checkPublishConflicts(db, ws.id, itemId, writerFor(db, ws.id));
    return { ok: true, ...c };
  } catch (err) {
    return { ok: false, message: err instanceof PublishError ? err.message : `Không kiểm tra được trên website: ${err instanceof Error ? err.message : String(err)}` };
  }
}
