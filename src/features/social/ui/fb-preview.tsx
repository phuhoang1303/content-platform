"use client";

import { Globe, MessageCircle, Share2, ThumbsUp } from "lucide-react";
import type { SlotView } from "@/lib/images/queue";
import { thumbUrl } from "@/features/images/labels";

/** Caption as Facebook shows it: fact markers removed, hashtags in link colour. */
function Caption({ text }: { text: string }) {
  const clean = text.replace(/\s*\[\[fc:\d+\]\]/g, "").trim();
  const parts = clean.split(/(#[\p{L}\p{N}_]+)/u);
  return (
    <p className="whitespace-pre-wrap break-words text-[15px] leading-snug">
      {parts.map((p, i) => (p.startsWith("#") ? <span key={i} className="text-seo">{p}</span> : <span key={i}>{p}</span>))}
    </p>
  );
}

/** Preview of the post the way it looks on the Page (approximation; Facebook decides the final layout). */
export function FbPreview({
  pageName,
  dateLabel,
  text,
  postKind,
  slots,
  link,
}: {
  pageName: string;
  dateLabel: string;
  text: string;
  postKind: string;
  slots: SlotView[];
  link: { url: string | null; articleTitle: string | null };
}) {
  const imgs = postKind === "photo" ? slots.filter((s) => s.selected).map((s) => s.selected!) : [];
  const host = (() => {
    try {
      return link.url ? new URL(link.url).hostname.replace(/^www\./, "").toUpperCase() : "";
    } catch {
      return "";
    }
  })();
  return (
    <div className="overflow-hidden rounded-xl border bg-card shadow-sm" aria-label="Xem trước trên Facebook">
      <div className="flex items-center gap-2 px-3 pt-3">
        <span className="flex size-9 items-center justify-center rounded-full bg-primary font-semibold text-primary-foreground">{pageName.slice(0, 1).toUpperCase()}</span>
        <div>
          <p className="text-sm font-semibold leading-tight">{pageName}</p>
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            {dateLabel} · <Globe className="size-3" />
          </p>
        </div>
      </div>
      <div className="px-3 py-2">{text.trim() ? <Caption text={text} /> : <p className="text-sm text-muted-foreground">(Chưa có nội dung)</p>}</div>
      {imgs.length ? (
        <div className={`grid gap-0.5 ${imgs.length === 1 ? "grid-cols-1" : "grid-cols-2"}`}>
          {imgs.map((img, i) =>
            img.hasThumb ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={img.id} src={thumbUrl(img.id)} alt={slots[i]?.alt || ""} className={`w-full object-cover ${imgs.length === 1 ? "max-h-80" : "h-36"} ${imgs.length === 3 && i === 0 ? "col-span-2" : ""}`} />
            ) : (
              <div key={img.id} className="flex h-36 items-center justify-center bg-muted text-xs text-muted-foreground">Không có ảnh xem trước</div>
            ),
          )}
        </div>
      ) : postKind === "photo" ? (
        <div className="flex h-32 items-center justify-center bg-muted text-xs text-muted-foreground">Chưa chọn ảnh</div>
      ) : null}
      {postKind === "link" ? (
        <div className="border-t bg-muted/60 px-3 py-2">
          <p className="text-[11px] text-muted-foreground">{host || "LINK"}</p>
          <p className="text-sm font-semibold leading-tight">{link.articleTitle ?? "(chưa có bài SEO đi kèm)"}</p>
          <p className="text-[11px] text-muted-foreground">Ảnh và tiêu đề xem trước do website cung cấp (og:image).</p>
        </div>
      ) : null}
      <div className="flex justify-around border-t py-1.5 text-xs text-muted-foreground">
        <span className="flex items-center gap-1">
          <ThumbsUp className="size-3.5" /> Thích
        </span>
        <span className="flex items-center gap-1">
          <MessageCircle className="size-3.5" /> Bình luận
        </span>
        <span className="flex items-center gap-1">
          <Share2 className="size-3.5" /> Chia sẻ
        </span>
      </div>
    </div>
  );
}
