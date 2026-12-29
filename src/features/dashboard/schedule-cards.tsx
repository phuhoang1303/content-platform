import Link from "next/link";
import { AlertTriangle, CalendarClock } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { TypeBadge } from "@/components/type-badge";
import { StatusBadge } from "@/features/seo/ui/status-badge";
import { ManualPostPanel } from "@/features/social/ui/manual-post-panel";
import type { getDashboardData } from "./queries";

type Schedule = ReturnType<typeof getDashboardData>["schedule"];

const href = (i: { id: number; type: string }) => `/${i.type === "social" ? "bai-social" : "bai-seo"}/${i.id}`;

const time = (iso: string | null) =>
  iso ? new Date(new Date(iso).getTime() + 7 * 3600_000).toISOString().slice(11, 16) : "--:--";

/** "Quá giờ chưa đăng" (when any), "Lịch đăng hôm nay" and failed scheduled publishes. */
export function ScheduleCards({ s, facebookWarning }: { s: Schedule; facebookWarning?: string | null }) {
  return (
    <div className="mb-4 space-y-4">
      {facebookWarning ? (
        <p className="flex items-center gap-2 rounded-lg border border-warning/30 bg-warning-tint px-3 py-2 text-sm text-warning">
          <AlertTriangle className="size-4 shrink-0" /> Facebook: {facebookWarning}{" "}
          <Link href="/cai-dat#connections" className="underline">
            Cài đặt › Kết nối
          </Link>
        </p>
      ) : null}
      {s.manualDue.length ? (
        <Card className="border-social/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-social">
              <CalendarClock className="size-4" /> Đến giờ đăng thủ công ({s.manualDue.length})
            </CardTitle>
            <CardDescription>Đang ở chế độ đăng thủ công: sao chép nội dung, tải ảnh, đăng trên fanpage rồi bấm &quot;Đánh dấu đã đăng&quot;.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-divider text-sm">
              {s.manualDue.map((i) => (
                <li key={i.id} className="space-y-2 py-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-social">{i.label}</span>
                    <TypeBadge type={i.type} />
                    <Link href={href(i)} className="font-medium hover:underline">
                      {i.title}
                    </Link>
                  </div>
                  <ManualPostPanel itemId={i.id} hasPhotos={i.hasPhotos} alreadyPosted={i.alreadyPosted} compact pageName={s.mainPageName} />
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
      {s.failedPosts.length ? (
        <Card className="border-destructive/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-destructive">
              <AlertTriangle className="size-4" /> Đăng Facebook thất bại ({s.failedPosts.length})
            </CardTitle>
            <CardDescription>App không thử lại vô hạn. Mở bài để xem lý do, sửa rồi bấm Đăng lại.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-divider text-sm">
              {s.failedPosts.map((i) => (
                <li key={i.id} className="py-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <TypeBadge type={i.type} />
                    <Link href={href(i)} className="font-medium hover:underline">
                      {i.title}
                    </Link>
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">{i.error.slice(0, 200)}</p>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
      {s.missed.length ? (
        <Card className="border-warning/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-warning">
              <AlertTriangle className="size-4" /> Quá giờ chưa đăng ({s.missed.length})
            </CardTitle>
            <CardDescription>Lịch đã qua khi app không chạy. App không đăng muộn: mở bài để Đăng ngay hoặc Dời lịch.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-divider text-sm">
              {s.missed.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-3 py-2">
                  <span className="w-40 text-warning">{i.label}</span>
                  <TypeBadge type={i.type} />
                  <Link href={href(i)} className="font-medium hover:underline">
                    {i.title}
                  </Link>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CalendarClock className="size-4" /> Lịch đăng hôm nay
          </CardTitle>
          <CardDescription>Giờ Việt Nam. Máy phải bật và app phải chạy để đăng đúng giờ.</CardDescription>
        </CardHeader>
        <CardContent>
          {s.today.length ? (
            <ul className="divide-y divide-divider text-sm">
              {s.today.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-3 py-2">
                  <span className="w-12 tabular-nums text-muted-foreground">{time(i.at)}</span>
                  <TypeBadge type={i.type} />
                  <Link href={href(i)} className="min-w-0 flex-1 font-medium hover:underline">
                    {i.title}
                  </Link>
                  <StatusBadge status={i.status} />
                  {i.url && i.status === "published" ? (
                    <a href={i.url} target="_blank" rel="noreferrer" className="text-xs underline">
                      {i.type === "social" ? "Mở bài trên Facebook" : "Mở bài trên web"}
                    </a>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Hôm nay chưa có bài nào lên lịch hoặc đã đăng.</p>
          )}
          {s.failed.length ? (
            <div className="mt-3 rounded-lg bg-warning-tint px-3 py-2 text-xs text-warning">
              <p className="font-medium">Đăng theo lịch bị lỗi (7 ngày qua):</p>
              <ul className="mt-1 space-y-0.5">
                {s.failed.map((f) => (
                  <li key={f.id}>
                    <Link href={href({ id: f.itemId, type: f.type })} className="underline">
                      Bài #{f.itemId}
                    </Link>
                    : {f.error.slice(0, 160)}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
