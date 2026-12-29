"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ChevronLeft, Loader2, PenLine, Send, Sparkles, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { formatDayVi, formatWeekVi } from "@/lib/calendar/week";
import { useJobs, type JobState } from "@/features/jobs/use-job";
import { ScheduleControls } from "@/features/seo/ui/schedule-controls";
import { StatusBadge } from "@/features/seo/ui/status-badge";
import { selectClass } from "@/features/settings/ui/form-bits";
import {
  approveSocialAction,
  cancelSocialScheduleAction,
  deleteSocialAction,
  markSeenAction,
  publishSocialAction,
  retryFailedAction,
  returnSocialToDraftAction,
  rewriteSocialAction,
  saveSocialAction,
  scheduleSocialAction,
  setLinkedArticleAction,
  setPostKindAction,
  submitSocialAction,
  writeSocialAction,
  type SocialActionResult,
} from "../actions";
import type { SocialEditorData } from "../queries";
import { ConfirmDialog } from "./confirm-dialog";
import { FbPreview } from "./fb-preview";
import { ManualPostPanel } from "./manual-post-panel";
import { SocialSidePanel } from "./social-side-panel";

const KINDS = [
  { id: "photo", label: "Bài có ảnh" },
  { id: "link", label: "Bài kèm link" },
  { id: "text", label: "Bài chữ" },
] as const;

type Rewrite = { jobId?: number; start: number; end: number; original: string; instruction: string; suggestion?: string };

export function SocialEditorClient({ data }: { data: SocialEditorData }) {
  const router = useRouter();
  const ta = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(data.item.body);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState<SocialActionResult | null>(null);
  const [rewrite, setRewrite] = useState<Rewrite | null>(null);
  const [hint, setHint] = useState("");
  const [dialog, setDialog] = useState<"publish" | "delete" | null>(null);
  const [pending, start] = useTransition();
  const status = data.item.status;
  const writing = data.writing;
  const readOnly = writing;

  // A new version from elsewhere (AI draft, restore): show it unless the owner has unsaved edits.
  const latestVersion = data.versions[0]?.id ?? 0;
  useEffect(() => {
    if (dirty) return;
    setText(data.item.body);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latestVersion]);

  const { track } = useJobs(
    (job: JobState) => {
      if (rewrite?.jobId === job.id && job.status === "done") {
        const t = (job.result as { text?: string } | null)?.text;
        if (t !== undefined) setRewrite((r) => (r ? { ...r, suggestion: t } : r));
      }
      if (job.status === "failed") setMsg({ ok: false, message: job.error ?? "Job thất bại." });
      router.refresh();
    },
    data.rewritingJobId ? [data.rewritingJobId] : [],
  );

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

  function run(fn: () => Promise<SocialActionResult>, after?: (r: SocialActionResult) => void) {
    setMsg(null);
    start(async () => {
      const r = await fn();
      setMsg(r);
      after?.(r);
      router.refresh();
    });
  }

  const save = () => run(() => saveSocialAction(data.item.id, text), (r) => r.ok && setDirty(false));

  function startRewrite() {
    const el = ta.current;
    if (!el || el.selectionStart === el.selectionEnd) return setMsg({ ok: false, message: "Bôi đen một đoạn trong bài trước." });
    setRewrite({ start: el.selectionStart, end: el.selectionEnd, original: text.slice(el.selectionStart, el.selectionEnd), instruction: "" });
  }
  function sendRewrite() {
    if (!rewrite) return;
    run(
      () => rewriteSocialAction(data.item.id, rewrite.original, rewrite.instruction),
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
    if (text.slice(rewrite.start, rewrite.end) !== rewrite.original) return setMsg({ ok: false, message: "Đoạn gốc đã thay đổi; hãy chép đoạn gợi ý và dán thủ công." });
    setText(text.slice(0, rewrite.start) + rewrite.suggestion + text.slice(rewrite.end));
    setDirty(true);
    setRewrite(null);
    setMsg({ ok: true, message: "Đã thay đoạn. Bấm Lưu để giữ thay đổi." });
  }

  const pendingFacts = data.facts.filter((f) => f.needsCheck && !f.acknowledgedAt).length;
  const failed = data.check?.failed ?? 0;
  const approveBlockers = [
    status !== "in_review" ? "bài phải ở trạng thái Chờ duyệt" : null,
    failed ? `${failed} lỗi kiểm tra` : null,
    pendingFacts ? `${pendingFacts} dữ kiện cần kiểm tra` : null,
    dirty ? "có thay đổi chưa lưu" : null,
  ].filter(Boolean) as string[];
  const canWrite = ["idea", "draft", "in_review"].includes(status);
  const pageLabel = data.facebook.pageName ? `"${data.facebook.pageName}"` : data.facebook.pageId ? `Page ${data.facebook.pageId} (chưa kiểm tra kết nối)` : "(chưa cài đặt fanpage)";
  const isUpdate = Boolean(data.item.externalId);
  const manual = data.publishMode === "manual";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <Link href={data.weekStart ? `/bai-social?week=${data.weekStart}` : "/bai-social"} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ChevronLeft className="size-3.5" /> Bài Social{data.weekStart ? ` / Tuần ${formatWeekVi(data.weekStart)}` : ""}
          </Link>
          <h1 className="mt-1 flex flex-wrap items-center gap-2 text-[22px] font-bold leading-tight">
            {data.item.topic} <StatusBadge status={status} />
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {data.item.formatLabel} · {formatDayVi(data.item.publishDate)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canWrite ? (
            <Button variant={data.item.body ? "outline" : "default"} disabled={pending || writing || dirty} onClick={() => run(() => writeSocialAction(data.item.id, hint))}>
              <PenLine /> {data.item.body ? "Viết lại" : "Viết bài"}
            </Button>
          ) : null}
          <Button variant={dirty ? "default" : "outline"} onClick={save} disabled={pending || readOnly || !dirty}>
            Lưu
          </Button>
          {status === "draft" ? (
            <Button variant="outline" onClick={() => run(() => submitSocialAction(data.item.id))} disabled={pending || readOnly || dirty}>
              Gửi duyệt
            </Button>
          ) : null}
          {status === "in_review" || status === "approved" ? (
            <Button variant="outline" onClick={() => run(() => returnSocialToDraftAction(data.item.id))} disabled={pending || readOnly}>
              Trả về nháp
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
              scheduleFn={scheduleSocialAction}
              cancelFn={cancelSocialScheduleAction}
            />
          ) : null}
          {(status === "approved" || status === "scheduled") && !manual ? (
            <Button disabled={pending || dirty || data.publishBlockers.length > 0} title={data.publishBlockers.join(" ") || undefined} onClick={() => setDialog("publish")}>
              <Send /> {isUpdate ? "Cập nhật trên Facebook" : "Đăng ngay"}
            </Button>
          ) : null}
          {status === "in_review" ? (
            <Button onClick={() => run(() => approveSocialAction(data.item.id))} disabled={pending || readOnly || approveBlockers.length > 0}>
              Duyệt
            </Button>
          ) : null}
          {status === "published" && data.item.externalId ? (
            <Button variant="destructive" disabled={pending} onClick={() => setDialog("delete")}>
              <Trash2 /> Xóa trên Facebook
            </Button>
          ) : null}
        </div>
      </div>

      {data.facebook.warning ? (
        <p className="flex items-center gap-2 rounded-lg border border-warning/30 bg-warning-tint px-3 py-2 text-sm text-warning">
          <AlertTriangle className="size-4 shrink-0" /> {data.facebook.warning}
        </p>
      ) : null}
      {writing ? (
        <p className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm">
          <Loader2 className="size-4 animate-spin" /> AI đang viết bài (thường dưới 1 phút)... Bài sẽ tự cập nhật khi xong.
        </p>
      ) : null}
      {status === "in_review" && approveBlockers.length && !writing ? (
        <p className="flex items-center gap-2 rounded-lg border border-warning/30 bg-warning-tint px-3 py-2 text-sm text-warning">
          <AlertTriangle className="size-4 shrink-0" /> Chưa duyệt được: còn {approveBlockers.join(", ")}. Xem bảng Kiểm tra bên phải.
        </p>
      ) : null}
      {status === "approved" ? (
        <p className="rounded-lg border border-success/20 bg-success-tint px-3 py-2 text-sm text-success">
          Đã duyệt. Sửa và lưu sẽ đưa bài về Chờ duyệt.
          {data.publishBlockers.length ? ` Chưa đăng được: ${data.publishBlockers.join(" ")}` : ""}
        </p>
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
          scheduleFn={scheduleSocialAction}
          cancelFn={cancelSocialScheduleAction}
        />
      ) : null}
      {manual && (status === "approved" || status === "scheduled") ? (
        <div className="space-y-1">
          {data.publishBlockers.length ? (
            <p className="text-xs text-warning">Chưa đăng được: {data.publishBlockers.join(" ")}</p>
          ) : (
            <ManualPostPanel itemId={data.item.id} hasPhotos={data.item.postKind === "photo"} alreadyPosted={data.item.postedBefore} disabled={dirty} pageName={data.facebook.mainPageName} />
          )}
          <p className="text-xs text-muted-foreground">
            Chế độ đăng thủ công (đổi ở Cài đặt › Bài Social). {status === "scheduled" ? "Đến giờ hẹn, bài cũng hiện ở Tổng quan." : "Có thể lên lịch để được nhắc ở Tổng quan."}
          </p>
        </div>
      ) : null}
      {status === "failed" ? (
        <div className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          <p className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" /> Đăng thất bại: {data.item.lastError ?? "không rõ lý do."}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => retryFailedAction(data.item.id))}>
              Đăng lại
            </Button>
            {data.item.unknownOutcome ? (
              <Button
                size="sm"
                variant="ghost"
                disabled={pending}
                onClick={() => {
                  const url = window.prompt("Dán link bài trên fanpage (có thể để trống):", "https://www.facebook.com/");
                  if (url !== null) run(() => markSeenAction(data.item.id, url === "https://www.facebook.com/" ? "" : url));
                }}
              >
                Đã thấy trên fanpage
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      {status === "published" ? (
        <p className="rounded-lg border border-success/20 bg-success-tint px-3 py-2 text-sm text-success">
          Đã đăng lên fanpage
          {data.item.externalUrl ? (
            <>
              {" "}
              tại{" "}
              <a href={data.item.externalUrl} target="_blank" rel="noreferrer" className="underline">
                {data.item.externalUrl}
              </a>
            </>
          ) : null}
          .{" "}
          {manual
            ? "Sửa, lưu và duyệt lại rồi sửa bài trên fanpage và bấm “Đánh dấu đã cập nhật”."
            : "Sửa chữ, lưu và duyệt lại rồi bấm “Cập nhật trên Facebook”; ảnh và link không đổi được sau khi đăng."}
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
          <div className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2">
            <label className="block text-sm">
              Loại bài
              <select
                className={`${selectClass} mt-1`}
                value={data.item.postKind}
                disabled={pending || readOnly || isUpdate}
                onChange={(e) => run(() => setPostKindAction(data.item.id, e.target.value))}
              >
                {KINDS.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm">
              Bài SEO đi kèm {data.item.format === "tu_bai_seo" || data.item.postKind === "link" ? "(link gắn dưới bài)" : "(để lấy ý, không bắt buộc)"}
              <select
                className={`${selectClass} mt-1`}
                value={data.item.linkedItemId ?? ""}
                disabled={pending || readOnly}
                onChange={(e) => run(() => setLinkedArticleAction(data.item.id, e.target.value ? Number(e.target.value) : null))}
              >
                <option value="">(không có)</option>
                {data.articles.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title}
                    {a.live ? "" : " (chưa đăng)"}
                  </option>
                ))}
              </select>
            </label>
            {data.link.url ? <p className="break-all text-xs text-muted-foreground sm:col-span-2">Link: {data.link.url}</p> : null}
            {canWrite ? (
              <label className="block text-sm sm:col-span-2">
                Gợi ý cho AI khi viết / viết lại (không bắt buộc)
                <Input value={hint} onChange={(e) => setHint(e.target.value)} placeholder="Ví dụ: ngắn hơn, mở bằng mùi cà phê" className="mt-1" maxLength={500} />
              </label>
            ) : null}
          </div>

          {rewrite ? (
            <div className="space-y-2 rounded-xl border border-primary/30 bg-accent/40 p-4 text-sm">
              <p className="flex items-center gap-1.5 font-medium">
                <Sparkles className="size-4" /> Viết lại đoạn chọn
              </p>
              <p className="line-clamp-3 whitespace-pre-wrap rounded bg-card p-2 text-xs text-muted-foreground">{rewrite.original}</p>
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
              ) : rewrite.jobId ? (
                <p className="flex items-center gap-2 text-xs">
                  <Loader2 className="size-3.5 animate-spin" /> AI đang viết lại...
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <Input value={rewrite.instruction} onChange={(e) => setRewrite({ ...rewrite, instruction: e.target.value })} placeholder="Yêu cầu (vd: ngắn hơn, bớt trang trọng)" className="h-8 flex-1" maxLength={500} />
                  <Button size="sm" onClick={sendRewrite} disabled={pending}>
                    Gửi
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setRewrite(null)}>
                    Bỏ
                  </Button>
                </div>
              )}
            </div>
          ) : null}

          <div className="space-y-2 rounded-xl border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium">Nội dung bài</span>
              <div className="flex items-center gap-2">
                <span className="text-xs tabular-nums text-muted-foreground">{text.replace(/\s*\[\[fc:\d+\]\]/g, "").trim().length} ký tự</span>
                {canWrite && text ? (
                  <Button size="xs" variant="outline" onClick={startRewrite} disabled={readOnly || pending}>
                    <Sparkles /> Viết lại đoạn chọn
                  </Button>
                ) : null}
              </div>
            </div>
            <Textarea
              ref={ta}
              value={text}
              rows={14}
              disabled={readOnly}
              onChange={(e) => (setText(e.target.value), setDirty(true))}
              placeholder={data.item.body ? "" : "Bấm \"Viết bài\" để AI viết bản nháp, hoặc tự viết ở đây."}
              className="font-sans text-[15px] leading-relaxed"
              aria-label="Nội dung bài Facebook"
            />
            <p className="text-xs text-muted-foreground">[[fc:N]] là dấu nguồn của dữ kiện (giá, giờ, địa chỉ): giữ ngay sau câu đó; dấu này không hiện trên Facebook. Hashtag để ở dòng cuối.</p>
          </div>
        </div>

        <div className="space-y-4">
          <FbPreview
            pageName={data.facebook.pageName ?? data.brand}
            dateLabel={data.item.scheduledLabel ?? formatDayVi(data.item.publishDate)}
            text={text}
            postKind={data.item.postKind}
            slots={data.slots}
            link={data.link}
          />
          <SocialSidePanel data={data} dirty={dirty} onNotify={setMsg} />
        </div>
      </div>

      {dialog === "publish" ? (
        <ConfirmDialog
          title={<>{isUpdate ? "Cập nhật chữ trên Facebook?" : "Đăng lên Facebook ngay?"}</>}
          confirmLabel={isUpdate ? "Xác nhận cập nhật" : "Xác nhận đăng"}
          pending={pending}
          onClose={() => setDialog(null)}
          onConfirm={() => run(() => publishSocialAction(data.item.id), () => setDialog(null))}
        >
          <p className="font-medium">{data.item.topic}</p>
          <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5">
            <dt className="text-muted-foreground">Fanpage</dt>
            <dd className="break-all">{pageLabel}</dd>
            <dt className="text-muted-foreground">Loại bài</dt>
            <dd>
              {KINDS.find((k) => k.id === data.item.postKind)?.label}
              {data.item.postKind === "photo" ? ` (${data.slots.filter((s) => s.status === "approved").length} ảnh)` : ""}
            </dd>
            {data.link.url ? (
              <>
                <dt className="text-muted-foreground">Link</dt>
                <dd className="break-all text-xs leading-5">{data.link.url}</dd>
              </>
            ) : null}
          </dl>
          {data.facebook.mainPageName && data.facebook.pageName && data.facebook.pageName !== data.facebook.mainPageName ? (
            <p className="rounded-lg bg-seo-tint px-3 py-2 text-xs text-seo">Đang nối fanpage &quot;{data.facebook.pageName}&quot;, không phải fanpage chính &quot;{data.facebook.mainPageName}&quot;.</p>
          ) : null}
          <p className="rounded-lg bg-warning-tint px-3 py-2 text-xs text-warning">
            {isUpdate ? "Chữ của bài trên fanpage sẽ được thay bằng bản này; ảnh và link giữ như cũ." : "Bài sẽ hiện công khai trên fanpage ngay sau khi xác nhận."}
            {status === "scheduled" && data.item.scheduledLabel ? ` Lịch ${data.item.scheduledLabel} sẽ bị hủy.` : ""}
          </p>
        </ConfirmDialog>
      ) : null}
      {dialog === "delete" ? (
        <ConfirmDialog
          title="Xóa bài trên Facebook?"
          confirmLabel="Xóa trên Facebook"
          danger
          pending={pending}
          onClose={() => setDialog(null)}
          onConfirm={() => run(() => deleteSocialAction(data.item.id), () => setDialog(null))}
        >
          <p>
            Bài &quot;{data.item.topic}&quot; sẽ bị xóa khỏi fanpage {pageLabel}, kèm lượt thích và bình luận. Không hoàn tác được. Bài trong app trở về Đã duyệt để đăng lại nếu cần.
          </p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
