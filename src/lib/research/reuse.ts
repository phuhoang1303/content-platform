/**
 * Reusing sources across weeks (owner decision 2026-11-10):
 * - A URL extracted in the last REUSE_WINDOW_DAYS is not extracted again; its source and still-valid
 *   fact cards are copied into the new pack (no Tavily or AI call).
 * - Fact cards expire NEEDS_CHECK_TTL_DAYS after extraction when needs_check, DEFAULT_TTL_DAYS otherwise.
 *   Copies keep the original fetched_at, so reuse never resets the clock.
 */
import { and, desc, eq, gte, ne } from "drizzle-orm";
import { copyFingerprint } from "../content/fingerprint";
import type { Db } from "../db/client";
import { factCard, source, type ResearchPack, type Source } from "../db/schema";

export const REUSE_WINDOW_DAYS = 30;
export const NEEDS_CHECK_TTL_DAYS = 30;
export const DEFAULT_TTL_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

export function cardExpiresAt(fetchedAt: Date, needsCheck: boolean): Date {
  return new Date(fetchedAt.getTime() + (needsCheck ? NEEDS_CHECK_TTL_DAYS : DEFAULT_TTL_DAYS) * DAY_MS);
}

/** Expiry of a stored card: its expires_at column, or computed from the source fetch date for old rows. */
export function expiryOf(card: { expiresAt: Date | null; needsCheck: boolean }, fetchedAt: Date | null): Date | null {
  return card.expiresAt ?? (fetchedAt ? cardExpiresAt(fetchedAt, card.needsCheck) : null);
}

export function isStoredCardExpired(
  card: { expiresAt: Date | null; needsCheck: boolean },
  fetchedAt: Date | null,
  now: Date = new Date(),
): boolean {
  const exp = expiryOf(card, fetchedAt);
  return exp ? exp.getTime() <= now.getTime() : false;
}

/** A card without a fetch date (should not happen) is treated as valid. */
export function isCardExpired(fetchedAt: Date | null, needsCheck: boolean, now: Date = new Date()): boolean {
  return fetchedAt ? cardExpiresAt(fetchedAt, needsCheck).getTime() <= now.getTime() : false;
}

/** Most recent extraction of `url` in this workspace within the reuse window, outside `packId`. */
export function findReusableSource(
  db: Db,
  workspaceId: number,
  url: string,
  packId: number,
  now: Date = new Date(),
): Source | undefined {
  return db
    .select()
    .from(source)
    .where(
      and(
        eq(source.workspaceId, workspaceId),
        eq(source.url, url),
        ne(source.researchPackId, packId),
        gte(source.fetchedAt, new Date(now.getTime() - REUSE_WINDOW_DAYS * DAY_MS)),
      ),
    )
    .orderBy(desc(source.fetchedAt), desc(source.id))
    .get();
}

/**
 * Copies a source and its unexpired cards into `pack`. Returns false (and writes nothing) when the URL
 * is already in the pack or no card is still valid; the caller then extracts the page normally.
 */
export function copySourceToPack(
  db: Db,
  pack: ResearchPack,
  from: Source,
  opts: { origin: "auto" | "pasted"; priority: number; now?: Date },
): boolean {
  const now = opts.now ?? new Date();
  return db.transaction((tx) => {
    const cards = tx
      .select()
      .from(factCard)
      .where(eq(factCard.sourceId, from.id))
      .all()
      .filter((c) => !isStoredCardExpired(c, from.fetchedAt, now));
    if (cards.length === 0) return false;
    const row = tx
      .insert(source)
      .values({
        workspaceId: pack.workspaceId,
        researchPackId: pack.id,
        url: from.url,
        title: from.title,
        domain: from.domain,
        origin: opts.origin,
        priority: opts.priority,
        summary: from.summary,
        excerpt: from.excerpt,
        fetchedAt: from.fetchedAt,
        reusedFromSourceId: from.reusedFromSourceId ?? from.id,
        siteId: from.siteId,
        discovery: from.discovery,
      })
      .onConflictDoNothing()
      .returning({ id: source.id })
      .get();
    if (!row) return false;
    tx.insert(factCard)
      .values(
        cards.map((c) => ({
          workspaceId: pack.workspaceId,
          researchPackId: pack.id,
          sourceId: row.id,
          kind: c.kind,
          text: c.text,
          needsCheck: c.needsCheck,
          expiresAt: expiryOf(c, from.fetchedAt),
        })),
      )
      .run();
    copyFingerprint(tx as unknown as Db, pack.workspaceId, from.id, row.id);
    return true;
  });
}
