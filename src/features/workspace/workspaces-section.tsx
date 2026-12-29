"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Archive, ArchiveRestore, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/features/social/ui/confirm-dialog";
import { archiveWorkspaceAction, deleteWorkspaceAction, unarchiveWorkspaceAction, type LifecycleResult } from "./actions";

type Row = { id: number; name: string; slug: string; archivedAt: string | null; current: boolean };

/** Cài đặt › Workspace: every workspace, archive / unarchive, delete an archived one after typing its name. */
export function WorkspacesSection({ rows }: { rows: Row[] }) {
  const router = useRouter();
  const [msg, setMsg] = useState<LifecycleResult | null>(null);
  const [deleting, setDeleting] = useState<Row | null>(null);
  const [typed, setTyped] = useState("");
  const [pending, start] = useTransition();
  const active = rows.filter((r) => !r.archivedAt);

  const run = (fn: () => Promise<LifecycleResult>, after?: (r: LifecycleResult) => void) =>
    start(async () => {
      const r = await fn();
      setMsg(r);
      after?.(r);
      router.refresh();
    });

  return (
    <div className="space-y-4 text-sm">
      <ul className="divide-y divide-divider rounded-lg border">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="font-medium">
                {r.name}
                {r.current ? <span className="ml-2 rounded bg-accent px-1.5 py-0.5 text-xs text-primary">đang dùng</span> : null}
                {r.archivedAt ? <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">đã lưu trữ</span> : null}
              </p>
              <p className="text-xs text-muted-foreground">
                {r.slug}
                {r.archivedAt ? ` · lưu trữ ${new Date(r.archivedAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}` : ""}
              </p>
            </div>
            {r.archivedAt ? (
              <>
                <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => unarchiveWorkspaceAction(r.id))}>
                  <ArchiveRestore /> Bỏ lưu trữ
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={pending}
                  onClick={() => {
                    setTyped("");
                    setDeleting(r);
                  }}
                >
                  <Trash2 /> Xóa hẳn
                </Button>
              </>
            ) : (
              <Button
                size="sm"
                variant="outline"
                disabled={pending || active.length <= 1}
                title={active.length <= 1 ? "Không lưu trữ được workspace cuối cùng đang dùng" : undefined}
                onClick={() => {
                  if (confirm(`Lưu trữ "${r.name}"? Workspace bị ẩn khỏi menu và worker ngừng mọi việc của nó (kể cả lịch đăng) cho tới khi bỏ lưu trữ. Dữ liệu được giữ nguyên.`))
                    run(() => archiveWorkspaceAction(r.id));
                }}
              >
                <Archive /> Lưu trữ
              </Button>
            )}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        <a href="/bat-dau?moi=1" className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline">
          <Plus className="size-4" /> Tạo workspace mới
        </a>
        {msg ? <span className={msg.ok ? "text-success" : "text-destructive"}>{msg.message}</span> : null}
      </div>
      <p className="text-xs text-muted-foreground">Muốn xóa một workspace: lưu trữ trước, rồi bấm &quot;Xóa hẳn&quot;. App tự sao lưu toàn bộ dữ liệu trước khi xóa.</p>

      {deleting ? (
        <ConfirmDialog
          title={<>Xóa hẳn workspace &quot;{deleting.name}&quot;?</>}
          confirmLabel="Xóa hẳn"
          danger
          pending={pending}
          confirmDisabled={typed.trim() !== deleting.name}
          onClose={() => setDeleting(null)}
          onConfirm={() => run(() => deleteWorkspaceAction(deleting.id, typed), (r) => r.ok && setDeleting(null))}
        >
          <p className="rounded-lg bg-warning-tint px-3 py-2 text-warning">
            Toàn bộ dữ liệu của workspace này bị xóa: kế hoạch, bài viết, research, thư viện nguồn, ảnh đã gắn, cài đặt, kết nối và lịch sử chat. Các workspace khác không bị ảnh hưởng.
          </p>
          <p className="text-xs text-muted-foreground">Trước khi xóa, app tự tạo một bản sao lưu toàn bộ dữ liệu (&quot;Trước khi xóa workspace&quot;) để có thể khôi phục.</p>
          <label className="block">
            Gõ đúng tên workspace để xác nhận: <strong>{deleting.name}</strong>
            <Input value={typed} onChange={(e) => setTyped(e.target.value)} className="mt-1" autoFocus />
          </label>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
