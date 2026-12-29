import { z } from "zod";
import type { AiProvider } from "../../ai";
import { createTavilyClient, type TavilyClient } from "../../research/tavily";
import { withTavilyLogging } from "../../research/tavily-usage";
import { LIBRARY_CHECK_SOURCES_JOB, runSourceChecks } from "../../setup/source-checks";
import { discoverSources, LIBRARY_DISCOVER_SOURCES_JOB, MAX_QUERIES, runSetupSuggest, SETUP_SUGGEST_JOB } from "../../setup/suggest";
import { PoliteFetcher } from "../../web/fetcher";
import { crawlerUserAgent } from "../../workspace-settings";
import { enqueue } from "../queue";
import type { JobHandler } from "../runner";

export type SetupHandlerDeps = { provider?: AiProvider; tavily?: () => TavilyClient; fetcher?: () => PoliteFetcher };

/** M4b jobs: setup suggestions (main lane), source discovery and source checks (library lane). */
export function createSetupHandlers(d: SetupHandlerDeps = {}): Record<string, JobHandler> {
  return {
    [SETUP_SUGGEST_JOB]: async (ctx) => {
      const r = await runSetupSuggest({ db: ctx.db, provider: d.provider, jobId: ctx.job.id, signal: ctx.signal }, ctx.job.workspaceId);
      const discover = r.queries.length ? enqueue(ctx.db, { workspaceId: ctx.job.workspaceId, type: LIBRARY_DISCOVER_SOURCES_JOB, payload: { queries: r.queries }, maxAttempts: 1 }).id : null;
      return { ...r, discoverJobId: discover };
    },
    [LIBRARY_DISCOVER_SOURCES_JOB]: async (ctx) => {
      const { queries } = z.object({ queries: z.array(z.string().trim().min(1).max(200)).max(MAX_QUERIES) }).parse(ctx.payload);
      const tavily = withTavilyLogging(d.tavily ? d.tavily() : createTavilyClient(), { db: ctx.db, workspaceId: ctx.job.workspaceId, step: "setup.sources", jobId: ctx.job.id });
      return discoverSources(ctx.db, ctx.job.workspaceId, queries, tavily);
    },
    [LIBRARY_CHECK_SOURCES_JOB]: async (ctx) => {
      const { batchId } = z.object({ batchId: z.string().min(1).max(80) }).parse(ctx.payload);
      const fetcher = d.fetcher ? d.fetcher() : new PoliteFetcher({ userAgent: crawlerUserAgent(ctx.db, ctx.job.workspaceId) });
      return runSourceChecks(ctx.db, ctx.job.workspaceId, batchId, fetcher);
    },
  };
}
