import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { getDb } from "@/lib/db/client";
import { IMAGE_SOURCES, IMAGE_STATUSES, type ImageSource, type ImageStatus } from "@/lib/db/schema";
import { libraryStats, listLibrary, scanState, slotsWithoutCandidates } from "@/lib/images/library";
import { getImageSettings } from "@/lib/workspace-settings";
import { LibraryGrid } from "@/features/images/ui/library-grid";
import { getCurrentWorkspace } from "@/features/workspace/server";

type Search = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function ImageLibraryPage({ searchParams }: { searchParams: Search }) {
  const ws = await getCurrentWorkspace();
  const sp = await searchParams;
  const db = getDb();
  const settings = getImageSettings(db, ws.id);
  const source = IMAGE_SOURCES.find((s) => s === one(sp.source)) as ImageSource | undefined;
  const status = IMAGE_STATUSES.find((s) => s === one(sp.status)) as ImageStatus | undefined;
  const group = one(sp.group);
  const q = one(sp.q)?.slice(0, 100);

  if (!settings.rootPath) {
    return (
      <>
        <PageHeader title="Thư viện ảnh" description="Ảnh quét từ thư mục Google Drive đã đồng bộ về máy." />
        <div className="rounded-xl border border-dashed bg-card px-6 py-16 text-center">
          <p className="font-medium">Chưa có thư mục ảnh</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Nhập đường dẫn thư mục ở{" "}
            <Link href="/cai-dat#images" className="underline">
              Cài đặt › Ảnh
            </Link>{" "}
            (thư mục con theo nhóm ảnh: {settings.groups.map((g) => g.folder).join(", ")}).
          </p>
        </div>
      </>
    );
  }

  return (
    <LibraryGrid
      rootPath={settings.rootPath}
      imageGroups={settings.groups}
      images={listLibrary(db, ws.id, { source, status, group, q })}
      stats={libraryStats(db, ws.id)}
      scan={scanState(db, ws.id)}
      missing={slotsWithoutCandidates(db, ws.id)}
      filter={{ source, status, group, q }}
    />
  );
}
