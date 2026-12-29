/**
 * Backup configuration and last result (owner request 2026-11-25). Platform-wide, and kept in a small
 * JSON file in DATA_DIR instead of the database, so it survives a restore and can be read when the
 * database itself is broken (restore.cmd). Never contains a secret.
 */
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { dataDir } from "../db/client";

export const DEFAULT_KEEP = 14;
export const STALE_AFTER_MS = 3 * 24 * 60 * 60_000;
export const AUTO_EVERY_MS = 24 * 60 * 60_000;

const configSchema = z.object({
  /** Absolute folder for backups; empty = DATA_DIR/backups. */
  dir: z.string().trim().max(500).default(""),
  keep: z.number().int().min(1).max(365).default(DEFAULT_KEEP),
  /** Last automatic or manual run (for the warning when it failed). */
  last: z
    .object({ at: z.number(), ok: z.boolean(), message: z.string().max(500), name: z.string().max(200).nullable() })
    .nullable()
    .default(null),
});
export type BackupConfig = z.infer<typeof configSchema>;

export const configFile = (root: string = dataDir()) => path.join(root, "backup-config.json");

export function readBackupConfig(root: string = dataDir()): BackupConfig {
  try {
    return configSchema.parse(JSON.parse(fs.readFileSync(configFile(root), "utf8")));
  } catch {
    return configSchema.parse({});
  }
}

export function writeBackupConfig(patch: Partial<BackupConfig>, root: string = dataDir()): BackupConfig {
  const next = configSchema.parse({ ...readBackupConfig(root), ...patch });
  fs.mkdirSync(root, { recursive: true });
  const tmp = `${configFile(root)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), "utf8");
  fs.renameSync(tmp, configFile(root));
  return next;
}

/** Folder the backups go to (absolute). */
export function backupDir(root: string = dataDir(), cfg: BackupConfig = readBackupConfig(root)): string {
  return cfg.dir ? path.resolve(cfg.dir) : path.join(root, "backups");
}
