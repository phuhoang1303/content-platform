"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { SanityPostFields } from "@/lib/workspace-settings";
import { saveSanityFieldsAction, saveWebsiteKindAction, testSanityConnection } from "../actions";
import { selectClass } from "./form-bits";

type Check = Awaited<ReturnType<typeof testSanityConnection>>;

/** "Kết nối website": Sanity or only the export file. */
export function WebsiteKindSection({ kind }: { kind: "sanity" | "export" }) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  const options = [
    { id: "sanity" as const, title: "Sanity", text: "App gửi bản nháp và xuất bản bài SEO lên Sanity (có xác nhận), đăng được theo lịch." },
    { id: "export" as const, title: "Chỉ xuất file", text: "App không kết nối website: tải file .md/.html, tự đăng, rồi bấm \"Đánh dấu đã đăng\"." },
  ];
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-sm font-medium">Loại kết nối website</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((o) => (
          <label key={o.id} className={`flex cursor-pointer gap-2 rounded-lg border p-3 text-sm ${kind === o.id ? "border-primary bg-accent/40" : "hover:bg-muted/50"}`}>
            <input
              type="radio"
              name="websiteKind"
              checked={kind === o.id}
              disabled={pending}
              onChange={() =>
                start(async () => {
                  setMsg(await saveWebsiteKindAction(o.id));
                  router.refresh();
                })
              }
              className="mt-0.5"
            />
            <span>
              <span className="font-medium">{o.title}</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{o.text}</span>
            </span>
          </label>
        ))}
      </div>
      {msg ? <p className={`text-sm ${msg.ok ? "text-success" : "text-destructive"}`}>{msg.message}</p> : null}
    </fieldset>
  );
}

const FIELDS: { key: keyof SanityPostFields; label: string; optional?: boolean; hint?: string }[] = [
  { key: "docType", label: "Kiểu tài liệu bài viết" },
  { key: "idPattern", label: "Mẫu id tài liệu", hint: "phải có {slug}" },
  { key: "title", label: "Tiêu đề" },
  { key: "titleAlt", label: "Tiêu đề phụ (ngôn ngữ 2)", optional: true },
  { key: "slug", label: "Slug" },
  { key: "excerpt", label: "Mô tả", optional: true },
  { key: "excerptAlt", label: "Mô tả phụ (ngôn ngữ 2)", optional: true },
  { key: "body", label: "Thân bài (Portable Text)" },
  { key: "publishedAt", label: "Ngày đăng", optional: true },
  { key: "category", label: "Danh mục", optional: true },
  { key: "visibleFlag", label: "Cờ hiển thị (true khi xuất bản)", optional: true },
  { key: "featuredFlag", label: "Cờ nổi bật (false khi tạo)", optional: true },
  { key: "readTime", label: "Thời gian đọc (phút)", optional: true },
  { key: "gradient", label: "Gradient thẻ bài", optional: true },
];

/** Field mapping of the Sanity `post` schema, with the read-only check that proposes a mapping. */
export function SanityFieldsSection({ initial, preset }: { initial: SanityPostFields; preset: SanityPostFields }) {
  const router = useRouter();
  const [f, setF] = useState<SanityPostFields>(initial);
  const [msg, setMsg] = useState<{ ok: boolean; message: string; errors?: Record<string, string> } | null>(null);
  const [check, setCheck] = useState<Check | null>(null);
  const [pending, start] = useTransition();
  const save = (fields: SanityPostFields) =>
    start(async () => {
      const r = await saveSanityFieldsAction(fields);
      setMsg(r);
      if (r.ok) setF(fields);
      router.refresh();
    });
  const issuesFor = (k: keyof SanityPostFields) => check?.issues?.filter((i) => i.field === k) ?? [];

  return (
    <div className="space-y-4 text-sm">
      <p className="text-xs text-muted-foreground">
        Tên trường trong schema <code>post</code> của website. Trường không bắt buộc để trống thì app không gửi (ví dụ website chỉ có một ngôn ngữ: để trống tiêu đề phụ và mô tả phụ). Trường ảnh (ảnh bìa, khối ảnh, alt, credit) chỉnh ở Cài đặt › Ảnh.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {FIELDS.map((x) => (
          <div key={x.key}>
            <Label className="mb-1.5">
              {x.label}
              {x.optional ? <span className="ml-1 text-xs font-normal text-muted-foreground">(không bắt buộc)</span> : null}
              {x.hint ? <span className="ml-1 text-xs font-normal text-muted-foreground">({x.hint})</span> : null}
            </Label>
            <Input value={String(f[x.key])} onChange={(e) => setF({ ...f, [x.key]: e.target.value.trim() })} className="font-mono text-xs" aria-invalid={Boolean(msg?.errors?.[x.key])} />
            {msg?.errors?.[x.key] ? <p className="mt-1 text-xs text-destructive">{msg.errors[x.key]}</p> : null}
            {issuesFor(x.key).map((i) => (
              <p key={i.message} className="mt-1 text-xs text-warning">
                {i.message}
              </p>
            ))}
            {check?.proposal && check.proposal[x.key] !== f[x.key] ? (
              <p className="mt-1 text-xs text-seo">Đề xuất: &quot;{String(check.proposal[x.key]) || "(để trống)"}&quot;</p>
            ) : null}
          </div>
        ))}
        <div>
          <Label className="mb-1.5">Danh mục là</Label>
          <select className={selectClass} value={f.categoryMode} onChange={(e) => setF({ ...f, categoryMode: e.target.value as "array" | "single" })}>
            <option value="array">Mảng tham chiếu (nhiều danh mục)</option>
            <option value="single">Một tham chiếu</option>
          </select>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" disabled={pending} onClick={() => save(f)}>
          Lưu ánh xạ
        </Button>
        <Button variant="ghost" disabled={pending} onClick={() => setF({ ...preset })}>
          Điền mẫu tối giản
        </Button>
        <Button
          variant="ghost"
          disabled={pending}
          onClick={() =>
            start(async () => {
              setCheck(await testSanityConnection());
            })
          }
        >
          {pending ? <Loader2 className="animate-spin" /> : null}
          Kiểm tra kết nối (chỉ đọc)
        </Button>
        {check?.proposal ? (
          <Button disabled={pending} onClick={() => save(check.proposal!)}>
            Dùng đề xuất
          </Button>
        ) : null}
      </div>
      {msg && !msg.errors ? <p className={msg.ok ? "text-success" : "text-destructive"}>{msg.message}</p> : null}
      {check ? (
        <div className={`rounded-lg px-3 py-2 ${check.ok ? "bg-success-tint text-success" : "bg-warning-tint text-warning"}`}>
          <p>{check.message}</p>
          {check.sampleFields?.length ? <p className="mt-1 break-words text-xs opacity-80">Trường trong bài mẫu: {check.sampleFields.join(", ")}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
