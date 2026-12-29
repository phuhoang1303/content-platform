"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCheck } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { ImageSlotStatus } from "@/lib/db/schema";
import type { ArticleSlots } from "@/lib/images/queue";
import { StatusBadge } from "@/features/seo/ui/status-badge";
import { approveImageSlots } from "../actions";
import { SLOT_STATUS_LABELS } from "../labels";
import { SlotCard } from "./slot-card";

const FILTERS: (ImageSlotStatus | "all")[] = ["all", "no_candidates", "candidates", "selected", "approved"];

export function ImageQueue({ articles, filter, counts }: { articles: ArticleSlots[]; filter: ImageSlotStatus | "all"; counts: Record<ImageSlotStatus, number> }) {
  const router = useRouter();
  const selectedIds = articles.flatMap((a) => a.slots.filter((s) => s.status === "selected" && s.alt.trim() && s.selected?.usable).map((s) => s.id));
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const ids = [...checked].filter((id) => selectedIds.includes(id));

  const toggle = (id: number, v: boolean) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (v) next.add(id);
      else next.delete(id);
      return next;
    });

  const approve = (list: number[]) =>
    start(async () => {
      const r = await approveImageSlots(list);
      setMsg({ ok: r.ok, text: r.message ?? "" });
      setChecked(new Set());
      router.refresh();
    });

  const total = Object.values(counts).reduce((a, b) => a + b, 0);

  return (
    <>
      <PageHeader
        title="Ảnh"
        description="Các vị trí ảnh của mọi bài chưa đăng. App gợi ý ảnh từ Thư viện ảnh; bạn chọn, sửa alt và duyệt."
        action={
          <Button onClick={() => approve(ids.length ? ids : selectedIds)} disabled={pending || selectedIds.length === 0}>
            <CheckCheck className="size-4" /> {ids.length ? `Duyệt ${ids.length} ảnh đã đánh dấu` : `Duyệt tất cả ảnh đã chọn (${selectedIds.length})`}
          </Button>
        }
      />
      {msg?.text ? <p className={`mb-3 text-sm ${msg.ok ? "text-success" : "text-destructive"}`}>{msg.text}</p> : null}
      <div className="mb-4 flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Link
            key={f}
            href={f === "all" ? "/anh" : `/anh?status=${f}`}
            className={`rounded-full border px-3 py-1 text-xs ${filter === f ? "border-primary bg-accent text-primary" : "bg-card hover:bg-muted"}`}
          >
            {f === "all" ? `Tất cả (${total})` : `${SLOT_STATUS_LABELS[f]} (${counts[f]})`}
          </Link>
        ))}
      </div>
      {articles.length === 0 ? (
        <p className="rounded-xl border border-dashed bg-card px-6 py-12 text-center text-sm text-muted-foreground">
          {total === 0 ? "Chưa có vị trí ảnh nào. Viết bài mới, hoặc mở một bài SEO và bấm \"Gợi ý vị trí ảnh\"." : "Không có vị trí ảnh ở trạng thái này."}
        </p>
      ) : (
        <div className="space-y-4">
          {articles.map((a) => (
            <Card key={a.item.id}>
              <CardHeader className="flex flex-row flex-wrap items-center gap-3">
                <CardTitle className="text-base">
                  <Link href={`/${a.item.type === "social" ? "bai-social" : "bai-seo"}/${a.item.id}`} className="hover:underline">
                    {a.item.title}
                  </Link>
                </CardTitle>
                <StatusBadge status={a.item.status} />
                <span className="text-xs text-muted-foreground">Đăng {a.item.publishDate}</span>
              </CardHeader>
              <CardContent className="grid gap-3 lg:grid-cols-2">
                {a.slots.map((s) => (
                  <SlotCard key={`${s.id}-${s.selected?.id ?? 0}-${s.alt}`} slot={s} selectable checked={checked.has(s.id)} onCheck={(v) => toggle(s.id, v)} />
                ))}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
