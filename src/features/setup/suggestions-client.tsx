"use client";

import { SETUP_STEPS } from "@/lib/setup-profile";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { SuggestionKind } from "@/lib/db/schema";
import { useVocab } from "@/features/workspace/vocab-context";
import { acceptSuggestionAction, rejectSuggestionAction, startSuggestAction } from "./actions";
import type { CheckRow } from "./queries";
import { AutoRefresh, SourceCheckList } from "./source-check-list";

type Pending = { id: number; kind: SuggestionKind; payload: Record<string, unknown>; reason: string };
type Decided = { id: number; kind: SuggestionKind; payload: Record<string, unknown>; status: string };

const SECTIONS: { kind: SuggestionKind; title: string; help: string }[] = [
  { kind: "pillar", title: "Chủ đề", help: "Thêm vào danh sách chủ đề (Cài đặt › Chủ đề)." },
  { kind: "keyword", title: "Từ khóa", help: "Thêm vào hồ sơ workspace; kế hoạch tuần và research đọc từ đây." },
  { kind: "voice", title: "Giọng văn", help: "Thêm một đoạn vào cuối quy tắc viết SEO và social (Brand Profile)." },
  { kind: "banned", title: "Cụm từ cấm khởi đầu", help: "Thêm vào danh sách cụm từ cấm." },
  { kind: "image_group", title: "Nhóm ảnh và vai trò", help: "Thêm vào Cài đặt › Ảnh; bạn tạo thư mục tương ứng rồi Quét lại." },
  { kind: "local_rules", title: "Quy tắc địa phương", help: "Bật hoặc tắt ở Cài đặt › Lĩnh vực." },
  { kind: "strict", title: "Chế độ chặt", help: "Bật hoặc tắt ở Cài đặt › Lĩnh vực." },
];

const ROLE = { room: "Ảnh thật", area: "Bối cảnh", stock: "Stock" } as const;

function describe(kind: SuggestionKind, p: Record<string, unknown>): string {
  if (kind === "pillar") return String(p.name);
  if (kind === "keyword") return String(p.keyword);
  if (kind === "voice") return String(p.rules);
  if (kind === "banned") return String(p.phrase);
  if (kind === "image_group") return `${p.folder} (${ROLE[p.role as keyof typeof ROLE] ?? p.role})${p.note ? `: ${p.note}` : ""}`;
  return p.enabled ? "Bật" : "Tắt";
}

/** One suggestion: editable text where it makes sense, then Thêm / Bỏ qua. */
function SuggestionRow({ s, onDone }: { s: Pending; onDone: (r: { ok: boolean; message: string }) => void }) {
  const [p, setP] = useState(s.payload);
  const [pending, start] = useTransition();
  const field = s.kind === "pillar" ? "name" : s.kind === "keyword" ? "keyword" : s.kind === "banned" ? "phrase" : s.kind === "voice" ? "rules" : null;
  const act = (accept: boolean) =>
    start(async () => {
      onDone(accept ? await acceptSuggestionAction(s.id, p) : await rejectSuggestionAction(s.id));
    });
  return (
    <li className="space-y-1.5 rounded-lg border p-3">
      {field === "rules" ? (
        <Textarea rows={4} value={String(p.rules ?? "")} onChange={(e) => setP({ ...p, rules: e.target.value })} className="text-sm" aria-label="Đoạn giọng văn" />
      ) : field ? (
        <Input value={String(p[field] ?? "")} onChange={(e) => setP({ ...p, [field]: e.target.value })} aria-label="Nội dung gợi ý" />
      ) : (
        <p className="text-sm font-medium">{describe(s.kind, p)}</p>
      )}
      {s.reason ? <p className="text-xs text-muted-foreground">{s.reason}</p> : null}
      <div className="flex gap-2">
        <Button size="sm" disabled={pending} onClick={() => act(true)}>
          Thêm
        </Button>
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => act(false)}>
          Bỏ qua
        </Button>
      </div>
    </li>
  );
}

export function SuggestionsClient({
  answered,
  pending,
  decided,
  sources,
  busy,
  failure,
}: {
  answered: number;
  pending: Pending[];
  decided: Decided[];
  sources: CheckRow[];
  busy: boolean;
  failure: string | null;
}) {
  const router = useRouter();
  const vocab = useVocab();
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const [starting, start] = useTransition();
  const done = (r: { ok: boolean; message: string }) => {
    setMsg(r);
    router.refresh();
  };
  const checking = busy || sources.some((s) => s.status === "queued");

  return (
    <div className="space-y-4">
      <AutoRefresh active={checking} />
      <Card>
        <CardContent className="flex flex-wrap items-center gap-3 pt-6 text-sm">
          <Button
            disabled={starting || busy}
            onClick={() =>
              start(async () => {
                setMsg(await startSuggestAction());
                router.refresh();
              })
            }
          >
            {busy ? <Loader2 className="animate-spin" /> : <Sparkles className="size-4" />}
            {busy ? "Đang tạo gợi ý..." : pending.length || sources.length ? "Tạo gợi ý mới" : "Tạo gợi ý"}
          </Button>
          <p className="max-w-2xl text-xs text-muted-foreground">
            Claude đọc hồ sơ thương hiệu và bộ câu hỏi ({answered}/{SETUP_STEPS} bước đã trả lời) để đề xuất. Nguồn không lấy từ trí nhớ của AI: AI chỉ viết truy vấn, Tavily tìm trang thật (khoảng 3-5 credit), rồi app kiểm tra từng site. <strong>Không có gì được thêm khi bạn chưa bấm Thêm.</strong> Tạo gợi ý mới sẽ thay các gợi ý chưa xử lý.
          </p>
          {answered < 2 ? (
            <p className="w-full rounded-lg bg-warning-tint px-3 py-2 text-xs text-warning">
              Bạn mới trả lời {answered}/{SETUP_STEPS} bước của{" "}
              <Link href="/thiet-lap" className="underline">
                bộ câu hỏi thiết lập
              </Link>
              ; gợi ý sẽ sát hơn nếu trả lời thêm.
            </p>
          ) : null}
          {failure && !busy ? <p className="w-full text-xs text-destructive">Lần tạo gợi ý gần nhất bị lỗi: {failure}</p> : null}
          {msg ? <p className={cn("w-full", msg.ok ? "text-success" : "text-destructive")}>{msg.message}</p> : null}
        </CardContent>
      </Card>

      {SECTIONS.map((sec) => {
        const items = pending.filter((p) => p.kind === sec.kind);
        const past = decided.filter((d) => d.kind === sec.kind);
        if (!items.length && !past.length) return null;
        return (
          <Card key={sec.kind}>
            <CardHeader>
              <CardTitle>{sec.kind === "image_group" ? `${sec.title} (${vocab.roleShort.room}, ${vocab.roleShort.area}, Stock)` : sec.title}</CardTitle>
              <CardDescription>{sec.help}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              <ul className="grid gap-2 md:grid-cols-2">
                {items.map((s) => (
                  <SuggestionRow key={s.id} s={s} onDone={done} />
                ))}
              </ul>
              {past.length ? (
                <p className="text-xs text-muted-foreground">
                  Đã xử lý: {past.map((d) => `${describe(d.kind, d.payload).slice(0, 60)} (${d.status === "accepted" ? "đã thêm" : "bỏ qua"})`).join("; ")}
                </p>
              ) : null}
            </CardContent>
          </Card>
        );
      })}

      <Card>
        <CardHeader>
          <CardTitle>Nguồn đề xuất</CardTitle>
          <CardDescription>
            Website tìm được bằng Tavily theo lĩnh vực và từ khóa, đã kiểm tra: còn truy cập được, robots.txt cho phép, có sitemap hoặc RSS, đúng ngôn ngữ. Tích các site muốn dùng rồi thêm vào thư viện. Tự nhập danh sách:{" "}
            <Link href="/research?view=library" className="underline">
              Research › Thư viện nguồn
            </Link>
            .
          </CardDescription>
        </CardHeader>
        <CardContent>
          {sources.length ? <SourceCheckList rows={sources} /> : <p className="text-sm text-muted-foreground">{busy ? "Đang tìm nguồn..." : "Chưa có. Bấm Tạo gợi ý."}</p>}
        </CardContent>
      </Card>
    </div>
  );
}
