import "server-only";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { contentFactRef, contentItem, contentVersion, factCard, job, source, weekPlan } from "@/lib/db/schema";
import { SEO_JOBS, SEO_REWRITE_JOB } from "@/lib/jobs/handlers/seo";
import { parseBrief } from "@/lib/seo/brief";
import { parseCheck } from "@/lib/seo/run-check";
import { snapshotOf } from "@/lib/content/versions";
import { getWebsiteKind, getWorkspaceSettings } from "@/lib/workspace-settings";
import { planPublish } from "@/lib/publish/sanity";
import { articleSlots } from "@/lib/images/queue";
import { imageBlockers } from "@/lib/images/slots";
import { MISSED_GRACE_MS, publishBlockers, sanityMissing } from "@/lib/schedule";
import { formatVnDateTime } from "@/lib/schedule/time";

export type SeoListItem = {
  id: number;
  topic: string;
  title: string | null;
  mainKeyword: string | null;
  status: string;
  publishDate: string;
  check: { passed: number; total: number; failed: number } | null;
  writing: string | null;
  scheduledLabel: string | null;
};

function writingSteps(workspaceId: number): Record<number, string> {
  return Object.fromEntries(
    getDb()
      .select({ type: job.type, itemId: sql<number>`json_extract(${job.payload}, '$.itemId')` })
      .from(job)
      .where(and(eq(job.workspaceId, workspaceId), inArray(job.status, ["queued", "running"]), inArray(job.type, [...SEO_JOBS])))
      .all()
      .map((j) => [Number(j.itemId), j.type.replace("seo.", "")]),
  );
}

/** SEO items of one week (scoped to the workspace). */
export function getSeoList(workspaceId: number, weekStart: string) {
  const db = getDb();
  const plan = db.select().from(weekPlan).where(and(eq(weekPlan.workspaceId, workspaceId), eq(weekPlan.weekStart, weekStart))).get();
  if (!plan) return { plan: null, items: [] as SeoListItem[] };
  const writing = writingSteps(workspaceId);
  const items = db
    .select()
    .from(contentItem)
    .where(and(eq(contentItem.workspaceId, workspaceId), eq(contentItem.weekPlanId, plan.id), eq(contentItem.type, "seo")))
    .orderBy(asc(contentItem.publishDate), asc(contentItem.sortOrder), asc(contentItem.id))
    .all()
    .map((i): SeoListItem => {
      const c = parseCheck(i.seoCheck);
      return {
        id: i.id,
        topic: i.topic,
        title: i.title,
        mainKeyword: i.mainKeyword,
        status: i.status,
        publishDate: i.publishDate,
        check: c ? { passed: c.passed, total: c.total, failed: c.failed } : null,
        writing: writing[i.id] ?? null,
        scheduledLabel: i.status === "scheduled" && i.scheduledAt ? formatVnDateTime(i.scheduledAt) : null,
      };
    });
  return { plan: { id: plan.id, status: plan.status, weekStart: plan.weekStart }, items };
}

/** Everything the editor page needs, or null when the item is not an SEO item of this workspace. */
export function getEditorData(workspaceId: number, itemId: number) {
  const db = getDb();
  const item = db.select().from(contentItem).where(and(eq(contentItem.id, itemId), eq(contentItem.workspaceId, workspaceId))).get();
  if (!item || item.type !== "seo") return null;
  const plan = db.select({ weekStart: weekPlan.weekStart, status: weekPlan.status }).from(weekPlan).where(eq(weekPlan.id, item.weekPlanId)).get();
  const facts = db
    .select({
      id: factCard.id,
      text: factCard.text,
      needsCheck: factCard.needsCheck,
      acknowledgedAt: contentFactRef.acknowledgedAt,
      url: source.url,
      domain: source.domain,
      sourceTitle: source.title,
      fetchedAt: source.fetchedAt,
    })
    .from(contentFactRef)
    .innerJoin(factCard, eq(factCard.id, contentFactRef.factCardId))
    .innerJoin(source, eq(source.id, factCard.sourceId))
    .where(and(eq(contentFactRef.workspaceId, workspaceId), eq(contentFactRef.contentItemId, itemId)))
    .orderBy(desc(factCard.needsCheck), asc(factCard.id))
    .all()
    .map((f) => ({ ...f, acknowledgedAt: f.acknowledgedAt?.toISOString() ?? null, fetchedAt: f.fetchedAt?.toISOString() ?? null }));
  const versions = db
    .select({ id: contentVersion.id, author: contentVersion.author, reason: contentVersion.reason, createdAt: contentVersion.createdAt })
    .from(contentVersion)
    .where(and(eq(contentVersion.workspaceId, workspaceId), eq(contentVersion.contentItemId, itemId)))
    .orderBy(desc(contentVersion.createdAt), desc(contentVersion.id))
    .limit(50)
    .all()
    .map((v) => ({ ...v, createdAt: v.createdAt.toISOString() }));
  const rewriting = db
    .select({ id: job.id })
    .from(job)
    .where(and(eq(job.workspaceId, workspaceId), eq(job.type, SEO_REWRITE_JOB), inArray(job.status, ["queued", "running"]), sql`json_extract(${job.payload}, '$.itemId') = ${itemId}`))
    .get();
  const settings = getWorkspaceSettings(db, workspaceId);
  const pub = planPublish(db, workspaceId, itemId);
  const slots = articleSlots(db, workspaceId, itemId);
  const missing = sanityMissing(db, workspaceId, itemId);
  return {
    publish: { ...pub, missing, kind: getWebsiteKind(db, workspaceId) },
    item: {
      id: item.id,
      topic: item.topic,
      mainKeyword: item.mainKeyword ?? "",
      status: item.status,
      publishDate: item.publishDate,
      externalUrl: item.externalUrl,
      scheduledAt: item.scheduledAt?.toISOString() ?? null,
      scheduledLabel: item.scheduledAt ? formatVnDateTime(item.scheduledAt) : null,
      missed: item.status === "scheduled" && Boolean(item.scheduledAt) && item.scheduledAt!.getTime() < Date.now() - MISSED_GRACE_MS,
    },
    publishBlockers: item.status === "approved" || item.status === "scheduled" ? publishBlockers(db, workspaceId, itemId) : [],
    weekStart: plan?.weekStart ?? null,
    snapshot: snapshotOf(item),
    brief: parseBrief(item.seoBrief),
    check: parseCheck(item.seoCheck),
    facts,
    versions,
    writing: writingSteps(workspaceId)[item.id] ?? null,
    rewritingJobId: rewriting?.id ?? null,
    slots,
    imageBlockers: imageBlockers(db, workspaceId, itemId),
    internalLinks: settings.internalLinks,
    siteBaseUrl: settings.siteBaseUrl,
  };
}

export type EditorData = NonNullable<ReturnType<typeof getEditorData>>;
