/**
 * Inline fact markers `[[fc:<id>]]` (rule 4): the draft puts one after every fact taken from a card.
 * They stay in body_md (canonical), are synced to content_fact_ref, and are stripped from anything
 * published or exported.
 */
import { and, eq, inArray, notInArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { contentFactRef, contentItem, factCard } from "../db/schema";

const MARKER = /\[\[fc:(\d+)\]\]/g;

/** Card ids in order of first appearance, without duplicates. */
export function extractFactMarkers(md: string): number[] {
  const seen = new Set<number>();
  for (const m of md.matchAll(MARKER)) seen.add(Number(m[1]));
  return [...seen];
}

/** Markdown without markers; tidies the space a marker leaves before punctuation or at a line end. */
export function stripFactMarkers(md: string): string {
  return md
    .replace(/[ \t]*\[\[fc:\d+\]\]/g, "")
    .replace(/[ \t]+([.,;:!?)])/g, "$1")
    .replace(/[ \t]+$/gm, "");
}

export type FactRefSync = {
  /** Card ids now referenced by the article. */
  cardIds: number[];
  /** Marker ids that are not cards of this workspace's pack for the item (removed from refs, reported). */
  invalid: number[];
};

/**
 * Makes content_fact_ref match the markers in `bodyMd`. Only cards of the item's own research pack
 * (same workspace) count. Keeps `acknowledged_at` of refs that stay.
 */
export function syncFactRefs(db: Db, workspaceId: number, itemId: number, bodyMd: string): FactRefSync {
  const item = db
    .select({ researchPackId: contentItem.researchPackId })
    .from(contentItem)
    .where(and(eq(contentItem.id, itemId), eq(contentItem.workspaceId, workspaceId)))
    .get();
  if (!item) throw new Error(`Không tìm thấy bài #${itemId}.`);
  const ids = extractFactMarkers(bodyMd);
  const valid = new Set(
    ids.length && item.researchPackId
      ? db
          .select({ id: factCard.id })
          .from(factCard)
          .where(and(inArray(factCard.id, ids), eq(factCard.workspaceId, workspaceId), eq(factCard.researchPackId, item.researchPackId)))
          .all()
          .map((r) => r.id)
      : [],
  );
  const cardIds = ids.filter((id) => valid.has(id));
  db.transaction((tx) => {
    tx.delete(contentFactRef)
      .where(and(eq(contentFactRef.contentItemId, itemId), cardIds.length ? notInArray(contentFactRef.factCardId, cardIds) : undefined))
      .run();
    if (cardIds.length) {
      tx.insert(contentFactRef)
        .values(cardIds.map((factCardId) => ({ workspaceId, contentItemId: itemId, factCardId })))
        .onConflictDoNothing()
        .run();
    }
  });
  return { cardIds, invalid: ids.filter((id) => !valid.has(id)) };
}

/** Owner's "Đã kiểm tra" on a needs_check card used by the article. */
export function acknowledgeFactRef(db: Db, workspaceId: number, itemId: number, factCardId: number, now = new Date()): boolean {
  return (
    db
      .update(contentFactRef)
      .set({ acknowledgedAt: now })
      .where(
        and(eq(contentFactRef.workspaceId, workspaceId), eq(contentFactRef.contentItemId, itemId), eq(contentFactRef.factCardId, factCardId)),
      )
      .run().changes > 0
  );
}

/** needs_check cards used by the article that the owner has not acknowledged yet (approve guard input). */
export function unacknowledgedNeedsCheck(db: Db, workspaceId: number, itemId: number): number[] {
  return db
    .select({ id: factCard.id, ack: contentFactRef.acknowledgedAt })
    .from(contentFactRef)
    .innerJoin(factCard, eq(factCard.id, contentFactRef.factCardId))
    .where(and(eq(contentFactRef.workspaceId, workspaceId), eq(contentFactRef.contentItemId, itemId), eq(factCard.needsCheck, true)))
    .all()
    .filter((r) => !r.ack)
    .map((r) => r.id);
}
