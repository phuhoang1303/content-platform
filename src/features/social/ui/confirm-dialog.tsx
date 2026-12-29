"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Modal confirmation used by "Đăng ngay", "Cập nhật trên Facebook" and "Xóa trên Facebook". */
export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  danger,
  pending,
  confirmDisabled,
  onConfirm,
  onClose,
}: {
  title: ReactNode;
  children: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  pending: boolean;
  /** Keeps only the confirm button disabled (e.g. while a pre-check runs or failed). */
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        if (!pending) onClose();
      }}
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-xl border bg-card p-0 text-foreground shadow-lg backdrop:bg-black/40"
      aria-labelledby="confirm-title"
    >
      <div className="space-y-4 p-5">
        <h2 id="confirm-title" className="flex items-center gap-2 text-lg font-semibold">
          {title}
        </h2>
        <div className="space-y-3 text-sm">{children}</div>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            Huỷ
          </Button>
          <Button variant={danger ? "destructive" : "default"} onClick={onConfirm} disabled={pending || confirmDisabled}>
            {pending ? <Loader2 className="animate-spin" /> : null}
            {confirmLabel}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
