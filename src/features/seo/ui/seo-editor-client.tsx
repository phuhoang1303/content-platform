"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ChevronLeft, Download, Globe, Loader2, Plus, Sparkles, Trash2 } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { formatWeekVi } from "@/lib/calendar/week";
import type { FaqEntry } from "@/lib/content/versions";
import { META_MAX, META_MIN, SLUG_MAX, TITLE_MAX } from "@/lib/seo/check";
import { useJobs, type JobState } from "@/features/jobs/use-job";
import { approveAction, markPublishedAction, publishAction, returnToDraftAction, rewriteAction, saveArticleAction, sendDraftAction, submitAction, type SeoActionResult } from "../actions";
import type { EditorData } from "../queries";
import { addImageSlotAction } from "@/features/images/actions";
import { ArticleEditor, type ArticleEditorHandle } from "./article-editor";
import { SlotContext } from "./image-slot-view";
import { PublishDialog } from "./publish-dialog";
import { ScheduleControls } from "./schedule-controls";
import { SidePanel } from "./side-panel";
import { StatusBadge } from "./status-badge";

const WRITING: Record<string, string> = {
  brief: "AI đang lập brief...",
  draft: "AI đang viết bản nháp (thường 1-2 phút)...",
  revise: "AI đang sửa theo kiểm tra SEO...",
  imageSlots: "AI đang gợi ý vị trí ảnh...",
};

function Counter({ value, min, max }: { value: number; min?: number; max: number }) {
  const ok = value <= max && (min === undefined || value >= min);
  return <span className={`text-xs tabular-nums ${ok ? "text-muted-foreground" : "text-destructive"}`}>{min !== undefined ? `${value} (${min}–${max})` : `${value}/${max}`}</span>;
}

type Rewrite = { jobId?: number; from: number; to: number; original: string; instruction: string; suggestion?: string };

export function SeoEditorClient({ data }: { data: EditorData }) {
  const router = useRouter();
  const editorRef = useRef<ArticleEditorHandle>(null);
  const [title, setTitle] = useState(data.snapshot.title);
  const [meta, setMeta] = useState(data.snapshot.metaDescription);
  const [slug, setSlug] = useState(data.snapshot.slug);
  const [faq, setFaq] = useState<FaqEntry[]>(data.snapshot.faq);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState<SeoActionResult | null>(null);
  const [rewrite, setRewrite] = useState<Rewrite | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [focusSlot, setFocusSlot] = useState<{ key: string; n: number } | null>(null);
  const slotContext = useMemo(() => ({ slots: data.slots, open: (key: string) => setFocusSlot((f) => ({ key, n: (f?.n ?? 0) + 1 })) }), [data.slots]);
  const [pending, start] = useTransition();

  // A new version from elsewhere (AI step, restore): show it unless the owner has unsaved edits.
  const latestVersion = data.versions[0]?.id ?? 0;
  useEffect(() => {
    if (dirty) return;
    setTitle(data.snapshot.title);
    setMeta(data.snapshot.metaDescription);
    setSlug(data.snapshot.slug);
    setFaq(data.snapshot.faq);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latestVersion]);

  const writing = data.writing;
  const readOnly = Boolean(writing);
  const markDirty = () => setDirty(true);

  const { track, isBusy } = useJobs(
    (job: JobState) => {
      if ((job.result as { text?: string } | null)?.text !== undefined && rewrite?.jobId === job.id) {
        if (job.status === "done") setRewrite((r) => (r ? { ...r, suggestion: (job.result as { text: string }).text } : r));
      }
      if (job.status === "failed") setMsg({ ok: false, message: job.error ?? "Job thất bại." });
      router.refresh();
    },
    data.rewritingJobId ? [data.rewritingJobId] : [],
  );

  // While a writing step runs, refresh until it finishes (the editor remounts on the new version).
  useEffect(() => {
    if (!writing) return;
    const t = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(t);
  }, [writing, router]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const pendingFacts = data.facts.filter((f) => f.needsCheck && !f.acknowledgedAt).length;
  const failed = data.check?.failed ?? 0;
  const status = data.item.status;
  const blockers = [
    status !== "in_review" && status !== "approved" ? "bài phải ở trạng thái Chờ duyệt" : null,
    failed ? `${failed} lỗi kiểm tra SEO` : null,
    pendingFacts ? `${pendingFacts} dữ kiện cần kiểm tra` : null,
    dirty ? "có thay đổi chưa lưu" : null,
  ].filter(Boolean) as string[];
  const imageBlocked = data.imageBlockers.length > 0;

  function run(fn: () => Promise<SeoActionResult>, after?: (r: SeoActionResult) => void) {
    setMsg(null);
    start(async () => {
      const r = await fn();
      setMsg(r);
      after?.(r);
      router.refresh();
    });
  }

  const save = () =>
    run(
      () =>
        saveArticleAction(data.item.id, {
          title,
          metaDescription: meta,
          slug,
          bodyMd: editorRef.current?.getMarkdown() ?? data.snapshot.bodyMd,
          faq: faq.filter((f) => f.q.trim() && f.a.trim()),
        }),
      (r) => r.ok && setDirty(false),
    );

  function startRewrite() {
    const sel = editorRef.current?.getSelection();
    if (!sel || !sel.markdown.trim()) return setMsg({ ok: false, message: "Chọn một đoạn trong bài trước." });
    setRewrite({ from: sel.from, to: sel.to, original: sel.markdown, instruction: "" });
  }

  function sendRewrite() {
    if (!rewrite) return;
    run(
      () => rewriteAction(data.item.id, rewrite.original, rewrite.instruction),
      (r) => {
        if (r.ok && r.jobId) {
          setRewrite({ ...rewrite, jobId: r.jobId });
          track(r.jobId);
        }
      },
    );
  }

  function applyRewrite() {
    if (!rewrite?.suggestion) return;
    const ok = editorRef.current?.replaceRange(rewrite.from, rewrite.to, rewrite.original, rewrite.suggestion);
    if (ok) {
      setDirty(true);
      setRewrite(null);
      setMsg({ ok: true, message: "Đã thay đoạn. Bấm Lưu để giữ thay đổi." });
    } else setMsg({ ok: false, message: "Đoạn gốc đã thay đổi; hãy chép đoạn gợi ý và dán thủ công." });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <Link href={data.weekStart ? `/bai-seo?week=${data.weekStart}` : "/bai-seo"} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ChevronLeft className="size-3.5" /> Bài SEO{data.weekStart ? ` / Tuần ${formatWeekVi(data.weekStart)}` : ""}
          </Link>
          <h1 className="mt-1 flex flex-wrap items-center gap-2 text-[22px] font-bold leading-tight">
            {title || data.item.topic} <StatusBadge status={status} />
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground">Từ khoá chính: {data.item.mainKeyword || "(chưa có)"}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant={dirty ? "default" : "outline"} onClick={save} disabled={pending || readOnly}>
            Lưu
          </Button>
          {status === "draft" ? (
            <Button variant="outline" onClick={() => run(() => submitAction(data.item.id))} disabled={pending || readOnly || dirty}>
              Gửi duyệt
            </Button>
          ) : null}
          {status === "approved" ? (
            <ScheduleControls
              itemId={data.item.id}
              status={status}
              scheduledAt={data.item.scheduledAt}
              scheduledLabel={data.item.scheduledLabel}
              missed={data.item.missed}
              disabled={dirty || readOnly}
              blockers={data.publishBlockers}
              onNotify={setMsg}
            />
          ) : null}
          {status === "in_review" || status === "approved" ? (
            <Button variant="outline" onClick={() => run(() => returnToDraftAction(data.item.id))} disabled={pending || readOnly}>
              Trả về nháp
            </Button>
          ) : null}
          {data.snapshot.bodyMd ? (
            <a
              href={`/api/export/${data.item.id}`}
              className={buttonVariants({ variant: "outline" })}
              aria-disabled={dirty || readOnly}
              onClick={(e) => {
                if (dirty || readOnly) {
                  e.preventDefault();
                  setMsg({ ok: false, message: dirty ? "Lưu bài trước khi xuất file." : "Đợi AI viết xong rồi xuất file." });
                }
              }}
            >
              <Download />
              Xuất file
            </a>
          ) : null}
          {data.publish.kind === "sanity" && ["in_review", "approved", "scheduled", "published"].includes(status) ? (
            <Button
              variant="outline"
              disabled={pending || dirty || readOnly || data.publish.missing.length > 0 || imageBlocked}
              title={data.publish.missing.length ? `Chưa cài đặt: ${data.publish.missing.join(", ")}` : imageBlocked ? `Ảnh: ${data.imageBlockers.join(" ")}` : "Gửi lên Sanity dạng bản nháp (không hiện công khai)"}
              onClick={() => run(() => sendDraftAction(data.item.id))}
            >
              Gửi bản nháp
            </Button>
          ) : null}
          {(status === "approved" || status === "scheduled") && data.publish.kind === "sanity" ? (
            <Button
              disabled={pending || dirty || data.publish.missing.length > 0 || imageBlocked}
              title={data.publish.missing.length ? `Chưa cài đặt: ${data.publish.missing.join(", ")}` : imageBlocked ? `Ảnh: ${data.imageBlockers.join(" ")}` : undefined}
              onClick={() => setPublishing(true)}
            >
              <Globe />
              {status === "scheduled" ? "Đăng ngay" : data.publish.isUpdate ? "Cập nhật trên website" : "Xuất bản"}
            </Button>
          ) : null}
          {status === "approved" && data.publish.missing.length > 0 ? (
            <Button
              variant="outline"
              disabled={pending || dirty}
              onClick={() => {
                const url = window.prompt("Đã đăng bài ở đâu? Dán URL bài trên website:", data.siteBaseUrl ? `${data.siteBaseUrl}/` : "https://");
                if (url) run(() => markPublishedAction(data.item.id, url));
              }}
            >
              Đánh dấu đã đăng
            </Button>
          ) : null}
          {status !== "approved" && status !== "published" && status !== "scheduled" ? (
            <Button onClick={() => run(() => approveAction(data.item.id))} disabled={pending || readOnly || blockers.length > 0}>
              Duyệt
            </Button>
          ) : null}
        </div>
      </div>

      {writing ? (
        <p className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm">
          <Loader2 className="size-4 animate-spin" /> {WRITING[writing] ?? "AI đang viết..."} Bài sẽ tự cập nhật khi xong.
        </p>
      ) : null}
      {status === "in_review" && blockers.length && !writing ? (
        <p className="flex items-center gap-2 rounded-lg border border-warning/30 bg-warning-tint px-3 py-2 text-sm text-warning">
          <AlertTriangle className="size-4 shrink-0" /> Chưa duyệt được: còn {blockers.join(", ")}.
        </p>
      ) : null}
      {status === "approved" ? (
        <p className="rounded-lg border border-success/20 bg-success-tint px-3 py-2 text-sm text-success">Đã duyệt. Sửa và lưu sẽ đưa bài về Chờ duyệt.</p>
      ) : null}
      {status === "scheduled" ? (
        <ScheduleControls
          itemId={data.item.id}
          status={status}
          scheduledAt={data.item.scheduledAt}
          scheduledLabel={data.item.scheduledLabel}
          missed={data.item.missed}
          disabled={dirty || readOnly}
          blockers={data.publishBlockers}
          onNotify={setMsg}
        />
      ) : null}
      {status === "approved" && imageBlocked ? (
        <p className="flex items-center gap-2 rounded-lg border border-warning/30 bg-warning-tint px-3 py-2 text-sm text-warning">
          <AlertTriangle className="size-4 shrink-0" /> Chưa xuất bản được: {data.imageBlockers.join(" ")} Mở bảng Ảnh bên phải hoặc tab Ảnh.
        </p>
      ) : null}
      {status === "published" ? (
        <p className="rounded-lg border border-success/20 bg-success-tint px-3 py-2 text-sm text-success">
          Đã đăng
          {data.item.externalUrl ? (
            <>
              {" "}
              tại{" "}
              <a href={data.item.externalUrl} target="_blank" rel="noreferrer" className="underline">
                {data.item.externalUrl}
              </a>
            </>
          ) : null}
          . Sửa và lưu sẽ đưa bài về Chờ duyệt để duyệt lại.
        </p>
      ) : null}
      {msg ? (
        <div role="status" className={`rounded-lg border px-3 py-2 text-sm ${msg.ok ? "border-success/20 bg-success-tint text-success" : "border-destructive/30 bg-destructive/5 text-destructive"}`}>
          {msg.message}
          {msg.blockers?.length ? (
            <ul className="mt-1 list-disc pl-5 text-xs">
              {msg.blockers.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-4">
          <div className="space-y-3 rounded-xl border bg-card p-4">
            <label className="block text-sm">
              <span className="flex items-center justify-between">
                Title <Counter value={title.length} max={TITLE_MAX} />
              </span>
              <Input value={title} onChange={(e) => (setTitle(e.target.value), markDirty())} disabled={readOnly} className="mt-1" />
            </label>
            <label className="block text-sm">
              <span className="flex items-center justify-between">
                Meta description <Counter value={meta.length} min={META_MIN} max={META_MAX} />
              </span>
              <Textarea value={meta} rows={2} onChange={(e) => (setMeta(e.target.value), markDirty())} disabled={readOnly} className="mt-1" />
            </label>
            <label className="block text-sm">
              <span className="flex items-center justify-between">
                Slug <Counter value={slug.length} max={SLUG_MAX} />
              </span>
              <Input value={slug} onChange={(e) => (setSlug(e.target.value), markDirty())} disabled={readOnly} className="mt-1 font-mono text-xs" />
            </label>
          </div>

          {rewrite ? (
            <div className="space-y-2 rounded-xl border border-primary/30 bg-accent/40 p-4 text-sm">
              <p className="flex items-center gap-1.5 font-medium">
                <Sparkles className="size-4" /> Viết lại đoạn chọn
              </p>
              <p className="line-clamp-3 rounded bg-card p-2 text-xs text-muted-foreground">{rewrite.original}</p>
              {rewrite.suggestion ? (
                <>
                  <p className="whitespace-pre-wrap rounded bg-card p-2 text-xs">{rewrite.suggestion}</p>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={applyRewrite}>
                      Thay thế đoạn
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setRewrite(null)}>
                      Bỏ
                    </Button>
                  </div>
                </>
              ) : (
                <div className="flex gap-2">
                  <Input
                    value={rewrite.instruction}
                    onChange={(e) => setRewrite({ ...rewrite, instruction: e.target.value })}
                    placeholder="Yêu cầu (vd: ngắn hơn, thêm cảm xúc). Để trống = viết lại cho tự nhiên"
                    className="h-8 text-xs"
                    disabled={rewrite.jobId !== undefined}
                  />
                  <Button size="sm" onClick={sendRewrite} disabled={pending || (rewrite.jobId !== undefined && isBusy(rewrite.jobId))}>
                    {rewrite.jobId !== undefined && isBusy(rewrite.jobId) ? <Loader2 className="animate-spin" /> : null}
                    {rewrite.jobId !== undefined ? "Đang viết..." : "Gửi"}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setRewrite(null)}>
                    Huỷ
                  </Button>
                </div>
              )}
            </div>
          ) : null}

          <SlotContext.Provider value={slotContext}>
          <ArticleEditor
            key={data.versions[0]?.id ?? 0}
            ref={editorRef}
            initialMarkdown={data.snapshot.bodyMd}
            readOnly={readOnly}
            onChange={markDirty}
            onRewrite={startRewrite}
            internalLinks={data.internalLinks}
            onInsertImage={async () => {
              const r = await addImageSlotAction(data.item.id);
              setMsg({ ok: r.ok, message: r.message ?? "" });
              if (!r.ok || !r.slotKey) return null;
              const key = r.slotKey;
              markDirty();
              router.refresh();
              setFocusSlot((f) => ({ key, n: (f?.n ?? 0) + 1 }));
              return key;
            }}
          />
          </SlotContext.Provider>

          <div className="space-y-3 rounded-xl border bg-card p-4">
            <p className="flex items-center justify-between text-sm font-medium">
              FAQ <span className="text-xs font-normal text-muted-foreground">{faq.length} câu (cần 3–5)</span>
            </p>
            {faq.map((f, i) => (
              <div key={i} className="space-y-1.5 rounded-lg border p-3">
                <div className="flex gap-2">
                  <Input
                    value={f.q}
                    onChange={(e) => (setFaq(faq.map((x, j) => (j === i ? { ...x, q: e.target.value } : x))), markDirty())}
                    placeholder="Câu hỏi"
                    aria-label={`Câu hỏi ${i + 1}`}
                    disabled={readOnly}
                  />
                  <Button size="icon-sm" variant="ghost" aria-label={`Xoá câu ${i + 1}`} disabled={readOnly} onClick={() => (setFaq(faq.filter((_, j) => j !== i)), markDirty())}>
                    <Trash2 />
                  </Button>
                </div>
                <Textarea
                  value={f.a}
                  rows={2}
                  onChange={(e) => (setFaq(faq.map((x, j) => (j === i ? { ...x, a: e.target.value } : x))), markDirty())}
                  placeholder="Trả lời"
                  aria-label={`Trả lời ${i + 1}`}
                  disabled={readOnly}
                />
              </div>
            ))}
            <Button size="sm" variant="outline" disabled={readOnly || faq.length >= 10} onClick={() => (setFaq([...faq, { q: "", a: "" }]), markDirty())}>
              <Plus /> Thêm câu hỏi
            </Button>
          </div>
        </div>

        {publishing ? (
          <PublishDialog
            itemId={data.item.id}
            publish={data.publish}
            title={title}
            scheduledLabel={status === "scheduled" ? data.item.scheduledLabel : null}
            pending={pending}
            onClose={() => setPublishing(false)}
            onConfirm={() => run(() => publishAction(data.item.id), () => setPublishing(false))}
          />
        ) : null}
        <div className="lg:sticky lg:top-4 lg:self-start">
          <SidePanel data={data} dirty={dirty} onNotify={setMsg} onJob={(id) => (track(id), router.refresh())} focusSlot={focusSlot} />
        </div>
      </div>
    </div>
  );
}
