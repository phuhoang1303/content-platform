/**
 * Backups of the app's data (owner request 2026-11-25). The database is copied with SQLite's
 * `VACUUM INTO`, which is safe while the web app and the worker are writing (never a copy of the open
 * file). Each backup is a folder `sao-luu-YYYYMMDD-HHmmss-<loai>` with app.db, the thumbnails and a
 * manifest (time, migrations, row counts, SHA-256). APP_ENCRYPTION_KEY is never part of a backup: the
 * database only holds secrets encrypted with it.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { z } from "zod";
import { MIGRATIONS_FOLDER, type Db } from "../db/client";
import { AUTO_EVERY_MS, backupDir, readBackupConfig, STALE_AFTER_MS, writeBackupConfig } from "./config";

export const BACKUP_PREFIX = "sao-luu-";
export const BACKUP_KINDS = ["tu-dong", "thu-cong", "truoc-khoi-phuc", "truoc-xoa-workspace"] as const;
export type BackupKind = (typeof BACKUP_KINDS)[number];
export const KIND_LABELS: Record<BackupKind, string> = { "tu-dong": "Tự động", "thu-cong": "Sao lưu ngay", "truoc-khoi-phuc": "Trước khi khôi phục", "truoc-xoa-workspace": "Trước khi xóa workspace" };

/** Vietnamese, user-facing. */
export class BackupError extends Error {}

const manifestSchema = z.object({
  format: z.literal(1),
  createdAt: z.string(),
  kind: z.enum(BACKUP_KINDS),
  migrations: z.number().int(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  bytes: z.number().int(),
  tables: z.record(z.string(), z.number().int()),
  thumbs: z.number().int(),
});
export type BackupManifest = z.infer<typeof manifestSchema>;

export type BackupEntry = { name: string; path: string; createdAt: Date; kind: BackupKind; bytes: number; thumbs: number; manifest: BackupManifest };

function stamp(d: Date): string {
  const vn = new Date(d.getTime() + 7 * 3600_000).toISOString();
  return `${vn.slice(0, 10).replaceAll("-", "")}-${vn.slice(11, 19).replaceAll(":", "")}`;
}

export function sha256File(file: string): string {
  return createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

/** Migrations this version of the app knows (a backup may not be newer than that). */
export function appMigrationCount(folder: string = MIGRATIONS_FOLDER): number {
  return (JSON.parse(fs.readFileSync(path.join(folder, "meta", "_journal.json"), "utf8")) as { entries: unknown[] }).entries.length;
}

/** Row counts per table and applied migrations, read from a database file (read-only). */
export function describeDb(file: string): { tables: Record<string, number>; migrations: number } {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const names = db.prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name").all() as { name: string }[];
    const tables: Record<string, number> = {};
    for (const { name } of names) tables[name] = (db.prepare(`select count(*) as n from "${name.replaceAll('"', '""')}"`).get() as { n: number }).n;
    const migrations = names.some((n) => n.name === "__drizzle_migrations") ? (tables.__drizzle_migrations ?? 0) : 0;
    return { tables, migrations };
  } finally {
    db.close();
  }
}

function countFiles(dir: string): number {
  if (!fs.existsSync(dir)) return 0;
  let n = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) n += e.isDirectory() ? countFiles(path.join(dir, e.name)) : 1;
  return n;
}

/**
 * Writes one backup and prunes old ones. Built in a hidden temp folder and renamed at the end, so an
 * interrupted backup never shows up as a valid one.
 */
export function createBackup(
  db: Db,
  opts: { dataDir: string; kind: BackupKind; now?: Date; dir?: string; keep?: number },
): BackupEntry {
  const now = opts.now ?? new Date();
  const cfg = readBackupConfig(opts.dataDir);
  const dir = opts.dir ?? backupDir(opts.dataDir, cfg);
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (err) {
    throw new BackupError(`Không sao lưu được: không tạo được thư mục sao lưu ${dir} (${err instanceof Error ? err.message : String(err)}).`);
  }
  let name = `${BACKUP_PREFIX}${stamp(now)}-${opts.kind}`;
  for (let i = 2; fs.existsSync(path.join(dir, name)); i++) name = `${BACKUP_PREFIX}${stamp(now)}-${opts.kind}-${i}`;
  const tmp = path.join(dir, `.tmp-${name}`);
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  try {
    const dbFile = path.join(tmp, "app.db");
    // VACUUM INTO: a consistent copy taken inside a read transaction, safe with concurrent writers.
    db.$client.prepare("VACUUM INTO ?").run(dbFile);
    const thumbsSrc = path.join(opts.dataDir, "thumbs");
    if (fs.existsSync(thumbsSrc)) fs.cpSync(thumbsSrc, path.join(tmp, "thumbs"), { recursive: true });
    const info = describeDb(dbFile);
    const manifest: BackupManifest = {
      format: 1,
      createdAt: now.toISOString(),
      kind: opts.kind,
      migrations: info.migrations,
      sha256: sha256File(dbFile),
      bytes: fs.statSync(dbFile).size,
      tables: info.tables,
      thumbs: countFiles(path.join(tmp, "thumbs")),
    };
    fs.writeFileSync(path.join(tmp, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
    fs.renameSync(tmp, path.join(dir, name));
  } catch (err) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw new BackupError(`Không sao lưu được: ${err instanceof Error ? err.message : String(err)}`);
  }
  pruneBackups(dir, opts.keep ?? cfg.keep);
  const entry = listBackups(dir).find((b) => b.name === name);
  if (!entry) throw new BackupError("Đã sao lưu nhưng không đọc lại được bản sao lưu.");
  return entry;
}

function readManifest(folder: string): BackupManifest | null {
  try {
    return manifestSchema.parse(JSON.parse(fs.readFileSync(path.join(folder, "manifest.json"), "utf8")));
  } catch {
    return null;
  }
}

/** Backups in a folder, newest first (folders without a readable manifest are left out). */
export function listBackups(dir: string): BackupEntry[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name.startsWith(BACKUP_PREFIX))
    .map((e) => {
      const p = path.join(dir, e.name);
      const m = readManifest(p);
      return m ? { name: e.name, path: p, createdAt: new Date(m.createdAt), kind: m.kind, bytes: m.bytes, thumbs: m.thumbs, manifest: m } : null;
    })
    .filter((x): x is BackupEntry => x !== null)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.name.localeCompare(a.name));
}

/** Keeps the `keep` newest backups, deletes the rest. Returns the deleted names. */
export function pruneBackups(dir: string, keep: number): string[] {
  const old = listBackups(dir).slice(Math.max(1, keep));
  for (const b of old) fs.rmSync(b.path, { recursive: true, force: true });
  return old.map((b) => b.name);
}

/**
 * Checks a backup before it may replace the data: manifest present, file matches its SHA-256, SQLite
 * integrity_check passes, and it is not newer than this version of the app.
 */
export function verifyBackup(folder: string, opts: { maxMigrations?: number } = {}): { ok: true; manifest: BackupManifest } | { ok: false; reason: string } {
  const m = readManifest(folder);
  if (!m) return { ok: false, reason: "Bản sao lưu thiếu hoặc hỏng manifest.json." };
  const file = path.join(folder, "app.db");
  if (!fs.existsSync(file)) return { ok: false, reason: "Bản sao lưu thiếu file app.db." };
  if (sha256File(file) !== m.sha256) return { ok: false, reason: "File app.db không khớp mã kiểm tra (SHA-256): bản sao lưu đã bị hỏng hoặc bị sửa." };
  let db: Database.Database | null = null;
  try {
    db = new Database(file, { readonly: true, fileMustExist: true });
    const rows = db.prepare("PRAGMA integrity_check").all() as { integrity_check: string }[];
    if (rows.length !== 1 || rows[0].integrity_check !== "ok") return { ok: false, reason: `SQLite báo bản sao lưu bị lỗi: ${rows.map((r) => r.integrity_check).slice(0, 3).join("; ")}` };
  } catch (err) {
    return { ok: false, reason: `Không mở được bản sao lưu như một database SQLite: ${err instanceof Error ? err.message : String(err)}` };
  } finally {
    db?.close();
  }
  const max = opts.maxMigrations ?? appMigrationCount();
  if (m.migrations > max) return { ok: false, reason: `Bản sao lưu được tạo bởi phiên bản app mới hơn (${m.migrations} migration, app này có ${max}). Cập nhật app trước khi khôi phục.` };
  return { ok: true, manifest: m };
}

export type BackupStatus = { dir: string; keep: number; latest: BackupEntry | null; warning: string | null; last: ReturnType<typeof readBackupConfig>["last"] };

/** For Cài đặt and Tổng quan: the newest backup and a warning when it is older than 3 days or the last run failed. */
export function backupStatus(dataDirPath: string, now: Date = new Date()): BackupStatus {
  const cfg = readBackupConfig(dataDirPath);
  const dir = backupDir(dataDirPath, cfg);
  const latest = listBackups(dir)[0] ?? null;
  let warning: string | null = null;
  if (cfg.last && !cfg.last.ok && (!latest || cfg.last.at > latest.createdAt.getTime())) warning = `Lần sao lưu gần nhất bị lỗi: ${cfg.last.message}`;
  else if (!latest) warning = "Chưa có bản sao lưu nào. Bấm \"Sao lưu ngay\" ở Cài đặt › Sao lưu.";
  else if (now.getTime() - latest.createdAt.getTime() > STALE_AFTER_MS) warning = `Đã hơn 3 ngày chưa có bản sao lưu mới (gần nhất: ${latest.createdAt.toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}). Hãy để app chạy hoặc bấm "Sao lưu ngay".`;
  return { dir, keep: cfg.keep, latest, warning, last: cfg.last };
}

/** True when the newest backup is older than a day (the worker then queues the daily backup). */
export function autoBackupDue(dataDirPath: string, now: Date = new Date()): boolean {
  const latest = listBackups(backupDir(dataDirPath))[0];
  return !latest || now.getTime() - latest.createdAt.getTime() >= AUTO_EVERY_MS;
}

/** Runs a backup and records the outcome in the config file (used by the job and "Sao lưu ngay"). */
export function runBackup(db: Db, dataDirPath: string, kind: BackupKind, now: Date = new Date()): BackupEntry {
  try {
    const b = createBackup(db, { dataDir: dataDirPath, kind, now });
    writeBackupConfig({ last: { at: now.getTime(), ok: true, message: "", name: b.name } }, dataDirPath);
    return b;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    writeBackupConfig({ last: { at: now.getTime(), ok: false, message: message.slice(0, 500), name: null } }, dataDirPath);
    throw err instanceof BackupError ? err : new BackupError(message);
  }
}
