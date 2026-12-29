"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { SlotImage, SlotView } from "@/lib/images/queue";
import { approveImageSlots, saveSlotAlt, searchSlotImages, selectSlotImage } from "../actions";
import { SLOT_STATUS_LABELS, SLOT_STATUS_TONE, thumbUrl } from "../labels";
import { useVocab } from "@/features/workspace/vocab-context";
import type { UiVocab } from "@/lib/industry";

const ALT_MAX = 125;

function Thumb({ img, size = "md", active, onClick, title }: { img: SlotImage; size?: "sm" | "md"; active?: boolean; onClick?: () => void; title?: string }) {
  const cls = size === "sm" ? "h-16 w-24" : "h-28 w-40";
  const inner = img.hasThumb ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={thumbUrl(img.id)} alt={img.altSuggested || ""} className="size-full object-cover" loading="lazy" />
  ) : (
    <span className="flex size-full items-center justify-center text-[10px] text-muted-foreground">Không có ảnh xem trước</span>
  );
  const box = `relative ${cls} shrink-0 overflow-hidden rounded-md border bg-muted ${active ? "ring-2 ring-primary" : ""}`;
  return onClick ? (
    <button type="button" onClick={onClick} className={`${box} hover:ring-2 hover:ring-primary/50`} title={title}>
      {inner}
    </button>
  ) : (
    <div className={box} title={title}>
      {inner}
    </div>
  );
}

function caption(img: SlotImage, roleShort: UiVocab["roleShort"]): string {
  const credit = img.creditAuthor ? ` · Ảnh: ${img.creditAuthor} / ${img.creditSource === "unsplash" ? "Unsplash" : "Pexels"}` : "";
  return `${roleShort[img.source]}${img.groupName ? ` · ${img.groupName}` : ""}${credit}`;
}

/**
 * One image position: the selected image with its alt (required), 2-3 candidates to switch to, a
 * library search, and approve. Used in the "Ảnh" tab and the SEO editor.
 */
export function SlotCard({
  slot,
  selectable,
  checked,
  onCheck,
  compact,
}: {
  slot: SlotView;
  selectable?: boolean;
  checked?: boolean;
  onCheck?: (v: boolean) => void;
  compact?: boolean;
}) {
  const router = useRouter();
  const [alt, setAlt] = useState(slot.alt);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const [searching, setSearching] = useState(false);
  const vocab = useVocab();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SlotImage[] | null>(null);

  const run = (fn: () => Promise<{ ok: boolean; message?: string }>) =>
    start(async () => {
      const r = await fn();
      setMsg({ ok: r.ok, text: r.message ?? "" });
      router.refresh();
    });

  const pick = (img: SlotImage) => run(() => selectSlotImage(slot.id, img.id));
  const search = () =>
    start(async () => {
      setResults(await searchSlotImages(slot.id, q));
    });

  const altDirty = alt.trim() !== slot.alt;
  const others = slot.candidates.filter((c) => c.id !== slot.selected?.id);

  return (
    <div className="space-y-2 rounded-lg border bg-card p-3">
      <div className="flex flex-wrap items-center gap-2">
        {selectable ? <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={checked} onChange={(e) => onCheck?.(e.target.checked)} disabled={slot.status !== "selected"} aria-label={`Chọn ${slot.label} để duyệt`} /> : null}
        <span className="text-sm font-medium">{slot.label}</span>
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${SLOT_STATUS_TONE[slot.status]}`}>{SLOT_STATUS_LABELS[slot.status]}</span>
        {slot.suggested ? <span className="text-[11px] text-muted-foreground">(gợi ý của app)</span> : null}
        <span className="text-[11px] text-muted-foreground">
          · {slot.sourcePref === "room" ? vocab.slotOnlyBrand : slot.roomOk ? vocab.slotContextStockBrand : vocab.slotContextStock}
        </span>
      </div>
      {slot.purpose || slot.subject ? <p className="text-xs text-muted-foreground">{[slot.purpose, slot.subject && `Chủ thể: ${slot.subject}`].filter(Boolean).join(" · ")}</p> : null}

      <div className={compact ? "space-y-2" : "flex flex-wrap gap-3"}>
        {slot.selected ? (
          <div className="space-y-1">
            <Thumb img={slot.selected} title={slot.selected.relPath} />
            <p className="max-w-40 truncate text-[11px] text-muted-foreground" title={caption(slot.selected, vocab.roleShort)}>
              {caption(slot.selected, vocab.roleShort)}
            </p>
            {!slot.selected.usable ? <p className="text-[11px] text-warning">Ảnh không còn dùng được, hãy đổi ảnh.</p> : null}
          </div>
        ) : (
          <div className="flex h-28 w-40 items-center justify-center rounded-md border border-dashed p-2 text-center text-xs text-muted-foreground">
            {slot.status === "no_candidates" ? "Không có ảnh phù hợp trong thư viện" : "Chưa chọn ảnh"}
          </div>
        )}
        {others.length ? (
          <div className="space-y-1">
            <p className="text-[11px] text-muted-foreground">Ứng viên khác (bấm để chọn)</p>
            <div className="flex flex-wrap gap-2">
              {others.map((c) => (
                <Thumb key={c.id} img={c} size="sm" onClick={() => pick(c)} title={`${caption(c, vocab.roleShort)}\n${c.altSuggested}`} />
              ))}
            </div>
          </div>
        ) : null}
      </div>

      {slot.selected ? (
        <div>
          <div className="flex items-center gap-2">
            <Input value={alt} onChange={(e) => setAlt(e.target.value)} maxLength={ALT_MAX} placeholder="Alt (bắt buộc)" className="h-8 text-xs" aria-invalid={!alt.trim()} aria-label={`Alt của ${slot.label}`} />
            {altDirty ? (
              <Button size="sm" variant="outline" disabled={pending || !alt.trim()} onClick={() => run(() => saveSlotAlt(slot.id, alt))}>
                Lưu alt
              </Button>
            ) : null}
          </div>
          <p className={`mt-0.5 text-[11px] ${alt.trim() ? "text-muted-foreground" : "text-destructive"}`}>{alt.trim() ? `${alt.trim().length}/${ALT_MAX}` : "Alt không được để trống."}</p>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {slot.status === "selected" ? (
          <Button size="sm" disabled={pending || !slot.alt.trim() || altDirty} onClick={() => run(() => approveImageSlots([slot.id]))}>
            <Check className="size-3" /> Duyệt ảnh
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" onClick={() => setSearching((v) => !v)}>
          <Search className="size-3" /> {slot.selected ? "Đổi ảnh" : "Chọn từ thư viện"}
        </Button>
        {msg?.text ? <span className={`text-xs ${msg.ok ? "text-success" : "text-destructive"}`}>{msg.text}</span> : null}
      </div>

      {searching ? (
        <div className="space-y-2 rounded-md bg-muted/50 p-2">
          <div className="flex gap-2">
            <Input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), search())} placeholder={vocab.searchPlaceholder} className="h-8 text-xs" />
            <Button size="sm" variant="outline" onClick={search} disabled={pending}>
              Tìm
            </Button>
          </div>
          {results ? (
            results.length ? (
              <div className="flex flex-wrap gap-2">
                {results.map((r) => (
                  <Thumb key={r.id} img={r} size="sm" active={r.id === slot.selected?.id} onClick={() => pick(r)} title={`${caption(r, vocab.roleShort)}\n${r.altSuggested}`} />
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">Không có ảnh phù hợp.</p>
            )
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
