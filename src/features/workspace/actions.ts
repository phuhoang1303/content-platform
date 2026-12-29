"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { workspace } from "@/lib/db/schema";
import path from "node:path";
import { redirect } from "next/navigation";
import { createWorkspaceFromTemplate, renameWorkspace, WorkspaceCreateError } from "@/lib/db/seed";
import { dataDir } from "@/lib/db/client";
import { BackupError } from "@/lib/backup/backup";
import { archiveWorkspace, deleteWorkspace, unarchiveWorkspace, WorkspaceLifecycleError } from "@/lib/workspace/lifecycle";
import { INDUSTRIES } from "@/lib/industry";
import { getCurrentWorkspace, WORKSPACE_COOKIE } from "./server";

export async function switchWorkspace(id: number): Promise<void> {
  const exists = getDb().select().from(workspace).where(eq(workspace.id, id)).get();
  if (!exists || exists.archivedAt) return;
  (await cookies()).set(WORKSPACE_COOKIE, String(id), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  revalidatePath("/", "layout");
}

export type CreateWorkspaceState = { ok?: boolean; message?: string };

/**
 * "Bắt đầu": creates a workspace from the neutral template (docs/workspaces/_template), makes it the
 * active one and opens Cài đặt to finish the brand profile. Used for the first workspace of a fresh install.
 */
export async function createWorkspaceAction(_prev: CreateWorkspaceState, fd: FormData): Promise<CreateWorkspaceState> {
  const str = (k: string) => {
    const v = fd.get(k);
    return typeof v === "string" ? v : "";
  };
  let ws;
  try {
    const key = str("industry");
    const info = INDUSTRIES.find((i) => i.key === key);
    if (info?.key === "khac" && !str("industryCustom").trim()) return { ok: false, message: "Nhập tên lĩnh vực, hoặc chọn một lĩnh vực trong danh sách." };
    const industry = info ? { key: info.key, custom: info.key === "khac" ? str("industryCustom").trim().slice(0, 80) : "" } : null;
    ws = createWorkspaceFromTemplate(getDb(), { name: str("name"), website: str("website"), description: str("description"), industry }, path.resolve(process.cwd(), "docs"));
  } catch (err) {
    return { ok: false, message: err instanceof WorkspaceCreateError ? err.message : "Không tạo được workspace." };
  }
  (await cookies()).set(WORKSPACE_COOKIE, String(ws.id), { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 365 });
  revalidatePath("/", "layout");
  redirect("/thiet-lap");
}

/** Cài đặt › Workspace: rename the active workspace (the slug stays). */
export async function renameWorkspaceAction(name: string): Promise<{ ok: boolean; message: string }> {
  const ws = await getCurrentWorkspace();
  try {
    renameWorkspace(getDb(), ws.id, name);
  } catch (err) {
    return { ok: false, message: err instanceof WorkspaceCreateError ? err.message : "Không đổi được tên." };
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "Đã đổi tên workspace." };
}

export type LifecycleResult = { ok: boolean; message: string };

const lifecycleFail = (err: unknown, fallback: string): LifecycleResult => ({
  ok: false,
  message: err instanceof WorkspaceLifecycleError || err instanceof BackupError ? err.message : fallback,
});

/** Lưu trữ: hidden from the menu, skipped by the worker. The last active workspace cannot be archived. */
export async function archiveWorkspaceAction(id: number): Promise<LifecycleResult> {
  try {
    const ws = archiveWorkspace(getDb(), id);
    revalidatePath("/", "layout");
    return { ok: true, message: `Đã lưu trữ "${ws.name}". Worker không chạy việc nào của workspace này cho tới khi bỏ lưu trữ.` };
  } catch (err) {
    return lifecycleFail(err, "Không lưu trữ được.");
  }
}

export async function unarchiveWorkspaceAction(id: number): Promise<LifecycleResult> {
  try {
    const ws = unarchiveWorkspace(getDb(), id);
    revalidatePath("/", "layout");
    return { ok: true, message: `Đã bỏ lưu trữ "${ws.name}". Lịch đăng đã qua trong lúc lưu trữ hiện ở "Quá giờ chưa đăng".` };
  } catch (err) {
    return lifecycleFail(err, "Không bỏ lưu trữ được.");
  }
}

/** Xóa hẳn (archived only): typed name, automatic backup first, then every row of the workspace. */
export async function deleteWorkspaceAction(id: number, confirmName: string): Promise<LifecycleResult> {
  try {
    const r = deleteWorkspace(getDb(), id, typeof confirmName === "string" ? confirmName : "", { dataDir: dataDir() });
    revalidatePath("/", "layout");
    return { ok: true, message: `Đã xóa "${r.name}". Bản sao lưu trước khi xóa: ${r.backup.name} (khôi phục được ở Cài đặt › Sao lưu).` };
  } catch (err) {
    return lifecycleFail(err, "Không xóa được.");
  }
}
