/**
 * Restore of a backup (owner request 2026-11-25). Order matters:
 * 1. verify the backup (manifest, SHA-256, integrity_check, not newer than the app);
 * 2. back up the current data ("truoc-khoi-phuc"), so the restore itself can be undone;
 * 3. ask the worker to pause and wait until it has let go of the database (or is not running);
 * 4. close this process's connection, swap app.db and the thumbnails, reopen, run migrations;
 * 5. let the worker continue.
 * If the swap fails, the previous files are put back.
 */
import fs from "node:fs";
import path from "node:path";
import type { Db } from "../db/client";
import { BackupError, createBackup, verifyBackup, type BackupEntry } from "./backup";
import { clearPause, requestPause, waitForWorkerToLetGo } from "./maintenance";

export type RestoreDeps = {
  dataDir: string;
  /** Current connection (for the safety backup); null when the database cannot be opened (restore.cmd). */
  db: Db | null;
  /** Closes this process's connection to app.db. */
  closeDb: () => void;
  /** Opens app.db again and runs migrations. */
  reopenDb: () => void;
  /** How long to wait for the worker to pause. */
  workerTimeoutMs?: number;
  now?: Date;
};

export type RestoreResult = { restored: string; safety: BackupEntry | null; safetyRawCopy: string | null };

const DB_FILES = ["app.db", "app.db-wal", "app.db-shm"];

export async function restoreBackup(backupPath: string, deps: RestoreDeps): Promise<RestoreResult> {
  const v = verifyBackup(backupPath);
  if (!v.ok) throw new BackupError(`Không khôi phục: ${v.reason}`);

  // 2. the current data, before anything changes
  let safety: BackupEntry | null = null;
  let safetyRawCopy: string | null = null;
  if (deps.db) {
    safety = createBackup(deps.db, { dataDir: deps.dataDir, kind: "truoc-khoi-phuc", now: deps.now });
  } else if (fs.existsSync(path.join(deps.dataDir, "app.db"))) {
    // restore.cmd with a database that cannot be opened: keep a raw copy (nothing has it open)
    safetyRawCopy = path.join(deps.dataDir, `ban-loi-truoc-khoi-phuc-${Date.now()}`);
    fs.mkdirSync(safetyRawCopy, { recursive: true });
    for (const f of DB_FILES) if (fs.existsSync(path.join(deps.dataDir, f))) fs.copyFileSync(path.join(deps.dataDir, f), path.join(safetyRawCopy, f));
  }

  // 3. the worker lets go of the database
  requestPause(deps.dataDir, `restore ${path.basename(backupPath)}`);
  try {
    if (!(await waitForWorkerToLetGo(deps.dataDir, deps.workerTimeoutMs ?? 90_000))) {
      throw new BackupError("Worker chưa dừng được (đang chạy một việc dài). Đợi việc đó xong rồi thử lại; dữ liệu chưa bị thay đổi.");
    }

    // 4. swap the files
    deps.closeDb();
    const aside = path.join(deps.dataDir, `.truoc-khoi-phuc-${Date.now()}`);
    fs.mkdirSync(aside, { recursive: true });
    const moved: string[] = [];
    try {
      for (const f of [...DB_FILES, "thumbs"]) {
        const p = path.join(deps.dataDir, f);
        if (fs.existsSync(p)) {
          fs.renameSync(p, path.join(aside, f));
          moved.push(f);
        }
      }
      fs.copyFileSync(path.join(backupPath, "app.db"), path.join(deps.dataDir, "app.db"));
      if (fs.existsSync(path.join(backupPath, "thumbs"))) fs.cpSync(path.join(backupPath, "thumbs"), path.join(deps.dataDir, "thumbs"), { recursive: true });
    } catch (err) {
      // put the previous files back
      for (const f of [...DB_FILES, "thumbs"]) fs.rmSync(path.join(deps.dataDir, f), { recursive: true, force: true });
      for (const f of moved) fs.renameSync(path.join(aside, f), path.join(deps.dataDir, f));
      fs.rmSync(aside, { recursive: true, force: true });
      deps.reopenDb();
      throw new BackupError(
        `Không thay được dữ liệu (${err instanceof Error ? err.message : String(err)}). Dữ liệu cũ đã được đặt lại. Nếu lỗi là "file đang được dùng", hãy tắt app rồi dùng restore.cmd.`,
      );
    }
    deps.reopenDb();
    fs.rmSync(aside, { recursive: true, force: true });
    return { restored: path.basename(backupPath), safety, safetyRawCopy };
  } finally {
    // 5. the worker continues (it reopens the database itself)
    clearPause(deps.dataDir);
  }
}
