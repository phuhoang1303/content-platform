"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setPublishModeAction } from "../actions";

/** "Cách đăng bài social": manual (default) or Facebook, which needs a passed connection check. */
export function PublishModeSection({ mode, facebookBlocker }: { mode: "manual" | "facebook"; facebookBlocker: string | null }) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  const choose = (m: "manual" | "facebook") =>
    start(async () => {
      const r = await setPublishModeAction(m);
      setMsg(r);
      router.refresh();
    });
  const options = [
    { id: "manual" as const, title: "Đăng thủ công", text: "Đến giờ hẹn, bài hiện ở Tổng quan: sao chép nội dung, tải ảnh đã duyệt, đăng trên Facebook rồi bấm \"Đánh dấu đã đăng\". App không chạm vào fanpage." },
    { id: "facebook" as const, title: "Đăng qua Facebook", text: "App tự đăng đúng giờ qua Graph API (máy phải bật và app phải chạy). Cần kết nối Facebook đã kiểm tra thành công." },
  ];
  return (
    <fieldset className="space-y-2" aria-label="Cách đăng bài social">
      <legend className="mb-1 text-sm font-medium">Cách đăng bài social</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((o) => {
          const active = mode === o.id;
          const blocked = o.id === "facebook" && Boolean(facebookBlocker) && !active;
          return (
            <label key={o.id} className={`flex cursor-pointer gap-2 rounded-lg border p-3 text-sm ${active ? "border-primary bg-accent/40" : "hover:bg-muted/50"} ${blocked ? "opacity-70" : ""}`}>
              <input type="radio" name="publishMode" checked={active} disabled={pending} onChange={() => choose(o.id)} className="mt-0.5" />
              <span>
                <span className="font-medium">{o.title}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">{o.text}</span>
                {blocked ? <span className="mt-1 block text-xs text-warning">{facebookBlocker}</span> : null}
              </span>
            </label>
          );
        })}
      </div>
      {msg ? <p className={`text-sm ${msg.ok ? "text-success" : "text-destructive"}`}>{msg.message}</p> : null}
    </fieldset>
  );
}
