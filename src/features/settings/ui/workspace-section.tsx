"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { saveWorkspaceSettings } from "../actions";
import type { FormState } from "../schema";
import { FieldError, FormMessage, selectClass } from "./form-bits";

export type WorkspaceSettingsView = {
  siteBaseUrl: string;
  internalLinksText: string;
  crawlerName: string;
  crawlerUrl: string;
  researchMode: string;
};

/** Values that differ per project (rule 9): nothing here is hard-coded in the app. */
export function WorkspaceSection({ initial }: { initial: WorkspaceSettingsView }) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveWorkspaceSettings, {});
  const e = state.errors ?? {};

  return (
    <form action={action} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="ws-site" className="mb-1.5">
            Website
          </Label>
          <Input id="ws-site" name="siteBaseUrl" placeholder="https://ten-thuong-hieu.vn" defaultValue={initial.siteBaseUrl} aria-invalid={Boolean(e.siteBaseUrl)} />
          <FieldError message={e.siteBaseUrl} />
          <p className="mt-1 text-xs text-muted-foreground">Không research và không thêm vào thư viện nguồn tên miền này.</p>
        </div>
        <div className="sm:col-span-2">
          <Label htmlFor="ws-links" className="mb-1.5">
            Liên kết nội bộ cho bài SEO (mỗi dòng: đường dẫn | tên trang)
          </Label>
          <Textarea
            id="ws-links"
            name="internalLinks"
            rows={4}
            placeholder={"/san-pham | Sản phẩm\n/lien-he | Liên hệ\n/blog | Blog"}
            defaultValue={initial.internalLinksText}
            aria-invalid={Boolean(e.internalLinks)}
            className="font-mono text-xs"
          />
          <FieldError message={e.internalLinks} />
        </div>
        <div>
          <Label htmlFor="ws-crawler-name" className="mb-1.5">
            Tên bot đọc trang (User-Agent)
          </Label>
          <Input id="ws-crawler-name" name="crawlerName" placeholder="TenThuongHieuBot" defaultValue={initial.crawlerName} aria-invalid={Boolean(e.crawlerName)} />
          <FieldError message={e.crawlerName} />
        </div>
        <div>
          <Label htmlFor="ws-crawler-url" className="mb-1.5">
            URL liên hệ của bot (để trống = dùng Website)
          </Label>
          <Input id="ws-crawler-url" name="crawlerUrl" placeholder="https://ten-thuong-hieu.vn" defaultValue={initial.crawlerUrl} aria-invalid={Boolean(e.crawlerUrl)} />
          <FieldError message={e.crawlerUrl} />
        </div>
        <div className="sm:col-span-2">
          <Label htmlFor="ws-research-mode" className="mb-1.5">
            Cách research
          </Label>
          <select id="ws-research-mode" name="researchMode" defaultValue={initial.researchMode} className={selectClass}>
            <option value="library_first">Thư viện nguồn trước, Tavily khi thiếu (mặc định)</option>
            <option value="tavily_only">Chỉ dùng Tavily</option>
          </select>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Đang lưu..." : "Lưu cài đặt website"}
        </Button>
        <FormMessage state={state} />
      </div>
    </form>
  );
}
