"use client";

import { useActionState, useState, useTransition } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { saveFacebookSettings, saveSocialRules, testFacebookConnection } from "../actions";
import type { FormState } from "../schema";
import { FieldError, FormMessage } from "./form-bits";

type LastCheck = { checkedAt: number; ok: boolean; pageId: string; pageName: string; message: string } | null;

const fmt = (ms: number) =>
  new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" }).format(new Date(ms));

/** Facebook Page of this workspace. The Page access token is entered above as an encrypted secret. */
export function FacebookSection({ initial }: { initial: { pageId: string; apiVersion: string; pageName: string; lastCheck: LastCheck; warning: string | null } }) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveFacebookSettings, {});
  const [test, setTest] = useState<{ ok: boolean; message: string } | null>(null);
  const [testing, startTest] = useTransition();
  const e = state.errors ?? {};
  const last = initial.lastCheck;
  return (
    <form action={action} className="space-y-3">
      <div>
        <Label htmlFor="fb-page-name" className="mb-1.5">
          Tên fanpage chính (để phân biệt với fanpage thử nghiệm)
        </Label>
        <Input id="fb-page-name" name="pageName" defaultValue={initial.pageName} placeholder="Tên fanpage đúng như trên Facebook" />
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <Label htmlFor="fb-page" className="mb-1.5">
            Page ID của fanpage
          </Label>
          <Input id="fb-page" name="pageId" defaultValue={initial.pageId} placeholder="123456789012345" inputMode="numeric" aria-invalid={Boolean(e.pageId)} />
          <FieldError message={e.pageId} />
        </div>
        <div>
          <Label htmlFor="fb-version" className="mb-1.5">
            Graph API version
          </Label>
          <Input id="fb-version" name="apiVersion" defaultValue={initial.apiVersion} placeholder="v27.0" aria-invalid={Boolean(e.apiVersion)} />
          <FieldError message={e.apiVersion} />
        </div>
      </div>
      {last ? (
        <p className="text-sm text-muted-foreground">
          Lần kiểm tra gần nhất ({fmt(last.checkedAt)}):{" "}
          <span className={last.ok ? "text-success" : "text-destructive"}>{last.pageName ? `fanpage "${last.pageName}"` : "lỗi"}</span>
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">Chưa kiểm tra kết nối. Nhập Page ID và token, lưu, rồi bấm Kiểm tra kết nối.</p>
      )}
      {initial.warning ? (
        <p className="flex items-start gap-1.5 rounded-lg bg-warning-tint px-3 py-2 text-sm text-warning">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          {initial.warning}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? "Đang lưu..." : "Lưu cài đặt Facebook"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={testing}
          onClick={() =>
            startTest(async () => {
              setTest(await testFacebookConnection());
            })
          }
        >
          {testing ? <Loader2 className="animate-spin" /> : null}
          Kiểm tra kết nối
        </Button>
        <FormMessage state={state} />
      </div>
      {test ? <p className={`text-sm ${test.ok ? "text-success" : "text-destructive"}`}>{test.message}</p> : null}
    </form>
  );
}

type Rules = {
  lengthRanges: { khoanh_khac: number[]; goc_nhin: number[]; tu_bai_seo: number[] };
  maxHashtags: number;
  ctaPhrases: string[];
  utmTemplate: string;
};

const FORMATS = [
  { key: "khoanh_khac", label: "Khoảnh khắc" },
  { key: "goc_nhin", label: "Góc nhìn / kiến thức" },
  { key: "tu_bai_seo", label: "Từ bài SEO" },
] as const;

/** Code-only checks for social posts (Phase 3). */
export function SocialRulesSection({ initial }: { initial: Rules }) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveSocialRules, {});
  const e = state.errors ?? {};
  return (
    <form action={action} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        {FORMATS.map((f) => (
          <div key={f.key}>
            <Label className="mb-1.5">{f.label} (số ký tự)</Label>
            <div className="flex items-center gap-2">
              <Input name={`${f.key}_min`} type="number" defaultValue={initial.lengthRanges[f.key][0]} aria-label={`${f.label} tối thiểu`} />
              <span className="text-muted-foreground">-</span>
              <Input name={`${f.key}_max`} type="number" defaultValue={initial.lengthRanges[f.key][1]} aria-label={`${f.label} tối đa`} />
            </div>
            <FieldError message={e[f.key]} />
          </div>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <Label htmlFor="max-hashtags" className="mb-1.5">
            Số hashtag tối đa
          </Label>
          <Input id="max-hashtags" name="maxHashtags" type="number" defaultValue={initial.maxHashtags} />
          <FieldError message={e.maxHashtags} />
        </div>
        <div className="sm:col-span-2">
          <Label htmlFor="utm" className="mb-1.5">
            UTM cho link về website (để trống nếu không dùng)
          </Label>
          <Input id="utm" name="utmTemplate" defaultValue={initial.utmTemplate} placeholder="utm_source=facebook&utm_medium=social&utm_campaign={slug}" />
          <FieldError message={e.utmTemplate} />
        </div>
      </div>
      <div>
        <Label htmlFor="cta" className="mb-1.5">
          Cụm từ tính là lời kêu gọi hành động (mỗi dòng một cụm)
        </Label>
        <Textarea id="cta" name="ctaPhrases" rows={5} defaultValue={initial.ctaPhrases.join("\n")} />
        <FieldError message={e.ctaPhrases} />
        <p className="mt-1 text-xs text-muted-foreground">Mỗi bài có tối đa một lời kêu gọi hoặc link; bài &quot;Từ bài SEO&quot; cần đúng một link.</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? "Đang lưu..." : "Lưu quy tắc social"}
        </Button>
        <FormMessage state={state} />
      </div>
    </form>
  );
}
