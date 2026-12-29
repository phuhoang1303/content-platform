"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { switchWorkspace } from "./actions";

export function WorkspaceSwitcher({
  workspaces,
  currentId,
}: {
  workspaces: { id: number; name: string }[];
  currentId: number;
}) {
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        Workspace
      </span>
      <select
        className="h-9 w-full rounded-lg border border-sidebar-border bg-card px-2 text-sm font-medium disabled:opacity-60"
        value={currentId}
        disabled={pending}
        onChange={(e) => {
          if (e.target.value === "new") {
            e.target.value = String(currentId);
            router.push("/bat-dau?moi=1");
            return;
          }
          const id = Number(e.target.value);
          startTransition(() => switchWorkspace(id));
        }}
      >
        {workspaces.map((w) => (
          <option key={w.id} value={w.id}>
            {w.name}
          </option>
        ))}
        <option value="new">+ Tạo workspace mới</option>
      </select>
    </label>
  );
}
