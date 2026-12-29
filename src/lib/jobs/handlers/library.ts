import { and, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../../db/client";
import { job, site, workspace } from "../../db/schema";
import { indexSite } from "../../library/indexer";
import { backfillSitesFromSources } from "../../library/sites";
import type { PoliteFetcher } from "../../web/fetcher";
import { enqueue } from "../queue";
import { assertJobWorkspace } from "../guard";
import type { JobHandler } from "../runner";

export const LIBRARY_INDEX_SITE_JOB = "library.index_site";
export const LIBRARY_REINDEX_ALL_JOB = "library.reindex_all";
export const REINDEX_AFTER_DAYS = 7;

/**
 * Queues index_site for trusted/pending sites not indexed in the last 7 days (and not already queued),
 * for one workspace, or all of them when no workspace is given (tests, maintenance).
 */
export function queueStaleSites(db: Db, now: Date = new Date(), workspaceId?: number): number[] {
  const cutoff = new Date(now.getTime() - REINDEX_AFTER_DAYS * 24 * 60 * 60 * 1000);
  const stale = db
    .select({ id: site.id, workspaceId: site.workspaceId })
    .from(site)
    .where(
      and(
        workspaceId === undefined ? undefined : eq(site.workspaceId, workspaceId),
        inArray(site.status, ["trusted", "pending"]),
        or(isNull(site.lastIndexedAt), lt(site.lastIndexedAt, cutoff)),
      ),
    )
    .all();
  const ids: number[] = [];
  for (const s of stale) {
    if (isSiteQueued(db, s.id)) continue;
    ids.push(enqueue(db, { workspaceId: s.workspaceId, type: LIBRARY_INDEX_SITE_JOB, payload: { siteId: s.id } }).id);
  }
  return ids;
}

export function isSiteQueued(db: Db, siteId: number): boolean {
  return Boolean(
    db
      .select({ id: job.id })
      .from(job)
      .where(
        and(
          eq(job.type, LIBRARY_INDEX_SITE_JOB),
          inArray(job.status, ["queued", "running"]),
          sql`json_extract(${job.payload}, '$.siteId') = ${siteId}`,
        ),
      )
      .get(),
  );
}

/**
 * Enqueues one reindex_all per workspace, unless that workspace had one running or created in the last
 * 24 h. Called on worker start and hourly. Returns the new job ids.
 */
export function maybeQueueDailyReindex(db: Db, now: Date = new Date()): number[] {
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const ids: number[] = [];
  for (const ws of db.select({ id: workspace.id }).from(workspace).where(isNull(workspace.archivedAt)).all()) {
    const recent = db
      .select({ id: job.id })
      .from(job)
      .where(
        and(
          eq(job.workspaceId, ws.id),
          eq(job.type, LIBRARY_REINDEX_ALL_JOB),
          or(inArray(job.status, ["queued", "running"]), sql`${job.createdAt} >= ${since.getTime()}`),
        ),
      )
      .get();
    if (!recent) ids.push(enqueue(db, { workspaceId: ws.id, type: LIBRARY_REINDEX_ALL_JOB, payload: {} }).id);
  }
  return ids;
}

export function createLibraryHandlers(d: { fetcher?: () => PoliteFetcher } = {}): Record<string, JobHandler> {
  return {
    [LIBRARY_INDEX_SITE_JOB]: async (ctx) => {
      const { siteId } = z.object({ siteId: z.number().int() }).parse(ctx.payload);
      assertJobWorkspace(ctx.db, ctx.job.workspaceId, "site", siteId);
      return indexSite({ db: ctx.db, fetcher: d.fetcher?.() }, siteId);
    },
    [LIBRARY_REINDEX_ALL_JOB]: async (ctx) => {
      // Only the job's own workspace.
      backfillSitesFromSources(ctx.db, ctx.job.workspaceId);
      return { queued: queueStaleSites(ctx.db, new Date(), ctx.job.workspaceId).length };
    },
  };
}
