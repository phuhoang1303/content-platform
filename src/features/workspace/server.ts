import "server-only";
import { cookies } from "next/headers";
import { and, asc, eq, isNull } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { workspace, type Workspace } from "@/lib/db/schema";

export const WORKSPACE_COOKIE = "ws";

/** Active workspaces (the menu); archived ones are listed in Cài đặt › Workspace. */
export function listWorkspaces(): Workspace[] {
  return getDb().select().from(workspace).where(isNull(workspace.archivedAt)).orderBy(asc(workspace.id)).all();
}

export function listAllWorkspaces(): Workspace[] {
  return getDb().select().from(workspace).orderBy(asc(workspace.id)).all();
}

/** Workspace from the cookie, else the first one. Throws a Vietnamese hint if the DB is empty. */
export async function getCurrentWorkspace(): Promise<Workspace> {
  const db = getDb();
  const id = Number((await cookies()).get(WORKSPACE_COOKIE)?.value);
  const chosen = Number.isInteger(id)
    ? db.select().from(workspace).where(and(eq(workspace.id, id), isNull(workspace.archivedAt))).get()
    : undefined;
  // an archived workspace in the cookie falls back to the first active one
  const ws = chosen ?? db.select().from(workspace).where(isNull(workspace.archivedAt)).orderBy(asc(workspace.id)).get();
  if (!ws) {
    throw new Error('Chưa có workspace nào. Mở http://localhost:3000/bat-dau để tạo workspace đầu tiên.');
  }
  return ws;
}
