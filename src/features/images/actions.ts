"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { contentImageSlot, contentItem } from "@/lib/db/schema";
import { updateImageLabels } from "@/lib/images/library";
import { searchForSlot, type SlotImage } from "@/lib/images/queue";
import { addBodySlot, approveSlots, ensureCoverSlot, refreshCandidates, selectImage, setSlotAlt, SlotError } from "@/lib/images/slots";
import { queueScan } from "@/lib/jobs/handlers/images";
import { isItemWriting, queueImageSlots } from "@/lib/jobs/handlers/seo";
import { runItemCheck } from "@/lib/content/run-item-check";
import { getImageSettings } from "@/lib/workspace-settings";
import { getCurrentWorkspace } from "@/features/workspace/server";

export type ActionResult = { ok: boolean; message?: string };

function refresh() {
  revalidatePath("/thu-vien-anh");
  revalidatePath("/anh");
}

/** "Quét lại": background scan of the image folder (only new or changed files are read). */
export async function rescanImages(): Promise<ActionResult> {
  const ws = await getCurrentWorkspace();
  const db = getDb();
  if (!getImageSettings(db, ws.id).rootPath) return { ok: false, message: "Chưa nhập thư mục ảnh trong Cài đặt › Ảnh." };
  const r = queueScan(db, ws.id);
  refresh();
  return { ok: true, message: r.queued ? "Đang quét thư mục ảnh (chạy nền)." : "Đang có một lần quét chạy rồi." };
}

export async function saveImageLabels(imageId: number, input: { kind: string; description: string; alt: string }): Promise<ActionResult> {
  const ws = await getCurrentWorkspace();
  const r = updateImageLabels(getDb(), ws.id, imageId, input);
  if (!r.ok) return r;
  refresh();
  return { ok: true, message: "Đã lưu nhãn ảnh." };
}

// --- image positions (tab "Ảnh" and the SEO editor share these) -----------------------------------

function slotFail(err: unknown): ActionResult {
  return { ok: false, message: err instanceof SlotError ? err.message : "Không thực hiện được." };
}

function refreshItem(itemId: number) {
  refresh();
  revalidatePath(`/bai-seo/${itemId}`);
  revalidatePath("/bai-seo");
  revalidatePath(`/bai-social/${itemId}`);
  revalidatePath("/bai-social");
}

function itemOfSlot(workspaceId: number, slotId: number): number | null {
  return (
    getDb()
      .select({ itemId: contentImageSlot.contentItemId })
      .from(contentImageSlot)
      .where(and(eq(contentImageSlot.id, slotId), eq(contentImageSlot.workspaceId, workspaceId)))
      .get()?.itemId ?? null
  );
}

const REOPENED = " Bài đã đổi ảnh nên cần duyệt lại.";

export async function selectSlotImage(slotId: number, imageId: number, alt?: string): Promise<ActionResult> {
  const ws = await getCurrentWorkspace();
  try {
    const r = selectImage(getDb(), ws.id, slotId, imageId, alt);
    runItemCheck(getDb(), ws.id, r.slot.contentItemId);
    refreshItem(r.slot.contentItemId);
    return { ok: true, message: `Đã chọn ảnh.${r.reopened ? REOPENED : ""}` };
  } catch (err) {
    return slotFail(err);
  }
}

export async function saveSlotAlt(slotId: number, alt: string): Promise<ActionResult> {
  const ws = await getCurrentWorkspace();
  try {
    const r = setSlotAlt(getDb(), ws.id, slotId, alt);
    runItemCheck(getDb(), ws.id, r.slot.contentItemId);
    refreshItem(r.slot.contentItemId);
    return { ok: true, message: `Đã lưu alt.${r.reopened ? REOPENED : ""}` };
  } catch (err) {
    return slotFail(err);
  }
}

/** Owner approves one or many selected images (rule 1: only this action approves images). */
export async function approveImageSlots(slotIds: number[]): Promise<ActionResult> {
  const ws = await getCurrentWorkspace();
  const ids = slotIds.filter((x) => Number.isInteger(x)).slice(0, 200);
  if (!ids.length) return { ok: false, message: "Chưa chọn vị trí ảnh nào." };
  const items = new Set(ids.map((id) => itemOfSlot(ws.id, id)).filter((x): x is number => x !== null));
  const r = approveSlots(getDb(), ws.id, ids);
  for (const itemId of items) {
    runItemCheck(getDb(), ws.id, itemId);
    refreshItem(itemId);
  }
  const skipped = r.skipped.length ? ` Bỏ qua ${r.skipped.length}: ${[...new Set(r.skipped.map((s) => s.reason))].join(", ")}` : "";
  return { ok: r.approved > 0 || !r.skipped.length, message: `Đã duyệt ${r.approved} ảnh.${skipped}` };
}

/** "Gợi ý vị trí ảnh": AI proposes positions (background); code picks candidates. */
export async function suggestImagePositions(itemId: number): Promise<ActionResult> {
  const ws = await getCurrentWorkspace();
  const db = getDb();
  const item = db.select().from(contentItem).where(and(eq(contentItem.id, itemId), eq(contentItem.workspaceId, ws.id))).get();
  if (!item || item.type !== "seo") return { ok: false, message: "Không tìm thấy bài SEO này." };
  if (!item.bodyMd?.trim()) return { ok: false, message: "Bài chưa có nội dung." };
  if (isItemWriting(db, itemId)) return { ok: false, message: "AI đang xử lý bài này, đợi xong rồi thử lại." };
  queueImageSlots(db, ws.id, itemId);
  refreshItem(itemId);
  return { ok: true, message: "AI đang gợi ý vị trí ảnh (chạy nền)." };
}

/** Re-matches candidates for unapproved positions (after a rescan added photos). */
export async function refreshImageCandidates(itemId: number): Promise<ActionResult> {
  const ws = await getCurrentWorkspace();
  refreshCandidates(getDb(), ws.id, itemId);
  refreshItem(itemId);
  return { ok: true, message: "Đã tìm lại ứng viên." };
}

export async function searchSlotImages(slotId: number, q: string): Promise<SlotImage[]> {
  const ws = await getCurrentWorkspace();
  return searchForSlot(getDb(), ws.id, slotId, q);
}

/** "Chèn ảnh" in the editor: a new body position; the editor inserts its marker at the cursor. */
export async function addImageSlotAction(itemId: number): Promise<ActionResult & { slotKey?: string }> {
  const ws = await getCurrentWorkspace();
  try {
    const s = addBodySlot(getDb(), ws.id, itemId);
    refreshItem(itemId);
    return { ok: true, slotKey: s.slotKey, message: "Đã chèn vị trí ảnh. Chọn ảnh ở bảng Ảnh bên phải rồi bấm Lưu bài." };
  } catch (err) {
    return slotFail(err);
  }
}

/** Adds the cover position when an article has none yet, with candidates. */
export async function addCoverSlotAction(itemId: number): Promise<ActionResult> {
  const ws = await getCurrentWorkspace();
  const db = getDb();
  const item = db.select({ id: contentItem.id }).from(contentItem).where(and(eq(contentItem.id, itemId), eq(contentItem.workspaceId, ws.id))).get();
  if (!item) return { ok: false, message: "Không tìm thấy bài SEO này." };
  ensureCoverSlot(db, ws.id, itemId);
  refreshCandidates(db, ws.id, itemId);
  runItemCheck(db, ws.id, itemId);
  refreshItem(itemId);
  return { ok: true, message: "Đã thêm vị trí ảnh bìa." };
}
