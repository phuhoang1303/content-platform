"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { removeWorkspaceSecret, saveWorkspaceSecret } from "../actions";

export type SecretView = { key: string; label: string; phase: number; present: boolean };

/**
 * Write-only inputs for per-workspace secrets. The browser only ever receives present/missing; a saved
 * value is never sent back (rule 10).
 */
export function WorkspaceSecrets({
  secrets,
  encryptionKeyPresent,
  generateKeyCommand,
}: {
  secrets: SecretView[];
  encryptionKeyPresent: boolean;
  generateKeyCommand: string;
}) {
  return (
    <div className="space-y-2">
      {!encryptionKeyPresent ? (
        <div className="rounded-lg border border-warning/30 bg-warning-tint p-3 text-sm text-warning">
          Chưa có <code>APP_ENCRYPTION_KEY</code> trong <code>.env.local</code>, nên chưa lưu được khoá của workspace. Tạo khoá bằng lệnh
          sau trong terminal của bạn, dán vào <code>.env.local</code> dưới dạng <code>APP_ENCRYPTION_KEY=...</code> rồi khởi động lại{" "}
          <code>npm run dev</code>:
          <pre className="mt-2 overflow-x-auto rounded bg-card p-2 text-xs text-foreground">{generateKeyCommand}</pre>
        </div>
      ) : null}
      <ul className="divide-y rounded-lg border">
        {secrets.map((s) => (
          <SecretRow key={s.key} s={s} disabled={!encryptionKeyPresent} />
        ))}
      </ul>
    </div>
  );
}

function SecretRow({ s, disabled }: { s: SecretView; disabled: boolean }) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const run = (fn: () => Promise<{ ok: boolean; message: string }>) =>
    start(async () => {
      const r = await fn();
      setMsg({ ok: r.ok, text: r.message });
      if (r.ok) setValue("");
      router.refresh();
    });

  return (
    <li className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
      <span className="min-w-56 flex-1">
        {s.label} <span className="text-xs text-muted-foreground">(Phase {s.phase})</span>
      </span>
      <Badge variant={s.present ? "default" : "outline"}>{s.present ? "Đã có" : "Chưa có"}</Badge>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          run(() => saveWorkspaceSecret(s.key, value));
        }}
      >
        <Input
          type="password"
          autoComplete="off"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={s.present ? "Nhập để thay khoá" : "Dán khoá"}
          aria-label={`Giá trị ${s.label}`}
          className="h-7 w-56 text-xs"
          disabled={disabled || pending}
        />
        <Button type="submit" size="sm" variant="outline" disabled={disabled || pending || !value.trim()}>
          Lưu
        </Button>
        {s.present ? (
          <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => confirm(`Xoá ${s.label}?`) && run(() => removeWorkspaceSecret(s.key))}>
            Xoá
          </Button>
        ) : null}
      </form>
      {msg ? <span className={`w-full text-xs ${msg.ok ? "text-success" : "text-destructive"}`}>{msg.text}</span> : null}
    </li>
  );
}
