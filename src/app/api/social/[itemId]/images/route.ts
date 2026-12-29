import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import { manualImagesZip } from "@/lib/social/manual";
import { getCurrentWorkspace } from "@/features/workspace/server";

export const dynamic = "force-dynamic";

/** "Tải ảnh đã duyệt" (manual posting): zip of the approved photos of one social post of the active workspace. */
export async function GET(_req: Request, { params }: { params: Promise<{ itemId: string }> }) {
  const ws = await getCurrentWorkspace();
  const itemId = Number((await params).itemId);
  if (!Number.isInteger(itemId)) return NextResponse.json({ error: "Bài không hợp lệ." }, { status: 400 });
  let out;
  try {
    out = await manualImagesZip(getDb(), ws.id, itemId);
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Không tải được ảnh." }, { status: 404 });
  }
  if (!out) return NextResponse.json({ error: "Bài này không có ảnh đã duyệt." }, { status: 404 });
  return new NextResponse(Buffer.from(out.zip), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="bai-social-${itemId}-anh.zip"`,
      "Cache-Control": "no-store",
    },
  });
}
