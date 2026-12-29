import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { contentItem } from "../db/schema";
import { runSeoCheck } from "../seo/run-check";
import { reviewHash } from "./review-hash";

/**
 * "Chuyên gia đã xem" (strict mode): the owner states that a person with the expertise read this
 * exact version. Ties the tick to the current text, then re-runs the SEO check. Approval stays a
 * separate owner action (hard rule 1).
 */
export function markExpertReviewed(db: Db, workspaceId: number, itemId: number, now: Date = new Date()): { ok: boolean; message: string } {
  const item = db.select().from(contentItem).where(and(eq(contentItem.id, itemId), eq(contentItem.workspaceId, workspaceId))).get();
  if (!item || item.type !== "seo") return { ok: false, message: "Không tìm thấy bài SEO này." };
  if (!item.bodyMd?.trim()) return { ok: false, message: "Bài chưa có nội dung." };
  db.update(contentItem).set({ expertReviewHash: reviewHash(item), expertReviewedAt: now }).where(eq(contentItem.id, itemId)).run();
  runSeoCheck(db, workspaceId, itemId, now);
  return { ok: true, message: "Đã ghi nhận chuyên gia đã xem bản này. Sửa bài sẽ cần xem lại." };
}
