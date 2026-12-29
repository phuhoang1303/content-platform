/**
 * `seo.imageSlots`: AI proposes where images go and what they should show (positions, purpose,
 * subject, kind, room/area). It never sees or names files; code matches the library afterwards.
 */
import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { generateText, type AiProvider } from "../ai";
import { saveArticle, snapshotOf } from "../content/versions";
import type { Db } from "../db/client";
import { contentItem, image, type ContentItem } from "../db/schema";
import { headings } from "../seo/markdown";
import { runSeoCheck } from "../seo/run-check";
import { IMAGE_KIND_KEYS, IMAGE_KINDS } from "./kinds";
import { brandContext } from "../brand-context";
import { LODGING_VOCAB, type Vocab } from "../industry";
import { getContentProfile, getSetupProfile } from "../workspace-settings";
import { profileBlock } from "../setup-profile";
import { tokensVi } from "../research/text";
import { applyProposals, brandTerms, isStayHeading, refreshCandidates, stayHeading, type SlotProposal } from "./slots";

const norm = (s: string) => tokensVi(s).join(" ");

export const MIN_BODY_IMAGES = 2;
export const MAX_BODY_IMAGES = 4;

const clip = (n: number) => z.string().trim().transform((s) => s.slice(0, n));
const proposal = z.object({
  purpose: clip(160),
  subject: clip(160).default(""),
  kind: z.string().default(""),
  source: z.enum(["room", "area"]),
});
export const imageSlotsSchema = z.object({
  cover: proposal,
  images: z
    .array(proposal.extend({ after_heading: z.string().trim().nullable().default(null) }))
    .transform((a) => a.slice(0, MAX_BODY_IMAGES)),
});
export type ImageSlotsOutput = z.infer<typeof imageSlotsSchema>;

export function imageSlotsSystem(v: Vocab): string {
  return `Bạn là biên tập viên ảnh cho blog tiếng Việt của ${v.brandPhrase}. Đề xuất vị trí và mục đích ảnh cho bài, không chọn file.
- cover: ảnh bìa thể hiện chủ đề chính của bài.
- images: ${MIN_BODY_IMAGES}-${MAX_BODY_IMAGES} ảnh minh họa, mỗi ảnh gắn với một H2 (after_heading = nguyên văn tiêu đề H2 đó), rải đều trong bài, không đặt hai ảnh liền nhau.
${v.slotsSourceRule}
${v.slotsBrandSectionRule}
${v.slotsSubjectRule}
- kind: một trong ${IMAGE_KIND_KEYS.map((k) => `"${k}" (${IMAGE_KINDS[k]})`).join(", ")}.
- purpose: một câu ngắn nói ảnh minh họa điều gì trong bài.
Trả về JSON: {"cover": {"purpose","subject","kind","source"}, "images": [{"after_heading","purpose","subject","kind","source"}]}`;
}

/** Lodging wording (industry luu_tru). */
export const IMAGE_SLOTS_SYSTEM = imageSlotsSystem(LODGING_VOCAB);

/** Room and place folder names in the library (helps the model name subjects the library has). */
export function libraryGroups(db: Db, workspaceId: number): { room: string[]; area: string[] } {
  const rows = db
    .selectDistinct({ source: image.source, groupName: image.groupName })
    .from(image)
    .where(and(eq(image.workspaceId, workspaceId), ne(image.status, "missing"), ne(image.groupName, "")))
    .all();
  return {
    room: rows.filter((r) => r.source === "room").map((r) => r.groupName).sort(),
    area: rows.filter((r) => r.source === "area").map((r) => r.groupName).sort(),
  };
}

/** `profile`: the setup profile block (M4a), "" for a workspace without one. */
export function buildImageSlotsPrompt(item: ContentItem, groups: { room: string[]; area: string[] }, v: Vocab, profile = ""): string {
  const h2 = headings(item.bodyMd ?? "").filter((h) => h.level === 2).map((h) => `- ${h.text}`);
  return [
    `Tiêu đề: ${item.title ?? item.topic}`,
    `Từ khoá chính: ${item.mainKeyword ?? ""}`,
    `Góc viết: ${item.angle}`,
    `Các H2 của bài:\n${h2.join("\n") || "(không có)"}`,
    `${v.slotsFolders.room}: ${groups.room.join(", ") || "(chưa có)"}`,
    `${v.slotsFolders.area}: ${groups.area.join(", ") || "(chưa có)"}`,
    profile,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export type ProposeDeps = { db: Db; provider?: AiProvider; jobId?: number | null; signal?: AbortSignal };

/** Vietnamese, user-facing, not retried. */
export class ProposeError extends Error {
  readonly retryable = false;
}

/** Runs the AI proposal, writes markers into the body (an AI version, reason "images") and candidates. */
export async function proposeImageSlots(deps: ProposeDeps, workspaceId: number, itemId: number): Promise<{ cover: boolean; body: number; versionId: number }> {
  const item = deps.db.select().from(contentItem).where(and(eq(contentItem.id, itemId), eq(contentItem.workspaceId, workspaceId))).get();
  if (!item || item.type !== "seo") throw new ProposeError("Không tìm thấy bài SEO này.");
  if (!item.bodyMd?.trim()) throw new ProposeError("Bài chưa có nội dung để gợi ý vị trí ảnh.");
  const { vocab } = getContentProfile(deps.db, workspaceId);
  const r = await generateText(
    { db: deps.db, workspaceId, step: "seo.imageSlots", jobId: deps.jobId, contentItemId: itemId, provider: deps.provider, signal: deps.signal },
    { tier: "fast", system: imageSlotsSystem(vocab), prompt: buildImageSlotsPrompt(item, libraryGroups(deps.db, workspaceId), vocab, profileBlock(getSetupProfile(deps.db, workspaceId))), json: true },
  );
  const out = imageSlotsSchema.parse(JSON.parse(r.text));
  const body: SlotProposal[] = out.images.map((p) => ({ afterHeading: p.after_heading, purpose: p.purpose, subject: p.subject, kind: p.kind, source: p.source }));
  // The section about staying at the brand gets one image (room photos allowed there) even when the
  // model did not place one: a code rule, so the room photos show where the article talks about the stay.
  const brand = brandTerms(deps.db, workspaceId);
  const stay = stayHeading(item.bodyMd, brand);
  const inStay = (h: string | null) => Boolean(h) && (isStayHeading(h as string, brand) || norm(h as string) === norm(stay ?? ""));
  if (stay && !body.some((b) => inStay(b.afterHeading))) {
    body.push({ afterHeading: stay, purpose: vocab.brandSectionPurpose(brandContext(deps.db, workspaceId).name), subject: "", kind: "", source: "area" });
  }
  const md = applyProposals(deps.db, workspaceId, itemId, out.cover, body);
  const current = deps.db.select().from(contentItem).where(eq(contentItem.id, itemId)).get()!;
  const { versionId } = saveArticle(deps.db, workspaceId, itemId, { ...snapshotOf(current), bodyMd: md }, { author: "ai", reason: "images" });
  // the body changed (new image positions), so an approved or published article needs the owner again
  if (["approved", "scheduled", "published"].includes(current.status)) {
    deps.db.update(contentItem).set({ status: "in_review", scheduledAt: null, updatedAt: new Date() }).where(eq(contentItem.id, itemId)).run();
  }
  refreshCandidates(deps.db, workspaceId, itemId);
  runSeoCheck(deps.db, workspaceId, itemId);
  return { cover: true, body: body.length, versionId };
}
