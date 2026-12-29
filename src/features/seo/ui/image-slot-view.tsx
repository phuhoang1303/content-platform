"use client";

import { createContext, useContext } from "react";
import { NodeViewWrapper, type ReactNodeViewProps } from "@tiptap/react";
import { ImageIcon } from "lucide-react";
import type { SlotView } from "@/lib/images/queue";
import { SLOT_STATUS_LABELS, SLOT_STATUS_TONE, thumbUrl } from "@/features/images/labels";

/** Image positions of the article being edited, and how to open one in the side panel. */
export const SlotContext = createContext<{ slots: SlotView[]; open: (slotKey: string) => void }>({ slots: [], open: () => {} });

/** How an `[[img:key]]` block looks in the editor: the chosen image, its alt and status. */
export function ImageSlotView({ node, selected }: ReactNodeViewProps) {
  const { slots, open } = useContext(SlotContext);
  const key = String(node.attrs.slotKey);
  const slot = slots.find((s) => s.slotKey === key);
  return (
    <NodeViewWrapper data-img={key} className={`my-4 rounded-lg border bg-muted/40 p-2 ${selected ? "ring-2 ring-primary" : ""}`} contentEditable={false}>
      <div className="flex items-center gap-3">
        {slot?.selected?.hasThumb ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={thumbUrl(slot.selected.id)} alt={slot.alt} className="h-20 w-28 shrink-0 rounded object-cover" />
        ) : (
          <span className="flex h-20 w-28 shrink-0 items-center justify-center rounded border border-dashed text-muted-foreground">
            <ImageIcon className="size-5" />
          </span>
        )}
        <div className="min-w-0 flex-1 text-xs">
          <p className="font-medium">
            {slot?.label ?? "Ảnh"}{" "}
            {slot ? <span className={`ml-1 rounded-full px-2 py-0.5 text-[11px] ${SLOT_STATUS_TONE[slot.status]}`}>{SLOT_STATUS_LABELS[slot.status]}</span> : null}
          </p>
          <p className="truncate text-muted-foreground">{slot ? slot.alt || slot.purpose || "Chưa chọn ảnh" : "Vị trí ảnh mới: bấm Lưu bài để giữ vị trí này."}</p>
        </div>
        <button type="button" className="rounded-md border bg-card px-2 py-1 text-xs hover:bg-muted" onClick={() => open(key)}>
          {slot?.selected ? "Đổi ảnh" : "Chọn ảnh"}
        </button>
      </div>
    </NodeViewWrapper>
  );
}
