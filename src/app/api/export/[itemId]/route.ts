import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import { logPublish } from "@/lib/content/publish-log";
import { buildExport, zipBundle } from "@/lib/publish/export-file";
import { getCurrentWorkspace } from "@/features/workspace/server";

export const dynamic = "force-dynamic";

/** "Xuất file": zip of <slug>.md + <slug>.html for one SEO item of the active workspace. Logs publish_log. */
export async function GET(_req: Request, { params }: { params: Promise<{ itemId: string }> }) {
  const ws = await getCurrentWorkspace();
  const itemId = Number((await params).itemId);
  if (!Number.isInteger(itemId)) return NextResponse.json({ error: "Bài không hợp lệ." }, { status: 400 });
  const db = getDb();
  let bundle;
  try {
    bundle = await buildExport(db, ws.id, itemId);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Không xuất được bài.";
    // Only log for items of this workspace; buildExport refuses others before touching anything.
    if (!/Không tìm thấy/.test(message)) {
      logPublish(db, { workspaceId: ws.id, contentItemId: itemId, channel: "website", adapter: "export-file", action: "export", ok: false, error: message });
    }
    return NextResponse.json({ error: message }, { status: 404 });
  }
  const zip = zipBundle(bundle);
  logPublish(db, { workspaceId: ws.id, contentItemId: itemId, channel: "website", adapter: "export-file", action: "export", ok: true });
  return new NextResponse(Buffer.from(zip), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${bundle.zipName}"`,
      "Cache-Control": "no-store",
    },
  });
}
