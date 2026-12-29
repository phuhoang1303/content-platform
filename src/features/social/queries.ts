import "server-only";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { brandProfile, contentFactRef, contentItem, contentVersion, factCard, job, source, weekPlan, type SocialFormat } from "@/lib/db/schema";
import { SOCIAL_DRAFT_JOB, SOCIAL_REWRITE_JOB } from "@/lib/jobs/handlers/social";
import { articleSlots } from "@/lib/images/queue";
import { MISSED_GRACE_MS, publishBlockers } from "@/lib/schedule";
import { formatVnDateTime } from "@/lib/schedule/time";
import { parseCheck } from "@/lib/seo/run-check";
import type { SocialCheck } from "@/lib/social/check";
import { candidateArticles, isLive, socialLink } from "@/lib/social/link";
import { postMessage } from "@/lib/social/publish";
import { lastTokenInfo, tokenWarning } from "@/lib/publish/facebook";
import { getFacebookSettings, getSocialPublishMode } from "@/lib/workspace-settings";
import { socialFormatLabels } from "@/features/week-plan/config";

export type SocialListItem = {
  id: number;
  topic: string;
  format: SocialFormat | null;
  formatLabel: string;
  postKind: string | null;
  status: string;
  publishDate: string;
  preview: string;
  check: { passed: number; total: number; failed: number } | null;
  writing: boolean;
  scheduledLabel: string | null;
  externalUrl: string | null;
  lastError: string | null;
};

function brandName(workspaceId: number): string {
  return getDb().select({ name: brandProfile.name }).from(brandProfile).where(eq(brandProfile.workspaceId, workspaceId)).get()?.name || "thương hiệu";
}

function writingIds(workspaceId: number): Set<number> {
  return new Set(
    getDb()
      .select({ itemId: sql<number>`json_extract(${job.payload}, '$.itemId')` })
      .from(job)
      .where(and(eq(job.workspaceId, workspaceId), eq(job.type, SOCIAL_DRAFT_JOB), inArray(job.status, ["queued", "running"])))
      .all()
      .map((r) => Number(r.itemId)),
  );
}

/** Social posts of one week (scoped to the workspace). */
export function getSocialList(workspaceId: number, weekStart: string) {
  const db = getDb();
  const plan = db.select().from(weekPlan).where(and(eq(weekPlan.workspaceId, workspaceId), eq(weekPlan.weekStart, weekStart))).get();
  if (!plan) return { plan: null, items: [] as SocialListItem[] };
  const labels = socialFormatLabels(brandName(workspaceId));
  const writing = writingIds(workspaceId);
  const items = db
    .select()
    .from(contentItem)
    .where(and(eq(contentItem.workspaceId, workspaceId), eq(contentItem.weekPlanId, plan.id), eq(contentItem.type, "social")))
    .orderBy(asc(contentItem.publishDate), asc(contentItem.sortOrder), asc(contentItem.id))
    .all()
    .map((i): SocialListItem => {
      const c = parseCheck(i.seoCheck);
      const text = postMessage(i);
      return {
        id: i.id,
        topic: i.topic,
        format: i.socialFormat,
        formatLabel: i.socialFormat ? labels[i.socialFormat] : "",
        postKind: i.postKind,
        status: i.status,
        publishDate: i.publishDate,
        preview: text.length > 140 ? `${text.slice(0, 139)}…` : text,
        check: c ? { passed: c.passed, total: c.total, failed: c.failed } : null,
        writing: writing.has(i.id),
        scheduledLabel: i.status === "scheduled" && i.scheduledAt ? formatVnDateTime(i.scheduledAt) : null,
        externalUrl: i.externalUrl,
        lastError: i.lastError,
      };
    });
  return { plan: { id: plan.id, status: plan.status, weekStart: plan.weekStart }, items };
}

/** Everything the social editor needs, or null when the item is not a social post of this workspace. */
export function getSocialEditorData(workspaceId: number, itemId: number) {
  const db = getDb();
  const item = db.select().from(contentItem).where(and(eq(contentItem.id, itemId), eq(contentItem.workspaceId, workspaceId))).get();
  if (!item || item.type !== "social") return null;
  const plan = db.select({ weekStart: weekPlan.weekStart, status: weekPlan.status }).from(weekPlan).where(eq(weekPlan.id, item.weekPlanId)).get();
  const brand = brandName(workspaceId);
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
    .where(and(eq(job.workspaceId, workspaceId), eq(job.type, SOCIAL_REWRITE_JOB), inArray(job.status, ["queued", "running"]), sql`json_extract(${job.payload}, '$.itemId') = ${itemId}`))
    .get();
  const link = socialLink(db, item);
  const fb = getFacebookSettings(db, workspaceId);
  const info = lastTokenInfo(db, workspaceId);
  const articles = candidateArticles(db, item).map((a) => ({ id: a.id, title: a.title || a.topic, live: isLive(a) }));
  return {
    item: {
      id: item.id,
      topic: item.topic,
      angle: item.angle,
      format: item.socialFormat,
      formatLabel: item.socialFormat ? socialFormatLabels(brand)[item.socialFormat] : "",
      postKind: item.postKind ?? (item.socialFormat === "tu_bai_seo" ? "link" : "photo"),
      status: item.status,
      publishDate: item.publishDate,
      body: item.bodyMd ?? "",
      externalId: item.externalId,
      externalUrl: item.externalUrl,
      lastError: item.lastError,
      unknownOutcome: Boolean(item.publishAttemptAt) && !item.externalId,
      scheduledAt: item.scheduledAt?.toISOString() ?? null,
      scheduledLabel: item.scheduledAt ? formatVnDateTime(item.scheduledAt) : null,
      missed: item.status === "scheduled" && Boolean(item.scheduledAt) && item.scheduledAt!.getTime() < Date.now() - MISSED_GRACE_MS,
      linkedItemId: item.linkedItemId,
      postedBefore: Boolean(item.publishedAt),
    },
    publishMode: getSocialPublishMode(db, workspaceId),
    brand,
    weekStart: plan?.weekStart ?? null,
    check: parseCheck(item.seoCheck) as SocialCheck | null,
    facts,
    versions,
    writing: writingIds(workspaceId).has(item.id),
    rewritingJobId: rewriting?.id ?? null,
    slots: articleSlots(db, workspaceId, itemId),
    link: { url: link.url, published: link.published, articleTitle: link.article ? link.article.title || link.article.topic : null },
    articles,
    facebook: { pageId: fb.pageId, pageName: info?.ok && info.pageId === fb.pageId ? info.pageName : null, mainPageName: fb.pageName, warning: tokenWarning(info, fb.pageId) },
    publishBlockers: item.status === "approved" || item.status === "scheduled" ? publishBlockers(db, workspaceId, itemId) : [],
  };
}

export type SocialEditorData = NonNullable<ReturnType<typeof getSocialEditorData>>;
