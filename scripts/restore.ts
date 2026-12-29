/**
 * Emergency restore (restore.cmd), for when the app does not start (e.g. a broken database). Runs only
 * while the app is stopped: refuses if port 3000 answers or the worker has a recent heartbeat.
 * Lists the backups, asks which one, asks for confirmation, then uses the same restore as Cài đặt.
 */
import net from "node:net";
import readline from "node:readline/promises";
import { listBackups } from "@/lib/backup/backup";
import { backupDir } from "@/lib/backup/config";
import { workerState } from "@/lib/backup/maintenance";
import { restoreBackup } from "@/lib/backup/restore";
import { closeDb, dataDir, getDb, runMigrations, type Db } from "@/lib/db/client";

function portInUse(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect({ host: "127.0.0.1", port }, () => {
      s.destroy();
      resolve(true);
    });
    s.on("error", () => resolve(false));
    s.setTimeout(1500, () => {
      s.destroy();
      resolve(false);
    });
  });
}

async function main() {
  const root = dataDir();
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    if (await portInUse(3000)) return console.log("App đang chạy (cổng 3000). Đóng cửa sổ app trước, hoặc khôi phục trong Cài đặt › Sao lưu.");
    if (workerState(root) !== "stopped") return console.log("Worker còn đang chạy. Đóng cửa sổ app rồi đợi 30 giây trước khi khôi phục.");
    const dir = backupDir(root);
    const all = listBackups(dir);
    if (!all.length) return console.log(`Không có bản sao lưu nào trong ${dir}.`);
    console.log(`Dữ liệu: ${root}\nBản sao lưu trong ${dir}:`);
    all.forEach((b, i) => console.log(`  ${i + 1}. ${b.name}  (${b.createdAt.toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}, ${(b.bytes / 1e6).toFixed(1)} MB)`));
    const pick = Number((await rl.question("Chọn số bản cần khôi phục (Enter để thoát): ")).trim());
    const chosen = Number.isInteger(pick) && pick >= 1 ? all[pick - 1] : undefined;
    if (!chosen) return console.log("Đã thoát, không thay đổi gì.");
    console.log(`\nDữ liệu hiện tại sẽ bị THAY bằng bản ${chosen.name}.\nTrước đó app tự lưu một bản an toàn của dữ liệu hiện tại.`);
    if ((await rl.question('Gõ "dong y" để khôi phục: ')).trim().toLowerCase() !== "dong y") return console.log("Đã hủy, không thay đổi gì.");

    let db: Db | null = null;
    try {
      db = getDb();
      db.$client.prepare("select count(*) from sqlite_master").get();
    } catch {
      console.log("Database hiện tại không mở được: app sẽ chép nguyên file cũ sang một thư mục riêng thay cho bản an toàn.");
      try {
        closeDb();
      } catch {
        // already unusable
      }
      db = null;
    }
    const r = await restoreBackup(chosen.path, {
      dataDir: root,
      db,
      closeDb,
      reopenDb: () => runMigrations(getDb()),
      workerTimeoutMs: 5_000,
    });
    console.log(`\nĐã khôi phục ${r.restored}.`);
    if (r.safety) console.log(`Bản an toàn của dữ liệu trước đó: ${r.safety.path}`);
    if (r.safetyRawCopy) console.log(`File cũ được chép sang: ${r.safetyRawCopy}`);
    console.log("Mở lại app bằng start-app.cmd.");
  } finally {
    rl.close();
    closeDb();
  }
}

main().catch((err) => {
  console.error(`Không khôi phục được: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
