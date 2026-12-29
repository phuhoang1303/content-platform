/** Re-runs the right checker for an item: the SEO check for articles, the social check (Phase 3) for posts. */
import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { contentItem } from "../db/schema";
import { runSeoCheck } from "../seo/run-check";
import { runSocialCheck } from "../social/check";

export function runItemCheck(db: Db, workspaceId: number, itemId: number): void {
  const item = db.select({ type: contentItem.type }).from(contentItem).where(and(eq(contentItem.id, itemId), eq(contentItem.workspaceId, workspaceId))).get();
  if (!item) return;
  if (item.type === "social") runSocialCheck(db, workspaceId, itemId);
  else runSeoCheck(db, workspaceId, itemId);
}
