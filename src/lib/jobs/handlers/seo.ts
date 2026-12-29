/** Worker handlers for SEO writing: seo.brief -> seo.draft -> seo.revise -> seo.imageSlots (each step queues the next when chained). */
import { and, eq, inArray, like, sql } from "drizzle-orm";
import { z } from "zod";
import type { AiProvider } from "../../ai";
import type { Db } from "../../db/client";
import { job } from "../../db/schema";
import type { Extractor } from "../../research/extractor";
import { createTavilyClient, type TavilyClient } from "../../research/tavily";
import { proposeImageSlots } from "../../images/propose";
import { runBrief, runDraft, runRevise, runRewrite, type WriterDeps } from "../../seo/writer";
import { assertJobWorkspace } from "../guard";
import { enqueue } from "../queue";
import type { JobContext, JobHandler } from "../runner";

export const SEO_BRIEF_JOB = "seo.brief";
export const SEO_DRAFT_JOB = "seo.draft";
export const SEO_REVISE_JOB = "seo.revise";
/** AI proposes image positions; code picks candidates (Phase 2c). Also runs alone via "Gợi ý vị trí ảnh". */
export const SEO_IMAGE_SLOTS_JOB = "seo.imageSlots";
export const SEO_JOBS = [SEO_BRIEF_JOB, SEO_DRAFT_JOB, SEO_REVISE_JOB, SEO_IMAGE_SLOTS_JOB] as const;
/** "Viết lại đoạn": returns suggested text, changes nothing. */
export const SEO_REWRITE_JOB = "seo.rewrite";
const rewritePayload = z.object({ itemId: z.number().int(), passage: z.string().min(1).max(20_000), instruction: z.string().max(500).default("") });

const payload = z.object({ itemId: z.number().int(), chain: z.boolean().optional() });

export type SeoHandlerDeps = { provider?: AiProvider; tavily?: () => TavilyClient; readability?: Extractor };

/** A seo.* job for this item is queued or running. */
export function isItemWriting(db: Db, itemId: number): boolean {
  return Boolean(
    db
      .select({ id: job.id })
      .from(job)
      .where(and(inArray(job.type, [...SEO_JOBS]), inArray(job.status, ["queued", "running"]), sql`json_extract(${job.payload}, '$.itemId') = ${itemId}`))
      .get(),
  );
}

/** "Gợi ý vị trí ảnh" for an article that already has a body. */
export function queueImageSlots(db: Db, workspaceId: number, itemId: number): number {
  return enqueue(db, { workspaceId, type: SEO_IMAGE_SLOTS_JOB, payload: { itemId }, maxAttempts: 2 }).id;
}

/** Queues the first step of a chain ("Viết bài" starts at brief, "Viết lại từ brief" at draft). */
export function queueWriting(db: Db, workspaceId: number, itemId: number, from: "brief" | "draft"): number {
  return enqueue(db, { workspaceId, type: from === "brief" ? SEO_BRIEF_JOB : SEO_DRAFT_JOB, payload: { itemId, chain: true }, maxAttempts: 2 }).id;
}

function deps(ctx: JobContext, d: SeoHandlerDeps): WriterDeps {
  return {
    db: ctx.db,
    provider: d.provider,
    jobId: ctx.job.id,
    signal: ctx.signal,
    tavily: d.tavily ?? (() => createTavilyClient()),
    readability: d.readability,
  };
}

export function createSeoHandlers(d: SeoHandlerDeps = {}): Record<string, JobHandler> {
  const next = (ctx: JobContext, type: string, itemId: number) =>
    enqueue(ctx.db, { workspaceId: ctx.job.workspaceId, type, payload: { itemId, chain: true }, maxAttempts: 2 }).id;

  return {
    [SEO_BRIEF_JOB]: async (ctx) => {
      const p = payload.parse(ctx.payload);
      assertJobWorkspace(ctx.db, ctx.job.workspaceId, "contentItem", p.itemId);
      const r = await runBrief(deps(ctx, d), p.itemId);
      const nextJob = p.chain ? next(ctx, SEO_DRAFT_JOB, p.itemId) : null;
      return { format: r.brief.format, h2: r.brief.outline.length, coverage: r.coverage, topup: r.topup, topupError: r.topupError, nextJob };
    },
    [SEO_DRAFT_JOB]: async (ctx) => {
      const p = payload.parse(ctx.payload);
      assertJobWorkspace(ctx.db, ctx.job.workspaceId, "contentItem", p.itemId);
      const r = await runDraft(deps(ctx, d), p.itemId);
      const nextJob = p.chain ? next(ctx, SEO_REVISE_JOB, p.itemId) : null;
      return { ...r, nextJob };
    },
    [SEO_REWRITE_JOB]: async (ctx) => {
      const p = rewritePayload.parse(ctx.payload);
      assertJobWorkspace(ctx.db, ctx.job.workspaceId, "contentItem", p.itemId);
      return runRewrite(deps(ctx, d), p.itemId, p.passage, p.instruction);
    },
    [SEO_REVISE_JOB]: async (ctx) => {
      const p = payload.parse(ctx.payload);
      assertJobWorkspace(ctx.db, ctx.job.workspaceId, "contentItem", p.itemId);
      const r = await runRevise(deps(ctx, d), p.itemId);
      const nextJob = p.chain ? next(ctx, SEO_IMAGE_SLOTS_JOB, p.itemId) : null;
      return { revised: r.revised, fixed: r.issues.map((i) => i.id), remaining: r.remaining.map((i) => i.id), nextJob };
    },
    [SEO_IMAGE_SLOTS_JOB]: async (ctx) => {
      const p = payload.parse(ctx.payload);
      assertJobWorkspace(ctx.db, ctx.job.workspaceId, "contentItem", p.itemId);
      return proposeImageSlots({ db: ctx.db, provider: d.provider, jobId: ctx.job.id, signal: ctx.signal }, ctx.job.workspaceId, p.itemId);
    },
  };
}

/** Item ids of queued/running seo.* jobs for a workspace (UI spinners). */
export function writingItemIds(db: Db, workspaceId: number): number[] {
  return db
    .select({ itemId: sql<number>`json_extract(${job.payload}, '$.itemId')` })
    .from(job)
    .where(and(eq(job.workspaceId, workspaceId), like(job.type, "seo.%"), inArray(job.status, ["queued", "running"])))
    .all()
    .map((r) => Number(r.itemId));
}
