import Link from "next/link";
import { AlertTriangle, ImageIcon, Link2, Loader2, Type } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { resolveWeek, WeekPicker } from "@/components/layout/week-picker";
import { Card, CardContent } from "@/components/ui/card";
import { formatDayVi, weekStartOf } from "@/lib/calendar/week";
import { getSocialList } from "@/features/social/queries";
import { StatusBadge } from "@/features/seo/ui/status-badge";
import { getCurrentWorkspace } from "@/features/workspace/server";

const KIND_ICON = { photo: ImageIcon, link: Link2, text: Type } as const;
const KIND_LABEL = { photo: "Bài có ảnh", link: "Bài kèm link", text: "Bài chữ" } as const;

export default async function SocialListPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ws = await getCurrentWorkspace();
  const weekStart = resolveWeek((await searchParams).week, weekStartOf);
  const { plan, items } = getSocialList(ws.id, weekStart);

  return (
    <>
      <PageHeader title="Bài Social" description="Bài Facebook của tuần. Mở một bài để viết, kiểm tra, chọn ảnh, duyệt và lên lịch đăng." action={<WeekPicker path="/bai-social" weekStart={weekStart} />} />
      {!plan ? (
        <div className="rounded-xl border border-dashed bg-card px-6 py-16 text-center">
          <p className="font-medium">Tuần này chưa có kế hoạch</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Lập và chốt kế hoạch ở{" "}
            <Link href={`/ke-hoach-tuan?week=${weekStart}`} className="underline">
              Kế hoạch tuần
            </Link>{" "}
            trước.
          </p>
        </div>
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Tuần này không có bài social.</p>
      ) : (
        <Card>
          <CardContent className="p-0">
            <ul className="divide-y divide-divider">
              {items.map((i) => {
                const kind = (i.postKind ?? "photo") as keyof typeof KIND_ICON;
                const Icon = KIND_ICON[kind] ?? ImageIcon;
                return (
                  <li key={i.id}>
                    <Link href={`/bai-social/${i.id}`} className="flex flex-wrap items-center gap-3 px-5 py-4 hover:bg-muted/50">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium">{i.topic}</p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                          {formatDayVi(i.publishDate)} · {i.formatLabel} · <Icon className="size-3" aria-hidden /> {KIND_LABEL[kind]}
                        </p>
                        {i.preview ? <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{i.preview}</p> : null}
                        {i.status === "failed" && i.lastError ? (
                          <p className="mt-1 flex items-center gap-1 text-xs text-destructive">
                            <AlertTriangle className="size-3" /> {i.lastError.slice(0, 140)}
                          </p>
                        ) : null}
                      </div>
                      {i.writing ? (
                        <span className="flex items-center gap-1 text-xs text-muted-foreground">
                          <Loader2 className="size-3 animate-spin" /> Đang viết
                        </span>
                      ) : null}
                      {i.check ? (
                        <span className={`text-xs ${i.check.failed ? "text-warning" : "text-success"}`}>
                          Kiểm tra {i.check.passed}/{i.check.total}
                          {i.check.failed ? ` · ${i.check.failed} lỗi` : ""}
                        </span>
                      ) : null}
                      {i.scheduledLabel ? <span className="text-xs font-medium text-social">{i.scheduledLabel}</span> : null}
                      <StatusBadge status={i.status} />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      )}
      {plan && plan.status !== "locked" ? <p className="mt-3 text-sm text-muted-foreground">Tuần chưa chốt: chốt tuần để có research cho bài.</p> : null}
    </>
  );
}
