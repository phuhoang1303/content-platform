"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, ChevronDown, ChevronRight, Circle, MinusCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { CORE_STEP_TITLES, GOALS, LANGUAGES, OPERATING_MODELS, SCOPES, SETUP_STEPS, TONES, type SetupProfile } from "@/lib/setup-profile";
import { saveSetupLaterAction, saveSetupStepAction } from "./actions";

const toLines = (v: string[]) => v.join("\n");
const fromLines = (v: string) =>
  v
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

/** Checkbox list of preset keys plus free-text lines (stored together in one string array). */
function MultiPick({ options, value, onChange, otherLabel }: { options: readonly { key: string; label: string }[]; value: string[]; onChange: (v: string[]) => void; otherLabel: string }) {
  const keys = new Set(options.map((o) => o.key));
  const others = value.filter((v) => !keys.has(v));
  return (
    <div className="space-y-2">
      <div className="grid gap-1.5 sm:grid-cols-2">
        {options.map((o) => (
          <label key={o.key} className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={value.includes(o.key)} onChange={(e) => onChange(e.target.checked ? [...value, o.key] : value.filter((v) => v !== o.key))} />
            {o.label}
          </label>
        ))}
      </div>
      <Textarea rows={2} placeholder={otherLabel} defaultValue={toLines(others)} onChange={(e) => onChange([...value.filter((v) => keys.has(v)), ...fromLines(e.target.value)])} className="text-sm" />
    </div>
  );
}

function Radio({ options, value, onChange, name }: { options: readonly { key: string; label: string }[]; value: string; onChange: (v: string) => void; name: string }) {
  return (
    <div className="grid gap-1.5 sm:grid-cols-3">
      {options.map((o) => (
        <label key={o.key} className={cn("flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm", value === o.key && "border-primary bg-accent/40")}>
          <input type="radio" name={name} checked={value === o.key} onChange={() => onChange(o.key)} />
          {o.label}
        </label>
      ))}
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export type BrandAnswers = { targetGuests: string; location: string };

/**
 * "Thiết lập workspace": 4 short core steps (each can be skipped and edited later) and an optional
 * "Hoàn thiện sau" group. Customers and place are the Brand Profile's own fields; the other answers are
 * the workspace profile the prompts read. Nothing is generated here.
 */
export function SetupWizard({ initial, brand: initialBrand, brandName }: { initial: SetupProfile; brand: BrandAnswers; brandName: string }) {
  const router = useRouter();
  const [step, setStep] = useState(() => Math.min(SETUP_STEPS, Math.max(1, ...[0, ...initial.done, ...initial.skipped].filter((d) => d <= SETUP_STEPS).map((d) => d + 1))));
  const [p, setP] = useState<SetupProfile>(initial);
  const [brand, setBrand] = useState<BrandAnswers>(initialBrand);
  const [laterOpen, setLaterOpen] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const [laterMsg, setLaterMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  const set = (patch: Partial<SetupProfile>) => setP({ ...p, ...patch });

  const go = (skip: boolean) =>
    start(async () => {
      const r = await saveSetupStepAction(step, p, { brand: step === 1 ? brand : undefined }, skip);
      setMsg(r);
      if (!r.ok) return;
      setP((cur) => ({
        ...cur,
        done: skip ? cur.done.filter((d) => d !== step) : [...new Set([...cur.done, step])],
        skipped: skip ? [...new Set([...cur.skipped, step])] : cur.skipped.filter((d) => d !== step),
      }));
      if (step < SETUP_STEPS) setStep(step + 1);
      else router.push("/goi-y-thiet-lap");
      router.refresh();
    });

  const saveLater = () =>
    start(async () => {
      setLaterMsg(await saveSetupLaterAction(p));
      router.refresh();
    });

  const stateOf = (n: number) => (p.done.includes(n) ? "done" : p.skipped.includes(n) ? "skipped" : "todo");

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-[14rem_1fr]">
        <ol className="space-y-1 text-sm" aria-label="Các bước">
          {CORE_STEP_TITLES.map((t, i) => {
            const n = i + 1;
            const s = stateOf(n);
            const Icon = s === "done" ? CheckCircle2 : s === "skipped" ? MinusCircle : Circle;
            return (
              <li key={t}>
                <button type="button" onClick={() => setStep(n)} className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted", step === n && "bg-muted font-medium")}>
                  <Icon className={cn("size-4", s === "done" ? "text-success" : "text-muted-foreground")} aria-hidden />
                  {n}. {t}
                </button>
              </li>
            );
          })}
        </ol>

        <div className="space-y-5 rounded-xl border bg-card p-5">
          <h2 className="text-lg font-semibold">
            Bước {step}/{SETUP_STEPS}: {CORE_STEP_TITLES[step - 1]}
          </h2>

          {step === 1 ? (
            <>
              <Field label="Khách hàng mục tiêu" hint={`Họ là ai, cần gì, thường hỏi gì. Cũng là ô "Khách mục tiêu" trong Cài đặt › Brand Profile.`}>
                <Textarea rows={4} value={brand.targetGuests} maxLength={3000} onChange={(e) => setBrand({ ...brand, targetGuests: e.target.value })} />
              </Field>
              <Field label="Phạm vi khách hàng">
                <Radio name="scope" options={SCOPES} value={p.scope} onChange={(v) => set({ scope: v as SetupProfile["scope"] })} />
              </Field>
              <Field label="Địa điểm (không bắt buộc)" hint={`Ví dụ: Quận 1, TP.HCM. Để trống nếu chỉ bán online. Cũng là ô "Địa điểm" trong Brand Profile.`}>
                <Input value={brand.location} maxLength={500} onChange={(e) => setBrand({ ...brand, location: e.target.value })} />
              </Field>
              <Field label="Ghi chú phạm vi (không bắt buộc)" hint="Ví dụ: Quận 1 và Quận 3; giao toàn quốc qua bưu điện.">
                <Input value={p.scopeNote} maxLength={200} onChange={(e) => set({ scopeNote: e.target.value })} />
              </Field>
            </>
          ) : null}

          {step === 2 ? (
            <>
              <Field label="Giọng văn">
                <MultiPick options={TONES} value={p.tones} onChange={(tones) => set({ tones })} otherLabel="Mô tả thêm (mỗi dòng một ý)" />
              </Field>
              <Field label="Điều cần tránh khi viết" hint="Ví dụ: không so sánh với đối thủ, không dùng tiếng lóng.">
                <Textarea rows={3} value={p.avoid} maxLength={1000} onChange={(e) => set({ avoid: e.target.value })} />
              </Field>
            </>
          ) : null}

          {step === 3 ? (
            <>
              <Field label="Chủ đề muốn viết (mỗi dòng một chủ đề)">
                <Textarea rows={5} defaultValue={toLines(p.topicsWant)} onChange={(e) => set({ topicsWant: fromLines(e.target.value) })} />
              </Field>
              <Field label="Chủ đề không đụng tới (mỗi dòng một chủ đề)">
                <Textarea rows={3} defaultValue={toLines(p.topicsAvoid)} onChange={(e) => set({ topicsAvoid: fromLines(e.target.value) })} />
              </Field>
              <Field label="Từ khóa quan tâm (mỗi dòng một từ khóa)">
                <Textarea rows={4} defaultValue={toLines(p.keywords)} onChange={(e) => set({ keywords: fromLines(e.target.value) })} className="text-sm" />
              </Field>
            </>
          ) : null}

          {step === 4 ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Bài SEO mỗi tuần" hint="Để trống: 2 bài.">
                <Input type="number" min={0} max={14} value={p.seoPerWeek ?? ""} onChange={(e) => set({ seoPerWeek: e.target.value === "" ? null : Number(e.target.value) })} />
              </Field>
              <Field label="Bài Facebook mỗi tuần" hint="Để trống: 4 bài. Cách đăng chọn ở Cài đặt › Bài Social.">
                <Input type="number" min={0} max={14} value={p.socialPerWeek ?? ""} onChange={(e) => set({ socialPerWeek: e.target.value === "" ? null : Number(e.target.value) })} />
              </Field>
            </div>
          ) : null}

          {msg ? <p className={cn("text-sm", msg.ok ? "text-success" : "text-destructive")}>{msg.message}</p> : null}
          <div className="flex flex-wrap items-center gap-2 border-t pt-4">
            <Button variant="ghost" disabled={pending || step === 1} onClick={() => setStep(step - 1)}>
              Quay lại
            </Button>
            <div className="flex-1" />
            <Button variant="outline" disabled={pending} onClick={() => go(true)}>
              Bỏ qua
            </Button>
            <Button disabled={pending} onClick={() => go(false)}>
              {pending ? "Đang lưu..." : step < SETUP_STEPS ? "Lưu và tiếp" : "Lưu, sang Gợi ý thiết lập"}
            </Button>
          </div>
        </div>
      </div>

      <section className="rounded-xl border bg-card">
        <button type="button" onClick={() => setLaterOpen((v) => !v)} className="flex w-full items-center gap-2 px-5 py-3 text-left text-sm font-medium" aria-expanded={laterOpen}>
          {laterOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
          Hoàn thiện sau (không bắt buộc)
          <span className="font-normal text-muted-foreground">: mô hình hoạt động, mục tiêu, ngôn ngữ, đối thủ</span>
        </button>
        {laterOpen ? (
          <div className="space-y-5 border-t px-5 py-4">
            <Field label="Mô hình hoạt động">
              <Radio name="model" options={OPERATING_MODELS} value={p.model} onChange={(v) => set({ model: v as SetupProfile["model"] })} />
            </Field>
            <Field label="Nội dung cần giúp được gì?">
              <MultiPick options={GOALS} value={p.goals} onChange={(goals) => set({ goals })} otherLabel="Mục tiêu khác (mỗi dòng một ý)" />
            </Field>
            <Field label="Ngôn ngữ nội dung" hint={p.languages.some((l) => l !== "vi") ? "Hiện app chỉ viết tiếng Việt; lựa chọn khác được lưu lại để dùng sau." : undefined}>
              <div className="flex gap-4">
                {LANGUAGES.map((l) => (
                  <label key={l.key} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={p.languages.includes(l.key)} onChange={(e) => set({ languages: e.target.checked ? [...p.languages, l.key] : p.languages.filter((x) => x !== l.key) })} />
                    {l.label}
                  </label>
                ))}
              </div>
            </Field>
            <Field label="Website đối thủ (mỗi dòng một địa chỉ)" hint={`Chỉ để AI hiểu thị trường; bài viết không nhắc tên đối thủ. Nguồn đọc để research thêm ở Research › Thư viện nguồn.`}>
              <Textarea rows={3} defaultValue={toLines(p.competitors)} onChange={(e) => set({ competitors: fromLines(e.target.value) })} className="text-sm" />
            </Field>
            {laterMsg ? <p className={cn("text-sm", laterMsg.ok ? "text-success" : "text-destructive")}>{laterMsg.message}</p> : null}
            <Button variant="outline" disabled={pending} onClick={saveLater}>
              {pending ? "Đang lưu..." : "Lưu phần hoàn thiện"}
            </Button>
          </div>
        ) : null}
      </section>
      <p className="text-xs text-muted-foreground">
        Lĩnh vực ở Cài đặt › Lĩnh vực, nhóm ảnh ở Cài đặt › Ảnh, mô tả {brandName} ở Cài đặt › Brand Profile.
      </p>
    </div>
  );
}
