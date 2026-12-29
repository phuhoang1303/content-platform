"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db/client";
import { cancelAction, chatHistory, confirmAction, interpret, pendingCount, syncRewriteSuggestions, type ChatMessage } from "@/lib/assistant/service";
import { getCurrentWorkspace } from "@/features/workspace/server";

export type ChatState = { messages: ChatMessage[]; pending: number };

function refreshAll() {
  revalidatePath("/", "layout");
}

/** The panel's data: posts finished rewrite suggestions first, then the newest 50 messages. */
export async function loadChat(): Promise<ChatState> {
  const ws = await getCurrentWorkspace();
  const db = getDb();
  syncRewriteSuggestions(db, ws.id);
  return { messages: chatHistory(db, ws.id), pending: pendingCount(db, ws.id) };
}

export async function sendMessage(text: string, screen: string): Promise<{ ok: boolean; message?: string; state?: ChatState }> {
  const ws = await getCurrentWorkspace();
  if (!text.trim()) return { ok: false, message: "Tin nhắn trống." };
  try {
    await interpret({ db: getDb() }, ws.id, text, screen);
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Không gửi được." };
  }
  return { ok: true, state: await loadChat() };
}

/** "Xác nhận": the only way an assistant action runs. */
export async function confirmChatAction(actionId: number): Promise<{ ok: boolean; message?: string; state?: ChatState }> {
  const ws = await getCurrentWorkspace();
  try {
    await confirmAction({ db: getDb() }, ws.id, actionId);
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Không thực hiện được." };
  }
  refreshAll();
  return { ok: true, state: await loadChat() };
}

export async function cancelChatAction(actionId: number): Promise<{ ok: boolean; message?: string; state?: ChatState }> {
  const ws = await getCurrentWorkspace();
  try {
    cancelAction(getDb(), ws.id, actionId);
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Không hủy được." };
  }
  return { ok: true, state: await loadChat() };
}
