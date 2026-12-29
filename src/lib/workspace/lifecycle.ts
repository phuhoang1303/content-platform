/**
 * Workspace lifecycle (owner decision 2026-11-25): archive instead of delete; unarchive; delete only an
 * archived workspace, after the owner types its name and after an automatic backup. Deleting removes all
 * of its rows (every table cascades from `workspace`) and its thumbnails, and carries its paid spend and
 * Tavily credits of the current month into a platform total so the monthly cap cannot be bypassed.
 */
import fs from "node:fs";
import path from "node:path";
import { and, asc, eq, gte, isNotNull, isNull, lt, sum } from "drizzle-orm";
import { runBackup, type BackupEntry } from "../backup/backup";
import { monthRange } from "../cost/cap";
import type { Db } from "../db/client";
import { aiUsage, workspace, type Workspace } from "../db/schema";
import { addDeletedCarry } from "../settings";

/** Vietnamese, user-facing. */
export class WorkspaceLifecycleError extends Error {}

export function activeWorkspaces(db: Db): Workspace[] {
  return db.select().from(workspace).where(isNull(workspace.archivedAt)).orderBy(asc(workspace.id)).all();
}

export function archivedWorkspaces(db: Db): Workspace[] {
  return db.select().from(workspace).where(isNotNull(workspace.archivedAt)).orderBy(asc(workspace.id)).all();
}

/** Ids of archived workspaces (the worker and the scheduler skip them). */
export function archivedIds(db: Db): Set<number> {
  return new Set(archivedWorkspaces(db).map((w) => w.id));
}

function load(db: Db, id: number): Workspace {
  const ws = db.select().from(workspace).where(eq(workspace.id, id)).get();
  if (!ws) throw new WorkspaceLifecycleError("Không tìm thấy workspace này.");
  return ws;
}

export function archiveWorkspace(db: Db, id: number, now: Date = new Date()): Workspace {
  const ws = load(db, id);
  if (ws.archivedAt) return ws;
  if (activeWorkspaces(db).length <= 1) throw new WorkspaceLifecycleError("Không lưu trữ được workspace cuối cùng đang dùng. Tạo workspace khác trước.");
  return db.update(workspace).set({ archivedAt: now }).where(eq(workspace.id, id)).returning().get();
}

export function unarchiveWorkspace(db: Db, id: number): Workspace {
  load(db, id);
  return db.update(workspace).set({ archivedAt: null }).where(eq(workspace.id, id)).returning().get();
}

export type DeleteResult = { name: string; backup: BackupEntry; carriedUsd: number; carriedCredits: number };

/**
 * Deletes an archived workspace for good. `confirmName` must equal its name exactly (spaces trimmed).
 * The backup is taken first; if it fails, nothing is deleted.
 */
export function deleteWorkspace(db: Db, id: number, confirmName: string, opts: { dataDir: string; now?: Date }): DeleteResult {
  const now = opts.now ?? new Date();
  const ws = load(db, id);
  if (!ws.archivedAt) throw new WorkspaceLifecycleError("Chỉ xóa được workspace đã lưu trữ. Lưu trữ trước, rồi xóa.");
  if (confirmName.trim() !== ws.name) throw new WorkspaceLifecycleError("Tên gõ vào không khớp tên workspace. Không xóa gì.");

  const backup = runBackup(db, opts.dataDir, "truoc-xoa-workspace", now);

  const { start, end } = monthRange(now);
  const inMonth = and(eq(aiUsage.workspaceId, id), gte(aiUsage.createdAt, start), lt(aiUsage.createdAt, end));
  const usd = Number(db.select({ t: sum(aiUsage.costUsd) }).from(aiUsage).where(and(inMonth, eq(aiUsage.isPaid, true))).get()?.t ?? 0);
  const credits = Number(db.select({ t: sum(aiUsage.credits) }).from(aiUsage).where(and(inMonth, eq(aiUsage.provider, "tavily"))).get()?.t ?? 0);

  db.transaction((tx) => {
    addDeletedCarry(tx as unknown as Db, now, usd, credits);
    tx.delete(workspace).where(eq(workspace.id, id)).run();
  });
  fs.rmSync(path.join(opts.dataDir, "thumbs", String(id)), { recursive: true, force: true });
  return { name: ws.name, backup, carriedUsd: usd, carriedCredits: credits };
}
