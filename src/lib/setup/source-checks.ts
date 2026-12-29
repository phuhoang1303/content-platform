/**
 * Source checks (M4b): candidate sites from the owner's pasted list ("Nhập hàng loạt") or from the
 * setup suggestions are checked in the worker, then only the sites the owner ticks are added to the
 * library (and indexed). Every query is scoped to the workspace.
 */
import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { site, sourceCheck, type SourceCheck } from "../db/schema";
import { enqueue } from "../jobs/queue";
import { checkSite } from "../library/check-site";
import { ensureSite, toDomain } from "../library/sites";
import { getSetupProfile, ownDomainsOf } from "../workspace-settings";
import type { PoliteFetcher } from "../web/fetcher";

export const LIBRARY_CHECK_SOURCES_JOB = "library.check_sources";
export const MAX_BULK_LINES = 50;

export class SourceCheckError extends Error {}

/** One line per address; blank lines and duplicates (same domain) dropped. */
export function parseSourceLines(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const key = toDomain(line) ?? line.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(line);
  }
  return out;
}

/** Creates the rows of a batch (queued) and the worker job that checks them. */
export function queueSourceChecks(
  db: Db,
  workspaceId: number,
  inputs: { input: string; query?: string }[],
  origin: "suggested" | "bulk",
  batchId: string = randomUUID(),
): { batchId: string; count: number; jobId: number | null } {
  if (inputs.length > MAX_BULK_LINES) throw new SourceCheckError(`Tối đa ${MAX_BULK_LINES} địa chỉ mỗi lần.`);
  for (const i of inputs) {
    const domain = toDomain(i.input);
    db.insert(sourceCheck)
      .values({
        workspaceId,
        batchId,
        origin,
        input: i.input.slice(0, 500),
        domain,
        query: (i.query ?? "").slice(0, 200),
        status: domain ? "queued" : "error",
        reason: domain ? "" : "Địa chỉ không hợp lệ.",
        checkedAt: domain ? null : new Date(),
      })
      .run();
  }
  const queued = inputs.some((i) => toDomain(i.input));
  const job = queued ? enqueue(db, { workspaceId, type: LIBRARY_CHECK_SOURCES_JOB, payload: { batchId }, maxAttempts: 1 }) : null;
  return { batchId, count: inputs.length, jobId: job?.id ?? null };
}

/** Worker: checks every queued row of the batch (polite fetcher, robots.txt, 1 request/second per host). */
export async function runSourceChecks(db: Db, workspaceId: number, batchId: string, fetcher: PoliteFetcher): Promise<{ ok: number; blocked: number; error: number }> {
  const rows = db.select().from(sourceCheck).where(and(eq(sourceCheck.workspaceId, workspaceId), eq(sourceCheck.batchId, batchId), eq(sourceCheck.status, "queued"))).all();
  const languages = getSetupProfile(db, workspaceId)?.languages ?? [];
  const own = ownDomainsOf(db, workspaceId);
  const library = new Set(db.select({ d: site.domain }).from(site).where(eq(site.workspaceId, workspaceId)).all().map((s) => s.d));
  const counts = { ok: 0, blocked: 0, error: 0 };
  for (const r of rows) {
    const c = await checkSite(fetcher, r.input, { languages, ownDomains: own, inLibrary: (d) => library.has(d) });
    counts[c.status]++;
    db.update(sourceCheck)
      .set({ status: c.status, reason: c.reason, title: c.title, sitemapUrl: c.sitemapUrl, rssUrl: c.rssUrl, lang: c.lang, domain: c.domain ?? r.domain, checkedAt: new Date() })
      .where(eq(sourceCheck.id, r.id))
      .run();
  }
  return counts;
}

/**
 * Adds the ticked rows that passed the check to the library (status trusted if the owner asked,
 * else pending), with the sitemap/RSS found, and queues their indexing. Other rows are refused.
 */
export function addCheckedSites(db: Db, workspaceId: number, ids: number[], opts: { trusted: boolean }): { added: number; skipped: number; siteIds: number[] } {
  if (!ids.length) return { added: 0, skipped: 0, siteIds: [] };
  const rows = db.select().from(sourceCheck).where(and(eq(sourceCheck.workspaceId, workspaceId), inArray(sourceCheck.id, ids))).all();
  const siteIds: number[] = [];
  let skipped = ids.length - rows.length;
  for (const r of rows) {
    if (r.status !== "ok" || !r.domain) {
      skipped++;
      continue;
    }
    const s = ensureSite(db, workspaceId, r.domain, { origin: "manual", status: opts.trusted ? "trusted" : "pending", name: r.title || r.domain });
    if (s.id === null) {
      skipped++;
      continue;
    }
    db.update(site)
      .set({ sitemapUrl: r.sitemapUrl, rssUrl: r.rssUrl, ...(opts.trusted ? { status: "trusted" as const } : {}), updatedAt: new Date() })
      .where(and(eq(site.id, s.id), eq(site.workspaceId, workspaceId)))
      .run();
    db.update(sourceCheck).set({ status: "added" }).where(eq(sourceCheck.id, r.id)).run();
    enqueue(db, { workspaceId, type: "library.index_site", payload: { siteId: s.id } });
    siteIds.push(s.id);
  }
  return { added: siteIds.length, skipped, siteIds };
}

export function dismissChecks(db: Db, workspaceId: number, ids: number[]): number {
  if (!ids.length) return 0;
  return db
    .update(sourceCheck)
    .set({ status: "dismissed" })
    .where(and(eq(sourceCheck.workspaceId, workspaceId), inArray(sourceCheck.id, ids), inArray(sourceCheck.status, ["ok", "blocked", "error"])))
    .run().changes;
}

/** The latest batch of an origin (the screen shows one batch at a time). */
export function latestBatch(db: Db, workspaceId: number, origin: "suggested" | "bulk"): SourceCheck[] {
  const last = db
    .select({ batchId: sourceCheck.batchId })
    .from(sourceCheck)
    .where(and(eq(sourceCheck.workspaceId, workspaceId), eq(sourceCheck.origin, origin)))
    .orderBy(desc(sourceCheck.createdAt), desc(sourceCheck.id))
    .get();
  if (!last) return [];
  return db.select().from(sourceCheck).where(and(eq(sourceCheck.workspaceId, workspaceId), eq(sourceCheck.batchId, last.batchId))).orderBy(sourceCheck.id).all();
}
