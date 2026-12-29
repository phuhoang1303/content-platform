"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CalendarClock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cancelScheduleAction, scheduleAction, type SeoActionResult } from "../actions";

/** Next full quarter hour at least 15 min ahead, as "YYYY-MM-DDTHH:mm" in Vietnam time. */
function defaultLocal(): string {
  const t = Date.now() + 15 * 60_000;
  const q = Math.ceil(t / (15 * 60_000)) * 15 * 60_000;
  return new Date(q + 7 * 3600_000).toISOString().slice(0, 16);
}

/**
 * "Lên lịch" on an approved article, or the schedule of a scheduled one ("Dời lịch", "Hủy lịch").
 * Times are Vietnam time. A missed schedule (app was off) is shown as such and never published late.
 */
export function ScheduleControls({
  itemId,
  status,
  scheduledAt,
  scheduledLabel,
  missed,
  disabled,
  blockers,
  onNotify,
  scheduleFn = scheduleAction,
  cancelFn = cancelScheduleAction,
}: {
  itemId: number;
  status: string;
  scheduledAt: string | null;
  scheduledLabel: string | null;
  missed: boolean;
  disabled: boolean;
  blockers: string[];
  onNotify: (r: SeoActionResult) => void;
  /** Server actions to use (SEO by default; the social editor passes its own). */
  scheduleFn?: (itemId: number, local: string) => Promise<SeoActionResult>;
  cancelFn?: (itemId: number) => Promise<SeoActionResult>;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(() => (scheduledAt ? new Date(new Date(scheduledAt).getTime() + 7 * 3600_000).toISOString().slice(0, 16) : defaultLocal()));
  const [pending, start] = useTransition();

  const run = (fn: () => Promise<SeoActionResult>) =>
    start(async () => {
      const r = await fn();
      onNotify(r);
      if (r.ok) setEditing(false);
      router.refresh();
    });

  const picker = (
    <div className="flex flex-wrap items-center gap-2">
      <Input type="datetime-local" value={value} onChange={(e) => setValue(e.target.value)} className="h-8 w-56" aria-label="Giờ đăng (giờ Việt Nam)" />
      <Button size="sm" disabled={pending || disabled || !value} onClick={() => run(() => scheduleFn(itemId, value))}>
        Lưu lịch
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
        Hủy
      </Button>
      <span className="text-xs text-muted-foreground">Giờ Việt Nam. Máy phải bật và app phải chạy lúc đó.</span>
    </div>
  );

  if (status === "scheduled") {
    return (
      <div className={`space-y-2 rounded-lg border px-3 py-2 text-sm ${missed ? "border-warning/30 bg-warning-tint text-warning" : "border-seo/20 bg-seo-tint text-seo"}`}>
        <p className="flex items-center gap-2">
          {missed ? <AlertTriangle className="size-4 shrink-0" /> : <CalendarClock className="size-4 shrink-0" />}
          {missed
            ? `Quá giờ chưa đăng: lịch ${scheduledLabel} đã qua khi app không chạy. App không đăng muộn; hãy đăng ngay hoặc dời lịch.`
            : `Đã lên lịch đăng lúc ${scheduledLabel}. Sửa và lưu bài sẽ hủy lịch.`}
        </p>
        {editing ? (
          picker
        ) : (
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={pending || disabled} onClick={() => setEditing(true)}>
              Dời lịch
            </Button>
            <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => cancelFn(itemId))}>
              Hủy lịch
            </Button>
          </div>
        )}
      </div>
    );
  }

  if (status !== "approved") return null;
  return editing ? (
    <div className="rounded-lg border bg-card px-3 py-2">{picker}</div>
  ) : (
    <Button variant="outline" disabled={pending || disabled || blockers.length > 0} title={blockers.length ? blockers.join(" ") : undefined} onClick={() => setEditing(true)}>
      <CalendarClock /> Lên lịch
    </Button>
  );
}
