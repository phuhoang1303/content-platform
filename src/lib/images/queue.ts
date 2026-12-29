/** Image positions across articles (tab "Ảnh") and the per-article view used by the editor. */
import { and, asc, eq, inArray, like, ne, or } from "drizzle-orm";
import type { Db } from "../db/client";
import { contentImageSlot, contentItem, image, type ContentImageSlot, type ContentStatus, type ImageSlotStatus, type ImageSource } from "../db/schema";
import { allowedSources, imageMarkerKeys, isEligible, orderedSlots, parseCandidates } from "./slots";

export type SlotImage = { id: number; source: ImageSource; groupName: string; relPath: string; altSuggested: string; hasThumb: boolean; creditAuthor: string | null; creditSource: string | null; usable: boolean };
export type SlotView = {
  id: number;
  slotKey: string;
  role: "cover" | "body";
  label: string;
  purpose: string;
  subject: string;
  sourcePref: "room" | "area";
  roomOk: boolean;
  status: ImageSlotStatus;
  suggested: boolean;
  alt: string;
  selected: SlotImage | null;
  candidates: SlotImage[];
};
export type ArticleSlots = { item: { id: number; title: string; status: ContentStatus; publishDate: string; type: "seo" | "social" }; slots: SlotView[] };

const toSlotImage = (i: typeof image.$inferSelect): SlotImage => ({
  id: i.id,
  source: i.source,
  groupName: i.groupName,
  relPath: i.relPath,
  altSuggested: i.altSuggested,
  hasThumb: i.hasThumb,
  creditAuthor: i.creditAuthor,
  creditSource: i.creditSource,
  usable: isEligible(i),
});

function views(db: Db, workspaceId: number, slots: ContentImageSlot[], bodyMd: string, includeOrphans = false): SlotView[] {
  const keys = new Set(imageMarkerKeys(bodyMd));
  // a body slot whose marker is not in the saved text yet (just inserted, unsaved) only shows in the editor
  const ordered = orderedSlots(slots, bodyMd).filter((s) => includeOrphans || s.role === "cover" || keys.has(s.slotKey));
  const ids = new Set<number>();
  for (const s of ordered) {
    if (s.selectedImageId) ids.add(s.selectedImageId);
    for (const c of parseCandidates(s)) ids.add(c);
  }
  const imgs = new Map(
    db
      .select()
      .from(image)
      .where(and(eq(image.workspaceId, workspaceId), inArray(image.id, [...ids, -1])))
      .all()
      .map((i) => [i.id, toSlotImage(i)]),
  );
  let n = 0;
  return ordered.map((s) => ({
    id: s.id,
    slotKey: s.slotKey,
    role: s.role,
    label: s.role === "cover" ? "Ảnh bìa" : `Ảnh ${++n}`,
    purpose: s.purpose,
    subject: s.subject,
    sourcePref: s.sourcePref,
    roomOk: s.roomOk,
    status: s.status,
    suggested: s.suggested,
    alt: s.alt,
    selected: s.selectedImageId ? (imgs.get(s.selectedImageId) ?? null) : null,
    candidates: parseCandidates(s)
      .map((id) => imgs.get(id))
      .filter((x): x is SlotImage => Boolean(x)),
  }));
}

export function articleSlots(db: Db, workspaceId: number, itemId: number): SlotView[] {
  const item = db.select().from(contentItem).where(and(eq(contentItem.id, itemId), eq(contentItem.workspaceId, workspaceId))).get();
  if (!item) return [];
  const slots = db.select().from(contentImageSlot).where(and(eq(contentImageSlot.workspaceId, workspaceId), eq(contentImageSlot.contentItemId, itemId))).all();
  return views(db, workspaceId, slots, item.bodyMd ?? "", true);
}

/** Every article with image positions still to handle: unpublished articles, or published ones with unapproved positions. */
export function imageQueue(db: Db, workspaceId: number, status?: ImageSlotStatus): ArticleSlots[] {
  const slots = db
    .select({ slot: contentImageSlot, item: contentItem })
    .from(contentImageSlot)
    .innerJoin(contentItem, eq(contentItem.id, contentImageSlot.contentItemId))
    .where(and(eq(contentImageSlot.workspaceId, workspaceId), or(ne(contentItem.status, "published"), ne(contentImageSlot.status, "approved"))))
    .orderBy(asc(contentItem.publishDate), asc(contentItem.id))
    .all();
  const byItem = new Map<number, { item: (typeof slots)[number]["item"]; slots: ContentImageSlot[] }>();
  for (const r of slots) {
    const e = byItem.get(r.item.id) ?? { item: r.item, slots: [] };
    e.slots.push(r.slot);
    byItem.set(r.item.id, e);
  }
  return [...byItem.values()]
    .map(({ item, slots: s }) => ({
      item: { id: item.id, title: item.title || item.topic, status: item.status, publishDate: item.publishDate, type: item.type },
      // a social post has no body markers: all its positions count
      slots: views(db, workspaceId, s, item.bodyMd ?? "", item.type === "social").filter((v) => !status || v.status === status),
    }))
    .filter((a) => a.slots.length > 0);
}

/** Library search for the picker: images allowed for the slot, not used elsewhere in the article. */
export function searchForSlot(db: Db, workspaceId: number, slotId: number, q: string, limit = 24): SlotImage[] {
  const s = db.select().from(contentImageSlot).where(and(eq(contentImageSlot.id, slotId), eq(contentImageSlot.workspaceId, workspaceId))).get();
  if (!s) return [];
  const used = db
    .select({ id: contentImageSlot.selectedImageId })
    .from(contentImageSlot)
    .where(and(eq(contentImageSlot.contentItemId, s.contentItemId), ne(contentImageSlot.id, s.id)))
    .all()
    .map((r) => r.id)
    .filter((x): x is number => x !== null);
  const term = q.trim().slice(0, 80);
  return db
    .select()
    .from(image)
    .where(
      and(
        eq(image.workspaceId, workspaceId),
        inArray(image.source, allowedSources(s)),
        inArray(image.status, ["labeled", "new"]),
        term ? or(like(image.groupName, `%${term}%`), like(image.description, `%${term}%`), like(image.altSuggested, `%${term}%`), like(image.relPath, `%${term}%`)) : undefined,
      ),
    )
    .orderBy(image.source, image.groupName, image.relPath)
    .limit(limit * 2)
    .all()
    .filter((i) => isEligible(i) && !used.includes(i.id))
    .slice(0, limit)
    .map(toSlotImage);
}
