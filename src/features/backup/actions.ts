"use server";

import fs from "node:fs";
import path from "node:path";
import { revalidatePath } from "next/cache";
import { BackupError, listBackups, runBackup, verifyBackup } from "@/lib/backup/backup";
import { backupDir, writeBackupConfig } from "@/lib/backup/config";
import { restoreBackup } from "@/lib/backup/restore";
import { closeDb, dataDir, getDb, runMigrations } from "@/lib/db/client";

export type BackupActionResult = { ok: boolean; message: string };

function refresh() {
  revalidatePath("/cai-dat");
  revalidatePath("/");
}

/** "Sao lưu ngay". */
export async function backupNowAction(): Promise<BackupActionResult> {
  try {
    const b = runBackup(getDb(), dataDir(), "thu-cong");
    refresh();
    return { ok: true, message: `Đã sao lưu: ${b.name} (${(b.bytes / 1e6).toFixed(1)} MB, ${b.thumbs} ảnh xem trước).` };
  } catch (err) {
    refresh();
    return { ok: false, message: err instanceof BackupError ? err.message : "Không sao lưu được." };
  }
}

/** Backup folder (absolute path; empty = default) and how many backups to keep. */
export async function saveBackupSettingsAction(dir: string, keep: number): Promise<BackupActionResult> {
  const d = dir.trim();
  if (d && !path.isAbsolute(d)) return { ok: false, message: "Nhập đường dẫn đầy đủ, ví dụ D:\\SaoLuu\\ContentPlatform (hoặc để trống để dùng thư mục mặc định)." };
  if (!Number.isInteger(keep) || keep < 1 || keep > 365) return { ok: false, message: "Số bản giữ lại từ 1 đến 365." };
  if (d) {
    try {
      fs.mkdirSync(d, { recursive: true });
      const probe = path.join(d, `.thu-ghi-${process.pid}`);
      fs.writeFileSync(probe, "ok");
      fs.rmSync(probe);
    } catch {
      return { ok: false, message: "Không tạo hoặc ghi được vào thư mục này." };
    }
  }
  writeBackupConfig({ dir: d, keep });
  refresh();
  return { ok: true, message: "Đã lưu cài đặt sao lưu." };
}

/** Pre-check shown in the confirmation dialog (no change). */
export async function checkBackupAction(name: string): Promise<BackupActionResult> {
  const b = listBackups(backupDir()).find((x) => x.name === name);
  if (!b) return { ok: false, message: "Không tìm thấy bản sao lưu này." };
  const v = verifyBackup(b.path);
  return v.ok ? { ok: true, message: "Bản sao lưu hợp lệ (đúng mã kiểm tra, SQLite báo không lỗi)." } : { ok: false, message: v.reason };
}

/** "Khôi phục" after the owner confirmed. Only backups listed in the configured folder can be chosen. */
export async function restoreAction(name: string): Promise<BackupActionResult> {
  const b = listBackups(backupDir()).find((x) => x.name === name);
  if (!b) return { ok: false, message: "Không tìm thấy bản sao lưu này." };
  try {
    const r = await restoreBackup(b.path, {
      dataDir: dataDir(),
      db: getDb(),
      closeDb,
      reopenDb: () => runMigrations(getDb()),
    });
    revalidatePath("/", "layout");
    return { ok: true, message: `Đã khôi phục ${r.restored}. Dữ liệu trước đó được lưu thành ${r.safety?.name ?? "bản an toàn"}. Tải lại trang để xem dữ liệu đã khôi phục.` };
  } catch (err) {
    refresh();
    return { ok: false, message: err instanceof BackupError ? err.message : `Không khôi phục được: ${err instanceof Error ? err.message : String(err)}` };
  }
}
