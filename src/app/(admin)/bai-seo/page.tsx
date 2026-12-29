import Link from "next/link";
import { Loader2 } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { resolveWeek, WeekPicker } from "@/components/layout/week-picker";
import { Card, CardContent } from "@/components/ui/card";
import { formatDayVi, weekStartOf } from "@/lib/calendar/week";
import { getSeoList } from "@/features/seo/queries";
import { StatusBadge } from "@/features/seo/ui/status-badge";
import { getCurrentWorkspace } from "@/features/workspace/server";

const WRITING: Record<string, string> = { brief: "Đang lập brief", draft: "Đang viết nháp", revise: "Đang sửa", imageSlots: "Đang gợi ý ảnh" };

export default async function SeoListPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ws = await getCurrentWorkspace();
  const weekStart = resolveWeek((await searchParams).week, weekStartOf);
  const { plan, items } = getSeoList(ws.id, weekStart);

  return (
    <>
      <PageHeader title="Bài SEO" description="Bài SEO của tuần theo trạng thái. Mở một bài để sửa, kiểm tra SEO và duyệt." action={<WeekPicker path="/bai-seo" weekStart={weekStart} />} />
      {!plan ? (
        <div className="rounded-xl border border-dashed bg-card px-6 py-16 text-center">
          <p className="font-medium">Tuần này chưa có kế hoạch</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Lập và chốt kế hoạch ở{" "}
            <Link href={`/ke-hoach-tuan?week=${weekStart}`} className="underline">
              Kế hoạch tuần
            </Link>{" "}
            rồi bấm &quot;Viết bài&quot;.
          </p>
        </div>
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Tuần này không có bài SEO.</p>
      ) : (
        <Card>
          <CardContent className="p-0">
            <ul className="divide-y divide-divider">
              {items.map((i) => (
                <li key={i.id}>
                  <Link href={`/bai-seo/${i.id}`} className="flex flex-wrap items-center gap-3 px-5 py-4 hover:bg-muted/50">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{i.title || i.topic}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {formatDayVi(i.publishDate)} · Từ khoá: {i.mainKeyword || "(chưa có)"}
                      </p>
                    </div>
                    {i.writing ? (
                      <span className="flex items-center gap-1 text-xs text-muted-foreground">
                        <Loader2 className="size-3 animate-spin" /> {WRITING[i.writing] ?? "Đang viết"}
                      </span>
                    ) : null}
                    {i.check ? (
                      <span className={`text-xs ${i.check.failed ? "text-warning" : "text-success"}`}>
                        SEO {i.check.passed}/{i.check.total}
                        {i.check.failed ? ` · ${i.check.failed} lỗi` : ""}
                      </span>
                    ) : null}
                    {i.scheduledLabel ? <span className="text-xs font-medium text-seo">{i.scheduledLabel}</span> : null}
                    <StatusBadge status={i.status} />
                  </Link>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
      {plan && plan.status !== "locked" ? <p className="mt-3 text-sm text-muted-foreground">Tuần chưa chốt: chốt tuần để research và viết bài.</p> : null}
    </>
  );
}
