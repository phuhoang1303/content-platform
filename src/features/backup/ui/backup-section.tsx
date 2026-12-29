"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, DatabaseBackup, KeyRound, Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ConfirmDialog } from "@/features/social/ui/confirm-dialog";
import { backupNowAction, checkBackupAction, restoreAction, saveBackupSettingsAction, type BackupActionResult } from "../actions";
import type { BackupData } from "../queries";

const fmt = (iso: string) => new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });

/** Cài đặt › Sao lưu: where the data is, backups (manual + daily), restore with confirmation. */
export function BackupSection({ data }: { data: BackupData }) {
  const router = useRouter();
  const [dir, setDir] = useState(data.configuredDir);
  const [keep, setKeep] = useState(String(data.keep));
  const [msg, setMsg] = useState<BackupActionResult | null>(null);
  const [restoring, setRestoring] = useState<{ name: string; check: BackupActionResult | null } | null>(null);
  const [pending, start] = useTransition();

  const run = (fn: () => Promise<BackupActionResult>, after?: (r: BackupActionResult) => void) =>
    start(async () => {
      const r = await fn();
      setMsg(r);
      after?.(r);
      router.refresh();
    });

  const openRestore = (name: string) => {
    setRestoring({ name, check: null });
    start(async () => setRestoring({ name, check: await checkBackupAction(name) }));
  };

  return (
    <div className="space-y-5 text-sm">
      <dl className="grid gap-x-3 gap-y-1 sm:grid-cols-[10rem_1fr]">
        <dt className="text-muted-foreground">Database</dt>
        <dd className="break-all font-mono text-xs leading-5">{data.dbFile}</dd>
        <dt className="text-muted-foreground">Dữ liệu app</dt>
        <dd className="break-all font-mono text-xs leading-5">{data.dataDir} (database, ảnh xem trước)</dd>
        <dt className="text-muted-foreground">Thư mục sao lưu</dt>
        <dd className="break-all font-mono text-xs leading-5">{data.dir}</dd>
      </dl>

      <p className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-tint px-3 py-2 text-warning">
        <KeyRound className="mt-0.5 size-4 shrink-0" />
        <span>
          Bản sao lưu <strong>không chứa khóa mã hóa APP_ENCRYPTION_KEY</strong> (nằm trong file .env.local). Hãy lưu khóa này riêng ở nơi an toàn (trình quản lý mật khẩu). Mất khóa thì vẫn khôi phục được dữ liệu, nhưng phải nhập lại các token (Sanity, Facebook).
        </span>
      </p>

      {data.warning ? (
        <p className="flex items-center gap-2 rounded-lg border border-warning/30 bg-warning-tint px-3 py-2 text-warning">
          <AlertTriangle className="size-4 shrink-0" /> {data.warning}
        </p>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-[1fr_10rem_auto] sm:items-end">
        <div>
          <Label htmlFor="backup-dir" className="mb-1.5">
            Thư mục sao lưu (để trống: {data.dataDir}\backups)
          </Label>
          <Input id="backup-dir" value={dir} onChange={(e) => setDir(e.target.value)} placeholder="Ví dụ: một thư mục Google Drive đã đồng bộ" />
        </div>
        <div>
          <Label htmlFor="backup-keep" className="mb-1.5">
            Giữ số bản gần nhất
          </Label>
          <Input id="backup-keep" type="number" min={1} max={365} value={keep} onChange={(e) => setKeep(e.target.value)} />
        </div>
        <Button variant="outline" disabled={pending} onClick={() => run(() => saveBackupSettingsAction(dir, Number(keep)))}>
          Lưu
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">Nên chọn một thư mục được đồng bộ lên mạng (Google Drive), để còn bản sao lưu khi máy hỏng. App tự sao lưu mỗi ngày khi đang chạy.</p>

      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={pending} onClick={() => run(backupNowAction)}>
          {pending ? <Loader2 className="animate-spin" /> : <DatabaseBackup />} Sao lưu ngay
        </Button>
        {msg ? <span className={msg.ok ? "text-success" : "text-destructive"}>{msg.message}</span> : null}
      </div>

      <div>
        <p className="mb-2 font-medium">Các bản sao lưu ({data.backups.length})</p>
        {data.backups.length ? (
          <ul className="divide-y divide-divider rounded-lg border">
            {data.backups.map((b) => (
              <li key={b.name} className="flex flex-wrap items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p>{fmt(b.createdAt)}</p>
                  <p className="break-all text-xs text-muted-foreground">
                    {b.kind} · {b.mb} MB · {b.thumbs} ảnh xem trước · {b.name}
                  </p>
                </div>
                <Button size="sm" variant="outline" disabled={pending} onClick={() => openRestore(b.name)}>
                  <RotateCcw /> Khôi phục
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">Chưa có bản sao lưu nào.</p>
        )}
      </div>

      {restoring ? (
        <ConfirmDialog
          title="Khôi phục bản sao lưu?"
          confirmLabel="Khôi phục"
          danger
          pending={pending}
          confirmDisabled={!restoring.check?.ok}
          onClose={() => setRestoring(null)}
          onConfirm={() =>
            run(
              () => restoreAction(restoring.name),
              (r) => {
                setRestoring(null);
                if (r.ok) setTimeout(() => window.location.reload(), 1500);
              },
            )
          }
        >
          <p className="font-mono text-xs">{restoring.name}</p>
          <p className="rounded-lg bg-warning-tint px-3 py-2 text-warning">
            <strong>Toàn bộ dữ liệu hiện tại sẽ bị thay</strong> bằng bản này: kế hoạch, bài viết, research, cài đặt, lịch đăng của mọi workspace, kể cả mọi thay đổi sau thời điểm sao lưu.
          </p>
          <p className="text-sm">
            Khôi phục <strong>không chỉ thay workspace đang mở</strong> mà thay cả {data.workspaceNames.length > 1 ? `${data.workspaceNames.length} workspace` : "workspace"}: <strong>{data.workspaceNames.join(", ")}</strong>. Workspace tạo sau thời điểm sao lưu sẽ mất; workspace đã xóa sau thời điểm đó sẽ quay lại.
          </p>
          <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
            <li>Trước khi thay, app tự lưu một bản &quot;Trước khi khôi phục&quot; của dữ liệu hiện tại để có thể quay lại.</li>
            <li>Worker sẽ tạm dừng trong lúc khôi phục{data.worker === "running" ? " (đợi việc đang chạy xong)" : ""}, rồi chạy lại.</li>
            <li>Khóa mã hóa không đổi: token đã nhập vẫn dùng được nếu khóa trong .env.local vẫn là khóa cũ.</li>
          </ul>
          <p className={restoring.check ? (restoring.check.ok ? "text-success" : "text-destructive") : "text-muted-foreground"}>
            {restoring.check ? restoring.check.message : "Đang kiểm tra bản sao lưu..."}
          </p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
