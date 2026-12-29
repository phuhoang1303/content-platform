import "server-only";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { job, setupSuggestion } from "@/lib/db/schema";
import { latestBatch, LIBRARY_CHECK_SOURCES_JOB } from "@/lib/setup/source-checks";
import { LIBRARY_DISCOVER_SOURCES_JOB, SETUP_SUGGEST_JOB } from "@/lib/setup/suggest";
import { coreStepsDone } from "@/lib/setup-profile";
import { getSetupProfile } from "@/lib/workspace-settings";

export type CheckRow = { id: number; input: string; domain: string | null; status: string; reason: string; title: string; query: string };

const toRow = (r: ReturnType<typeof latestBatch>[number]): CheckRow => ({ id: r.id, input: r.input, domain: r.domain, status: r.status, reason: r.reason, title: r.title, query: r.query });

/** Jobs of this workspace still working on suggestions or checks (the screen refreshes while any runs). */
function running(workspaceId: number, types: string[]) {
  return getDb()
    .select({ type: job.type, status: job.status, error: job.error })
    .from(job)
    .where(and(eq(job.workspaceId, workspaceId), inArray(job.type, types), inArray(job.status, ["queued", "running"])))
    .all();
}

function lastFailure(workspaceId: number, types: string[]): string | null {
  const last = getDb()
    .select({ status: job.status, error: job.error })
    .from(job)
    .where(and(eq(job.workspaceId, workspaceId), inArray(job.type, types)))
    .orderBy(desc(job.id))
    .get();
  return last?.status === "failed" ? (last.error ?? "Không rõ lỗi.") : null;
}

export function getSuggestData(workspaceId: number) {
  const db = getDb();
  const all = db.select().from(setupSuggestion).where(eq(setupSuggestion.workspaceId, workspaceId)).orderBy(setupSuggestion.id).all();
  const lastRun = all.at(-1)?.runId ?? null;
  return {
    answered: coreStepsDone(getSetupProfile(db, workspaceId)),
    pending: all.filter((s) => s.status === "pending").map((s) => ({ id: s.id, kind: s.kind, payload: JSON.parse(s.payload) as Record<string, unknown>, reason: s.reason })),
    decided: all.filter((s) => s.runId === lastRun && s.status !== "pending").map((s) => ({ id: s.id, kind: s.kind, payload: JSON.parse(s.payload) as Record<string, unknown>, status: s.status })),
    sources: latestBatch(db, workspaceId, "suggested").map(toRow),
    busy: running(workspaceId, [SETUP_SUGGEST_JOB, LIBRARY_DISCOVER_SOURCES_JOB, LIBRARY_CHECK_SOURCES_JOB]).length > 0,
    failure: lastFailure(workspaceId, [SETUP_SUGGEST_JOB, LIBRARY_DISCOVER_SOURCES_JOB]),
  };
}

export function getBulkCheckData(workspaceId: number) {
  return { rows: latestBatch(getDb(), workspaceId, "bulk").map(toRow), busy: running(workspaceId, [LIBRARY_CHECK_SOURCES_JOB]).length > 0 };
}
