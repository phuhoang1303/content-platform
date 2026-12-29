"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Bot, Check, ExternalLink, Loader2, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { ChatMessage } from "@/lib/assistant/service";
import { cancelChatAction, confirmChatAction, loadChat, sendMessage, type ChatState } from "../actions";

const OPEN_KEY = "assistant.open";

const SCREENS: { match: RegExp; label: (m: RegExpMatchArray) => string; chips: string[] }[] = [
  { match: /^\/$/, label: () => "Tổng quan", chips: ["Lịch đăng hôm nay thế nào?", "Tuần này còn bài nào chưa duyệt?", "Có bài nào quá giờ chưa đăng?"] },
  { match: /^\/ke-hoach-tuan/, label: () => "Kế hoạch tuần", chips: ["Đăng ngay bài …", "Dời bài … sang …", "Đề xuất lại đề tài bài …"] },
  { match: /^\/bai-seo\/(\d+)/, label: (m) => `Bài SEO #${m[1]}`, chips: ["Đăng bài này ngay", "Lên lịch bài này lúc …", "Viết lại mục … cho gọn hơn"] },
  { match: /^\/bai-seo/, label: () => "Bài SEO", chips: ["Viết bài …", "Đăng ngay bài …", "Dời bài … sang …"] },
  { match: /^\/research/, label: () => "Research", chips: ["Tìm thêm dữ kiện cho bài …"] },
  { match: /^\/anh/, label: () => "Ảnh", chips: ["Tuần này còn bài nào chưa duyệt?"] },
  { match: /^\/thu-vien-anh/, label: () => "Thư viện ảnh", chips: ["Tuần này còn bài nào chưa duyệt?"] },
  { match: /^\/cai-dat/, label: () => "Cài đặt", chips: ["Lịch đăng hôm nay thế nào?"] },
];

function screenOf(path: string) {
  for (const s of SCREENS) {
    const m = path.match(s.match);
    if (m) return { label: s.label(m), chips: s.chips };
  }
  return { label: path, chips: [] as string[] };
}

/** A rewrite job confirmed but its suggestion not posted yet: keep refreshing. */
const waitingForJob = (msgs: ChatMessage[]) =>
  msgs.some((m) => m.action?.status === "executed" && m.action.type === "rewrite_section" && !(m.action.result as { posted?: boolean } | null)?.posted);

function ActionCardView({ m, busy, onConfirm, onCancel }: { m: ChatMessage; busy: boolean; onConfirm: () => void; onCancel: () => void }) {
  const a = m.action!;
  const c = a.card;
  return (
    <div className="mt-2 rounded-lg border bg-card p-3 text-sm shadow-xs">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Xác nhận hành động</p>
      <p className="mt-1 font-medium">{c.title}</p>
      <p className="text-primary">
        <Link href={`/bai-seo/${c.itemId}`} className="hover:underline">
          {c.itemTitle}
        </Link>
      </p>
      {c.lines.map((l) => (
        <p key={l} className="text-xs text-muted-foreground">
          {l}
        </p>
      ))}
      {c.effects.length ? (
        <ul className="mt-1 list-disc pl-4 text-xs text-warning">
          {c.effects.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      ) : null}
      {c.url ? <p className="mt-1 break-all text-xs text-muted-foreground">URL: {c.url.replace(/^https?:\/\//, "")}</p> : null}
      {c.preview ? <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-muted p-2 text-xs">{c.preview}</pre> : null}
      {a.status === "proposed" ? (
        <div className="mt-2 flex gap-2">
          <Button size="sm" onClick={onConfirm} disabled={busy}>
            <Check className="size-3" /> Xác nhận
          </Button>
          <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
            Hủy
          </Button>
        </div>
      ) : (
        <p className={`mt-2 text-xs ${a.status === "failed" ? "text-destructive" : "text-muted-foreground"}`}>
          {a.status === "executed" ? "Đã thực hiện" : a.status === "cancelled" ? "Đã hủy" : a.status === "failed" ? `Lỗi: ${a.error ?? ""}` : "Đang thực hiện..."}
          {a.result?.url ? (
            <>
              {" · "}
              <a href={a.result.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 underline">
                Mở bài trên web <ExternalLink className="size-3" />
              </a>
            </>
          ) : null}
        </p>
      )}
    </div>
  );
}

/**
 * Trợ lý: right-side panel on every page (Ctrl+K). The model only interprets; every change shows a
 * confirmation card and runs only after "Xác nhận" (rule 11).
 */
export function AssistantPanel({ workspaceName, initial }: { workspaceName: string; initial: ChatState }) {
  const router = useRouter();
  const path = usePathname();
  const screen = screenOf(path);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<ChatState>(initial);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [thinking, startThinking] = useTransition();
  const [busy, startBusy] = useTransition();
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // remember open/closed per browser
  useEffect(() => {
    try {
      setOpen(localStorage.getItem(OPEN_KEY) === "1");
    } catch {
      /* storage blocked: start closed */
    }
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(OPEN_KEY, open ? "1" : "0");
    } catch {
      /* ignore */
    }
    document.documentElement.dataset.assistant = open ? "open" : "closed";
    if (open) setTimeout(() => inputRef.current?.focus(), 50);
  }, [open]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => setState(initial), [initial]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [state.messages.length, open, thinking]);

  const refresh = useCallback(async () => setState(await loadChat()), []);
  useEffect(() => {
    if (!open || !waitingForJob(state.messages)) return;
    const t = setInterval(() => void refresh(), 5000);
    return () => clearInterval(t);
  }, [open, state.messages, refresh]);

  const send = (msg: string) => {
    const t = msg.trim();
    if (!t) return;
    setError(null);
    setText("");
    // show the owner's message right away
    setState((s) => ({ ...s, messages: [...s.messages, { id: -Date.now(), role: "user", text: t, createdAt: new Date().toISOString(), action: null }] }));
    startThinking(async () => {
      const r = await sendMessage(t, path);
      if (r.state) setState(r.state);
      if (!r.ok) setError(r.message ?? "Không gửi được.");
    });
  };

  const act = (fn: () => Promise<{ ok: boolean; message?: string; state?: ChatState }>) =>
    startBusy(async () => {
      const r = await fn();
      if (r.state) setState(r.state);
      if (!r.ok) setError(r.message ?? "Không thực hiện được.");
      router.refresh();
    });

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed right-0 top-1/2 z-30 flex -translate-y-1/2 flex-col items-center gap-1 rounded-l-lg border border-r-0 bg-card px-1.5 py-3 text-xs font-medium shadow-sm hover:bg-muted"
        aria-label="Mở Trợ lý (Ctrl+K)"
        title="Trợ lý (Ctrl+K)"
      >
        <Bot className="size-4 text-primary" />
        <span className="[writing-mode:vertical-rl]">Trợ lý</span>
        {state.pending ? <span className="rounded-full bg-warning px-1.5 text-[10px] text-white">{state.pending}</span> : null}
      </button>
    );
  }

  return (
    <aside className="fixed inset-y-0 right-0 z-30 flex w-full flex-col border-l bg-card shadow-lg sm:w-[380px]" aria-label="Trợ lý">
      <header className="flex items-start justify-between gap-2 border-b px-4 py-3">
        <div>
          <p className="flex items-center gap-1.5 text-sm font-semibold">
            <Bot className="size-4 text-primary" /> Trợ lý <span className="font-normal text-muted-foreground">Workspace: {workspaceName}</span>
          </p>
          <p className="text-xs text-muted-foreground">Đang xem: {screen.label}</p>
        </div>
        <Button size="icon-sm" variant="ghost" onClick={() => setOpen(false)} aria-label="Đóng Trợ lý">
          <X />
        </Button>
      </header>

      <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
        {state.messages.length === 0 ? (
          <p className="rounded-lg bg-muted p-3 text-xs text-muted-foreground">
            Nhập lệnh bằng tiếng Việt, ví dụ &quot;đăng bài quán ăn sáng bây giờ&quot; hoặc &quot;dời bài Thứ Ba sang 9h sáng mai&quot;. Mọi lệnh thay đổi dữ liệu đều hiện thẻ xác nhận trước khi chạy.
          </p>
        ) : null}
        {state.messages.map((m) => (
          <div key={m.id} className={m.role === "user" ? "flex justify-end" : ""}>
            <div className={m.role === "user" ? "max-w-[85%] rounded-2xl rounded-br-sm bg-primary px-3 py-2 text-sm text-primary-foreground" : "max-w-[95%] text-sm"}>
              <p className="whitespace-pre-wrap">{m.text}</p>
              {m.action ? <ActionCardView m={m} busy={busy} onConfirm={() => act(() => confirmChatAction(m.action!.id))} onCancel={() => act(() => cancelChatAction(m.action!.id))} /> : null}
            </div>
          </div>
        ))}
        {thinking ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="size-3 animate-spin" /> Trợ lý đang nghĩ (thường 10-40 giây)...
          </p>
        ) : null}
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
      </div>

      <div className="border-t px-4 py-3">
        {screen.chips.length ? (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {screen.chips.map((c) => (
              <button
                key={c}
                type="button"
                className="rounded-full border px-2.5 py-0.5 text-xs hover:bg-muted"
                onClick={() => (c.includes("…") ? (setText(c.replace("…", "").trim() + " "), inputRef.current?.focus()) : send(c))}
                disabled={thinking}
              >
                {c}
              </button>
            ))}
          </div>
        ) : null}
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            send(text);
          }}
        >
          <Textarea
            ref={inputRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send(text);
              }
            }}
            rows={2}
            maxLength={2000}
            placeholder="Nhập lệnh cho trợ lý"
            className="min-h-0 resize-none text-sm"
            aria-label="Nhập lệnh cho trợ lý"
          />
          <Button type="submit" size="sm" disabled={thinking || !text.trim()}>
            <Send className="size-3" /> Gửi
          </Button>
        </form>
      </div>
    </aside>
  );
}
