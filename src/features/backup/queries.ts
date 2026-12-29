import "server-only";
import { KIND_LABELS, backupStatus, listBackups } from "@/lib/backup/backup";
import { readBackupConfig } from "@/lib/backup/config";
import { workerState } from "@/lib/backup/maintenance";
import { dataDir, dbFilePath, getDb } from "@/lib/db/client";
import { workspace } from "@/lib/db/schema";

/** Cài đặt › Sao lưu. Paths are shown to the owner (local app); no secret is ever read. */
export function getBackupData() {
  const root = dataDir();
  const status = backupStatus(root);
  return {
    dbFile: dbFilePath(),
    dataDir: root,
    dir: status.dir,
    configuredDir: readBackupConfig(root).dir,
    keep: status.keep,
    warning: status.warning,
    worker: workerState(root),
    /** Every workspace (archived too): a restore replaces all of them. */
    workspaceNames: getDb().select({ name: workspace.name }).from(workspace).all().map((w) => w.name),
    backups: listBackups(status.dir).map((b) => ({
      name: b.name,
      createdAt: b.createdAt.toISOString(),
      kind: KIND_LABELS[b.kind],
      mb: Math.round(b.bytes / 1e5) / 10,
      thumbs: b.thumbs,
      migrations: b.manifest.migrations,
    })),
  };
}

export function getBackupWarning(): string | null {
  return backupStatus(dataDir()).warning;
}

export type BackupData = ReturnType<typeof getBackupData>;
