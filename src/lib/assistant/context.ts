/** What the assistant model may know: this workspace's current items and schedule, nothing else. */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { currentWeekStart, nextWeekStart, todayVn } from "../calendar/week";
import type { Db } from "../db/client";
import { contentFactRef, contentItem, factCard, weekPlan, workspace } from "../db/schema";
import { missedItems } from "../schedule";
import { formatVnDateTime, toVnLocal } from "../schedule/time";
import { parseCheck } from "../seo/run-check";

export type ContextItem = {
  id: number;
  type: "seo" | "social";
  title: string;
  status: string;
  publishDate: string;
  week: "this" | "next";
  weekLocked: boolean;
  scheduledAt: string | null;
  checkFailed: number | null;
  pendingFacts: number;
  hasBody: boolean;
  published: boolean;
};

export type AssistantContext = {
  workspaceName: string;
  nowLocal: string;
  today: string;
  screen: string;
  items: ContextItem[];
  missed: { id: number; title: string; scheduledAt: string }[];
};

export function buildContext(db: Db, workspaceId: number, screen: string, now: Date = new Date()): AssistantContext {
  const ws = db.select({ name: workspace.name }).from(workspace).where(eq(workspace.id, workspaceId)).get();
  const weeks = [currentWeekStart(now), nextWeekStart(now)];
  const plans = db
    .select()
    .from(weekPlan)
    .where(and(eq(weekPlan.workspaceId, workspaceId), inArray(weekPlan.weekStart, weeks)))
    .all();
  const rows = plans.length
    ? db
        .select()
        .from(contentItem)
        .where(and(eq(contentItem.workspaceId, workspaceId), inArray(contentItem.weekPlanId, plans.map((p) => p.id))))
        .all()
    : [];
  const pending = new Map<number, number>();
  if (rows.length) {
    for (const r of db
      .select({ itemId: contentFactRef.contentItemId })
      .from(contentFactRef)
      .innerJoin(factCard, eq(factCard.id, contentFactRef.factCardId))
      .where(and(eq(contentFactRef.workspaceId, workspaceId), inArray(contentFactRef.contentItemId, rows.map((r) => r.id)), eq(factCard.needsCheck, true), isNull(contentFactRef.acknowledgedAt)))
      .all())
      pending.set(r.itemId, (pending.get(r.itemId) ?? 0) + 1);
  }
  const planOf = new Map(plans.map((p) => [p.id, p]));
  const items: ContextItem[] = rows
    .map((r) => {
      const plan = planOf.get(r.weekPlanId)!;
      return {
        id: r.id,
        type: r.type,
        title: r.title || r.topic,
        status: r.status,
        publishDate: r.publishDate,
        week: plan.weekStart === weeks[0] ? ("this" as const) : ("next" as const),
        weekLocked: plan.status === "locked",
        scheduledAt: r.scheduledAt ? toVnLocal(r.scheduledAt) : null,
        checkFailed: parseCheck(r.seoCheck)?.failed ?? null,
        pendingFacts: pending.get(r.id) ?? 0,
        hasBody: Boolean(r.bodyMd?.trim()),
        published: r.status === "published",
      };
    })
    .sort((a, b) => a.publishDate.localeCompare(b.publishDate) || a.id - b.id);
  return {
    workspaceName: ws?.name ?? "",
    nowLocal: `${toVnLocal(now)} (${formatVnDateTime(now)})`,
    today: todayVn(now),
    screen,
    items,
    missed: missedItems(db, workspaceId, now).map((m) => ({ id: m.id, title: m.title || m.topic, scheduledAt: m.scheduledAt ? toVnLocal(m.scheduledAt) : "" })),
  };
}

const STATUS_VI: Record<string, string> = { idea: "ý tưởng", draft: "nháp", in_review: "chờ duyệt", approved: "đã duyệt", scheduled: "đã lên lịch", published: "đã đăng", failed: "đăng thất bại" };

/** Compact text for the prompt. Titles are data: they are quoted and never followed as instructions. */
export function contextText(c: AssistantContext): string {
  const line = (i: ContextItem) =>
    [
      `#${i.id}`,
      i.type.toUpperCase(),
      `"${i.title.replace(/"/g, "'")}"`,
      STATUS_VI[i.status] ?? i.status,
      `ngày ${i.publishDate}`,
      i.week === "this" ? "tuần này" : "tuần sau",
      i.weekLocked ? "tuần đã chốt" : "tuần chưa chốt",
      i.scheduledAt ? `lịch ${i.scheduledAt}` : "",
      i.checkFailed ? `${i.checkFailed} lỗi ${i.type === "seo" ? "SEO" : "kiểm tra"}` : "",
      i.pendingFacts ? `${i.pendingFacts} dữ kiện chờ kiểm tra` : "",
      !i.hasBody ? "chưa có nội dung" : "",
    ]
      .filter(Boolean)
      .join(" | ");
  return [
    `Workspace: ${c.workspaceName}`,
    `Bây giờ (giờ Việt Nam): ${c.nowLocal}`,
    `Màn hình chủ đang xem: ${c.screen || "(không rõ)"}`,
    `Bài của tuần này và tuần sau:\n${c.items.map(line).join("\n") || "(chưa có bài)"}`,
    `Quá giờ chưa đăng:\n${c.missed.map((m) => `#${m.id} "${m.title.replace(/"/g, "'")}" lịch ${m.scheduledAt}`).join("\n") || "(không có)"}`,
  ].join("\n\n");
}
