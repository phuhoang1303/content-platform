/** Worker handler for the daily backup (owner request 2026-11-25). Platform-wide: one backup covers every workspace. */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { autoBackupDue, runBackup } from "../../backup/backup";
import { dataDir, type Db } from "../../db/client";
import { job, workspace } from "../../db/schema";
import { enqueue } from "../queue";
import type { JobHandler } from "../runner";

export const SYSTEM_BACKUP_JOB = "system.backup";

/** Queues the daily backup when the newest one is older than a day and none is queued (the worker checks hourly). */
export function maybeQueueDailyBackup(db: Db, root: string = dataDir(), now: Date = new Date()): number | null {
  if (!autoBackupDue(root, now)) return null;
  if (db.select({ id: job.id }).from(job).where(and(eq(job.type, SYSTEM_BACKUP_JOB), inArray(job.status, ["queued", "running"]))).get()) return null;
  // jobs belong to a workspace; the backup is filed under the first one but covers all of them
  const ws = db.select({ id: workspace.id }).from(workspace).where(isNull(workspace.archivedAt)).orderBy(workspace.id).get();
  if (!ws) return null;
  return enqueue(db, { workspaceId: ws.id, type: SYSTEM_BACKUP_JOB, maxAttempts: 2, now }).id;
}

export function createSystemHandlers(d: { root?: string } = {}): Record<string, JobHandler> {
  return {
    [SYSTEM_BACKUP_JOB]: async (ctx) => {
      const b = runBackup(ctx.db, d.root ?? dataDir(), "tu-dong");
      return { backup: b.name, bytes: b.bytes, thumbs: b.thumbs };
    },
  };
}
