/**
 * Shingle fingerprints for the overlap check (rule 4: no copying). A source's extracted text is reduced
 * to hashes of every 8-word window at extract time; the text itself is thrown away. An article's
 * overlap with a source = share of the article's 8-word windows that also occur in the source.
 */
import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { sourceFingerprint } from "../db/schema";
import { normalizeVi } from "../research/text";

export const SHINGLE_WORDS = 8;
const FACT_MARKER = /\[\[fc:\d+\]\]/g;

/** Lowercase words without diacritics, punctuation or fact markers. */
export function shingleWords(text: string): string[] {
  return normalizeVi(text.replace(FACT_MARKER, " "))
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

/** 32-bit FNV-1a. */
function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Sorted, de-duplicated hashes of every k-word window (none when the text is shorter than k words). */
export function shingleHashes(text: string, k = SHINGLE_WORDS): Uint32Array {
  const words = shingleWords(text);
  const set = new Set<number>();
  for (let i = 0; i + k <= words.length; i++) set.add(fnv1a(words.slice(i, i + k).join(" ")));
  return Uint32Array.from(set).sort();
}

export function packHashes(hashes: Uint32Array): Buffer {
  const buf = Buffer.alloc(hashes.length * 4);
  hashes.forEach((h, i) => buf.writeUInt32LE(h, i * 4));
  return buf;
}

export function unpackHashes(buf: Buffer): Uint32Array {
  const out = new Uint32Array(Math.floor(buf.length / 4));
  for (let i = 0; i < out.length; i++) out[i] = buf.readUInt32LE(i * 4);
  return out;
}

function hasHash(sorted: Uint32Array, h: number): boolean {
  let lo = 0;
  let hi = sorted.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid] === h) return true;
    if (sorted[mid] < h) lo = mid + 1;
    else hi = mid - 1;
  }
  return false;
}

/** Share (0-1) of the article's shingles that also appear in the source's sorted hashes. */
export function overlapRatio(articleText: string, sourceHashes: Uint32Array): number {
  const art = shingleHashes(articleText);
  if (art.length === 0 || sourceHashes.length === 0) return 0;
  let hit = 0;
  for (const h of art) if (hasHash(sourceHashes, h)) hit++;
  return hit / art.length;
}

/** Stores (or replaces) a source's fingerprint. Called at extract time with the page text, which is then discarded. */
export function saveFingerprint(db: Db, workspaceId: number, sourceId: number, rawText: string): void {
  const hashes = shingleHashes(rawText);
  const row = { sourceId, workspaceId, hashes: packHashes(hashes), shingleCount: hashes.length };
  db.insert(sourceFingerprint)
    .values(row)
    .onConflictDoUpdate({ target: sourceFingerprint.sourceId, set: { hashes: row.hashes, shingleCount: row.shingleCount } })
    .run();
}

/** Copies a fingerprint to a reused source row (same text, no new extract). */
export function copyFingerprint(db: Db, workspaceId: number, fromSourceId: number, toSourceId: number): boolean {
  const fp = db.select().from(sourceFingerprint).where(eq(sourceFingerprint.sourceId, fromSourceId)).get();
  if (!fp) return false;
  db.insert(sourceFingerprint)
    .values({ sourceId: toSourceId, workspaceId, hashes: fp.hashes, shingleCount: fp.shingleCount })
    .onConflictDoNothing()
    .run();
  return true;
}

export function loadFingerprint(db: Db, sourceId: number): Uint32Array | null {
  const fp = db.select({ hashes: sourceFingerprint.hashes }).from(sourceFingerprint).where(eq(sourceFingerprint.sourceId, sourceId)).get();
  return fp ? unpackHashes(fp.hashes) : null;
}
