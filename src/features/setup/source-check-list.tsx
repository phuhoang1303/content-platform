"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { addCheckedSitesAction, checkSourcesAction, dismissChecksAction } from "./actions";
import type { CheckRow } from "./queries";

const STATUS: Record<string, { label: string; tone: string }> = {
  queued: { label: "Đang kiểm tra", tone: "text-muted-foreground" },
  ok: { label: "Dùng được", tone: "text-success" },
  blocked: { label: "Bị chặn", tone: "text-warning" },
  error: { label: "Lỗi", tone: "text-destructive" },
  added: { label: "Đã thêm", tone: "text-success" },
  dismissed: { label: "Đã bỏ", tone: "text-muted-foreground" },
};

/** Refreshes the page every few seconds while the worker is still checking. */
export function AutoRefresh({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(t);
  }, [active, router]);
  return null;
}

/** Checked candidate sites: only the ones that passed can be ticked and added. */
export function SourceCheckList({ rows }: { rows: CheckRow[] }) {
  const router = useRouter();
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const [trusted, setTrusted] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  if (!rows.length) return null;
  const usable = rows.filter((r) => r.status === "ok");
  const run = (fn: () => Promise<{ ok: boolean; message: string }>) =>
    start(async () => {
      setMsg(await fn());
      setTicked(new Set());
      router.refresh();
    });
  const counts = ["ok", "blocked", "error", "queued"].map((s) => [s, rows.filter((r) => r.status === s).length] as const).filter(([, n]) => n);

  return (
    <div className="space-y-3 text-sm">
      <p className="text-xs text-muted-foreground">{counts.map(([s, n]) => `${n} ${STATUS[s].label.toLowerCase()}`).join(" · ")}</p>
      <ul className="divide-y rounded-lg border">
        {rows.map((r) => {
          const st = STATUS[r.status] ?? STATUS.error;
          return (
            <li key={r.id} className="flex items-start gap-3 px-3 py-2">
              <input
                type="checkbox"
                className="mt-1"
                aria-label={`Chọn ${r.domain ?? r.input}`}
                disabled={r.status !== "ok"}
                checked={ticked.has(r.id)}
                onChange={(e) => {
                  const next = new Set(ticked);
                  if (e.target.checked) next.add(r.id);
                  else next.delete(r.id);
                  setTicked(next);
                }}
              />
              <div className="min-w-0 flex-1">
                <p className="truncate">
                  <span className="font-medium">{r.domain ?? r.input}</span>
                  {r.title ? <span className="ml-2 text-xs text-muted-foreground">{r.title}</span> : null}
                </p>
                <p className="text-xs text-muted-foreground">
                  <span className={cn("mr-1 font-medium", st.tone)}>{st.label}</span>
                  {r.status === "queued" ? <Loader2 className="mr-1 inline size-3 animate-spin" /> : null}
                  {r.reason}
                  {r.query ? ` · tìm thấy với "${r.query}"` : ""}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
      {usable.length ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" variant="ghost" onClick={() => setTicked(new Set(usable.map((r) => r.id)))}>
            Chọn tất cả site dùng được
          </Button>
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={trusted} onChange={(e) => setTrusted(e.target.checked)} /> Đánh dấu &quot;tin cậy&quot; (ưu tiên khi research; chế độ chặt không bắt xác nhận lại)
          </label>
          <Button size="sm" disabled={pending || !ticked.size} onClick={() => run(() => addCheckedSitesAction([...ticked], trusted))}>
            Thêm {ticked.size || ""} site đã chọn vào thư viện
          </Button>
          <Button size="sm" variant="outline" disabled={pending || !ticked.size} onClick={() => run(() => dismissChecksAction([...ticked]))}>
            Bỏ các site đã chọn
          </Button>
        </div>
      ) : null}
      {msg ? <p className={msg.ok ? "text-success" : "text-destructive"}>{msg.message}</p> : null}
    </div>
  );
}

/** "Nhập hàng loạt nguồn": paste one address per line; the worker checks each; the owner ticks what to add. */
export function BulkSourceImport({ rows, busy }: { rows: CheckRow[]; busy: boolean }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="space-y-3">
      <AutoRefresh active={busy || rows.some((r) => r.status === "queued")} />
      <Textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder={"vnexpress.net\nhttps://example.vn/blog\n..."} className="font-mono text-xs" aria-label="Danh sách website, mỗi dòng một địa chỉ" />
      <div className="flex items-center gap-3">
        <Button
          size="sm"
          disabled={pending || !text.trim()}
          onClick={() =>
            start(async () => {
              const r = await checkSourcesAction(text);
              setMsg(r);
              if (r.ok) setText("");
              router.refresh();
            })
          }
        >
          {pending ? <Loader2 className="animate-spin" /> : null}
          Kiểm tra các địa chỉ
        </Button>
        <p className="text-xs text-muted-foreground">Mỗi dòng một địa chỉ, tối đa 50. App kiểm tra robots.txt, sitemap hoặc RSS và ngôn ngữ; chưa thêm gì vào thư viện.</p>
      </div>
      {msg ? <p className={cn("text-sm", msg.ok ? "text-success" : "text-destructive")}>{msg.message}</p> : null}
      <SourceCheckList rows={rows} />
    </div>
  );
}
