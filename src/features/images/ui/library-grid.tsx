"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, Loader2, Pencil, RefreshCw } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { ImageSource, ImageStatus } from "@/lib/db/schema";
import type { LibraryImage, LibraryStats, MissingImageSlot, ScanState } from "@/lib/images/library";
import { rescanImages, saveImageLabels } from "../actions";
import { IMAGE_KINDS, LABEL_ORIGIN, STATUS_LABELS, STATUS_TONE, thumbUrl } from "../labels";
import { useVocab } from "@/features/workspace/vocab-context";
import type { ImageGroup } from "@/lib/workspace-settings";

type Filter = { source?: ImageSource; status?: ImageStatus; group?: string; q?: string };
const ALT_MAX = 125;

function href(f: Filter): string {
  const p = new URLSearchParams();
  if (f.source) p.set("source", f.source);
  if (f.status) p.set("status", f.status);
  if (f.group !== undefined) p.set("group", f.group);
  if (f.q) p.set("q", f.q);
  const s = p.toString();
  return s ? `/thu-vien-anh?${s}` : "/thu-vien-anh";
}

function Chip({ active, to, children }: { active: boolean; to: string; children: React.ReactNode }) {
  return (
    <Link href={to} className={`rounded-full border px-3 py-1 text-xs ${active ? "border-primary bg-accent text-primary" : "bg-card hover:bg-muted"}`}>
      {children}
    </Link>
  );
}

export function LibraryGrid({
  rootPath,
  imageGroups,
  images,
  stats,
  scan,
  missing,
  filter,
}: {
  rootPath: string;
  imageGroups: ImageGroup[];
  images: LibraryImage[];
  stats: LibraryStats;
  scan: ScanState;
  missing: MissingImageSlot[];
  filter: Filter;
}) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState<number | null>(null);
  const busy = scan.running || scan.queuedLabels > 0;
  const { roleShort } = useVocab();
  const foldersOf = (role: ImageGroup["role"]) => imageGroups.filter((g) => g.role === role).map((g) => `"${g.folder}"`).join(", ") || "(chưa có nhóm)";

  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(t);
  }, [busy, router]);

  const rescan = () =>
    start(async () => {
      const r = await rescanImages();
      setMsg({ ok: r.ok, text: r.message ?? "" });
      router.refresh();
    });

  const last = scan.last;
  const problems = stats.byStatus.unavailable + stats.byStatus.missing_credit + stats.byStatus.error;
  const groups = stats.groups.filter((g) => !filter.source || g.source === filter.source);

  return (
    <>
      <PageHeader
        title="Thư viện ảnh"
        description={`Ảnh trong ${rootPath}. Chỉ ảnh mới hoặc đã đổi mới được đọc lại.`}
        action={
          <Button onClick={rescan} disabled={pending || scan.running}>
            {scan.running ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
            {scan.running ? "Đang quét..." : "Quét lại"}
          </Button>
        }
      />
      {msg?.text ? <p className={`mb-3 text-sm ${msg.ok ? "text-success" : "text-destructive"}`}>{msg.text}</p> : null}

      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        {(["room", "area", "stock"] as const).map((s) => (
          <Card key={s} className="py-4">
            <CardContent className="px-4">
              <p className="text-xs text-muted-foreground">
                {roleShort[s]} · thư mục {foldersOf(s)}
              </p>
              <p className="text-2xl font-semibold">{stats.bySource[s]}</p>
            </CardContent>
          </Card>
        ))}
        <Card className="py-4">
          <CardContent className="px-4 text-xs text-muted-foreground">
            <p>
              {stats.byStatus.new} mới chưa gắn nhãn{scan.queuedLabels ? ` (đang gắn nhãn ${scan.queuedLabels} ảnh)` : ""}
            </p>
            <p>{stats.byStatus.labeled} đã gắn nhãn</p>
            <p className={problems ? "text-warning" : ""}>
              {stats.byStatus.unavailable} chưa có trên máy · {stats.byStatus.missing_credit} thiếu nguồn · {stats.byStatus.error} lỗi
            </p>
            {last ? (
              <p className="mt-1">
                Lần quét cuối {new Date(last.at).toLocaleString("vi-VN")}:{" "}
                {last.ok && last.result ? `${last.result.added} mới, ${last.result.known} đã biết, ${last.result.moved} đổi tên` : (last.error ?? "lỗi")}
              </p>
            ) : (
              <p className="mt-1">Chưa quét lần nào.</p>
            )}
          </CardContent>
        </Card>
      </div>

      {last && !last.ok && last.error ? (
        <p className="mb-4 flex items-start gap-2 rounded-lg bg-warning-tint px-3 py-2 text-sm text-warning">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {last.error}
        </p>
      ) : null}
      {last?.result?.folderErrors.length ? (
        <p className="mb-4 rounded-lg bg-warning-tint px-3 py-2 text-sm text-warning">Cần xem lại thư mục: {last.result.folderErrors.slice(0, 3).join(" ")}</p>
      ) : null}

      {missing.length ? (
        <Card className="mb-4 border-warning/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base text-warning">
              <AlertTriangle className="size-4" /> Chủ đề còn thiếu ảnh ({missing.length})
            </CardTitle>
            <CardDescription>Các vị trí ảnh chưa tìm được ảnh nào phù hợp. Thêm ảnh vào thư mục tương ứng rồi bấm Quét lại.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="space-y-1 text-sm">
              {missing.slice(0, 12).map((m) => (
                <li key={m.slotId}>
                  <Link href={`/${m.type === "social" ? "bai-social" : "bai-seo"}/${m.itemId}`} className="font-medium underline-offset-2 hover:underline">
                    {m.title}
                  </Link>{" "}
                  <span className="text-muted-foreground">
                    · {m.purpose || m.subject} · cần ảnh {m.sourcePref === "room" ? foldersOf("room") : `${foldersOf("area")} hoặc ${foldersOf("stock")}`}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Chip active={!filter.source} to={href({ ...filter, source: undefined, group: undefined })}>
          Tất cả ({stats.total})
        </Chip>
        {(["room", "area", "stock"] as const).map((s) => (
          <Chip key={s} active={filter.source === s} to={href({ ...filter, source: s, group: undefined })}>
            {roleShort[s]} ({stats.bySource[s]})
          </Chip>
        ))}
        <span className="mx-1 h-4 w-px bg-border" />
        {(["new", "unavailable", "missing_credit", "error"] as const).map((s) =>
          stats.byStatus[s] ? (
            <Chip key={s} active={filter.status === s} to={href({ ...filter, status: filter.status === s ? undefined : s })}>
              {STATUS_LABELS[s]} ({stats.byStatus[s]})
            </Chip>
          ) : null,
        )}
        <form action="/thu-vien-anh" className="ml-auto flex gap-2">
          {filter.source ? <input type="hidden" name="source" value={filter.source} /> : null}
          <Input name="q" defaultValue={filter.q} placeholder="Tìm theo tên file, mô tả, alt" className="h-8 w-64" />
        </form>
      </div>
      {groups.length ? (
        <div className="mb-4 flex flex-wrap gap-1.5">
          {groups.map((g) => (
            <Chip key={`${g.source}/${g.groupName}`} active={filter.group === g.groupName} to={href({ ...filter, source: g.source, group: filter.group === g.groupName ? undefined : g.groupName })}>
              {g.groupName} ({g.count})
            </Chip>
          ))}
        </div>
      ) : null}

      {images.length === 0 ? (
        <p className="rounded-xl border border-dashed bg-card px-6 py-12 text-center text-sm text-muted-foreground">
          {stats.total === 0 ? "Chưa có ảnh nào. Bấm \"Quét lại\" để lập chỉ mục thư mục ảnh." : "Không có ảnh khớp bộ lọc."}
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
          {images.map((img) => (
            <ImageCard key={img.id} img={img} editing={editing === img.id} onEdit={() => setEditing(editing === img.id ? null : img.id)} onSaved={() => setEditing(null)} />
          ))}
        </div>
      )}
      {images.length >= 300 ? <p className="mt-3 text-xs text-muted-foreground">Hiện 300 ảnh đầu. Dùng bộ lọc để xem thêm.</p> : null}
    </>
  );
}

function ImageCard({ img, editing, onEdit, onSaved }: { img: LibraryImage; editing: boolean; onEdit: () => void; onSaved: () => void }) {
  const { roleShort } = useVocab();
  const router = useRouter();
  const [kind, setKind] = useState(img.kind || "khac");
  const [description, setDescription] = useState(img.description);
  const [alt, setAlt] = useState(img.altSuggested);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const file = img.relPath.split("/").pop();

  const save = () =>
    start(async () => {
      const r = await saveImageLabels(img.id, { kind, description, alt });
      if (!r.ok) return setErr(r.message ?? "Không lưu được.");
      setErr(null);
      onSaved();
      router.refresh();
    });

  return (
    <Card className="gap-0 overflow-hidden py-0">
      <div className="relative aspect-[4/3] bg-muted">
        {img.hasThumb ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={thumbUrl(img.id)} alt={img.altSuggested || file || ""} className="size-full object-cover" loading="lazy" />
        ) : (
          <div className="flex size-full items-center justify-center p-3 text-center text-xs text-muted-foreground">Chưa có ảnh xem trước</div>
        )}
        <span className={`absolute left-2 top-2 rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS_TONE[img.status]}`}>{STATUS_LABELS[img.status]}</span>
        {img.useCount ? <span className="absolute right-2 top-2 rounded-full bg-card/90 px-2 py-0.5 text-[11px]">Đã dùng {img.useCount}</span> : null}
      </div>
      <div className="space-y-1 p-3 text-xs">
        <p className="truncate font-medium" title={img.relPath}>
          {file}
        </p>
        <p className="text-muted-foreground">
          {roleShort[img.source]}
          {img.groupName ? ` · ${img.groupName}` : ""}
          {img.kind ? ` · ${IMAGE_KINDS[img.kind as keyof typeof IMAGE_KINDS] ?? img.kind}` : ""}
        </p>
        {img.creditAuthor ? (
          <p className="text-muted-foreground">
            Ảnh: {img.creditAuthor} / {img.creditSource === "unsplash" ? "Unsplash" : "Pexels"}
          </p>
        ) : null}
        {img.altSuggested ? <p className="line-clamp-2">Alt: {img.altSuggested}</p> : null}
        {img.error ? <p className="text-warning">{img.error}</p> : null}
        {!editing ? (
          <div className="flex items-center justify-between pt-1">
            <span className="text-muted-foreground">{img.labelOrigin ? LABEL_ORIGIN[img.labelOrigin] : ""}</span>
            {["labeled", "new"].includes(img.status) ? (
              <Button variant="ghost" size="sm" onClick={onEdit}>
                <Pencil className="size-3" /> Sửa nhãn
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="space-y-2 pt-2">
            <div>
              <Label className="mb-1 text-xs">Loại ảnh</Label>
              <select value={kind} onChange={(e) => setKind(e.target.value)} className="h-8 w-full rounded-lg border border-input bg-transparent px-2 text-xs">
                {Object.entries(IMAGE_KINDS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label className="mb-1 text-xs">Mô tả</Label>
              <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} className="text-xs" />
            </div>
            <div>
              <Label className="mb-1 text-xs">Alt gợi ý (bắt buộc)</Label>
              <Input value={alt} onChange={(e) => setAlt(e.target.value)} maxLength={ALT_MAX} className="h-8 text-xs" aria-invalid={!alt.trim()} />
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {alt.trim().length}/{ALT_MAX}
              </p>
            </div>
            {err ? <p className="text-destructive">{err}</p> : null}
            <div className="flex gap-2">
              <Button size="sm" onClick={save} disabled={pending || !alt.trim()}>
                {pending ? "Đang lưu..." : "Lưu"}
              </Button>
              <Button size="sm" variant="ghost" onClick={onEdit}>
                Hủy
              </Button>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
