import Link from "next/link";
import { redirect } from "next/navigation";
import { listWorkspaces } from "@/features/workspace/server";
import { StartForm } from "@/features/workspace/start-form";
import { TrialBanner } from "@/components/layout/trial-banner";
import { dataDir } from "@/lib/db/client";

export const dynamic = "force-dynamic";

/** First run: no workspace yet. Once one exists, this screen sends the owner to the app. */
/** First run (no workspace yet), or "+ Tạo workspace mới" from the menu (?moi=1). */
export default async function StartPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const adding = (await searchParams).moi === "1";
  const existing = listWorkspaces().length > 0;
  if (existing && !adding) redirect("/");
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-lg space-y-6 rounded-xl border bg-card p-6 shadow-sm">
        <TrialBanner dataDir={dataDir()} />
        <div className="space-y-1">
          <div className="flex size-8 items-center justify-center rounded-md bg-primary text-sm font-semibold text-primary-foreground">C</div>
          <h1 className="pt-2 text-[22px] font-bold">{existing ? "Tạo workspace mới" : "Bắt đầu với Content Platform"}</h1>
          <p className="text-sm text-muted-foreground">
            {existing ? "Workspace mới tách biệt hoàn toàn: hồ sơ thương hiệu, chủ đề, nguồn, ảnh, kết nối và bài viết riêng." : "Tạo workspace cho thương hiệu của bạn."} App dùng bộ quy tắc viết khởi đầu trung tính, hợp với mọi lĩnh vực; sau đó bạn sửa giọng văn, thêm bài mẫu và kết nối ở Cài đặt.
          </p>
        </div>
        <StartForm />
        {existing ? (
          <Link href="/" className="block text-center text-sm text-muted-foreground underline">
            Quay lại workspace đang dùng
          </Link>
        ) : null}
      </div>
    </main>
  );
}
