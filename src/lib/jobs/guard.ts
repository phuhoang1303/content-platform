/**
 * Defence in depth for rule 9: a job may only touch rows of its own workspace. Server actions already
 * check ownership before enqueueing; this stops a job whose payload points into another workspace.
 */
import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { contentItem, image, researchPack, site, weekPlan } from "../db/schema";

export class WorkspaceMismatchError extends Error {
  readonly retryable = false;
  constructor(what: string) {
    super(`${what} không thuộc workspace của job này.`);
    this.name = "WorkspaceMismatchError";
  }
}

const TABLES = {
  weekPlan: { table: weekPlan, label: "Kế hoạch tuần" },
  contentItem: { table: contentItem, label: "Bài" },
  researchPack: { table: researchPack, label: "Gói research" },
  site: { table: site, label: "Site" },
  image: { table: image, label: "Ảnh" },
} as const;

/** Throws (not retried) when the row exists in another workspace. A missing row is left to the handler. */
export function assertJobWorkspace(db: Db, jobWorkspaceId: number, kind: keyof typeof TABLES, id: number): void {
  const { table, label } = TABLES[kind];
  const row = db.select({ workspaceId: table.workspaceId }).from(table).where(eq(table.id, id)).get();
  if (row && row.workspaceId !== jobWorkspaceId) throw new WorkspaceMismatchError(`${label} #${id}`);
}
