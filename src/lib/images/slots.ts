/**
 * Image positions of an article. The cover is a slot without a marker; body positions are
 * `[[img:<key>]]` markers in the Markdown. AI only proposes positions and purposes; this module picks
 * candidates from the library by code, and only owner actions select or approve images.
 */
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import type { Db } from "../db/client";
import {
  contentImageSlot,
  contentItem,
  image,
  type ContentImageSlot,
  type ContentItem,
  type ContentStatus,
  type Image,
  type ImageSlotPref,
  type ImageSource,
  workspace,
} from "../db/schema";
import { brandContext } from "../brand-context";
import { getContentProfile } from "../workspace-settings";
import { normalizeVi, stripArea, tokensVi } from "../research/text";
import { IMAGE_KIND_KEYS } from "./kinds";
import { imageUseCounts } from "./library";

export const IMG_MARKER = /\[\[img:([a-z0-9-]{1,40})\]\]/g;
export const COVER_KEY = "cover";
export const CANDIDATES_PER_SLOT = 3;
export const SLOT_ALT_MAX = 125;

export function imageMarkerKeys(md: string): string[] {
  return [...md.matchAll(IMG_MARKER)].map((m) => m[1]);
}

/** Removes image markers (and the blank line they leave) from published or checked text. */
export function stripImageMarkers(md: string): string {
  return md
    .replace(/^[ \t]*\[\[img:[a-z0-9-]{1,40}\]\][ \t]*\r?\n?/gm, "")
    .replace(IMG_MARKER, "")
    .replace(/\n{3,}/g, "\n\n");
}

/**
 * Sources allowed for a slot. Room positions take only real room photos (hard rule 5). Other positions
 * take area photos and credited stock; room photos are also allowed for the cover and for positions in
 * the section about staying at the brand (`roomOk`, owner decision 2026-11-15).
 */
export function allowedSources(slot: { sourcePref: ImageSlotPref; roomOk: boolean }): ImageSource[] {
  if (slot.sourcePref === "room") return ["room"];
  return slot.roomOk ? ["area", "stock", "room"] : ["area", "stock"];
}

/**
 * What marks a heading as being about the brand itself: the brand's names (workspace name, brand
 * profile name, normalised) plus the wording's phrases (lodging: "lưu trú", "đặt phòng"...).
 */
export type BrandSection = { names: string[]; phrases: string[]; whereQuestion: boolean };

export function brandTerms(db: Db, workspaceId: number): BrandSection {
  const v = getContentProfile(db, workspaceId).vocab;
  return { names: brandNames(db, workspaceId), phrases: v.brandSectionPhrases, whereQuestion: v.whereIsBrandSection };
}

/** Normalised names of the workspace's brand (workspace name, brand profile name). */
function brandNames(db: Db, workspaceId: number): string[] {
  const names = [db.select({ name: workspace.name }).from(workspace).where(eq(workspace.id, workspaceId)).get()?.name ?? "", brandContext(db, workspaceId).name];
  const out = new Set<string>();
  for (const n of names) {
    const t = tokensVi(n).join(" ");
    if (t) out.add(t);
    // "Nhà Gỗ Đà Lạt" also matches a heading that only says "Nhà Gỗ"
    const first = tokensVi(n)[0];
    if (first && first.length >= 4) out.add(first);
  }
  return [...out];
}

/** True when a heading is about the brand itself (lodging: "Ở gần các quán này: nghỉ tại <thương hiệu>"). */
export function isStayHeading(heading: string, brand: BrandSection): boolean {
  const words = tokensVi(heading).filter((w) => !/^\d+$/.test(w));
  const h = ` ${words.join(" ")} `;
  // lodging: "Ở đâu để bắt đầu và kết thúc ngày?" asks where to stay; "Ăn ở đâu" does not
  if (brand.whereQuestion && words[0] === "o" && words[1] === "dau") return true;
  return [...brand.names, ...brand.phrases].some((p) => p && h.includes(` ${p} `));
}

/** The H2 (and H3 under it) a marker sits in. */
export function sectionOf(md: string, key: string): { h2: string; h3: string } {
  let h2 = "";
  let h3 = "";
  for (const line of md.split(/\r?\n/)) {
    const m = /^(#{2,3})\s+(.+?)\s*$/.exec(line);
    if (m) {
      if (m[1] === "##") {
        h2 = m[2];
        h3 = "";
      } else h3 = m[2];
    }
    if (line.includes(`[[img:${key}]]`)) return { h2, h3 };
  }
  return { h2: "", h3: "" };
}

/** The first H2/H3 about staying at the brand, or null when the article has none. */
export function stayHeading(md: string, brand: BrandSection): string | null {
  for (const line of md.split(/\r?\n/)) {
    const m = /^#{2,3}\s+(.+?)\s*$/.exec(line);
    if (m && isStayHeading(m[1], brand)) return m[1];
  }
  return null;
}

/** Whether room photos may fill a slot at its current place in the body. */
export function roomOkFor(slot: Pick<ContentImageSlot, "role" | "slotKey">, md: string, brand: BrandSection): boolean {
  if (slot.role === "cover") return true;
  const s = sectionOf(md, slot.slotKey);
  return isStayHeading(s.h2, brand) || isStayHeading(s.h3, brand);
}

/** Usable images: labelled or awaiting labels, readable, credited when stock. */
export function isEligible(img: Pick<Image, "status" | "source" | "creditAuthor">): boolean {
  if (img.status !== "labeled" && img.status !== "new") return false;
  return img.source !== "stock" || Boolean(img.creditAuthor);
}

/**
 * Words that say nothing about what a photo shows. Kept with diacritics: without them "quận" and
 * "quán", or "phố" and "phở", become the same word.
 */
const STOP = new Set(
  (
    "ảnh hình ở tại và của cho là các một với trong có những mình này đó được đã cũng rất nhiều " +
    "trên dưới bên cạnh phía sau trước giữa ngoài gần xa kiểu nhỏ lớn đẹp " +
    "món ăn đồ uống nóng bàn ghế buổi sáng trưa chiều tối ngày người khách không gian quán " +
    "quận phường thành phố tp hcm hồ chí minh sài gòn việt nam " +
    "minh họa gợi ý giới thiệu cho thấy jpg jpeg png webp img dsc"
  ).split(" "),
);

/** Content words of Vietnamese text, diacritics kept (labels and subjects are written in Vietnamese). */
function words(s: string): Set<string> {
  return new Set(
    s
      .normalize("NFC")
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length > 1 && !STOP.has(w) && !/^\d+$/.test(w)),
  );
}

/** Folder names are often typed without diacritics ("PhongNho_201"), so they compare without them. */
function folderTerms(s: string): Set<string> {
  const stopNorm = new Set([...STOP].map((w) => tokensVi(w).join("")));
  return new Set(tokensVi(stripArea(normalizeVi(s.replace(/_/g, " ")))).filter((t) => t.length > 1 && !stopNorm.has(t) && !/^\d+$/.test(t)));
}

/** A photo is relevant when it shares at least this much with the position's subject (a folder word counts 2). */
export const MIN_RELEVANCE = 2;

export type SlotQuery = Pick<ContentImageSlot, "sourcePref" | "purpose" | "subject" | "kindHint"> & { roomOk?: boolean; role?: "cover" | "body" };

/**
 * Relevance of an image to a slot: kind match, words shared with the room/place folder (weighted) and
 * with the description/alt/file name, minus a small penalty for images used in other articles.
 */
export function scoreImage(slot: SlotQuery, img: Pick<Image, "kind" | "groupName" | "description" | "altSuggested" | "relPath">, useCount = 0): number {
  // the subject names what must be seen; the purpose is a sentence about the article, too vague to match on
  const subject = slot.subject.trim() || slot.purpose;
  const want = words(subject);
  const wantFolder = folderTerms(subject);
  const group = folderTerms(img.groupName);
  const text = words(`${img.description} ${img.altSuggested}`);
  let score = 0;
  for (const t of wantFolder) if (group.has(t)) score += 2;
  for (const w of want) if (text.has(w)) score += 1;
  // the kind only ranks photos that already fit (a sashimi photo is "món ăn" but not bánh mì chảo)
  if (score < MIN_RELEVANCE) return -Infinity;
  if (slot.kindHint && slot.kindHint === img.kind) score += 1.5;
  return score - Math.min(useCount, 4) * 0.25;
}

/**
 * Best candidates for a slot. Room slots: room photos only. Area slots: area photos, then stock when
 * there are fewer than `limit`. An image with no relevance is never suggested, except for a room slot
 * with no subject (any room photo fits). Ties go to the less used, then older image.
 */
export function matchCandidates(db: Db, workspaceId: number, slot: SlotQuery, exclude: number[] = [], limit = CANDIDATES_PER_SLOT): number[] {
  const roomOk = Boolean(slot.roomOk);
  const pool = db
    .select()
    .from(image)
    .where(and(eq(image.workspaceId, workspaceId), inArray(image.source, allowedSources({ sourcePref: slot.sourcePref, roomOk })), inArray(image.status, ["labeled", "new"])))
    .all()
    .filter((i) => isEligible(i) && !exclude.includes(i.id));
  const uses = imageUseCounts(db, workspaceId, pool.map((i) => i.id));
  const anyRoom = slot.sourcePref === "room" && words(slot.subject).size === 0 && !slot.kindHint;
  const ranked = (src: ImageSource) =>
    pool
      .filter((i) => i.source === src)
      .map((i) => ({ i, s: anyRoom ? -(uses.get(i.id) ?? 0) * 0.25 : scoreImage(slot, i, uses.get(i.id) ?? 0), u: uses.get(i.id) ?? 0 }))
      .filter((x) => x.s > -Infinity)
      .sort((a, b) => b.s - a.s || a.u - b.u || a.i.id - b.i.id)
      .map((x) => x.i.id);
  // Room photos where they are allowed but not the point: relevant ones first, then wide/bedroom shots.
  const KIND_ORDER = ["toan_canh", "phong_ngu", "bon_tam", "bep", "chi_tiet", "phong_tam"];
  const roomFallback = () =>
    pool
      .filter((i) => i.source === "room")
      .map((i) => ({ i, s: scoreImage(slot, i, uses.get(i.id) ?? 0), k: KIND_ORDER.indexOf(i.kind) === -1 ? 99 : KIND_ORDER.indexOf(i.kind), u: uses.get(i.id) ?? 0 }))
      .sort((a, b) => (b.s === a.s ? 0 : b.s > a.s ? 1 : -1) || a.k - b.k || a.u - b.u || a.i.id - b.i.id)
      .map((x) => x.i.id);
  let order: number[];
  if (slot.sourcePref === "room") order = ranked("room");
  else if (!roomOk) order = [...ranked("area"), ...ranked("stock")];
  // cover of an area article: the area/stock photo that fits, else a room photo
  else if (slot.role === "cover") order = [...ranked("area"), ...ranked("stock"), ...roomFallback()];
  // the section about staying at the brand: room photos first
  else order = [...roomFallback(), ...ranked("area"), ...ranked("stock")];
  return [...new Set(order)].slice(0, limit);
}

export function listSlots(db: Db, workspaceId: number, itemId: number): ContentImageSlot[] {
  return db
    .select()
    .from(contentImageSlot)
    .where(and(eq(contentImageSlot.workspaceId, workspaceId), eq(contentImageSlot.contentItemId, itemId)))
    .orderBy(asc(contentImageSlot.id))
    .all();
}

/** Cover first, then body slots in the order their markers appear. */
export function orderedSlots(slots: ContentImageSlot[], bodyMd: string): ContentImageSlot[] {
  const keys = imageMarkerKeys(bodyMd);
  const pos = (s: ContentImageSlot) => (s.role === "cover" ? -1 : keys.indexOf(s.slotKey) === -1 ? 1e6 + s.id : keys.indexOf(s.slotKey));
  return [...slots].sort((a, b) => pos(a) - pos(b));
}

export const parseCandidates = (s: ContentImageSlot): number[] => {
  try {
    const v = JSON.parse(s.candidates) as unknown;
    return Array.isArray(v) ? v.filter((x): x is number => Number.isInteger(x)) : [];
  } catch {
    return [];
  }
};

/** SEO articles and (Phase 3) social posts both have image positions; social posts have no body markers. */
function loadItem(db: Db, workspaceId: number, itemId: number): ContentItem | null {
  return db.select().from(contentItem).where(and(eq(contentItem.id, itemId), eq(contentItem.workspaceId, workspaceId))).get() ?? null;
}

/**
 * Recomputes candidates for every slot that is not approved, in article order, so a pre-selected image
 * is not offered again lower down. The best candidate is pre-selected as a suggestion unless the owner
 * already picked one. Approved slots are never touched.
 */
export function refreshCandidates(db: Db, workspaceId: number, itemId: number): void {
  const item = loadItem(db, workspaceId, itemId);
  if (!item) return;
  const body = item.bodyMd ?? "";
  // where room photos are allowed follows the text (a position may have moved into or out of the stay
  // section); a social post's positions keep the rule set when they were created
  if (item.type === "seo") {
    const brand = brandTerms(db, workspaceId);
    for (const s of listSlots(db, workspaceId, itemId)) {
      const ok = roomOkFor(s, body, brand);
      if (ok !== s.roomOk) db.update(contentImageSlot).set({ roomOk: ok, updatedAt: new Date() }).where(eq(contentImageSlot.id, s.id)).run();
    }
  }
  const slots = orderedSlots(listSlots(db, workspaceId, itemId), body);
  const taken = new Set<number>(slots.filter((s) => s.status === "approved" || (s.selectedImageId && !s.suggested)).map((s) => s.selectedImageId as number));
  const byId = new Map(db.select().from(image).where(eq(image.workspaceId, workspaceId)).all().map((i) => [i.id, i]));
  db.transaction((tx) => {
    const t = tx as unknown as Db;
    // free suggested picks first so re-assigning them cannot hit the one-image-per-article index
    const suggestedIds = slots.filter((s) => s.status !== "approved" && s.suggested).map((s) => s.id);
    if (suggestedIds.length) tx.update(contentImageSlot).set({ selectedImageId: null }).where(inArray(contentImageSlot.id, suggestedIds)).run();
    for (const s of slots) {
      if (s.status === "approved") continue;
      const ownerPick = s.selectedImageId && !s.suggested ? s.selectedImageId : null;
      const candidates = matchCandidates(t, workspaceId, { ...s, roomOk: s.roomOk, role: s.role }, [...taken].filter((id) => id !== ownerPick));
      let selected = ownerPick;
      let suggested = false;
      if (!selected && candidates.length) {
        selected = candidates.find((id) => !taken.has(id)) ?? null;
        suggested = selected !== null;
      }
      if (selected) taken.add(selected);
      const alt = ownerPick ? s.alt : selected ? (byId.get(selected)?.altSuggested ?? "") : "";
      tx.update(contentImageSlot)
        .set({
          candidates: JSON.stringify(candidates),
          selectedImageId: selected,
          suggested,
          alt,
          status: selected ? "selected" : candidates.length ? "candidates" : "no_candidates",
          updatedAt: new Date(),
        })
        .where(eq(contentImageSlot.id, s.id))
        .run();
    }
  });
}

export type SlotProposal = { afterHeading: string | null; purpose: string; subject: string; kind: string; source: ImageSlotPref };

function nextBodyKey(existing: string[]): string {
  let n = 1;
  while (existing.includes(`img-${n}`)) n++;
  return `img-${n}`;
}

const norm = (s: string) => tokensVi(s).join(" ");

/**
 * Inserts `[[img:key]]` after the first paragraph following the matching H2 or H3 (or at the end).
 * When an H2 is directly followed by an H3, the image goes after that H3's first paragraph.
 */
export function insertMarker(md: string, afterHeading: string | null, key: string): string {
  const lines = md.split("\n");
  const marker = `[[img:${key}]]`;
  let h = -1;
  if (afterHeading) {
    const want = norm(afterHeading);
    const matches = (l: string) => /^#{2,3}\s/.test(l) && (norm(l.replace(/^#{2,3}\s+/, "")) === want || norm(l).includes(want));
    h = lines.findIndex((l) => /^##\s/.test(l) && matches(l));
    if (h === -1) h = lines.findIndex(matches);
  }
  if (h === -1) return `${md.trimEnd()}\n\n${marker}\n`;
  // skip blank lines (and an H3 that opens the section), then the first paragraph/list
  let i = h + 1;
  while (i < lines.length && !lines[i].trim()) i++;
  if (/^##\s/.test(lines[h]) && i < lines.length && /^###\s/.test(lines[i])) {
    i++;
    while (i < lines.length && !lines[i].trim()) i++;
  }
  while (i < lines.length && lines[i].trim() && !/^#{2,3}\s/.test(lines[i])) i++;
  lines.splice(i, 0, "", marker);
  return lines.join("\n").replace(/\n{3,}/g, "\n\n");
}

/**
 * Applies AI proposals: removes unapproved body slots and their markers, keeps approved ones, writes
 * the cover proposal (unless the cover is approved) and new body markers. Returns the new body.
 */
export function applyProposals(db: Db, workspaceId: number, itemId: number, cover: Omit<SlotProposal, "afterHeading"> | null, body: SlotProposal[]): string {
  const item = loadItem(db, workspaceId, itemId);
  if (!item || item.type !== "seo") throw new Error("Không tìm thấy bài SEO này.");
  const slots = listSlots(db, workspaceId, itemId);
  const keep =new Set(slots.filter((s) => s.role === "body" && s.status === "approved").map((s) => s.slotKey));
  let md = (item.bodyMd ?? "").replace(IMG_MARKER, (m, k: string) => (keep.has(k) ? m : ""));
  md = md.replace(/^[ \t]*\r?\n(?=[ \t]*\r?\n)/gm, "").replace(/\n{3,}/g, "\n\n");
  const kind = (k: string) => ((IMAGE_KIND_KEYS as string[]).includes(k) ? k : "");
  db.transaction((tx) => {
    const drop = slots.filter((s) => s.role === "body" && !keep.has(s.slotKey)).map((s) => s.id);
    if (drop.length) tx.delete(contentImageSlot).where(inArray(contentImageSlot.id, drop)).run();
    const existingCover = slots.find((s) => s.role === "cover");
    if (cover && existingCover?.status !== "approved") {
      const values = { purpose: cover.purpose, subject: cover.subject, kindHint: kind(cover.kind), sourcePref: cover.source, updatedAt: new Date() };
      if (existingCover) tx.update(contentImageSlot).set({ ...values, roomOk: true, selectedImageId: null, suggested: false, alt: "", status: "no_candidates" }).where(eq(contentImageSlot.id, existingCover.id)).run();
      else tx.insert(contentImageSlot).values({ workspaceId, contentItemId: itemId, slotKey: COVER_KEY, role: "cover", roomOk: true, ...values }).run();
    }
    const keys = [...keep];
    for (const p of body) {
      const key = nextBodyKey(keys);
      keys.push(key);
      md = insertMarker(md, p.afterHeading, key);
      tx.insert(contentImageSlot)
        .values({ workspaceId, contentItemId: itemId, slotKey: key, role: "body", purpose: p.purpose, subject: p.subject, kindHint: kind(p.kind), sourcePref: p.source })
        .run();
    }
  });
  return md;
}

/** Body slots whose marker the owner deleted are removed; the cover always stays. */
export function syncSlotsWithBody(db: Db, workspaceId: number, itemId: number, bodyMd: string): void {
  const keys = new Set(imageMarkerKeys(bodyMd));
  const slots = listSlots(db, workspaceId, itemId);
  const orphan = slots.filter((s) => s.role === "body" && !keys.has(s.slotKey)).map((s) => s.id);
  if (orphan.length) db.delete(contentImageSlot).where(inArray(contentImageSlot.id, orphan)).run();
  // a position the owner placed in (or moved out of) the stay section gets new candidates
  const brand = brandTerms(db, workspaceId);
  const moved = slots.some((s) => s.role === "body" && keys.has(s.slotKey) && s.status !== "approved" && roomOkFor(s, bodyMd, brand) !== s.roomOk);
  if (moved) refreshCandidates(db, workspaceId, itemId);
}

/** Default source for an owner-added slot: like the article's other positions, else area. */
export function defaultPref(slots: ContentImageSlot[]): ImageSlotPref {
  const room = slots.filter((s) => s.sourcePref === "room").length;
  return room > slots.length - room ? "room" : "area";
}

/** "Chèn ảnh": a new body slot; the editor inserts its marker at the cursor. */
export function addBodySlot(db: Db, workspaceId: number, itemId: number, opts: { purpose?: string; sourcePref?: ImageSlotPref } = {}): ContentImageSlot {
  const item = loadItem(db, workspaceId, itemId);
  if (!item) throw new SlotError("Không tìm thấy bài này.");
  const slots = listSlots(db, workspaceId, itemId);
  const key = nextBodyKey(slots.map((s) => s.slotKey));
  const row = db
    .insert(contentImageSlot)
    .values({ workspaceId, contentItemId: itemId, slotKey: key, role: "body", purpose: opts.purpose ?? "", sourcePref: opts.sourcePref ?? defaultPref(slots) })
    .returning()
    .get();
  refreshCandidates(db, workspaceId, itemId);
  return listSlots(db, workspaceId, itemId).find((s) => s.id === row.id) ?? row;
}

/** Ensures the cover slot exists (an article always has one cover position). */
export function ensureCoverSlot(db: Db, workspaceId: number, itemId: number): ContentImageSlot {
  const existing = listSlots(db, workspaceId, itemId).find((s) => s.role === "cover");
  if (existing) return existing;
  const slots = listSlots(db, workspaceId, itemId);
  return db
    .insert(contentImageSlot)
    .values({ workspaceId, contentItemId: itemId, slotKey: COVER_KEY, role: "cover", purpose: "Ảnh bìa", sourcePref: defaultPref(slots), roomOk: true })
    .returning()
    .get();
}

/** Vietnamese, user-facing. */
export class SlotError extends Error {}

function loadSlot(db: Db, workspaceId: number, slotId: number): ContentImageSlot {
  const s = db.select().from(contentImageSlot).where(and(eq(contentImageSlot.id, slotId), eq(contentImageSlot.workspaceId, workspaceId))).get();
  if (!s) throw new SlotError("Không tìm thấy vị trí ảnh.");
  return s;
}

/** An approved/scheduled/published article goes back to review when an image or alt changes (owner decision 2026-11-15). */
function reopenIfApproved(db: Db, itemId: number): ContentStatus | null {
  const item = db.select({ status: contentItem.status }).from(contentItem).where(eq(contentItem.id, itemId)).get();
  if (!item || !["approved", "scheduled", "published"].includes(item.status)) return null;
  db.update(contentItem).set({ status: "in_review", scheduledAt: null, updatedAt: new Date() }).where(eq(contentItem.id, itemId)).run();
  return "in_review";
}

export function validateAlt(alt: string): string {
  const a = alt.replace(/\s+/g, " ").trim();
  if (!a) throw new SlotError("Alt không được để trống.");
  if (a.length > SLOT_ALT_MAX) throw new SlotError(`Alt tối đa ${SLOT_ALT_MAX} ký tự.`);
  return a;
}

export type SlotChange = { slot: ContentImageSlot; reopened: ContentStatus | null };

/** Owner picks an image for a slot (from candidates or the library). Alt is required. */
export function selectImage(db: Db, workspaceId: number, slotId: number, imageId: number, alt?: string): SlotChange {
  const s = loadSlot(db, workspaceId, slotId);
  const img = db.select().from(image).where(and(eq(image.id, imageId), eq(image.workspaceId, workspaceId))).get();
  if (!img) throw new SlotError("Không tìm thấy ảnh.");
  if (!isEligible(img)) throw new SlotError(img.source === "stock" && !img.creditAuthor ? "Ảnh stock này thiếu nguồn nên không dùng được." : "Ảnh này chưa dùng được (chưa có trên máy hoặc bị lỗi).");
  if (!allowedSources(s).includes(img.source)) {
    const v = getContentProfile(db, workspaceId).vocab;
    throw new SlotError(s.sourcePref === "room" ? v.onlyBrandPhotos : v.contextOnly);
  }
  const clash = db
    .select({ id: contentImageSlot.id })
    .from(contentImageSlot)
    .where(and(eq(contentImageSlot.contentItemId, s.contentItemId), eq(contentImageSlot.selectedImageId, imageId), ne(contentImageSlot.id, s.id)))
    .get();
  if (clash) throw new SlotError("Ảnh này đã dùng ở vị trí khác trong cùng bài.");
  const finalAlt = validateAlt(alt ?? (s.selectedImageId === imageId && s.alt ? s.alt : img.altSuggested));
  const changed = s.selectedImageId !== imageId || s.alt !== finalAlt || s.status === "approved";
  db.update(contentImageSlot)
    .set({ selectedImageId: imageId, suggested: false, alt: finalAlt, status: "selected", approvedAt: null, updatedAt: new Date() })
    .where(eq(contentImageSlot.id, s.id))
    .run();
  const reopened = changed ? reopenIfApproved(db, s.contentItemId) : null;
  return { slot: loadSlot(db, workspaceId, slotId), reopened };
}

/** Owner edits the alt of a selected image. An approved slot needs approval again. */
export function setSlotAlt(db: Db, workspaceId: number, slotId: number, alt: string): SlotChange {
  const s = loadSlot(db, workspaceId, slotId);
  if (!s.selectedImageId) throw new SlotError("Chưa chọn ảnh cho vị trí này.");
  const a = validateAlt(alt);
  if (a === s.alt) return { slot: s, reopened: null };
  db.update(contentImageSlot)
    .set({ alt: a, suggested: false, status: "selected", approvedAt: null, updatedAt: new Date() })
    .where(eq(contentImageSlot.id, s.id))
    .run();
  return { slot: loadSlot(db, workspaceId, slotId), reopened: reopenIfApproved(db, s.contentItemId) };
}

/** Owner approves selected images (one or many, e.g. "Duyệt hàng loạt"). Never called by AI or jobs. */
export function approveSlots(db: Db, workspaceId: number, slotIds: number[]): { approved: number; skipped: { slotId: number; reason: string }[] } {
  const skipped: { slotId: number; reason: string }[] = [];
  let approved = 0;
  for (const id of slotIds) {
    const s = db.select().from(contentImageSlot).where(and(eq(contentImageSlot.id, id), eq(contentImageSlot.workspaceId, workspaceId))).get();
    if (!s) {
      skipped.push({ slotId: id, reason: "Không tìm thấy vị trí ảnh." });
      continue;
    }
    if (s.status === "approved") continue;
    if (!s.selectedImageId) {
      skipped.push({ slotId: id, reason: "Chưa chọn ảnh." });
      continue;
    }
    if (!s.alt.trim()) {
      skipped.push({ slotId: id, reason: "Thiếu alt." });
      continue;
    }
    const img = db.select().from(image).where(eq(image.id, s.selectedImageId)).get();
    if (!img || !isEligible(img)) {
      skipped.push({ slotId: id, reason: "Ảnh đã chọn không còn dùng được." });
      continue;
    }
    db.update(contentImageSlot).set({ status: "approved", suggested: false, approvedAt: new Date(), updatedAt: new Date() }).where(eq(contentImageSlot.id, id)).run();
    approved++;
  }
  return { approved, skipped };
}

/** Removes a body position (and its marker); the cover cannot be removed. */
export function removeBodySlot(db: Db, workspaceId: number, slotId: number): { bodyMd: string } {
  const s = loadSlot(db, workspaceId, slotId);
  if (s.role === "cover") throw new SlotError("Không xoá được vị trí ảnh bìa.");
  const item = loadItem(db, workspaceId, s.contentItemId);
  const md = stripOneMarker(item?.bodyMd ?? "", s.slotKey);
  db.delete(contentImageSlot).where(eq(contentImageSlot.id, s.id)).run();
  return { bodyMd: md };
}

export function stripOneMarker(md: string, key: string): string {
  return md
    .replace(new RegExp(`^[ \\t]*\\[\\[img:${key}\\]\\][ \\t]*\\r?\\n?`, "m"), "")
    .replace(`[[img:${key}]]`, "")
    .replace(/\n{3,}/g, "\n\n");
}

/**
 * Why an article cannot be published yet because of images (server guard for every publish path):
 * a cover is required and every position must be approved with alt and a usable image.
 */
export function imageBlockers(db: Db, workspaceId: number, itemId: number): string[] {
  const item = loadItem(db, workspaceId, itemId);
  if (!item) return ["Không tìm thấy bài này."];
  const social = item.type === "social";
  // only photo posts carry images; a text or link post has nothing to approve
  if (social && item.postKind !== "photo") return [];
  const slots = orderedSlots(listSlots(db, workspaceId, itemId), item.bodyMd ?? "");
  const keys = new Set(social ? slots.map((s) => s.slotKey) : imageMarkerKeys(item.bodyMd ?? ""));
  const out: string[] = [];
  const cover = slots.find((s) => s.role === "cover");
  if (social) {
    if (!slots.length) out.push("Bài có ảnh nhưng chưa có vị trí ảnh nào.");
  } else if (!cover || !cover.selectedImageId) out.push("Chưa có ảnh bìa.");
  const imgs = new Map(
    db
      .select()
      .from(image)
      .where(and(eq(image.workspaceId, workspaceId), inArray(image.id, slots.map((s) => s.selectedImageId ?? -1))))
      .all()
      .map((i) => [i.id, i]),
  );
  let n = 0;
  for (const s of slots) {
    if (s.role === "body" && !keys.has(s.slotKey)) continue;
    const label = s.role === "cover" ? "Ảnh bìa" : `Ảnh ${++n}`;
    if (!s.selectedImageId) {
      if (s.role === "body") out.push(`${label}: chưa chọn ảnh.`);
      continue;
    }
    if (!s.alt.trim()) out.push(`${label}: thiếu alt.`);
    const img = imgs.get(s.selectedImageId);
    if (!img || !isEligible(img)) out.push(`${label}: ảnh không còn dùng được, hãy đổi ảnh.`);
    if (s.status !== "approved") out.push(`${label}: chưa duyệt.`);
  }
  if (!social) for (const k of keys) if (!slots.some((s) => s.slotKey === k)) out.push(`Vị trí ảnh [[img:${k}]] không còn dữ liệu, hãy xoá khỏi bài.`);
  return out;
}
