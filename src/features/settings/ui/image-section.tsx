"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { saveImageSettings } from "../actions";
import type { FormState } from "../schema";
import { FieldError, FormMessage } from "./form-bits";
import { ImageGroupsEditor } from "./image-groups-editor";
import type { ImageGroup } from "@/lib/workspace-settings";

export type ImageSettingsView = {
  rootPath: string;
  groups: ImageGroup[];
  sanity: { coverField: string; blockType: string; altField: string; creditField: string };
};

const SANITY_FIELDS = [
  { key: "coverField", label: "Trường ảnh bìa" },
  { key: "blockType", label: "Kiểu khối ảnh trong bài" },
  { key: "altField", label: "Trường alt" },
  { key: "creditField", label: "Trường ghi nguồn" },
] as const;

/** Image folder of this workspace (a Google Drive folder synced to the PC) and Sanity image fields. */
export function ImageSection({ initial }: { initial: ImageSettingsView }) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveImageSettings, {});
  const e = state.errors ?? {};
  return (
    <form action={action} className="space-y-4">
      <div>
        <Label htmlFor="img-root" className="mb-1.5">
          Thư mục ảnh trên máy (Google Drive đã đồng bộ)
        </Label>
        <Input id="img-root" name="rootPath" defaultValue={initial.rootPath} placeholder="G:\My Drive\Anh thuong hieu" aria-invalid={Boolean(e.rootPath)} />
        <FieldError message={e.rootPath} />
        <p className="mt-1 text-xs text-muted-foreground">
          Nên chọn &quot;Có thể dùng khi không có mạng&quot; cho thư mục này trong Google Drive, để app đọc được ảnh.
        </p>
      </div>
      <ImageGroupsEditor initial={initial.groups} error={e.groups} />
      <div>
        <p className="mb-2 text-sm font-medium">Trường ảnh trên Sanity</p>
        <p className="mb-3 text-xs text-muted-foreground">
          Giả định cho đến khi có schema của website: ảnh bìa ở <code>featuredImage</code>, khối ảnh <code>image</code> có <code>alt</code> và <code>credit</code>.
        </p>
        <div className="grid gap-4 sm:grid-cols-4">
          {SANITY_FIELDS.map((f) => (
            <div key={f.key}>
              <Label htmlFor={`img-sanity-${f.key}`} className="mb-1.5">
                {f.label}
              </Label>
              <Input id={`img-sanity-${f.key}`} name={`sanity_${f.key}`} defaultValue={initial.sanity[f.key]} className="font-mono text-xs" aria-invalid={Boolean(e[`sanity_${f.key}`])} />
              <FieldError message={e[`sanity_${f.key}`]} />
            </div>
          ))}
        </div>
      </div>
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Đang lưu..." : "Lưu cài đặt ảnh"}
        </Button>
        <FormMessage state={state} />
      </div>
    </form>
  );
}
