import "server-only";
import { and, count, desc, eq, gte, lt, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { aiUsage, contentItem, job, researchPack, source, weekPlan, type ContentItem } from "@/lib/db/schema";
import { missedItems, PUBLISH_SCHEDULED_JOB, todaySchedule } from "@/lib/schedule";
import { formatVnDateTime } from "@/lib/schedule/time";
import { capStatus, monthlyPaidSpendUsd, monthRange } from "@/lib/cost/cap";
import { currentWeekStart, nextWeekStart } from "@/lib/calendar/week";
import { recentJobs } from "@/lib/jobs/queue";
import { monthlyTavilyCredits, TAVILY_FREE_CREDITS } from "@/lib/research/tavily-usage";
import { lastTokenInfo, tokenWarning } from "@/lib/publish/facebook";
import { manualDueItems } from "@/lib/social/manual";
import { backupStatus } from "@/lib/backup/backup";
import { dataDir } from "@/lib/db/client";
import { getFacebookSettings } from "@/lib/workspace-settings";

/** Active sources of a week's packs and how many came from the library (reused copies keep their origin). */
function sourceMix(weekPlanId: number) {
  const row = getDb()
    .select({
      sources: sql<number>`count(*)`,
      fromLibrary: sql<number>`sum(case when ${source.discovery} = 'library' then 1 else 0 end)`,
    })
    .from(source)
    .innerJoin(researchPack, eq(researchPack.id, source.researchPackId))
    .where(and(eq(researchPack.weekPlanId, weekPlanId), eq(source.status, "active")))
    .get();
  return { sources: Number(row?.sources ?? 0), fromLibrary: Number(row?.fromLibrary ?? 0) };
}

function weekSummary(workspaceId: number, weekStart: string) {
  const db = getDb();
  const plan = db
    .select()
    .from(weekPlan)
    .where(and(eq(weekPlan.workspaceId, workspaceId), eq(weekPlan.weekStart, weekStart)))
    .get();
  if (!plan) return { weekStart, status: null, seo: 0, social: 0, packs: {} as Record<string, number>, sources: 0, fromLibrary: 0 };
  const items = db
    .select({ type: contentItem.type, n: count() })
    .from(contentItem)
    .where(eq(contentItem.weekPlanId, plan.id))
    .groupBy(contentItem.type)
    .all();
  const packs = db
    .select({ status: researchPack.status, n: count() })
    .from(researchPack)
    .where(eq(researchPack.weekPlanId, plan.id))
    .groupBy(researchPack.status)
    .all();
  return {
    weekStart,
    status: plan.status,
    seo: items.find((i) => i.type === "seo")?.n ?? 0,
    social: items.find((i) => i.type === "social")?.n ?? 0,
    packs: Object.fromEntries(packs.map((p) => [p.status, p.n])) as Record<string, number>,
    ...sourceMix(plan.id),
  };
}

export function getDashboardData(workspaceId: number, now: Date = new Date()) {
  const db = getDb();
  const { start, end } = monthRange(now);
  const byProvider = db
    .select({
      provider: aiUsage.provider,
      calls: count(),
      failed: sql<number>`sum(case when ${aiUsage.ok} = 0 then 1 else 0 end)`,
    })
    .from(aiUsage)
    .where(
      and(
        eq(aiUsage.workspaceId, workspaceId),
        gte(aiUsage.createdAt, start),
        lt(aiUsage.createdAt, end),
      ),
    )
    .groupBy(aiUsage.provider)
    .all();

  return {
    monthLabel: `tháng ${now.getMonth() + 1}/${now.getFullYear()}`,
    byProvider,
    totalCalls: byProvider.reduce((s, r) => s + r.calls, 0),
    cap: capStatus(db, now),
    /** This workspace's share of the shared cap and Tavily key. */
    workspaceSpendUsd: monthlyPaidSpendUsd(db, now, workspaceId),
    tavily: { used: monthlyTavilyCredits(db, now), workspaceUsed: monthlyTavilyCredits(db, now, workspaceId), free: TAVILY_FREE_CREDITS },
    weeks: [weekSummary(workspaceId, currentWeekStart(now)), weekSummary(workspaceId, nextWeekStart(now))],
    jobs: recentJobs(db, workspaceId, 5),
    schedule: scheduleSummary(db, workspaceId, now),
    /** Phase 3: last Facebook check failed, Page changed, or the token expires soon. */
    /** Owner request 2026-11-25: warn when the newest backup is older than 3 days or the last run failed. */
    backupWarning: backupStatus(dataDir(), now).warning,
    facebookWarning: tokenWarning(lastTokenInfo(db, workspaceId), getFacebookSettings(db, workspaceId).pageId, now),
  };
}

const itemView = (i: ContentItem) => ({
  id: i.id,
  type: i.type,
  title: i.title || i.topic,
  status: i.status,
  at: (i.status === "published" ? i.publishedAt : i.scheduledAt)?.toISOString() ?? null,
  label: i.scheduledAt ? formatVnDateTime(i.scheduledAt) : null,
  url: i.externalUrl,
});

/** Tổng quan: today's schedule, missed schedules (never published late) and recent failed scheduled publishes. */
function scheduleSummary(db: ReturnType<typeof getDb>, workspaceId: number, now: Date) {
  const failed = db
    .select({ id: job.id, error: job.error, payload: job.payload, finishedAt: job.finishedAt })
    .from(job)
    .where(and(eq(job.workspaceId, workspaceId), eq(job.type, PUBLISH_SCHEDULED_JOB), eq(job.status, "failed"), gte(job.updatedAt, new Date(now.getTime() - 7 * 24 * 3600_000))))
    .orderBy(desc(job.id))
    .limit(5)
    .all()
    .map((j) => ({ id: j.id, error: j.error ?? "", itemId: Number((JSON.parse(j.payload) as { itemId?: number }).itemId) }));
  const types = new Map(db.select({ id: contentItem.id, type: contentItem.type }).from(contentItem).where(eq(contentItem.workspaceId, workspaceId)).all().map((r) => [r.id, r.type]));
  // social posts whose Facebook publish failed (token, permission, unknown outcome): waiting for the owner
  const failedPosts = db
    .select()
    .from(contentItem)
    .where(and(eq(contentItem.workspaceId, workspaceId), eq(contentItem.status, "failed")))
    .orderBy(desc(contentItem.updatedAt))
    .limit(10)
    .all()
    .map((i) => ({ ...itemView(i), error: i.lastError ?? "" }));
  return {
    today: todaySchedule(db, workspaceId, now).map(itemView),
    missed: missedItems(db, workspaceId, now).map(itemView),
    failed: failed.map((f) => ({ ...f, type: types.get(f.itemId) ?? "seo" })),
    failedPosts,
    /** Manual mode: approved social posts whose time has come, waiting for the owner to post by hand. */
    manualDue: manualDueItems(db, workspaceId, now).map((i) => ({ ...itemView(i), hasPhotos: i.postKind === "photo", alreadyPosted: Boolean(i.publishedAt) })),
    mainPageName: getFacebookSettings(db, workspaceId).pageName,
  };
}
