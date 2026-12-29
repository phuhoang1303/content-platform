import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { resolveWeek, WeekPicker } from "@/components/layout/week-picker";
import { weekStartOf } from "@/lib/calendar/week";
import { SITE_STATUSES, type SiteStatus } from "@/lib/db/schema";
import { getLibraryData } from "@/features/library/queries";
import { LibraryClient } from "@/features/library/ui/library-client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getBulkCheckData } from "@/features/setup/queries";
import { BulkSourceImport } from "@/features/setup/source-check-list";
import { getResearchData } from "@/features/research/queries";
import { ResearchClient } from "@/features/research/ui/research-client";
import { getCurrentWorkspace } from "@/features/workspace/server";

export default async function ResearchPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ws = await getCurrentWorkspace();
  const sp = await searchParams;
  const weekStart = resolveWeek(sp.week, weekStartOf);
  const view = sp.view === "library" ? "library" : "packs";
  const statusParam = typeof sp.status === "string" ? sp.status : "all";
  const filter: SiteStatus | "all" = (SITE_STATUSES as readonly string[]).includes(statusParam) ? (statusParam as SiteStatus) : "all";
  const weekParam = sp.week ? `&week=${weekStart}` : "";

  return (
    <>
      <PageHeader
        title="Research"
        description="Mỗi chủ đề SEO của tuần có một gói research: nguồn, thẻ dữ kiện, câu hỏi người đọc. Chỉ lưu tóm tắt, không lưu toàn văn trang."
        action={view === "packs" ? <WeekPicker path="/research" weekStart={weekStart} /> : undefined}
      />
      <nav className="mb-4 flex gap-1 border-b text-sm" aria-label="Mục research">
        {(
          [
            ["packs", "Gói research", `/research?week=${weekStart}`],
            ["library", "Thư viện nguồn", `/research?view=library${weekParam}`],
          ] as const
        ).map(([key, label, href]) => (
          <Link
            key={key}
            href={href}
            className={`-mb-px border-b-2 px-3 py-2 ${view === key ? "border-primary font-medium" : "border-transparent text-muted-foreground hover:text-foreground"}`}
          >
            {label}
          </Link>
        ))}
      </nav>
      {view === "library" ? (
        <div className="space-y-4">
          <LibraryClient {...getLibraryData(ws.id, filter)} filter={filter} weekParam={weekParam} />
          <Card>
            <CardHeader>
              <CardTitle>Nhập hàng loạt nguồn</CardTitle>
              <CardDescription>
                Dán danh sách website. App kiểm tra từng site (còn truy cập được, robots.txt cho phép, có sitemap hoặc RSS, đúng ngôn ngữ nội dung) và chỉ thêm các site bạn tích chọn. Gợi ý nguồn theo lĩnh vực: <Link href="/goi-y-thiet-lap" className="underline">Gợi ý thiết lập</Link>.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <BulkSourceImport {...getBulkCheckData(ws.id)} />
            </CardContent>
          </Card>
        </div>
      ) : (
        <PacksView workspaceId={ws.id} weekStart={weekStart} />
      )}
    </>
  );
}

function PacksView({ workspaceId, weekStart }: { workspaceId: number; weekStart: string }) {
  const data = getResearchData(workspaceId, weekStart);
  if (!data.plan) return <Empty text="Tuần này chưa có kế hoạch." weekStart={weekStart} />;
  if (data.packs.length === 0) {
    return (
      <Empty
        text={data.plan.status === "locked" ? "Tuần đã chốt nhưng không có bài SEO nào cần research." : "Gói research được tạo khi bạn chốt tuần."}
        weekStart={weekStart}
      />
    );
  }
  return <ResearchClient weekPlanId={data.plan.id} packs={data.packs} />;
}

function Empty({ text, weekStart }: { text: string; weekStart: string }) {
  return (
    <div className="rounded-xl border border-dashed bg-card px-6 py-16 text-center">
      <p className="text-base font-medium">{text}</p>
      <Link href={`/ke-hoach-tuan?week=${weekStart}`} className="mt-3 inline-block text-sm underline">
        Mở Kế hoạch tuần
      </Link>
    </div>
  );
}
