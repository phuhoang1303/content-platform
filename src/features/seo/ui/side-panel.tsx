"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, CircleX, ExternalLink, History } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { SeoBrief } from "@/lib/seo/brief";
import type { SeoCheck } from "@/lib/seo/check";
import { acknowledgeAction, expertReviewedAction, redraftAction, removeImagePositionAction, restoreAction, saveBriefAction, type SeoActionResult } from "../actions";
import type { EditorData } from "../queries";
import { addCoverSlotAction, refreshImageCandidates, suggestImagePositions } from "@/features/images/actions";
import { SlotCard } from "@/features/images/ui/slot-card";
import { useVocab } from "@/features/workspace/vocab-context";
import { LOCAL_TEXT } from "@/lib/industry";

const TABS = [
  { id: "check", label: "Kiểm tra SEO" },
  { id: "images", label: "Ảnh" },
  { id: "brief", label: "Brief" },
  { id: "facts", label: "Dữ kiện" },
  { id: "versions", label: "Phiên bản" },
] as const;

type Notify = (r: SeoActionResult) => void;

export function SidePanel({
  data,
  dirty,
  onNotify,
  onJob,
  focusSlot,
}: {
  data: EditorData;
  dirty: boolean;
  onNotify: Notify;
  onJob: (id: number) => void;
  /** Set by "Đổi ảnh" on an image block: open the Ảnh tab at that position. */
  focusSlot?: { key: string; n: number } | null;
}) {
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("check");
  const pendingFacts = data.facts.filter((f) => f.needsCheck && !f.acknowledgedAt).length;
  const pendingImages = data.slots.filter((s) => s.status !== "approved").length;
  useEffect(() => {
    if (!focusSlot) return;
    setTab("images");
    const t = setTimeout(() => document.getElementById(`slot-${focusSlot.key}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 50);
    return () => clearTimeout(t);
  }, [focusSlot]);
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
            className={cn(
              "flex-1 border-b-2 px-2 py-2.5 text-xs font-medium transition-colors",
              tab === t.id ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
            {t.id === "facts" && pendingFacts ? <span className="ml-1 rounded bg-warning-tint px-1 text-warning">{pendingFacts}</span> : null}
            {t.id === "images" && pendingImages ? <span className="ml-1 rounded bg-warning-tint px-1 text-warning">{pendingImages}</span> : null}
          </button>
        ))}
      </div>
      <div className="max-h-[calc(100vh-12rem)] overflow-y-auto p-4">
        {tab === "check" ? <CheckTab check={data.check} dirty={dirty} itemId={data.item.id} onNotify={onNotify} /> : null}
        {tab === "images" ? <ImagesTab dirty={dirty} data={data} onNotify={onNotify} /> : null}
        {tab === "brief" ? <BriefTab data={data} onNotify={onNotify} onJob={onJob} /> : null}
        {tab === "facts" ? <FactsTab data={data} onNotify={onNotify} /> : null}
        {tab === "versions" ? <VersionsTab data={data} dirty={dirty} onNotify={onNotify} /> : null}
      </div>
    </aside>
  );
}

function ImagesTab({ data, dirty, onNotify }: { data: EditorData; dirty: boolean; onNotify: Notify }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok: boolean; message?: string }>) =>
    start(async () => {
      const r = await fn();
      onNotify({ ok: r.ok, message: r.message ?? "" });
      router.refresh();
    });
  const hasCover = data.slots.some((s) => s.role === "cover");
  const busy = Boolean(data.writing);
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        AI chỉ gợi ý vị trí và mục đích ảnh; app chọn ứng viên từ Thư viện ảnh. Bạn chọn, sửa alt và duyệt. Chưa duyệt hết ảnh thì chưa xuất bản được.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={pending || busy} onClick={() => run(() => suggestImagePositions(data.item.id))}>
          {data.slots.length ? "Gợi ý lại vị trí ảnh" : "Gợi ý vị trí ảnh"}
        </Button>
        {data.slots.length ? (
          <Button size="sm" variant="ghost" disabled={pending || busy} onClick={() => run(() => refreshImageCandidates(data.item.id))}>
            Tìm lại ứng viên
          </Button>
        ) : null}
        {!hasCover ? (
          <Button size="sm" variant="ghost" disabled={pending || busy} onClick={() => run(() => addCoverSlotAction(data.item.id))}>
            Thêm ảnh bìa
          </Button>
        ) : null}
      </div>
      {data.imageBlockers.length ? (
        <ul className="space-y-0.5 rounded-lg bg-warning-tint px-3 py-2 text-xs text-warning">
          {data.imageBlockers.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
      ) : (
        <p className="rounded-lg bg-success-tint px-3 py-2 text-xs text-success">Ảnh đã duyệt đủ.</p>
      )}
      {data.slots.map((s) => (
        <div key={`${s.id}-${s.selected?.id ?? 0}-${s.alt}`} id={`slot-${s.slotKey}`}>
          <SlotCard slot={s} compact />
          {s.role === "body" ? (
            <div className="mt-1 flex flex-wrap items-center gap-2">
              {s.status === "no_candidates" ? <p className="text-xs text-warning">Không có ảnh phù hợp: thêm ảnh vào thư viện rồi bấm &quot;Tìm lại ứng viên&quot;, hoặc bỏ vị trí này.</p> : null}
              <Button
                size="sm"
                variant="ghost"
                className="text-destructive"
                disabled={pending || busy || dirty}
                title={dirty ? "Lưu bài trước" : "Xóa vị trí ảnh này khỏi bài (lưu thành phiên bản mới)"}
                onClick={() => {
                  if (!confirm(`Bỏ vị trí "${s.label}" khỏi bài? Bài được lưu thành phiên bản mới; bài đã duyệt sẽ cần duyệt lại.`)) return;
                  run(() => removeImagePositionAction(s.id));
                }}
              >
                Bỏ vị trí ảnh này
              </Button>
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function CheckTab({ check, dirty, itemId, onNotify }: { check: SeoCheck | null; dirty: boolean; itemId: number; onNotify: Notify }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  if (!check) return <p className="text-sm text-muted-foreground">Chưa kiểm tra. Bấm Lưu để chạy kiểm tra SEO.</p>;
  const icon = { pass: CheckCircle2, warn: AlertTriangle, fail: CircleX };
  const tone = { pass: "text-success", warn: "text-warning", fail: "text-destructive" };
  const label = { pass: "Đạt", warn: "Lưu ý", fail: "Lỗi" };
  return (
    <div className="space-y-3">
      <p className="text-sm">
        <span className="text-lg font-semibold">
          {check.passed}/{check.total}
        </span>{" "}
        mục đạt
        {check.failed ? <span className="ml-1 text-destructive">· {check.failed} lỗi</span> : null}
      </p>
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
                <p className="text-xs text-muted-foreground">{r.detail}</p>
                {r.id === "expert_review" && r.level === "fail" ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-1.5"
                    disabled={pending || dirty}
                    title={dirty ? "Lưu bài trước" : undefined}
                    onClick={() => {
                      if (!confirm("Xác nhận một người có chuyên môn đã đọc đúng bản đang lưu này? Sửa bài sau đó sẽ cần xem lại.")) return;
                      start(async () => {
                        onNotify(await expertReviewedAction(itemId));
                        router.refresh();
                      });
                    }}
                  >
                    Chuyên gia đã xem
                  </Button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-muted-foreground">Kiểm tra lúc {new Date(check.checkedAt).toLocaleString("vi-VN")}.</p>
    </div>
  );
}

const lines = (v: string) => v.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

function outlineText(b: SeoBrief) {
  return b.outline.map((o) => [`## ${o.h2}`, ...o.h3.map((h) => `### ${h}`)].join("\n")).join("\n");
}

function parseOutline(text: string): SeoBrief["outline"] {
  const out: SeoBrief["outline"] = [];
  for (const l of lines(text)) {
    if (l.startsWith("###")) out.at(-1)?.h3.push(l.replace(/^#+\s*/, ""));
    else out.push({ h2: l.replace(/^#+\s*/, ""), h3: [] });
  }
  return out;
}

function BriefTab({ data, onNotify, onJob }: { data: EditorData; onNotify: Notify; onJob: (id: number) => void }) {
  const router = useRouter();
  const b = data.brief;
  const [editing, setEditing] = useState(false);
  const formatNames = LOCAL_TEXT[useVocab().local ? "on" : "off"].formatNames;
  const [pending, start] = useTransition();
  const [form, setForm] = useState(() =>
    b
      ? {
          search_intent: b.search_intent,
          format: b.format,
          secondary: b.secondary_keywords.join("\n"),
          outline: outlineText(b),
          questions: b.reader_questions.join("\n"),
          brand: b.brand_details.join("\n"),
          links: b.internal_links.map((l) => `${l.path} | ${l.anchor}`).join("\n"),
        }
      : null,
  );
  if (!b || !form) return <p className="text-sm text-muted-foreground">Chưa có brief. Bấm &quot;Viết bài&quot; ở Kế hoạch tuần.</p>;

  const save = () =>
    start(async () => {
      const r = await saveBriefAction(data.item.id, {
        ...b,
        search_intent: form.search_intent,
        format: form.format,
        secondary_keywords: lines(form.secondary),
        outline: parseOutline(form.outline),
        reader_questions: lines(form.questions),
        brand_details: lines(form.brand),
        internal_links: lines(form.links).map((l) => {
          const [path, ...rest] = l.split("|");
          return { path: path.trim(), anchor: rest.join("|").trim() };
        }),
      });
      onNotify(r);
      if (r.ok) {
        setEditing(false);
        router.refresh();
      }
    });

  const redraft = () => {
    if (!confirm("Viết lại toàn bài từ brief? Bài hiện tại vẫn được giữ trong mục Phiên bản.")) return;
    start(async () => {
      const r = await redraftAction(data.item.id);
      onNotify(r);
      if (r.ok && r.jobId) onJob(r.jobId);
    });
  };

  if (editing) {
    const field = (label: string, key: keyof typeof form, rows = 3) => (
      <label className="block text-xs">
        {label}
        <Textarea rows={rows} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} className="mt-1 text-xs" />
      </label>
    );
    return (
      <div className="space-y-3">
        {field("Ý định tìm kiếm", "search_intent", 2)}
        <label className="block text-xs">
          Định dạng
          <select value={form.format} onChange={(e) => setForm({ ...form, format: e.target.value as SeoBrief["format"] })} className="mt-1 h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm">
            {(["listicle", "review", "guide", "explainer"] as const).map((f) => (
              <option key={f} value={f}>
                {formatNames[f]}
              </option>
            ))}
          </select>
        </label>
        {field("Từ khoá phụ (mỗi dòng một từ)", "secondary")}
        {field("Dàn ý (## H2, ### H3)", "outline", 8)}
        {field("Câu hỏi người đọc", "questions", 4)}
        {field("Chi tiết thương hiệu (chỉ từ Brand Profile)", "brand")}
        {field("Link nội bộ (đường dẫn | chữ gắn link)", "links")}
        <div className="flex gap-2">
          <Button size="sm" onClick={save} disabled={pending}>
            Lưu brief
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setEditing(false)} disabled={pending}>
            Huỷ
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 text-sm">
      <p>
        <span className="text-xs text-muted-foreground">Ý định: </span>
        {b.search_intent}
      </p>
      <p>
        <span className="text-xs text-muted-foreground">Định dạng: </span>
        {b.format} · <span className="text-xs text-muted-foreground">Từ khoá phụ:</span> {b.secondary_keywords.join(", ") || "-"}
      </p>
      <div>
        <p className="text-xs text-muted-foreground">Dàn ý</p>
        <ol className="mt-1 list-decimal space-y-1 pl-5">
          {b.outline.map((o, i) => (
            <li key={i}>
              {o.h2}
              {o.h3.length ? <ul className="list-disc pl-4 text-xs text-muted-foreground">{o.h3.map((h, j) => <li key={j}>{h}</li>)}</ul> : null}
            </li>
          ))}
        </ol>
      </div>
      {b.reader_questions.length ? (
        <div>
          <p className="text-xs text-muted-foreground">Câu hỏi người đọc</p>
          <ul className="mt-1 list-disc pl-5 text-xs">{b.reader_questions.map((q, i) => <li key={i}>{q}</li>)}</ul>
        </div>
      ) : null}
      <p className="text-xs">
        <span className="text-muted-foreground">Link nội bộ: </span>
        {b.internal_links.length ? b.internal_links.map((l) => `${l.anchor} (${l.path})`).join(", ") : "chưa có (cấu hình trong Cài đặt › Website)"}
      </p>
      <div className="flex flex-wrap gap-2 pt-1">
        <Button size="sm" variant="outline" onClick={() => setEditing(true)} disabled={pending || Boolean(data.writing)}>
          Sửa brief
        </Button>
        <Button size="sm" variant="outline" onClick={redraft} disabled={pending || Boolean(data.writing)}>
          Viết lại từ brief
        </Button>
      </div>
    </div>
  );
}

function FactsTab({ data, onNotify }: { data: EditorData; onNotify: Notify }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [filter, setFilter] = useState("");
  if (!data.facts.length) return <p className="text-sm text-muted-foreground">Bài chưa dùng thẻ dữ kiện nào.</p>;
  const shown = data.facts.filter((f) => !filter || f.text.toLowerCase().includes(filter.toLowerCase()));
  const ack = (id: number) =>
    start(async () => {
      const r = await acknowledgeAction(data.item.id, id);
      if (!r.ok) onNotify(r);
      router.refresh();
    });
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        {data.facts.length} thẻ được dùng · {data.facts.filter((f) => f.needsCheck).length} cần kiểm tra (giá, giờ, địa chỉ...). Kiểm tra với nguồn rồi bấm &quot;Đã kiểm tra&quot;.
      </p>
      <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Lọc dữ kiện" aria-label="Lọc dữ kiện" className="h-7 text-xs" />
      <ul className="space-y-2">
        {shown.map((f) => (
          <li key={f.id} className={cn("rounded-lg border p-2.5 text-sm", f.needsCheck && !f.acknowledgedAt && "border-warning/40 bg-warning-tint/50")}>
            <p>
              <span className="mr-1 rounded bg-seo-tint px-1 text-[11px] text-seo">nguồn {f.id}</span>
              {f.text}
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <a href={f.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 underline">
                {f.domain} <ExternalLink className="size-3" />
              </a>
              {f.fetchedAt ? <span>lấy {new Date(f.fetchedAt).toLocaleDateString("vi-VN")}</span> : null}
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

const REASONS: Record<string, string> = { brief: "Brief", draft: "Bản nháp AI", revise: "AI sửa theo kiểm tra", rewrite: "Viết lại đoạn", manual: "Chủ lưu", restore: "Khôi phục", images: "Vị trí ảnh" };

function VersionsTab({ data, dirty, onNotify }: { data: EditorData; dirty: boolean; onNotify: Notify }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const restore = (id: number) => {
    if (!confirm(dirty ? "Có thay đổi chưa lưu sẽ mất. Khôi phục phiên bản này?" : "Khôi phục phiên bản này thành bài hiện tại?")) return;
    start(async () => {
      const r = await restoreAction(data.item.id, id);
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
