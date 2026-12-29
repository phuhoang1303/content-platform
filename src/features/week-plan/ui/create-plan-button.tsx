"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { createWeekPlan } from "../actions";

export function CreatePlanButton({ weekStart }: { weekStart: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState<string[] | null>(null);
  const create = (confirmMissing: boolean) =>
    start(async () => {
      const r = await createWeekPlan(weekStart, confirmMissing);
      if (r.missing) setMissing(r.missing);
      else if (!r.ok) setError(r.message ?? "Không tạo được.");
    });
  return (
    <div className="flex flex-col items-center gap-2">
      {missing ? (
        <div className="max-w-md space-y-2 rounded-lg border border-warning/30 bg-warning-tint px-4 py-3 text-left text-sm text-warning">
          <p className="font-medium">Workspace chưa thiết lập đủ cho tuần đầu tiên. Còn thiếu:</p>
          <ul className="list-disc pl-5">
            {missing.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
          <p>
            Xem chi tiết ở{" "}
            <Link href="/" className="underline">
              Tổng quan
            </Link>
            . Vẫn lập kế hoạch được, nhưng research, ảnh hoặc đăng bài có thể chưa chạy đủ.
          </p>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={pending} onClick={() => create(true)}>
              Vẫn lập kế hoạch
            </Button>
            <Button size="sm" variant="ghost" disabled={pending} onClick={() => setMissing(null)}>
              Để sau
            </Button>
          </div>
        </div>
      ) : (
        <Button disabled={pending} onClick={() => create(false)}>
          {pending ? "Đang tạo..." : "Lập kế hoạch tuần này"}
        </Button>
      )}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}
