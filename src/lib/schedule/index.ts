/**
 * Scheduled publishing (Phase 2b). The owner gives an approved article a date and time; the worker
 * publishes it then (rule 1's only exception). A schedule that passed while the app was off is never
 * published late: it stays `scheduled` and shows as "Quá giờ chưa đăng" for the owner to decide.
 */
import { and, eq, gte, inArray, isNotNull, lt, lte, or, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { contentItem, job, type ContentItem } from "../db/schema";
import { imageBlockers } from "../images/slots";
import { enqueue } from "../jobs/queue";
import { planPublish } from "../publish/sanity";
import { secretStatus } from "../secrets";
import { parseCheck } from "../seo/run-check";
import { getSanitySettings, getSocialPublishMode, getWebsiteKind } from "../workspace-settings";
import { socialPublishBlockers, SocialPublishError } from "../social/publish";
import { manualWorkspaceIds } from "../social/manual";
import { archivedIds } from "../workspace/lifecycle";
import { formatVnDateTime } from "./time";

/** A schedule more than this late is "missed" and waits for the owner (owner decision 2026-11-17). */
export const MISSED_GRACE_MS = 2 * 60_000;
/** How often the worker looks for due schedules. */
export const TICK_MS = 30_000;
/** A schedule must be at least this far ahead, and at most this far. */
export const MIN_LEAD_MS = 60_000;
export const MAX_AHEAD_MS = 90 * 24 * 60 * 60_000;

export const PUBLISH_SCHEDULED_JOB = "publish.scheduled";

/** Vietnamese, user-facing. */
export class ScheduleError extends Error {}

/** SEO articles go to the website; social posts (Phase 3) go to the Facebook Page. Same scheduler. */
function load(db: Db, workspaceId: number, itemId: number): ContentItem {
  const item = db.select().from(contentItem).where(and(eq(contentItem.id, itemId), eq(contentItem.workspaceId, workspaceId))).get();
  if (!item) throw new ScheduleError("Không tìm thấy bài này.");
  return item;
}

/** Website settings still missing before anything can be published (same list as the "Xuất bản" button). */
export function sanityMissing(db: Db, workspaceId: number, itemId: number): string[] {
  if (getWebsiteKind(db, workspaceId) === "export") return ["Kết nối website (đang là \"Chỉ xuất file\": dùng Xuất file rồi Đánh dấu đã đăng)"];
  const s = getSanitySettings(db, workspaceId);
  const pub = planPublish(db, workspaceId, itemId);
  return [
    !s.projectId && "Project ID",
    !s.dataset && "Dataset",
    !s.apiVersion && "API version",
    !secretStatus(db, workspaceId).find((x) => x.key === "sanity.token")?.present && "Sanity write token",
    !pub.url && "Website / đường dẫn bài",
  ].filter((x): x is string => Boolean(x));
}

/**
 * Why an article cannot be published (now or at its scheduled time): it must be approved (or already
 * scheduled), pass the SEO check, have its images approved and the website connection set up.
 */
export function publishBlockers(db: Db, workspaceId: number, itemId: number): string[] {
  const item = load(db, workspaceId, itemId);
  if (item.type === "social") {
    try {
      return socialPublishBlockers(db, workspaceId, itemId);
    } catch (err) {
      return [err instanceof SocialPublishError ? err.message : "Không kiểm tra được bài social."];
    }
  }
  const out: string[] = [];
  if (item.status !== "approved" && item.status !== "scheduled") out.push("Bài chưa được duyệt.");
  const check = parseCheck(item.seoCheck);
  if (check?.failed) out.push(`Còn ${check.failed} lỗi kiểm tra SEO.`);
  out.push(...imageBlockers(db, workspaceId, itemId));
  const missing = sanityMissing(db, workspaceId, itemId);
  if (missing.length) out.push(`Chưa cài đặt: ${missing.join(", ")}.`);
  return out;
}

/** "Lên lịch" / "Dời lịch": an approved (or already scheduled, or missed) article gets a new time. */
export function scheduleItem(db: Db, workspaceId: number, itemId: number, at: Date, now: Date = new Date()): ContentItem {
  const item = load(db, workspaceId, itemId);
  if (item.status !== "approved" && item.status !== "scheduled") throw new ScheduleError("Chỉ lên lịch được bài Đã duyệt.");
  if (Number.isNaN(at.getTime())) throw new ScheduleError("Thời điểm không hợp lệ.");
  if (at.getTime() < now.getTime() + MIN_LEAD_MS) throw new ScheduleError("Giờ đăng phải sau bây giờ ít nhất 1 phút.");
  if (at.getTime() > now.getTime() + MAX_AHEAD_MS) throw new ScheduleError("Chỉ lên lịch trong vòng 90 ngày.");
  const blockers = publishBlockers(db, workspaceId, itemId);
  if (blockers.length) throw new ScheduleError(`Chưa lên lịch được: ${blockers.join(" ")}`);
  db.update(contentItem).set({ status: "scheduled", scheduledAt: at, updatedAt: now }).where(eq(contentItem.id, itemId)).run();
  return load(db, workspaceId, itemId);
}

/** "Hủy lịch": back to approved. */
export function cancelSchedule(db: Db, workspaceId: number, itemId: number, now: Date = new Date()): ContentItem {
  const item = load(db, workspaceId, itemId);
  if (item.status !== "scheduled") throw new ScheduleError("Bài này không có lịch đăng.");
  db.update(contentItem).set({ status: "approved", scheduledAt: null, updatedAt: now }).where(eq(contentItem.id, itemId)).run();
  return load(db, workspaceId, itemId);
}

/**
 * Scheduled items whose time has come, at most MISSED_GRACE_MS late (all workspaces; the worker's view).
 * Social posts of a workspace in manual mode are never posted by the worker: they go to "Đến giờ đăng
 * thủ công" instead.
 */
export function dueItems(db: Db, now: Date = new Date()): ContentItem[] {
  const manual = manualWorkspaceIds(db);
  // an archived workspace publishes nothing (its passed schedules show as missed once unarchived)
  const archived = archivedIds(db);
  return db
    .select()
    .from(contentItem)
    .where(
      and(
        eq(contentItem.status, "scheduled"),
        isNotNull(contentItem.scheduledAt),
        lte(contentItem.scheduledAt, now),
        gte(contentItem.scheduledAt, new Date(now.getTime() - MISSED_GRACE_MS)),
      ),
    )
    .all()
    .filter((i) => !archived.has(i.workspaceId) && (i.type !== "social" || !manual.has(i.workspaceId)));
}

/**
 * "Quá giờ chưa đăng": scheduled items more than MISSED_GRACE_MS late with no publish in progress. Social
 * posts in manual mode are listed under "Đến giờ đăng thủ công" (manualDueItems) instead.
 */
export function missedItems(db: Db, workspaceId: number, now: Date = new Date()): ContentItem[] {
  const manual = getSocialPublishMode(db, workspaceId) === "manual";
  return db
    .select()
    .from(contentItem)
    .where(and(eq(contentItem.workspaceId, workspaceId), eq(contentItem.status, "scheduled"), lt(contentItem.scheduledAt, new Date(now.getTime() - MISSED_GRACE_MS))))
    .all()
    .filter((i) => !(manual && i.type === "social") && !publishInProgress(db, i.id));
}

/** Items scheduled for, or published on, the Vietnam day of `now` (Tổng quan "Lịch đăng hôm nay"). */
export function todaySchedule(db: Db, workspaceId: number, now: Date = new Date()): ContentItem[] {
  const vn = new Date(now.getTime() + 7 * 3600_000);
  const start = new Date(Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate()) - 7 * 3600_000);
  const end = new Date(start.getTime() + 24 * 3600_000);
  return db
    .select()
    .from(contentItem)
    .where(
      and(
        eq(contentItem.workspaceId, workspaceId),
        or(
          and(eq(contentItem.status, "scheduled"), gte(contentItem.scheduledAt, start), lt(contentItem.scheduledAt, end)),
          and(eq(contentItem.status, "published"), gte(contentItem.publishedAt, start), lt(contentItem.publishedAt, end)),
        ),
      ),
    )
    .all()
    .sort((a, b) => ((a.scheduledAt ?? a.publishedAt)?.getTime() ?? 0) - ((b.scheduledAt ?? b.publishedAt)?.getTime() ?? 0));
}

export function publishInProgress(db: Db, itemId: number): boolean {
  return Boolean(
    db
      .select({ id: job.id })
      .from(job)
      .where(and(eq(job.type, PUBLISH_SCHEDULED_JOB), inArray(job.status, ["queued", "running"]), sql`json_extract(${job.payload}, '$.itemId') = ${itemId}`))
      .get(),
  );
}

/** Already queued (or done) for this exact schedule time: never publish the same schedule twice. */
function alreadyQueued(db: Db, itemId: number, at: Date): boolean {
  return Boolean(
    db
      .select({ id: job.id })
      .from(job)
      .where(
        and(
          eq(job.type, PUBLISH_SCHEDULED_JOB),
          sql`json_extract(${job.payload}, '$.itemId') = ${itemId}`,
          sql`json_extract(${job.payload}, '$.at') = ${at.getTime()}`,
        ),
      )
      .get(),
  );
}

/** Worker tick: queues one publish job per due schedule. Missed schedules are left alone. */
export function queueDueSchedules(db: Db, now: Date = new Date()): number[] {
  const ids: number[] = [];
  for (const item of dueItems(db, now)) {
    const at = item.scheduledAt as Date;
    if (alreadyQueued(db, item.id, at)) continue;
    ids.push(enqueue(db, { workspaceId: item.workspaceId, type: PUBLISH_SCHEDULED_JOB, payload: { itemId: item.id, at: at.getTime() }, maxAttempts: 3, now }).id);
  }
  return ids;
}

/** Label for cards: "Lịch 20:00 Thứ Ba 17/11". */
export function scheduleLabel(item: Pick<ContentItem, "scheduledAt">): string | null {
  return item.scheduledAt ? `Lịch ${formatVnDateTime(item.scheduledAt)}` : null;
}
