/**
 * Labels one indexed image: kind, short description and a suggested Vietnamese alt. Source and
 * room/place always come from the folders. Claude sees a 1024px copy (claude-cli via stream-json,
 * tools disabled); when AI is unavailable the labels come from folder and file names.
 */
import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { z } from "zod";
import { generateText, type AiProvider } from "../ai";
import type { Db } from "../db/client";
import { image, type Image } from "../db/schema";
import { IMAGE_KIND_KEYS, IMAGE_KINDS, labelsFromNames, type ImageKind } from "./folders";
import { LODGING_VOCAB, type Vocab } from "../industry";
import { getContentProfile, getImageGroups, groupNote } from "../workspace-settings";
import { readImageFile, type ReadFileFn } from "./scan";

export const LABEL_MAX_EDGE = 1024;
export const ALT_MAX = 125;
export const DESCRIPTION_MAX = 200;

export function labelSystem(v: Vocab): string {
  return `Bạn gắn nhãn ảnh cho thư viện ảnh của ${v.brandPhrase}. Chỉ mô tả những gì nhìn thấy trong ảnh.
- kind: một trong ${IMAGE_KIND_KEYS.map((k) => `"${k}" (${IMAGE_KINDS[k]})`).join(", ")}.
- description: tiếng Việt, tối đa ${DESCRIPTION_MAX} ký tự, nêu chủ thể, bối cảnh, ánh sáng, màu chủ đạo.
- alt: tiếng Việt có dấu, tối đa ${ALT_MAX} ký tự, câu mô tả ngắn cho người không nhìn thấy ảnh. Không bắt đầu bằng "Hình ảnh", "Ảnh", "Bức ảnh". Không quảng cáo, không đánh giá ("đẹp nhất", "tuyệt vời").
- ${v.labelNamesRule}
Trả về JSON: {"kind": "...", "description": "...", "alt": "..."}`;
}

/** Lodging wording (industry luu_tru). */
export const LABEL_SYSTEM = labelSystem(LODGING_VOCAB);

export const labelOutputSchema = z.object({
  kind: z.string(),
  description: z.string().trim().min(1),
  alt: z.string().trim().min(1),
});

/** `note`: what the image's group holds, for the model (the group's note or the role default). */
export function buildLabelPrompt(row: Pick<Image, "source" | "groupName" | "relPath">, note: string): string {
  const file = row.relPath.split("/").pop() ?? row.relPath;
  return [
    `Loại: ${note}`,
    `Thư mục: ${row.groupName || "(không có)"}`,
    `Tên file: ${file}`,
    "Gắn nhãn cho ảnh đính kèm.",
  ].join("\n");
}

export function clip(s: string, max: number): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

export function parseLabels(text: string): { kind: ImageKind; description: string; alt: string } {
  const out = labelOutputSchema.parse(JSON.parse(text));
  const kind = (IMAGE_KIND_KEYS as string[]).includes(out.kind) ? (out.kind as ImageKind) : "khac";
  const alt = out.alt.replace(/^(hình ảnh|bức ảnh|ảnh)\s*(của|về|chụp)?\s*/i, "");
  return { kind, description: clip(out.description, DESCRIPTION_MAX), alt: clip(alt.charAt(0).toUpperCase() + alt.slice(1), ALT_MAX) };
}

export type LabelDeps = {
  db: Db;
  workspaceId: number;
  provider?: AiProvider;
  jobId?: number | null;
  signal?: AbortSignal;
  readFile?: ReadFileFn;
};

function load(db: Db, workspaceId: number, imageId: number): Image | undefined {
  return db.select().from(image).where(and(eq(image.id, imageId), eq(image.workspaceId, workspaceId))).get();
}

/** True when the image still needs labels (new, not written by the owner). */
export function needsLabel(row: Image | undefined): row is Image {
  return Boolean(row && row.status === "new" && row.labelOrigin !== "owner");
}

/** Claude labels. Throws AiError/ImageScanError so the job can retry or fall back. */
export async function labelWithAi(deps: LabelDeps, imageId: number): Promise<"labeled" | "skipped"> {
  const row = load(deps.db, deps.workspaceId, imageId);
  if (!needsLabel(row)) return "skipped";
  const buf = await readImageFile(deps.db, deps.workspaceId, row, deps.readFile);
  const jpeg = await sharp(buf).rotate().resize(LABEL_MAX_EDGE, LABEL_MAX_EDGE, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
  const { vocab } = getContentProfile(deps.db, deps.workspaceId);
  const note = groupNote(getImageGroups(deps.db, deps.workspaceId), vocab, row.source, row.relPath.split("/")[0] ?? "");
  const r = await generateText(
    { db: deps.db, workspaceId: deps.workspaceId, step: "images.label", jobId: deps.jobId, provider: deps.provider, signal: deps.signal },
    { tier: "fast", system: labelSystem(vocab), prompt: buildLabelPrompt(row, note), json: true, images: [{ mediaType: "image/jpeg", base64: jpeg.toString("base64") }] },
  );
  const l = parseLabels(r.text);
  deps.db
    .update(image)
    .set({ kind: l.kind, description: l.description, altSuggested: l.alt, labelOrigin: "ai", status: "labeled", error: null, updatedAt: new Date() })
    .where(eq(image.id, row.id))
    .run();
  return "labeled";
}

/** Fallback: labels from folder and file names. */
export function labelFromNames(db: Db, workspaceId: number, imageId: number, note?: string): "labeled" | "skipped" {
  const row = load(db, workspaceId, imageId);
  if (!needsLabel(row)) return "skipped";
  const l = labelsFromNames(row.relPath, row.source, row.groupName);
  db.update(image)
    .set({ kind: l.kind, description: l.description, altSuggested: clip(l.alt, ALT_MAX), labelOrigin: "folder", status: "labeled", error: note ?? null, updatedAt: new Date() })
    .where(eq(image.id, row.id))
    .run();
  return "labeled";
}
