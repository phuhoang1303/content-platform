/** publish_log: one row per adapter call or export, success or not. */
import { and, desc, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { publishLog, type PublishAction, type PublishLog } from "../db/schema";

export function logPublish(
  db: Db,
  entry: {
    workspaceId: number;
    contentItemId: number;
    channel: "website" | "facebook";
    adapter: string;
    action: PublishAction;
    ok: boolean;
    error?: string | null;
    externalId?: string | null;
    externalUrl?: string | null;
  },
): number {
  return db
    .insert(publishLog)
    .values({ ...entry, error: entry.error?.slice(0, 1000) ?? null, externalId: entry.externalId ?? null, externalUrl: entry.externalUrl ?? null })
    .returning({ id: publishLog.id })
    .get().id;
}

export function publishHistory(db: Db, workspaceId: number, contentItemId: number, limit = 20): PublishLog[] {
  return db
    .select()
    .from(publishLog)
    .where(and(eq(publishLog.workspaceId, workspaceId), eq(publishLog.contentItemId, contentItemId)))
    .orderBy(desc(publishLog.createdAt), desc(publishLog.id))
    .limit(limit)
    .all();
}
