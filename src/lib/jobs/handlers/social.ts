/** Worker handlers for social writing (Phase 3): social.draft (draft -> checks -> image positions) and social.rewrite. */
import { and, eq, inArray, like, sql } from "drizzle-orm";
import { z } from "zod";
import type { AiProvider } from "../../ai";
import type { Db } from "../../db/client";
import { job } from "../../db/schema";
import { runSocialCheck } from "../../social/check";
import { ensureSocialSlots } from "../../social/images";
import { runSocialDraft, runSocialRewrite, type SocialWriterDeps } from "../../social/writer";
import { assertJobWorkspace } from "../guard";
import { enqueue } from "../queue";
import type { JobContext, JobHandler } from "../runner";

export const SOCIAL_DRAFT_JOB = "social.draft";
/** "Viết lại đoạn chọn": returns suggested text, changes nothing. */
export const SOCIAL_REWRITE_JOB = "social.rewrite";

const draftPayload = z.object({ itemId: z.number().int(), hint: z.string().max(500).optional() });
const rewritePayload = z.object({ itemId: z.number().int(), passage: z.string().min(1).max(8000), instruction: z.string().max(500).default("") });

/** "Viết bài" / "Viết lại" for a social slot. */
export function queueSocialDraft(db: Db, workspaceId: number, itemId: number, hint?: string): number {
  return enqueue(db, { workspaceId, type: SOCIAL_DRAFT_JOB, payload: hint?.trim() ? { itemId, hint: hint.trim() } : { itemId }, maxAttempts: 2 }).id;
}

/** A social.draft job for this item is queued or running. */
export function isSocialWriting(db: Db, itemId: number): boolean {
  return Boolean(
    db
      .select({ id: job.id })
      .from(job)
      .where(and(eq(job.type, SOCIAL_DRAFT_JOB), inArray(job.status, ["queued", "running"]), sql`json_extract(${job.payload}, '$.itemId') = ${itemId}`))
      .get(),
  );
}

/** Item ids with a queued/running social.draft (UI spinners). */
export function socialWritingIds(db: Db, workspaceId: number): number[] {
  return db
    .select({ itemId: sql<number>`json_extract(${job.payload}, '$.itemId')` })
    .from(job)
    .where(and(eq(job.workspaceId, workspaceId), like(job.type, "social.draft"), inArray(job.status, ["queued", "running"])))
    .all()
    .map((r) => Number(r.itemId));
}

const deps = (ctx: JobContext, provider?: AiProvider): SocialWriterDeps => ({ db: ctx.db, provider, jobId: ctx.job.id, signal: ctx.signal });

export function createSocialHandlers(d: { provider?: AiProvider } = {}): Record<string, JobHandler> {
  return {
    [SOCIAL_DRAFT_JOB]: async (ctx) => {
      const p = draftPayload.parse(ctx.payload);
      assertJobWorkspace(ctx.db, ctx.job.workspaceId, "contentItem", p.itemId);
      const r = await runSocialDraft(deps(ctx, d.provider), p.itemId, p.hint);
      const slots = ensureSocialSlots(ctx.db, ctx.job.workspaceId, p.itemId);
      const check = runSocialCheck(ctx.db, ctx.job.workspaceId, p.itemId);
      return { ...r, imagePositions: slots.length, check: { passed: check.passed, total: check.total, failed: check.failed } };
    },
    [SOCIAL_REWRITE_JOB]: async (ctx) => {
      const p = rewritePayload.parse(ctx.payload);
      assertJobWorkspace(ctx.db, ctx.job.workspaceId, "contentItem", p.itemId);
      return runSocialRewrite(deps(ctx, d.provider), p.itemId, p.passage, p.instruction);
    },
  };
}
