"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db/client";
import type { SetupProfile } from "@/lib/setup-profile";
import { saveSetupLater, saveSetupStep } from "@/lib/setup/save";
import { getCurrentWorkspace } from "@/features/workspace/server";
import { and, eq, inArray } from "drizzle-orm";
import { job } from "@/lib/db/schema";
import { enqueue } from "@/lib/jobs/queue";
import { addCheckedSites, dismissChecks, MAX_BULK_LINES, parseSourceLines, queueSourceChecks } from "@/lib/setup/source-checks";
import { acceptSuggestion, LIBRARY_DISCOVER_SOURCES_JOB, rejectSuggestion, SETUP_SUGGEST_JOB, SuggestError } from "@/lib/setup/suggest";

export type SetupResult = { ok: boolean; message: string };

/** One core step of "Thiết lập workspace" (see `saveSetupStep`). */
export async function saveSetupStepAction(
  step: number,
  answers: Partial<SetupProfile>,
  extra: { brand?: { targetGuests: string; location: string } } = {},
  skip = false,
): Promise<SetupResult> {
  const ws = await getCurrentWorkspace();
  const r = saveSetupStep(getDb(), ws.id, step, answers, extra, skip);
  if (r.ok) revalidatePath("/", "layout");
  return r;
}

/** "Hoàn thiện sau" (see `saveSetupLater`). */
export async function saveSetupLaterAction(answers: Partial<SetupProfile>): Promise<SetupResult> {
  const ws = await getCurrentWorkspace();
  const r = saveSetupLater(getDb(), ws.id, answers);
  if (r.ok) revalidatePath("/", "layout");
  return r;
}

// --- M4b: setup suggestions and source checks (every change here is an explicit owner click) ---

const busySetup = (workspaceId: number) =>
  getDb()
    .select({ id: job.id })
    .from(job)
    .where(and(eq(job.workspaceId, workspaceId), inArray(job.type, [SETUP_SUGGEST_JOB, LIBRARY_DISCOVER_SOURCES_JOB]), inArray(job.status, ["queued", "running"])))
    .get();

/** "Tạo gợi ý": Claude proposes, then Tavily finds real sites that are checked. Nothing is applied. */
export async function startSuggestAction(): Promise<SetupResult & { jobId?: number }> {
  const ws = await getCurrentWorkspace();
  if (busySetup(ws.id)) return { ok: false, message: "Đang tạo gợi ý, chờ xong rồi thử lại." };
  const j = enqueue(getDb(), { workspaceId: ws.id, type: SETUP_SUGGEST_JOB, payload: {}, maxAttempts: 1 });
  revalidatePath("/goi-y-thiet-lap");
  return { ok: true, message: "Đang tạo gợi ý (Claude, rồi tìm nguồn bằng Tavily)...", jobId: j.id };
}

export async function acceptSuggestionAction(id: number, edited?: unknown): Promise<SetupResult> {
  const ws = await getCurrentWorkspace();
  try {
    const message = acceptSuggestion(getDb(), ws.id, id, edited);
    revalidatePath("/", "layout");
    return { ok: true, message };
  } catch (err) {
    return { ok: false, message: err instanceof SuggestError ? err.message : "Chưa áp dụng được gợi ý." };
  }
}

export async function rejectSuggestionAction(id: number): Promise<SetupResult> {
  const ws = await getCurrentWorkspace();
  try {
    rejectSuggestion(getDb(), ws.id, id);
    revalidatePath("/goi-y-thiet-lap");
    return { ok: true, message: "Đã bỏ qua." };
  } catch (err) {
    return { ok: false, message: err instanceof SuggestError ? err.message : "Chưa bỏ qua được." };
  }
}

/** "Nhập hàng loạt": one address per line, checked in the worker; nothing is added yet. */
export async function checkSourcesAction(text: string): Promise<SetupResult> {
  const ws = await getCurrentWorkspace();
  const lines = parseSourceLines(text.slice(0, 20_000));
  if (!lines.length) return { ok: false, message: "Dán ít nhất một địa chỉ website." };
  if (lines.length > MAX_BULK_LINES) return { ok: false, message: `Tối đa ${MAX_BULK_LINES} địa chỉ mỗi lần (đang có ${lines.length}).` };
  const r = queueSourceChecks(getDb(), ws.id, lines.map((input) => ({ input })), "bulk");
  revalidatePath("/research");
  return { ok: true, message: `Đang kiểm tra ${r.count} địa chỉ (mỗi site cách nhau ít nhất 1 giây)...` };
}

export async function addCheckedSitesAction(ids: number[], trusted: boolean): Promise<SetupResult> {
  const ws = await getCurrentWorkspace();
  const r = addCheckedSites(getDb(), ws.id, ids.filter(Number.isInteger).slice(0, 100), { trusted });
  revalidatePath("/research");
  revalidatePath("/goi-y-thiet-lap");
  revalidatePath("/");
  return { ok: r.added > 0, message: r.added ? `Đã thêm ${r.added} site vào thư viện nguồn và xếp lịch lập chỉ mục.${r.skipped ? ` Bỏ qua ${r.skipped} site không đạt.` : ""}` : "Không có site nào dùng được trong các mục đã chọn." };
}

export async function dismissChecksAction(ids: number[]): Promise<SetupResult> {
  const ws = await getCurrentWorkspace();
  const n = dismissChecks(getDb(), ws.id, ids.filter(Number.isInteger).slice(0, 100));
  revalidatePath("/research");
  revalidatePath("/goi-y-thiet-lap");
  return { ok: true, message: `Đã bỏ ${n} mục.` };
}
