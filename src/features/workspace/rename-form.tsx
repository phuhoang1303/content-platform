"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { renameWorkspaceAction } from "./actions";

/** Cài đặt › Website: the workspace's display name (shown in the switcher). */
export function RenameWorkspaceForm({ name }: { name: string }) {
  const router = useRouter();
  const [value, setValue] = useState(name);
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="min-w-60 flex-1">
        <Label htmlFor="ws-name-edit" className="mb-1.5">
          Tên workspace
        </Label>
        <Input id="ws-name-edit" value={value} maxLength={80} onChange={(e) => setValue(e.target.value)} />
      </div>
      <Button
        variant="outline"
        disabled={pending || value.trim() === name}
        onClick={() =>
          start(async () => {
            const r = await renameWorkspaceAction(value);
            setMsg(r);
            router.refresh();
          })
        }
      >
        Đổi tên
      </Button>
      {msg ? <p className={`w-full text-sm ${msg.ok ? "text-success" : "text-destructive"}`}>{msg.message}</p> : null}
    </div>
  );
}
