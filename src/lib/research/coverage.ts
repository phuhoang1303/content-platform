import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { factCard, source } from "../db/schema";
import { isStoredCardExpired } from "./reuse";
import { keywordTokens, requiredMatches, tokensVi } from "./text";

export const MIN_COVERAGE = 5;

/**
 * Number of active, unexpired fact cards (kind fact or question) relevant to `keyword`.
 * A card is relevant when its text plus its source title contains the keyword's meaningful tokens
 * (all of them for 1-2 tokens, otherwise half; area words like "quận 3" or "Sài Gòn" are ignored), compared without diacritics ("Bánh mì" matches "banh mi"). Cards of dropped
 * sources and expired cards (needs_check after 30 days, others after 90) never count.
 */
export function packCoverage(db: Db, packId: number, keyword: string, now: Date = new Date()): number {
  const kw = keywordTokens(keyword);
  if (kw.length === 0) return 0;
  const need = requiredMatches(kw.length);
  const rows = db
    .select({ text: factCard.text, title: source.title, needsCheck: factCard.needsCheck, expiresAt: factCard.expiresAt, fetchedAt: source.fetchedAt })
    .from(factCard)
    .innerJoin(source, eq(source.id, factCard.sourceId))
    .where(
      and(
        eq(factCard.researchPackId, packId),
        eq(source.status, "active"),
        inArray(factCard.kind, ["fact", "question"]),
      ),
    )
    .all();
  return rows.filter((r) => {
    if (isStoredCardExpired(r, r.fetchedAt, now)) return false;
    const words = new Set(tokensVi(`${r.title} ${r.text}`));
    return kw.filter((t) => words.has(t)).length >= need;
  }).length;
}
