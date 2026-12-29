import "server-only";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { job, site, SITE_STATUSES, type SiteStatus } from "@/lib/db/schema";

export type SiteRow = {
  id: number;
  domain: string;
  name: string;
  status: SiteStatus;
  origin: "auto" | "manual" | "seed";
  articlesCount: number;
  lastIndexedAt: string | null;
  indexError: string | null;
  includePaths: string;
  excludePaths: string;
  sitemapUrl: string | null;
  rssUrl: string | null;
  sourcesCount: number;
  indexing: boolean;
};

export function getLibraryData(workspaceId: number, filter: SiteStatus | "all") {
  const db = getDb();
  const queued = new Set(
    db
      .select({ siteId: sql<number>`json_extract(${job.payload}, '$.siteId')` })
      .from(job)
      .where(and(eq(job.workspaceId, workspaceId), eq(job.type, "library.index_site"), inArray(job.status, ["queued", "running"])))
      .all()
      .map((r) => Number(r.siteId)),
  );
  const rows = db
    .select({
      s: site,
      sourcesCount: sql<number>`(select count(*) from source src where src.site_id = "site"."id" and src.status = 'active')`,
    })
    .from(site)
    .where(and(eq(site.workspaceId, workspaceId), filter === "all" ? undefined : eq(site.status, filter)))
    .orderBy(
      sql`case ${site.status} when 'trusted' then 0 when 'pending' then 1 else 2 end`,
      desc(site.articlesCount),
      asc(site.domain),
    )
    .all();
  const counts = Object.fromEntries(SITE_STATUSES.map((st) => [st, 0])) as Record<SiteStatus, number>;
  for (const r of db.select({ status: site.status, n: sql<number>`count(*)` }).from(site).where(eq(site.workspaceId, workspaceId)).groupBy(site.status).all()) {
    counts[r.status] = Number(r.n);
  }
  return {
    counts,
    total: Object.values(counts).reduce((a, b) => a + b, 0),
    articles: rows.reduce((n, r) => n + (r.s.status === "blocked" ? 0 : r.s.articlesCount), 0),
    sites: rows.map(
      ({ s, sourcesCount }): SiteRow => ({
        id: s.id,
        domain: s.domain,
        name: s.name,
        status: s.status,
        origin: s.origin,
        articlesCount: s.articlesCount,
        lastIndexedAt: s.lastIndexedAt ? s.lastIndexedAt.toISOString() : null,
        indexError: s.indexError,
        includePaths: s.includePaths,
        excludePaths: s.excludePaths,
        sitemapUrl: s.sitemapUrl,
        rssUrl: s.rssUrl,
        sourcesCount: Number(sourcesCount),
        indexing: queued.has(s.id),
      }),
    ),
  };
}
