/** Article fields, snapshots and restore (content_version). Every function is scoped to one workspace. */
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client";
import { contentItem, contentVersion, type ContentItem, type VersionAuthor, type VersionReason } from "../db/schema";
import { syncFactRefs } from "./fact-markers";

export const faqEntrySchema = z.object({ q: z.string().trim().min(1).max(300), a: z.string().trim().min(1).max(2000) });
export const faqSchema = z.array(faqEntrySchema).max(10);
export type FaqEntry = z.infer<typeof faqEntrySchema>;

export const articleSnapshotSchema = z.object({
  title: z.string().max(300),
  metaDescription: z.string().max(500),
  slug: z.string().max(200),
  bodyMd: z.string().max(200_000),
  faq: faqSchema,
});
export type ArticleSnapshot = z.infer<typeof articleSnapshotSchema>;

export function parseFaq(json: string | null): FaqEntry[] {
  if (!json) return [];
  try {
    const r = faqSchema.safeParse(JSON.parse(json));
    return r.success ? r.data : [];
  } catch {
    return [];
  }
}

/** All text that may carry fact markers: body + FAQ questions and answers. */
export function citedText(s: { bodyMd: string; faq: FaqEntry[] }): string {
  return [s.bodyMd, ...s.faq.flatMap((f) => [f.q, f.a])].join("\n\n");
}

/** Current article fields of an item as a snapshot. */
export function snapshotOf(item: ContentItem): ArticleSnapshot {
  return {
    title: item.title ?? "",
    metaDescription: item.metaDescription ?? "",
    slug: item.slug ?? "",
    bodyMd: item.bodyMd ?? "",
    faq: parseFaq(item.faq),
  };
}

function loadItem(db: Db, workspaceId: number, itemId: number): ContentItem {
  const item = db
    .select()
    .from(contentItem)
    .where(and(eq(contentItem.id, itemId), eq(contentItem.workspaceId, workspaceId)))
    .get();
  if (!item) throw new Error(`Không tìm thấy bài #${itemId}.`);
  return item;
}

/**
 * Writes article fields, syncs fact refs from the markers and records a version, in one transaction.
 * Returns the new version id and any marker ids that are not cards of the item's pack.
 */
export function saveArticle(
  db: Db,
  workspaceId: number,
  itemId: number,
  snap: ArticleSnapshot,
  meta: { author: VersionAuthor; reason: VersionReason; now?: Date },
): { versionId: number; invalidMarkers: number[] } {
  const s = articleSnapshotSchema.parse(snap);
  loadItem(db, workspaceId, itemId);
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    tx.update(contentItem)
      .set({
        title: s.title,
        metaDescription: s.metaDescription,
        slug: s.slug,
        bodyMd: s.bodyMd,
        faq: JSON.stringify(s.faq),
        updatedAt: meta.now ?? new Date(),
      })
      .where(eq(contentItem.id, itemId))
      .run();
    // FAQ answers cite cards too (the model puts markers there), so they count as used facts.
    const refs = syncFactRefs(t, workspaceId, itemId, citedText(s));
    const v = tx
      .insert(contentVersion)
      .values({ workspaceId, contentItemId: itemId, author: meta.author, reason: meta.reason, snapshot: JSON.stringify(s), createdAt: meta.now ?? new Date() })
      .returning({ id: contentVersion.id })
      .get();
    return { versionId: v.id, invalidMarkers: refs.invalid };
  });
}

export type VersionRow = { id: number; author: VersionAuthor; reason: VersionReason; createdAt: Date; snapshot: ArticleSnapshot };

export function listVersions(db: Db, workspaceId: number, itemId: number, limit = 50): VersionRow[] {
  return db
    .select()
    .from(contentVersion)
    .where(and(eq(contentVersion.workspaceId, workspaceId), eq(contentVersion.contentItemId, itemId)))
    .orderBy(desc(contentVersion.createdAt), desc(contentVersion.id))
    .limit(limit)
    .all()
    .map((v) => ({ id: v.id, author: v.author, reason: v.reason, createdAt: v.createdAt, snapshot: articleSnapshotSchema.parse(JSON.parse(v.snapshot)) }));
}

/** Restores any version as the current article; recorded as a new owner version (reason "restore"). */
export function restoreVersion(db: Db, workspaceId: number, itemId: number, versionId: number, now?: Date): { versionId: number } {
  const v = db
    .select()
    .from(contentVersion)
    .where(and(eq(contentVersion.id, versionId), eq(contentVersion.workspaceId, workspaceId), eq(contentVersion.contentItemId, itemId)))
    .get();
  if (!v) throw new Error("Không tìm thấy phiên bản này.");
  const snap = articleSnapshotSchema.parse(JSON.parse(v.snapshot));
  return { versionId: saveArticle(db, workspaceId, itemId, snap, { author: "owner", reason: "restore", now }).versionId };
}
