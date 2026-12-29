"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { INDUSTRIES } from "@/lib/industry";
import { createWorkspaceAction, type CreateWorkspaceState } from "./actions";

const selectClass =
  "h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export function StartForm() {
  const [state, action, pending] = useActionState<CreateWorkspaceState, FormData>(createWorkspaceAction, {});
  const [industry, setIndustry] = useState("");
  return (
    <form action={action} className="space-y-4">
      <div>
        <Label htmlFor="ws-name" className="mb-1.5">
          Tên thương hiệu
        </Label>
        <Input id="ws-name" name="name" required minLength={2} maxLength={80} placeholder="Ví dụ: Tiệm Bánh An Nhiên" />
      </div>
      <div>
        <Label htmlFor="ws-industry" className="mb-1.5">
          Lĩnh vực
        </Label>
        <select id="ws-industry" name="industry" value={industry} onChange={(e) => setIndustry(e.target.value)} className={selectClass}>
          <option value="">Chọn sau trong Cài đặt</option>
          {INDUSTRIES.map((i) => (
            <option key={i.key} value={i.key}>
              {i.label}
            </option>
          ))}
        </select>
        {industry === "khac" ? <Input name="industryCustom" required maxLength={80} placeholder="Tên lĩnh vực, ví dụ: nội thất" className="mt-2" /> : null}
      </div>
      <div>
        <Label htmlFor="ws-website" className="mb-1.5">
          Website (không bắt buộc)
        </Label>
        <Input id="ws-website" name="website" placeholder="https://ten-thuong-hieu.vn" />
      </div>
      <div>
        <Label htmlFor="ws-description" className="mb-1.5">
          Một câu mô tả (không bắt buộc)
        </Label>
        <Input id="ws-description" name="description" maxLength={300} placeholder="Ví dụ: Tiệm bánh mì nhà làm, bột chua tự nuôi, giao trong ngày ở Quận 1." />
        <p className="mt-1 text-xs text-muted-foreground">Thương hiệu làm gì, cho ai, ở đâu. Sửa thêm sau ở Cài đặt › Brand Profile.</p>
      </div>
      {state.message ? <p className={`text-sm ${state.ok ? "text-success" : "text-destructive"}`}>{state.message}</p> : null}
      <Button type="submit" disabled={pending} className="w-full">
        {pending ? "Đang tạo..." : "Tạo workspace"}
      </Button>
    </form>
  );
}
