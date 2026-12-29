"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, CircleX, ExternalLink, History, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { refreshImageCandidates } from "@/features/images/actions";
import { SlotCard } from "@/features/images/ui/slot-card";
import { acknowledgeSocialFactAction, addSocialImageAction, removeSocialImageAction, restoreSocialAction, type SocialActionResult } from "../actions";
import { useVocab } from "@/features/workspace/vocab-context";
import type { SocialEditorData } from "../queries";

const TABS = [
  { id: "check", label: "Kiểm tra" },
  { id: "images", label: "Ảnh" },
  { id: "facts", label: "Dữ kiện" },
  { id: "versions", label: "Phiên bản" },
] as const;

type Notify = (r: SocialActionResult) => void;

export function SocialSidePanel({ data, dirty, onNotify }: { data: SocialEditorData; dirty: boolean; onNotify: Notify }) {
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("check");
  const pendingFacts = data.facts.filter((f) => f.needsCheck && !f.acknowledgedAt).length;
  const pendingImages = data.item.postKind === "photo" ? data.slots.filter((s) => s.status !== "approved").length : 0;
  return (
    <aside className="rounded-xl border bg-card" aria-label="Bảng phụ">
      <div className="flex border-b" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn("flex-1 border-b-2 px-2 py-2.5 text-xs font-medium transition-colors", tab === t.id ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}
          >
            {t.label}
            {t.id === "check" && data.check?.failed ? <span className="ml-1 rounded bg-destructive/10 px-1 text-destructive">{data.check.failed}</span> : null}
            {t.id === "facts" && pendingFacts ? <span className="ml-1 rounded bg-warning-tint px-1 text-warning">{pendingFacts}</span> : null}
            {t.id === "images" && pendingImages ? <span className="ml-1 rounded bg-warning-tint px-1 text-warning">{pendingImages}</span> : null}
          </button>
        ))}
      </div>
      <div className="max-h-[calc(100vh-12rem)] overflow-y-auto p-4">
        {tab === "check" ? <CheckTab data={data} dirty={dirty} /> : null}
        {tab === "images" ? <ImagesTab data={data} onNotify={onNotify} /> : null}
        {tab === "facts" ? <FactsTab data={data} onNotify={onNotify} /> : null}
        {tab === "versions" ? <VersionsTab data={data} dirty={dirty} onNotify={onNotify} /> : null}
      </div>
    </aside>
  );
}

function CheckTab({ data, dirty }: { data: SocialEditorData; dirty: boolean }) {
  const check = data.check;
  if (!check) return <p className="text-sm text-muted-foreground">Chưa kiểm tra. Viết bài hoặc bấm Lưu để chạy kiểm tra.</p>;
  const icon = { pass: CheckCircle2, warn: AlertTriangle, fail: CircleX };
  const tone = { pass: "text-success", warn: "text-warning", fail: "text-destructive" };
  const label = { pass: "Đạt", warn: "Lưu ý", fail: "Lỗi" };
  return (
    <div className="space-y-3">
      <p className="text-sm">
        <span className="text-lg font-semibold">
          {check.passed}/{check.total}
        </span>{" "}
        mục đạt{check.failed ? <span className="ml-1 text-destructive">· {check.failed} lỗi</span> : null}
        {typeof check.chars === "number" ? <span className="ml-1 text-muted-foreground">· {check.chars} ký tự</span> : null}
      </p>
      <p className="text-xs text-muted-foreground">Chỉ kiểm tra bằng code, không dùng AI. Còn lỗi thì chưa duyệt được.</p>
      {dirty ? <p className="text-xs text-warning">Có thay đổi chưa lưu; kết quả bên dưới là của lần lưu trước.</p> : null}
      <ul className="space-y-2">
        {check.results.map((r) => {
          const Icon = icon[r.level];
          return (
            <li key={r.id} className="flex gap-2 text-sm">
              <Icon className={cn("mt-0.5 size-4 shrink-0", tone[r.level])} aria-hidden />
              <div className="min-w-0">
                <p>
                  <span className={cn("mr-1 text-xs font-semibold", tone[r.level])}>{label[r.level]}</span>
                  {r.label}
                </p>
                <p className="break-words text-xs text-muted-foreground">{r.detail}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ImagesTab({ data, onNotify }: { data: SocialEditorData; onNotify: Notify }) {
  const vocab = useVocab();
  const router = useRouter();
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<SocialActionResult | { ok: boolean; message?: string }>) =>
    start(async () => {
      const r = await fn();
      onNotify({ ok: r.ok, message: r.message ?? "" });
      router.refresh();
    });
  if (data.item.postKind !== "photo") return <p className="text-sm text-muted-foreground">Bài {data.item.postKind === "link" ? "kèm link" : "chữ"} không có ảnh từ kho. Đổi sang &quot;Bài có ảnh&quot; để thêm ảnh.</p>;
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        1 đến 4 ảnh từ kho ảnh. {data.item.format === "khoanh_khac" ? vocab.socialMomentImages : vocab.socialOtherImages} Chọn ảnh, kiểm tra alt rồi duyệt.
      </p>
      {data.slots.map((s) => (
        <div key={s.id} className="space-y-1">
          <SlotCard slot={s} compact />
          <Button size="xs" variant="ghost" disabled={pending} onClick={() => run(() => removeSocialImageAction(data.item.id, s.id))}>
            <Trash2 /> Bỏ vị trí này
          </Button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={pending || data.slots.length >= 4} onClick={() => run(() => addSocialImageAction(data.item.id))}>
          <Plus /> Thêm ảnh
        </Button>
        <Button size="sm" variant="ghost" disabled={pending || !data.slots.length} onClick={() => run(() => refreshImageCandidates(data.item.id))}>
          Tìm lại ứng viên
        </Button>
      </div>
    </div>
  );
}

function FactsTab({ data, onNotify }: { data: SocialEditorData; onNotify: Notify }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  if (!data.facts.length) return <p className="text-sm text-muted-foreground">Bài chưa dùng thẻ dữ kiện nào.</p>;
  const ack = (id: number) =>
    start(async () => {
      const r = await acknowledgeSocialFactAction(data.item.id, id);
      if (!r.ok) onNotify(r);
      router.refresh();
    });
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        {data.facts.length} thẻ được dùng · {data.facts.filter((f) => f.needsCheck).length} cần kiểm tra. Kiểm tra với nguồn rồi bấm &quot;Đã kiểm tra&quot;.
      </p>
      <ul className="space-y-2">
        {data.facts.map((f) => (
          <li key={f.id} className={cn("rounded-lg border p-2.5 text-sm", f.needsCheck && !f.acknowledgedAt && "border-warning/40 bg-warning-tint/50")}>
            <p>
              <span className="mr-1 rounded bg-seo-tint px-1 text-[11px] text-seo">[[fc:{f.id}]]</span>
              {f.text}
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <a href={f.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 underline">
                {f.domain} <ExternalLink className="size-3" />
              </a>
              {f.needsCheck ? (
                f.acknowledgedAt ? (
                  <span className="text-success">Đã kiểm tra</span>
                ) : (
                  <Button size="xs" variant="outline" className="ml-auto" disabled={pending} onClick={() => ack(f.id)}>
                    Đã kiểm tra
                  </Button>
                )
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

const REASONS: Record<string, string> = { draft: "Bản nháp AI", rewrite: "AI viết lại", manual: "Chủ lưu", restore: "Khôi phục" };

function VersionsTab({ data, dirty, onNotify }: { data: SocialEditorData; dirty: boolean; onNotify: Notify }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const restore = (id: number) => {
    if (!confirm(dirty ? "Có thay đổi chưa lưu sẽ mất. Khôi phục phiên bản này?" : "Khôi phục phiên bản này thành bài hiện tại?")) return;
    start(async () => {
      const r = await restoreSocialAction(data.item.id, id);
      onNotify(r);
      if (r.ok) window.location.reload();
      else router.refresh();
    });
  };
  if (!data.versions.length) return <p className="text-sm text-muted-foreground">Chưa có phiên bản nào.</p>;
  return (
    <ul className="space-y-2">
      {data.versions.map((v, i) => (
        <li key={v.id} className="flex items-center gap-2 rounded-lg border p-2.5 text-sm">
          <History className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <div className="min-w-0 flex-1">
            <p>
              {REASONS[v.reason] ?? v.reason}
              {i === 0 ? <span className="ml-1 text-xs text-muted-foreground">(hiện tại)</span> : null}
            </p>
            <p className="text-xs text-muted-foreground">
              {v.author === "ai" ? "AI" : "Chủ"} · {new Date(v.createdAt).toLocaleString("vi-VN")}
            </p>
          </div>
          {i > 0 ? (
            <Button size="xs" variant="outline" disabled={pending} onClick={() => restore(v.id)}>
              Khôi phục
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
