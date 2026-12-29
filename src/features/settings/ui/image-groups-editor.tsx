"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ImageGroup } from "@/lib/workspace-settings";
import { useVocab } from "@/features/workspace/vocab-context";
import { selectClass } from "./form-bits";

const ROLE_HELP: Record<ImageGroup["role"], string> = {
  room: "Ảnh thật của thương hiệu. AI không bao giờ tạo hay sửa các ảnh này.",
  area: "Ảnh bối cảnh minh họa chủ đề bài.",
  stock: "Ảnh Pexels/Unsplash, cần nguon.csv hoặc tên file có tác giả.",
};

/**
 * Image groups: one first-level folder each, with a role and an optional note for the AI. Sent as JSON
 * in the hidden "groups" field of the image settings form.
 */
export function ImageGroupsEditor({ initial, error, onChange }: { initial: ImageGroup[]; error?: string; onChange?: (groups: ImageGroup[]) => void }) {
  const { roleShort } = useVocab();
  const [groups, setGroupsState] = useState<ImageGroup[]>(initial);
  const setGroups = (g: ImageGroup[]) => {
    setGroupsState(g);
    onChange?.(g);
  };
  const set = (i: number, patch: Partial<ImageGroup>) => setGroups(groups.map((g, j) => (j === i ? { ...g, ...patch } : g)));
  // the workspace word in brackets only when it adds something (lodging: "Phòng", "Khu vực")
  const withWord = (base: string, word: string) => (word.toLowerCase().includes(base.toLowerCase()) || base.toLowerCase().includes(word.toLowerCase()) ? base : `${base} (${word})`);
  const roleName = { room: withWord("Ảnh thật", roleShort.room), area: withWord("Bối cảnh", roleShort.area), stock: "Stock có nguồn" };

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">Nhóm ảnh</p>
      <p className="text-xs text-muted-foreground">
        Mỗi nhóm là một thư mục con ngay trong thư mục ảnh. Trong mỗi nhóm có thể chia thư mục con theo phòng, sản phẩm hay địa điểm. App chọn ảnh theo vai trò của nhóm, không theo tên thư mục.
      </p>
      <input type="hidden" name="groups" value={JSON.stringify(groups)} />
      <div className="space-y-2">
        {groups.map((g, i) => (
          <div key={i} className="grid gap-2 rounded-lg border p-2 sm:grid-cols-[1fr_12rem_1.4fr_auto]">
            <Input value={g.folder} onChange={(e) => set(i, { folder: e.target.value })} placeholder="Tên thư mục" aria-label="Tên thư mục" />
            <select value={g.role} onChange={(e) => set(i, { role: e.target.value as ImageGroup["role"] })} className={selectClass} aria-label="Vai trò">
              {(["room", "area", "stock"] as const).map((r) => (
                <option key={r} value={r}>
                  {roleName[r]}
                </option>
              ))}
            </select>
            <Input value={g.note} onChange={(e) => set(i, { note: e.target.value })} placeholder="Ghi chú cho AI (không bắt buộc), vd: ảnh món ăn của quán" aria-label="Ghi chú cho AI" />
            <Button type="button" variant="ghost" size="icon" onClick={() => setGroups(groups.filter((_, j) => j !== i))} disabled={groups.length <= 1} aria-label="Xóa nhóm">
              <Trash2 className="size-4" />
            </Button>
            <p className="text-xs text-muted-foreground sm:col-span-4">{ROLE_HELP[g.role]}</p>
          </div>
        ))}
      </div>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      <Button type="button" variant="outline" size="sm" onClick={() => setGroups([...groups, { folder: "", role: "area", note: "" }])} disabled={groups.length >= 12}>
        <Plus className="size-4" /> Thêm nhóm
      </Button>
      <p className="text-xs text-muted-foreground">Đổi tên hay vai trò của nhóm thì bấm &quot;Quét lại&quot; ở Thư viện ảnh để xếp lại ảnh.</p>
    </div>
  );
}
