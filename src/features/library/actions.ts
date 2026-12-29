"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { site, SITE_STATUSES } from "@/lib/db/schema";
import { isSiteQueued, LIBRARY_INDEX_SITE_JOB, queueStaleSites } from "@/lib/jobs/handlers/library";
import { enqueue } from "@/lib/jobs/queue";
import { ensureSite } from "@/lib/library/sites";
import { getCurrentWorkspace } from "@/features/workspace/server";

export type ActionResult = { ok: boolean; message?: string; jobId?: number };

function refresh() {
  revalidatePath("/research");
  revalidatePath("/");
}

async function loadSite(id: number) {
  const ws = await getCurrentWorkspace();
  return getDb().select().from(site).where(and(eq(site.id, id), eq(site.workspaceId, ws.id))).get();
}

export async function addSiteAction(domain: string): Promise<ActionResult> {
  const ws = await getCurrentWorkspace();
  const r = ensureSite(getDb(), ws.id, domain, { origin: "manual" });
  if (r.id === null) return { ok: false, message: r.reason };
  refresh();
  return { ok: true, message: r.created ? "Đã thêm site (đang chờ duyệt)." : "Site này đã có trong thư viện." };
}

export async function setSiteStatus(id: number, status: string): Promise<ActionResult> {
  const parsed = z.enum(SITE_STATUSES).safeParse(status);
  if (!parsed.success) return { ok: false, message: "Trạng thái không hợp lệ." };
  const s = await loadSite(id);
  if (!s) return { ok: false, message: "Không tìm thấy site." };
  getDb().update(site).set({ status: parsed.data, updatedAt: new Date() }).where(eq(site.id, id)).run();
  refresh();
  return { ok: true };
}

const patternsSchema = z.object({
  includePaths: z.string().max(4000),
  excludePaths: z.string().max(4000),
  sitemapUrl: z.union([z.literal(""), z.url("Sitemap URL không hợp lệ").max(1000)]),
  rssUrl: z.union([z.literal(""), z.url("RSS URL không hợp lệ").max(1000)]),
});

export async function saveSiteSettings(id: number, raw: unknown): Promise<ActionResult> {
  const s = await loadSite(id);
  if (!s) return { ok: false, message: "Không tìm thấy site." };
  const parsed = patternsSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ." };
  const v = parsed.data;
  getDb()
    .update(site)
    .set({
      includePaths: v.includePaths.trim(),
      excludePaths: v.excludePaths.trim(),
      sitemapUrl: v.sitemapUrl || null,
      rssUrl: v.rssUrl || null,
      updatedAt: new Date(),
    })
    .where(eq(site.id, id))
    .run();
  refresh();
  return { ok: true, message: "Đã lưu. Bấm \"Lập chỉ mục lại\" để áp dụng." };
}

export async function reindexSite(id: number): Promise<ActionResult> {
  const s = await loadSite(id);
  if (!s) return { ok: false, message: "Không tìm thấy site." };
  if (s.status === "blocked") return { ok: false, message: "Site đang bị chặn." };
  const db = getDb();
  if (isSiteQueued(db, id)) return { ok: false, message: "Site này đang được lập chỉ mục." };
  const j = enqueue(db, { workspaceId: s.workspaceId, type: LIBRARY_INDEX_SITE_JOB, payload: { siteId: id }, maxAttempts: 2 });
  refresh();
  return { ok: true, jobId: j.id };
}

export async function reindexStale(): Promise<ActionResult> {
  const ws = await getCurrentWorkspace();
  const ids = queueStaleSites(getDb(), new Date(), ws.id);
  refresh();
  return { ok: true, message: ids.length ? `Đã xếp ${ids.length} site vào hàng đợi lập chỉ mục.` : "Không có site nào cần lập chỉ mục lại." };
}
