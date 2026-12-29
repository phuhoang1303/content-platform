"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronRight, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { SiteStatus } from "@/lib/db/schema";
import { addSiteAction, reindexSite, reindexStale, saveSiteSettings, setSiteStatus } from "../actions";
import type { SiteRow } from "../queries";

const STATUS_LABELS: Record<SiteStatus, string> = { trusted: "Tin cậy", pending: "Chờ duyệt", blocked: "Đã chặn" };
const ORIGIN_LABELS = { auto: "tự thêm", manual: "thủ công", seed: "mặc định" } as const;
const FILTERS: (SiteStatus | "all")[] = ["all", "trusted", "pending", "blocked"];

export function LibraryClient({
  sites,
  counts,
  total,
  articles,
  filter,
  weekParam,
}: {
  sites: SiteRow[];
  counts: Record<SiteStatus, number>;
  total: number;
  articles: number;
  filter: SiteStatus | "all";
  weekParam: string;
}) {
  const router = useRouter();
  const [domain, setDomain] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const indexing = sites.some((s) => s.indexing);

  // Refresh every 3 s while any site is being indexed.
  useEffect(() => {
    if (!indexing) return;
    const t = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(t);
  }, [indexing, router]);

  const run = (fn: () => Promise<{ ok: boolean; message?: string }>) =>
    start(async () => {
      const r = await fn();
      if (r.message || !r.ok) setMsg({ ok: r.ok, text: r.message ?? "Không thực hiện được." });
      router.refresh();
    });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Thư viện nguồn</CardTitle>
        <CardDescription>
          {total} site · {counts.trusted} tin cậy · {counts.pending} chờ duyệt · {counts.blocked} đã chặn · {articles.toLocaleString("vi-VN")} bài đã lập
          chỉ mục. Research tìm trong thư viện trước, chỉ gọi Tavily khi thiếu. Chỉ lưu URL, tiêu đề, ngày; không lưu nội dung bài.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                const r = await addSiteAction(domain);
                if (r.ok) setDomain("");
                return r;
              });
            }}
          >
            <Input value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="vd: foody.vn" aria-label="Tên miền cần thêm" className="w-56" />
            <Button type="submit" variant="outline" disabled={pending || !domain.trim()}>
              Thêm site
            </Button>
          </form>
          <Button variant="outline" disabled={pending} onClick={() => run(reindexStale)}>
            <RefreshCw />
            Lập chỉ mục các site cũ
          </Button>
          <nav className="ml-auto flex gap-1 text-sm" aria-label="Lọc theo trạng thái">
            {FILTERS.map((f) => (
              <Link
                key={f}
                href={`/research?view=library&status=${f}${weekParam}`}
                className={`rounded-full border px-3 py-1 ${filter === f ? "bg-primary text-primary-foreground" : "bg-card hover:bg-muted"}`}
              >
                {f === "all" ? `Tất cả (${total})` : `${STATUS_LABELS[f]} (${counts[f]})`}
              </Link>
            ))}
          </nav>
        </div>
        {msg ? <p className={`text-sm ${msg.ok ? "text-success" : "text-destructive"}`}>{msg.text}</p> : null}

        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Site</th>
                <th className="px-3 py-2 font-medium">Trạng thái</th>
                <th className="px-3 py-2 text-right font-medium">Bài</th>
                <th className="px-3 py-2 text-right font-medium">Nguồn đã dùng</th>
                <th className="px-3 py-2 font-medium">Lập chỉ mục</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {sites.map((s) => (
                <SiteRowView key={s.id} s={s} busy={pending} onRun={run} />
              ))}
              {sites.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                    Chưa có site nào.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}

function SiteRowView({
  s,
  busy,
  onRun,
}: {
  s: SiteRow;
  busy: boolean;
  onRun: (fn: () => Promise<{ ok: boolean; message?: string }>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [include, setInclude] = useState(s.includePaths);
  const [exclude, setExclude] = useState(s.excludePaths);
  const [sitemap, setSitemap] = useState(s.sitemapUrl ?? "");
  const [rss, setRss] = useState(s.rssUrl ?? "");

  return (
    <>
      <tr className={s.status === "blocked" ? "text-muted-foreground" : ""} data-site={s.domain}>
        <td className="px-3 py-2">
          <button type="button" className="flex items-center gap-1 text-left" onClick={() => setOpen((o) => !o)} aria-label={`Cài đặt ${s.domain}`}>
            {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
            <span className="font-medium">{s.domain}</span>
          </button>
          <span className="ml-5 text-xs text-muted-foreground">{ORIGIN_LABELS[s.origin]}</span>
        </td>
        <td className="px-3 py-2">
          <select
            aria-label={`Trạng thái ${s.domain}`}
            className="h-7 rounded-md border border-input bg-transparent px-1.5 text-xs"
            value={s.status}
            disabled={busy}
            onChange={(e) => onRun(() => setSiteStatus(s.id, e.target.value))}
          >
            {(Object.keys(STATUS_LABELS) as SiteStatus[]).map((st) => (
              <option key={st} value={st}>
                {STATUS_LABELS[st]}
              </option>
            ))}
          </select>
        </td>
        <td className="px-3 py-2 text-right tabular-nums">{s.articlesCount.toLocaleString("vi-VN")}</td>
        <td className="px-3 py-2 text-right tabular-nums">{s.sourcesCount}</td>
        <td className="px-3 py-2 text-xs">
          {s.indexing ? (
            <span className="flex items-center gap-1 text-muted-foreground">
              <Loader2 className="size-3 animate-spin" /> Đang lập chỉ mục
            </span>
          ) : s.lastIndexedAt ? (
            new Date(s.lastIndexedAt).toLocaleString("vi-VN", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
          ) : (
            <span className="text-muted-foreground">Chưa</span>
          )}
          {s.indexError ? (
            <span className="block max-w-56 truncate text-destructive" title={s.indexError}>
              {s.indexError}
            </span>
          ) : null}
        </td>
        <td className="px-3 py-2 text-right">
          <Button size="xs" variant="ghost" disabled={busy || s.indexing || s.status === "blocked"} onClick={() => onRun(() => reindexSite(s.id))}>
            <RefreshCw />
            Lập chỉ mục lại
          </Button>
        </td>
      </tr>
      {open ? (
        <tr className="bg-muted/30">
          <td colSpan={6} className="px-3 py-3">
            <div className="grid gap-3 md:grid-cols-2">
              <label className="text-xs">
                Chỉ lấy đường dẫn (mỗi dòng một mẫu, dùng *; để trống = tự nhận diện bài viết)
                <Textarea rows={3} value={include} onChange={(e) => setInclude(e.target.value)} placeholder="/blog/*" className="mt-1 text-xs" />
              </label>
              <label className="text-xs">
                Bỏ qua đường dẫn
                <Textarea rows={3} value={exclude} onChange={(e) => setExclude(e.target.value)} placeholder="/khuyen-mai/*" className="mt-1 text-xs" />
              </label>
              <label className="text-xs">
                Sitemap (tuỳ chọn, để trống = tự tìm)
                <Input value={sitemap} onChange={(e) => setSitemap(e.target.value)} className="mt-1 h-7 text-xs" />
              </label>
              <label className="text-xs">
                RSS/Atom (tuỳ chọn)
                <Input value={rss} onChange={(e) => setRss(e.target.value)} className="mt-1 h-7 text-xs" />
              </label>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="mt-2"
              disabled={busy}
              onClick={() => onRun(() => saveSiteSettings(s.id, { includePaths: include, excludePaths: exclude, sitemapUrl: sitemap, rssUrl: rss }))}
            >
              Lưu cài đặt site
            </Button>
          </td>
        </tr>
      ) : null}
    </>
  );
}
