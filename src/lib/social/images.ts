/**
 * Image positions of a social photo post (Phase 3 §3.4). Created by code, no AI call: the topic is the
 * subject; "khoảnh khắc" posts use real room photos only, other formats area photos then stock, with
 * room photos allowed as a fallback. Candidates, selection, approval and the Ảnh queue are the Phase 2c
 * functions (the owner picks and approves; AI never sees or names files).
 */
import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { contentImageSlot, contentItem, type ContentImageSlot, type ContentItem } from "../db/schema";
import { addBodySlot, listSlots, refreshCandidates, SlotError } from "../images/slots";
import { MAX_PHOTOS } from "./check";

function load(db: Db, workspaceId: number, itemId: number): ContentItem {
  const item = db.select().from(contentItem).where(and(eq(contentItem.id, itemId), eq(contentItem.workspaceId, workspaceId))).get();
  if (!item || item.type !== "social") throw new SlotError("Không tìm thấy bài social này.");
  return item;
}

function slotRule(item: ContentItem): { sourcePref: "room" | "area"; roomOk: boolean } {
  return item.socialFormat === "khoanh_khac" ? { sourcePref: "room", roomOk: true } : { sourcePref: "area", roomOk: true };
}

/**
 * A photo post gets one position when it has none (subject = topic and angle), and candidates are
 * refreshed. Text and link posts get none. Existing positions and the owner's picks are kept.
 */
export function ensureSocialSlots(db: Db, workspaceId: number, itemId: number): ContentImageSlot[] {
  const item = load(db, workspaceId, itemId);
  if (item.postKind !== "photo") return listSlots(db, workspaceId, itemId);
  if (!listSlots(db, workspaceId, itemId).length) {
    const r = slotRule(item);
    db.insert(contentImageSlot)
      .values({ workspaceId, contentItemId: itemId, slotKey: "img-1", role: "body", purpose: "Ảnh của bài", subject: `${item.topic} ${item.angle}`.trim().slice(0, 300), sourcePref: r.sourcePref, roomOk: r.roomOk })
      .run();
  }
  refreshCandidates(db, workspaceId, itemId);
  return listSlots(db, workspaceId, itemId);
}

/** "Thêm ảnh": another position on a photo post, up to MAX_PHOTOS. */
export function addSocialSlot(db: Db, workspaceId: number, itemId: number): ContentImageSlot {
  const item = load(db, workspaceId, itemId);
  if (item.postKind !== "photo") throw new SlotError("Chỉ bài có ảnh mới thêm được ảnh.");
  if (listSlots(db, workspaceId, itemId).length >= MAX_PHOTOS) throw new SlotError(`Mỗi bài tối đa ${MAX_PHOTOS} ảnh.`);
  const slot = addBodySlot(db, workspaceId, itemId, { purpose: "Ảnh của bài", sourcePref: slotRule(item).sourcePref });
  db.update(contentImageSlot).set({ subject: `${item.topic} ${item.angle}`.trim().slice(0, 300), roomOk: true }).where(eq(contentImageSlot.id, slot.id)).run();
  refreshCandidates(db, workspaceId, itemId);
  return listSlots(db, workspaceId, itemId).find((s) => s.id === slot.id) ?? slot;
}

/** Removes a position of a social post (the last one too: the check then asks for an image). */
export function removeSocialSlot(db: Db, workspaceId: number, slotId: number): void {
  const s = db.select().from(contentImageSlot).where(and(eq(contentImageSlot.id, slotId), eq(contentImageSlot.workspaceId, workspaceId))).get();
  if (!s) throw new SlotError("Không tìm thấy vị trí ảnh.");
  load(db, workspaceId, s.contentItemId);
  db.delete(contentImageSlot).where(eq(contentImageSlot.id, s.id)).run();
}
