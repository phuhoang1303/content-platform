import fs from "node:fs";
import { NextResponse } from "next/server";
import sharp from "sharp";
import { getDb } from "@/lib/db/client";
import { getImage } from "@/lib/images/library";
import { readImageFile, thumbPath } from "@/lib/images/scan";
import { getCurrentWorkspace } from "@/features/workspace/server";

export const dynamic = "force-dynamic";

const PREVIEW_EDGE = 1200;

/**
 * Serves a library image of the active workspace by id: `?v=thumb` (400px, from DATA_DIR) or
 * `?v=preview` (1200px, resized from the original). Never takes a path from the browser.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ws = await getCurrentWorkspace();
  const id = Number((await params).id);
  if (!Number.isInteger(id)) return NextResponse.json({ error: "Ảnh không hợp lệ." }, { status: 400 });
  const db = getDb();
  const row = getImage(db, ws.id, id);
  if (!row) return NextResponse.json({ error: "Không tìm thấy ảnh." }, { status: 404 });
  const variant = new URL(req.url).searchParams.get("v") === "preview" ? "preview" : "thumb";
  try {
    if (variant === "thumb" && row.hasThumb) {
      const buf = await fs.promises.readFile(thumbPath(ws.id, row.id));
      return new NextResponse(new Uint8Array(buf), { headers: { "Content-Type": "image/webp", "Cache-Control": "private, max-age=3600" } });
    }
    const original = await readImageFile(db, ws.id, row);
    const edge = variant === "thumb" ? 400 : PREVIEW_EDGE;
    const out = await sharp(original).rotate().resize(edge, edge, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
    return new NextResponse(new Uint8Array(out), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=600" } });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Không đọc được ảnh." }, { status: 404 });
  }
}
