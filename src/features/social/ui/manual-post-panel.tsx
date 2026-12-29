"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, ClipboardCopy, Download, Loader2 } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { manualTextAction, markPostedManualAction } from "../actions";

/**
 * Manual posting of one approved social post (Tổng quan and the editor): copy the text, download the
 * approved photos, then "Đánh dấu đã đăng" with the post's link (optional).
 */
export function ManualPostPanel({
  itemId,
  hasPhotos,
  alreadyPosted,
  disabled,
  compact,
  pageName,
}: {
  itemId: number;
  hasPhotos: boolean;
  /** Marked before (edited and re-approved since): the button reads "Đánh dấu đã cập nhật". */
  alreadyPosted?: boolean;
  disabled?: boolean;
  compact?: boolean;
  /** The workspace's main Page (Cài đặt › Kết nối › Facebook), shown so the owner posts on the right one. */
  pageName?: string;
}) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const [marking, setMarking] = useState(false);
  const [url, setUrl] = useState("");
  const [pending, start] = useTransition();

  const copy = () =>
    start(async () => {
      const r = await manualTextAction(itemId);
      if (!r.ok || r.text === undefined) return setMsg({ ok: false, message: r.message ?? "Không lấy được nội dung." });
      try {
        await navigator.clipboard.writeText(r.text);
        setMsg({ ok: true, message: "Đã sao chép nội dung. Dán vào ô viết bài trên Facebook." });
      } catch {
        setMsg({ ok: false, message: "Trình duyệt không cho sao chép tự động. Mở bài và chép tay nội dung." });
      }
    });

  const mark = () =>
    start(async () => {
      const r = await markPostedManualAction(itemId, url);
      setMsg(r);
      if (r.ok) setMarking(false);
      router.refresh();
    });

  return (
    <div className={compact ? "space-y-2" : "space-y-2 rounded-lg border bg-card p-3"}>
      {!compact ? <p className="text-sm font-medium">Đăng thủ công{pageName ? ` lên fanpage "${pageName}"` : ""}</p> : pageName ? <p className="text-xs text-muted-foreground">Đăng lên fanpage &quot;{pageName}&quot;</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={pending || disabled} onClick={copy}>
          <ClipboardCopy /> Sao chép nội dung
        </Button>
        {hasPhotos ? (
          <a href={`/api/social/${itemId}/images`} className={buttonVariants({ size: "sm", variant: "outline" })} aria-disabled={disabled} onClick={(e) => disabled && e.preventDefault()}>
            <Download /> Tải ảnh đã duyệt
          </a>
        ) : null}
        {!marking ? (
          <Button size="sm" disabled={pending || disabled} onClick={() => setMarking(true)}>
            <CheckCircle2 /> {alreadyPosted ? "Đánh dấu đã cập nhật" : "Đánh dấu đã đăng"}
          </Button>
        ) : null}
      </div>
      {marking ? (
        <div className="flex flex-wrap items-center gap-2">
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Link bài trên Facebook (có thể để trống)" className="h-8 min-w-60 flex-1" aria-label="Link bài trên Facebook" />
          <Button size="sm" disabled={pending} onClick={mark}>
            {pending ? <Loader2 className="animate-spin" /> : null} Xác nhận đã đăng
          </Button>
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => setMarking(false)}>
            Hủy
          </Button>
        </div>
      ) : null}
      {msg ? <p className={`text-xs ${msg.ok ? "text-success" : "text-destructive"}`}>{msg.message}</p> : null}
    </div>
  );
}
