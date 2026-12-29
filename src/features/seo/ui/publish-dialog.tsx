"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Globe, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { checkConflictsAction } from "../actions";
import type { EditorData } from "../queries";

type Conflicts = { loading: boolean; error?: string; slugTaken?: boolean; sameTitle?: { id: string; title: string }[] };

/**
 * Confirmation before "Xuất bản": slug, final URL, new or updated post, and a read-only check on the
 * website. A slug used by another post blocks; posts with the same title need an explicit tick.
 */
export function PublishDialog({
  itemId,
  publish,
  title,
  pending,
  onConfirm,
  onClose,
  scheduledLabel,
}: {
  itemId: number;
  publish: EditorData["publish"];
  title: string;
  /** Set when the article is scheduled: publishing now cancels that schedule. */
  scheduledLabel?: string | null;
  pending: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [c, setC] = useState<Conflicts>({ loading: true });
  const [ack, setAck] = useState(false);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    let live = true;
    checkConflictsAction(itemId).then((r) => live && setC(r.ok ? { loading: false, slugTaken: r.slugTaken, sameTitle: r.sameTitle } : { loading: false, error: r.message }));
    return () => {
      live = false;
      d?.close();
    };
  }, [itemId]);

  const sameTitle = c.sameTitle ?? [];
  const blocked = c.loading || Boolean(c.error) || Boolean(c.slugTaken) || (sameTitle.length > 0 && !ack);

  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        if (!pending) onClose();
      }}
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-xl border bg-card p-0 text-foreground shadow-lg backdrop:bg-black/40"
      aria-labelledby="publish-title"
    >
      <div className="space-y-4 p-5">
        <h2 id="publish-title" className="flex items-center gap-2 text-lg font-semibold">
          <Globe className="size-5 text-primary" /> {publish.isUpdate ? "Cập nhật bài trên website?" : "Xuất bản lên website?"}
        </h2>
        <p className="text-sm font-medium">{title}</p>
        <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5 text-sm">
          <dt className="text-muted-foreground">Slug</dt>
          <dd className="break-all font-mono text-xs leading-5">{publish.slug}</dd>
          <dt className="text-muted-foreground">Địa chỉ</dt>
          <dd className="break-all text-xs leading-5">{publish.url}</dd>
          <dt className="text-muted-foreground">Tài liệu Sanity</dt>
          <dd className="break-all font-mono text-xs leading-5">
            {publish.docId} {publish.isUpdate ? "(cập nhật bài đã đăng)" : "(tạo mới)"}
          </dd>
        </dl>
        <div className="space-y-2 text-sm">
          {c.loading ? (
            <p className="flex items-center gap-2 text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Đang kiểm tra slug và tiêu đề trên website...
            </p>
          ) : c.error ? (
            <p className="text-destructive">{c.error}</p>
          ) : c.slugTaken ? (
            <p className="flex items-start gap-2 rounded-lg bg-destructive/5 px-3 py-2 text-destructive">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" /> Slug &quot;{publish.slug}&quot; đã được một bài khác trên website dùng. Đổi slug rồi duyệt lại.
            </p>
          ) : sameTitle.length ? (
            <div className="space-y-2 rounded-lg bg-warning-tint px-3 py-2 text-warning">
              <p className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" /> Website đã có {sameTitle.length} bài cùng tiêu đề: {sameTitle.slice(0, 3).map((t) => t.id).join(", ")}.
              </p>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> Tôi đã xem, vẫn xuất bản
              </label>
            </div>
          ) : (
            <p className="text-success">Không trùng slug hay tiêu đề với bài nào trên website.</p>
          )}
        </div>
        <p className="rounded-lg bg-warning-tint px-3 py-2 text-xs text-warning">
          Bài sẽ hiển thị công khai ngay sau khi xác nhận.
          {publish.isUpdate ? " Nội dung trên website sẽ được thay bằng bản này." : ""}
          {" "}Bản nháp app đã gửi lên Sanity (nếu có) được thay bằng bài đã xuất bản.
          {scheduledLabel ? ` Lịch ${scheduledLabel} sẽ bị hủy.` : ""}
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            Huỷ
          </Button>
          <Button onClick={onConfirm} disabled={pending || blocked}>
            {pending ? <Loader2 className="animate-spin" /> : null}
            {publish.isUpdate ? "Xác nhận cập nhật" : "Xác nhận xuất bản"}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
