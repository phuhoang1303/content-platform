/**
 * Images for a Sanity post (Phase 2c). Each library image is resized once (sharp: longest edge
 * 1600px, JPEG q80 mozjpeg, all metadata incl. EXIF/GPS stripped), uploaded once per project/dataset,
 * and remembered in `image_upload`, so re-publishing reuses the asset instead of uploading again.
 */
import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import type { Db } from "../db/client";
import { image, imageUpload, type Image } from "../db/schema";
import { readImageFile, type ReadFileFn } from "../images/scan";
import { listSlots, imageMarkerKeys } from "../images/slots";
import { getSanityImageFields, getSanitySettings } from "../workspace-settings";
import type { PtImage } from "./portable-text";
import type { PostImages, PtImageValue } from "./sanity-mapping";

export const UPLOAD_MAX_EDGE = 1600;
export const UPLOAD_QUALITY = 80;
export const UPLOAD_VARIANT = `w${UPLOAD_MAX_EDGE}q${UPLOAD_QUALITY}`;

/** What publishing needs from Sanity for images (the real client and the test fake implement it). */
export interface SanityAssetWriter {
  fetch<T>(query: string, params?: Record<string, unknown>): Promise<T>;
  uploadImage(data: Buffer, filename: string): Promise<{ _id: string }>;
}

/** Resized JPEG without metadata (sharp drops EXIF, GPS and ICC unless asked to keep them). */
export async function prepareForUpload(buf: Buffer): Promise<Buffer> {
  return sharp(buf)
    .rotate()
    .resize(UPLOAD_MAX_EDGE, UPLOAD_MAX_EDGE, { fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: UPLOAD_QUALITY, mozjpeg: true })
    .toBuffer();
}

export function uploadTarget(db: Db, workspaceId: number): string {
  const s = getSanitySettings(db, workspaceId);
  return `sanity:${s.projectId}/${s.dataset}`;
}

function uploadName(img: Image): string {
  const base = (img.relPath.split("/").pop() ?? `anh-${img.id}`).replace(/\.[^.]+$/, "");
  const ascii = base
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/gi, "d")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();
  return `${ascii || `anh-${img.id}`}.jpg`;
}

/** Asset id for one image: reused when recorded and still on Sanity, otherwise uploaded now. */
export async function ensureUploaded(
  db: Db,
  workspaceId: number,
  img: Image,
  writer: SanityAssetWriter,
  opts: { target?: string; readFile?: ReadFileFn } = {},
): Promise<{ assetId: string; uploaded: boolean }> {
  const target = opts.target ?? uploadTarget(db, workspaceId);
  const known = db
    .select()
    .from(imageUpload)
    .where(and(eq(imageUpload.workspaceId, workspaceId), eq(imageUpload.imageId, img.id), eq(imageUpload.target, target), eq(imageUpload.variant, UPLOAD_VARIANT)))
    .get();
  if (known) {
    const exists = await writer.fetch<{ _id: string } | null>(`*[_id == $id][0]{_id}`, { id: known.assetId });
    if (exists) return { assetId: known.assetId, uploaded: false };
    db.delete(imageUpload).where(eq(imageUpload.id, known.id)).run();
  }
  const original = await readImageFile(db, workspaceId, img, opts.readFile);
  const asset = await writer.uploadImage(await prepareForUpload(original), uploadName(img));
  db.insert(imageUpload).values({ workspaceId, imageId: img.id, target, variant: UPLOAD_VARIANT, assetId: asset._id }).run();
  return { assetId: asset._id, uploaded: true };
}

const creditText = (img: Image): string | null =>
  img.source === "stock" && img.creditAuthor ? `Ảnh: ${img.creditAuthor} / ${img.creditSource === "unsplash" ? "Unsplash" : "Pexels"}` : null;

/**
 * Uploads (or reuses) the approved cover and body images of an article and returns them in the post's
 * shape: the cover for the configured field, and body image blocks keyed by slot.
 */
export async function buildPostImages(
  db: Db,
  workspaceId: number,
  itemId: number,
  bodyMd: string,
  writer: SanityAssetWriter,
  opts: { readFile?: ReadFileFn } = {},
): Promise<{ images: PostImages; uploaded: number; reused: number }> {
  const fields = getSanityImageFields(db, workspaceId);
  const target = uploadTarget(db, workspaceId);
  const keys = new Set(imageMarkerKeys(bodyMd));
  const slots = listSlots(db, workspaceId, itemId).filter((s) => s.status === "approved" && s.selectedImageId && (s.role === "cover" || keys.has(s.slotKey)));
  const images: PostImages = { coverField: fields.coverField, cover: null, body: new Map() };
  let uploaded = 0;
  let reused = 0;
  for (const s of slots) {
    const img = db.select().from(image).where(and(eq(image.id, s.selectedImageId as number), eq(image.workspaceId, workspaceId))).get();
    if (!img) continue;
    const r = await ensureUploaded(db, workspaceId, img, writer, { target, readFile: opts.readFile });
    if (r.uploaded) uploaded++;
    else reused++;
    const asset = { _type: "reference" as const, _ref: r.assetId };
    const credit = creditText(img);
    const extra: Record<string, string> = { [fields.altField]: s.alt, ...(credit ? { [fields.creditField]: credit } : {}) };
    if (s.role === "cover") images.cover = { _type: "image", asset, ...extra } as PtImageValue;
    else images.body.set(s.slotKey, { _type: fields.blockType, _key: `img-${s.slotKey}`, asset, ...extra } as PtImage);
  }
  return { images, uploaded, reused };
}
