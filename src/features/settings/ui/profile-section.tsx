"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { defaultLocal, defaultStrict, INDUSTRIES, type Industry } from "@/lib/industry";
import type { LengthRanges, StrictMode } from "@/lib/workspace-settings";
import { Textarea } from "@/components/ui/textarea";
import { saveContentProfileAction } from "../actions";
import type { FormState } from "../schema";
import { FieldError, FormMessage, selectClass } from "./form-bits";

export type ContentProfileView = { industry: Industry | null; local: boolean; lengthCheck: boolean; lengthRanges: LengthRanges; strict: StrictMode };

const FORMATS = [
  { key: "listicle", label: "Danh sách (Top N)" },
  { key: "review", label: "Review" },
  { key: "guide", label: "Hướng dẫn" },
  { key: "explainer", label: "Giải thích" },
] as const;

/** Industry of the workspace, local-business rules and the SEO length check. */
export function ProfileSection({ initial }: { initial: ContentProfileView }) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveContentProfileAction, {});
  const e = state.errors ?? {};
  const [key, setKey] = useState<string>(initial.industry?.key ?? "");
  const [local, setLocal] = useState(initial.local);
  const [lengthCheck, setLengthCheck] = useState(initial.lengthCheck);
  const [strict, setStrict] = useState(initial.strict.enabled);

  return (
    <form action={action} className="space-y-5 text-sm">
      {!initial.industry ? (
        <p className="rounded-lg bg-warning-tint px-3 py-2 text-warning">Chưa chọn lĩnh vực. App đang dùng câu chữ trung tính và tắt quy tắc địa phương cho workspace này.</p>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="pf-industry" className="mb-1.5">
            Lĩnh vực
          </Label>
          <select
            id="pf-industry"
            name="industry"
            value={key}
            onChange={(ev) => {
              setKey(ev.target.value);
              const info = INDUSTRIES.find((i) => i.key === ev.target.value);
              if (info) {
                setLocal(defaultLocal({ key: info.key, custom: "" }));
                setStrict(defaultStrict({ key: info.key, custom: "" }));
              }
            }}
            className={selectClass}
          >
            <option value="" disabled>
              Chọn lĩnh vực...
            </option>
            {INDUSTRIES.map((i) => (
              <option key={i.key} value={i.key}>
                {i.label}
              </option>
            ))}
          </select>
          <FieldError message={e.industry} />
          <p className="mt-1 text-xs text-muted-foreground">Lưu trú dùng từ ngữ về phòng và lưu trú; lĩnh vực khác dùng từ ngữ trung tính. Đổi lĩnh vực không viết lại quy tắc viết đã có ở Brand Profile.</p>
        </div>
        {key === "khac" ? (
          <div>
            <Label htmlFor="pf-custom" className="mb-1.5">
              Tên lĩnh vực
            </Label>
            <Input id="pf-custom" name="industryCustom" defaultValue={initial.industry?.custom ?? ""} placeholder="Ví dụ: nội thất, thú cưng" maxLength={80} />
            <FieldError message={e.industryCustom} />
          </div>
        ) : null}
      </div>

      <label className="flex items-start gap-2">
        <input type="checkbox" name="localRules" checked={local} onChange={(ev) => setLocal(ev.target.checked)} className="mt-1" />
        <span>
          <span className="font-medium">Kinh doanh tại một địa phương (quy tắc địa phương)</span>
          <span className="mt-0.5 block text-xs text-muted-foreground">
            Khi bật: kế hoạch tuần và truy vấn nghiên cứu gắn với khu vực của thương hiệu; tìm trong thư viện nguồn ưu tiên bài cùng quận, thành phố và bỏ bài nói về nơi khác; loại bài &quot;review một địa điểm&quot;, &quot;ăn gì / đi đâu&quot;. Nhận diện quận hiện chỉ biết các quận của TP.HCM.
          </span>
        </span>
      </label>

      <div className="space-y-2">
        <label className="flex items-start gap-2">
          <input type="checkbox" name="lengthCheck" checked={lengthCheck} onChange={(ev) => setLengthCheck(ev.target.checked)} className="mt-1" />
          <span>
            <span className="font-medium">Kiểm tra độ dài bài SEO theo loại bài</span>
            <span className="mt-0.5 block text-xs text-muted-foreground">Chỉ cảnh báo, không chặn duyệt. Khoảng số chữ vẫn được gửi cho AI khi viết, kể cả khi tắt kiểm tra.</span>
          </span>
        </label>
        <div className="grid gap-3 sm:grid-cols-4">
          {FORMATS.map((f) => (
            <div key={f.key}>
              <p className="mb-1 text-xs font-medium">{f.label}</p>
              <div className="flex items-center gap-1">
                <Input name={`len_${f.key}_min`} type="number" min={100} max={20000} defaultValue={initial.lengthRanges[f.key][0]} aria-label={`${f.label}: tối thiểu`} className="h-8" />
                <span className="text-muted-foreground">-</span>
                <Input name={`len_${f.key}_max`} type="number" min={100} max={20000} defaultValue={initial.lengthRanges[f.key][1]} aria-label={`${f.label}: tối đa`} className="h-8" />
              </div>
              <FieldError message={e[`len_${f.key}`]} />
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-2 rounded-lg border p-3">
        <label className="flex items-start gap-2">
          <input type="checkbox" name="strict" checked={strict} onChange={(ev) => setStrict(ev.target.checked)} className="mt-1" />
          <span>
            <span className="font-medium">Chế độ chặt (lĩnh vực nhạy cảm)</span>
            <span className="mt-0.5 block text-xs text-muted-foreground">
              Bật sẵn cho Sức khỏe, Tài chính, Pháp lý. Khi bật: AI được dặn mọi khẳng định chuyên môn phải có thẻ dữ kiện, không hứa kết quả, không thay lời khuyên chuyên gia; dữ kiện từ site chưa đánh dấu &quot;tin cậy&quot; phải xác nhận; app tự thêm dòng miễn trừ cuối bài SEO; bài có cụm từ hứa hẹn không duyệt được.
            </span>
          </span>
        </label>
        <div className={strict ? "space-y-3" : "hidden"}>
          <div>
            <Label htmlFor="pf-disclaimer" className="mb-1.5">
              Dòng miễn trừ (thêm cuối bài SEO)
            </Label>
            <Textarea id="pf-disclaimer" name="disclaimer" rows={2} defaultValue={initial.strict.disclaimer} maxLength={500} />
          </div>
          <div>
            <Label htmlFor="pf-promises" className="mb-1.5">
              Cụm từ hứa hẹn bị chặn (mỗi dòng một cụm)
            </Label>
            <Textarea id="pf-promises" name="promisePhrases" rows={5} defaultValue={initial.strict.promisePhrases.join("\n")} className="text-xs" />
          </div>
          <label className="flex items-start gap-2">
            <input type="checkbox" name="expertReview" defaultChecked={initial.strict.expertReview} className="mt-1" />
            <span>
              <span className="font-medium">Cần chuyên gia xem lại trước khi duyệt</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">Bài SEO chỉ duyệt được sau khi bạn bấm &quot;Chuyên gia đã xem&quot; ở tab Kiểm tra; sửa bài thì phải xem lại.</span>
            </span>
          </label>
        </div>
      </div>

      <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
        Luôn bật, không tắt được (quy tắc cứng): mọi giá, giờ, địa chỉ, số điện thoại và con số trong bài phải có thẻ dữ kiện kèm nguồn.
      </p>

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Đang lưu..." : "Lưu lĩnh vực và quy tắc"}
        </Button>
        <FormMessage state={state} />
      </div>
    </form>
  );
}
