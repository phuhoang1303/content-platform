/** Image library reads and owner edits (Thư viện ảnh). Every query is scoped to one workspace. */
import { and, desc, eq, inArray, like, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client";
import { contentImageSlot, contentItem, image, IMAGE_SOURCES, IMAGE_STATUSES, job, type Image, type ImageSource, type ImageStatus } from "../db/schema";
import { IMAGE_KIND_KEYS } from "./folders";
import { ALT_MAX, DESCRIPTION_MAX } from "./label";
import { IMAGES_LABEL_JOB, IMAGES_SCAN_JOB, type ScanResult } from "./scan";

export type LibraryFilter = { source?: ImageSource; status?: ImageStatus; group?: string; q?: string };
export type LibraryImage = Image & { useCount: number };

/** Selected or approved slots per image (an image counts once per article). */
export function imageUseCounts(db: Db, workspaceId: number, imageIds?: number[]): Map<number, number> {
  const rows = db
    .select({ imageId: contentImageSlot.selectedImageId, n: sql<number>`count(distinct ${contentImageSlot.contentItemId})` })
    .from(contentImageSlot)
    .where(
      and(
        eq(contentImageSlot.workspaceId, workspaceId),
        inArray(contentImageSlot.status, ["selected", "approved"]),
        imageIds ? inArray(contentImageSlot.selectedImageId, imageIds.length ? imageIds : [-1]) : undefined,
      ),
    )
    .groupBy(contentImageSlot.selectedImageId)
    .all();
  return new Map(rows.filter((r) => r.imageId !== null).map((r) => [r.imageId as number, Number(r.n)]));
}

export function listLibrary(db: Db, workspaceId: number, f: LibraryFilter = {}, limit = 300): LibraryImage[] {
  const q = f.q?.trim();
  const rows = db
    .select()
    .from(image)
    .where(
      and(
        eq(image.workspaceId, workspaceId),
        f.status ? eq(image.status, f.status) : ne(image.status, "missing"),
        f.source ? eq(image.source, f.source) : undefined,
        f.group !== undefined ? eq(image.groupName, f.group) : undefined,
        q ? or(like(image.relPath, `%${q}%`), like(image.description, `%${q}%`), like(image.altSuggested, `%${q}%`)) : undefined,
      ),
    )
    .orderBy(image.source, image.groupName, image.relPath)
    .limit(limit)
    .all();
  const uses = imageUseCounts(db, workspaceId, rows.map((r) => r.id));
  return rows.map((r) => ({ ...r, useCount: uses.get(r.id) ?? 0 }));
}

export type LibraryStats = {
  total: number;
  bySource: Record<ImageSource, number>;
  byStatus: Record<ImageStatus, number>;
  groups: { source: ImageSource; groupName: string; count: number }[];
};

export function libraryStats(db: Db, workspaceId: number): LibraryStats {
  const rows = db
    .select({ source: image.source, status: image.status, groupName: image.groupName, n: sql<number>`count(*)` })
    .from(image)
    .where(eq(image.workspaceId, workspaceId))
    .groupBy(image.source, image.status, image.groupName)
    .all();
  const bySource = Object.fromEntries(IMAGE_SOURCES.map((s) => [s, 0])) as Record<ImageSource, number>;
  const byStatus = Object.fromEntries(IMAGE_STATUSES.map((s) => [s, 0])) as Record<ImageStatus, number>;
  const groups = new Map<string, { source: ImageSource; groupName: string; count: number }>();
  let total = 0;
  for (const r of rows) {
    const n = Number(r.n);
    byStatus[r.status] += n;
    if (r.status === "missing") continue;
    total += n;
    bySource[r.source] += n;
    if (r.groupName) {
      const k = `${r.source}/${r.groupName}`;
      const g = groups.get(k) ?? { source: r.source, groupName: r.groupName, count: 0 };
      g.count += n;
      groups.set(k, g);
    }
  }
  return { total, bySource, byStatus, groups: [...groups.values()].sort((a, b) => a.source.localeCompare(b.source) || a.groupName.localeCompare(b.groupName, "vi")) };
}

export type ScanState = { running: boolean; queuedLabels: number; last: { at: Date; ok: boolean; result: ScanResult | null; error: string | null } | null };

export function scanState(db: Db, workspaceId: number): ScanState {
  const scans = db.select().from(job).where(and(eq(job.workspaceId, workspaceId), eq(job.type, IMAGES_SCAN_JOB))).orderBy(desc(job.id)).limit(5).all();
  const running = scans.some((j) => j.status === "queued" || j.status === "running");
  const finished = scans.find((j) => j.status === "done" || j.status === "failed");
  const queuedLabels = Number(
    db
      .select({ n: sql<number>`count(*)` })
      .from(job)
      .where(and(eq(job.workspaceId, workspaceId), eq(job.type, IMAGES_LABEL_JOB), inArray(job.status, ["queued", "running"])))
      .get()?.n ?? 0,
  );
  let result: ScanResult | null = null;
  try {
    result = finished?.result ? (JSON.parse(finished.result) as ScanResult) : null;
  } catch {
    result = null;
  }
  return {
    running,
    queuedLabels,
    last: finished ? { at: finished.finishedAt ?? finished.updatedAt, ok: finished.status === "done", result, error: finished.error } : null,
  };
}

export const imageLabelsSchema = z.object({
  kind: z.enum(IMAGE_KIND_KEYS as [string, ...string[]]),
  description: z.string().trim().max(DESCRIPTION_MAX, `Mô tả tối đa ${DESCRIPTION_MAX} ký tự`),
  alt: z.string().trim().min(1, "Alt không được để trống").max(ALT_MAX, `Alt tối đa ${ALT_MAX} ký tự`),
});

/** Owner edits labels; they are never overwritten by AI afterwards. */
export function updateImageLabels(db: Db, workspaceId: number, imageId: number, input: unknown): { ok: true } | { ok: false; message: string } {
  const parsed = imageLabelsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ." };
  const row = db.select().from(image).where(and(eq(image.id, imageId), eq(image.workspaceId, workspaceId))).get();
  if (!row) return { ok: false, message: "Không tìm thấy ảnh." };
  db.update(image)
    .set({
      kind: parsed.data.kind,
      description: parsed.data.description,
      altSuggested: parsed.data.alt,
      labelOrigin: "owner",
      status: row.status === "new" ? "labeled" : row.status,
      updatedAt: new Date(),
    })
    .where(eq(image.id, imageId))
    .run();
  return { ok: true };
}

export type MissingImageSlot = { slotId: number; itemId: number; type: string; title: string; publishDate: string; purpose: string; subject: string; sourcePref: string };

/** Image positions of unpublished articles with no candidate: topics the library lacks photos for. */
export function slotsWithoutCandidates(db: Db, workspaceId: number): MissingImageSlot[] {
  return db
    .select({
      slotId: contentImageSlot.id,
      itemId: contentItem.id,
      type: contentItem.type,
      title: sql<string>`coalesce(nullif(${contentItem.title}, ''), ${contentItem.topic})`,
      publishDate: contentItem.publishDate,
      purpose: contentImageSlot.purpose,
      subject: contentImageSlot.subject,
      sourcePref: contentImageSlot.sourcePref,
    })
    .from(contentImageSlot)
    .innerJoin(contentItem, eq(contentItem.id, contentImageSlot.contentItemId))
    .where(and(eq(contentImageSlot.workspaceId, workspaceId), eq(contentImageSlot.status, "no_candidates"), ne(contentItem.status, "published")))
    .orderBy(contentItem.publishDate, contentImageSlot.id)
    .all();
}

export function getImage(db: Db, workspaceId: number, imageId: number): Image | undefined {
  return db.select().from(image).where(and(eq(image.id, imageId), eq(image.workspaceId, workspaceId))).get();
}
