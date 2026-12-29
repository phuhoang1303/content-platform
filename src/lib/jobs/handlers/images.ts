import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { AiError, type AiProvider } from "../../ai";
import type { Db } from "../../db/client";
import { image, job } from "../../db/schema";
import { labelFromNames, labelWithAi, type LabelDeps } from "../../images/label";
import { IMAGES_LABEL_JOB, IMAGES_SCAN_JOB, ImageScanError, scanImages, type ReadFileFn } from "../../images/scan";
import { enqueue } from "../queue";
import { assertJobWorkspace } from "../guard";
import type { JobHandler } from "../runner";

export { IMAGES_LABEL_JOB, IMAGES_SCAN_JOB };

export function isScanQueued(db: Db, workspaceId: number): boolean {
  return Boolean(
    db
      .select({ id: job.id })
      .from(job)
      .where(and(eq(job.workspaceId, workspaceId), eq(job.type, IMAGES_SCAN_JOB), inArray(job.status, ["queued", "running"])))
      .get(),
  );
}

/** "Quét lại": one scan per workspace at a time. */
export function queueScan(db: Db, workspaceId: number): { queued: boolean } {
  if (isScanQueued(db, workspaceId)) return { queued: false };
  enqueue(db, { workspaceId, type: IMAGES_SCAN_JOB, maxAttempts: 1 });
  return { queued: true };
}

export function createImageHandlers(d: { provider?: () => AiProvider; readFile?: ReadFileFn; thumbsDir?: string } = {}): Record<string, JobHandler> {
  return {
    [IMAGES_SCAN_JOB]: async (ctx) => scanImages({ db: ctx.db, workspaceId: ctx.job.workspaceId, readFile: d.readFile, thumbsDir: d.thumbsDir }),

    [IMAGES_LABEL_JOB]: async (ctx) => {
      const { imageId } = z.object({ imageId: z.number().int() }).parse(ctx.payload);
      assertJobWorkspace(ctx.db, ctx.job.workspaceId, "image", imageId);
      const deps: LabelDeps = { db: ctx.db, workspaceId: ctx.job.workspaceId, provider: d.provider?.(), jobId: ctx.job.id, signal: ctx.signal, readFile: d.readFile };
      try {
        return { result: await labelWithAi(deps, imageId), origin: "ai" };
      } catch (err) {
        if (err instanceof ImageScanError) {
          ctx.db.update(image).set({ status: "unavailable", error: err.message, updatedAt: new Date() }).where(eq(image.id, imageId)).run();
          return { result: "unavailable" };
        }
        // transient AI errors retry; on the last attempt (or a permanent error) fall back to names
        const retryable = err instanceof AiError ? err.retryable : true;
        if (retryable && ctx.job.attempts < ctx.job.maxAttempts) throw err;
        return { result: labelFromNames(ctx.db, ctx.job.workspaceId, imageId), origin: "folder" };
      }
    },
  };
}
