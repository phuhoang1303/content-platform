import { closeDb, dataDir, dbFilePath, getDb, runMigrations } from "@/lib/db/client";
import { clearPause, clearWorkerStatus, PAUSE_STALE_MS, pauseRequested, pauseRequestedAt, WORKER_HEARTBEAT_MS, writeWorkerStatus } from "@/lib/backup/maintenance";
import { maybeQueueDailyBackup } from "@/lib/jobs/handlers/system";
import { isNull } from "drizzle-orm";
import { workspace } from "@/lib/db/schema";
import { maybeQueueDailyReindex } from "@/lib/jobs/handlers/library";
import { requeueStale, type JobLane } from "@/lib/jobs/queue";
import { createRegistry } from "@/lib/jobs/registry";
import { runOnce } from "@/lib/jobs/runner";
import { backfillSitesFromSources } from "@/lib/library/sites";
import { missedItems, queueDueSchedules, TICK_MS } from "@/lib/schedule";

const POLL_MS = 2_000;
const SHUTDOWN_GRACE_MS = 10_000;
const REINDEX_CHECK_MS = 60 * 60 * 1000;

const DATA = dataDir();
// mutable: a restore swaps the database file, the worker lets go of it and opens it again afterwards
let db = getDb();
runMigrations(db);
const registry = createRegistry();
const stale = requeueStale(db);

const abort = new AbortController();
let stopping = false;
/** Paused for a restore: no job runs and the database is closed. */
let paused = false;
/** Jobs running right now (the worker pauses only when this is 0). */
let busy = 0;
const holding = () => paused || pauseRequested(DATA);
const wakers = new Set<() => void>();

function log(msg: string) {
  console.log(`[worker ${new Date().toLocaleTimeString("vi-VN")}] ${msg}`);
}

/**
 * Three lanes in one process: "library" runs slow indexing jobs (1 request/second per site), "images"
 * scans the photo folder and labels photos, "main" runs planning, research and writing, so background
 * indexing never blocks the owner's actions.
 */
async function loop(lane: Exclude<JobLane, "all">) {
  while (!stopping) {
    if (holding()) {
      await new Promise((r) => setTimeout(r, POLL_MS));
      continue;
    }
    // checked and counted in the same tick, so the maintenance tick cannot close the database in between
    busy++;
    let outcome: Awaited<ReturnType<typeof runOnce>>;
    try {
      outcome = await runOnce(db, registry, { signal: abort.signal, lane });
    } finally {
      busy--;
    }
    if (outcome.kind === "done") log(`[${lane}] Job #${outcome.jobId} xong.`);
    else if (outcome.kind === "retry") log(`[${lane}] Job #${outcome.jobId} lỗi, sẽ thử lại: ${outcome.error}`);
    else if (outcome.kind === "failed") log(`[${lane}] Job #${outcome.jobId} thất bại: ${outcome.error}`);
    if (outcome.kind === "idle" && !stopping) {
      await new Promise<void>((resolve) => {
        const t = setTimeout(done, POLL_MS);
        function done() {
          clearTimeout(t);
          wakers.delete(done);
          resolve();
        }
        wakers.add(done);
      });
    }
  }
}

function scheduleReindex() {
  if (holding()) return;
  try {
    const ids = maybeQueueDailyReindex(db);
    if (ids.length) log(`Đã xếp lịch lập chỉ mục lại thư viện nguồn (job ${ids.map((id) => `#${id}`).join(", ")}).`);
  } catch (err) {
    log(`Không xếp lịch được lập chỉ mục lại: ${err instanceof Error ? err.message : String(err)}`);
  }
}

log(`Bắt đầu. DB: ${dbFilePath()}. Loại job: ${Object.keys(registry).join(", ")}.`);
if (stale) log(`Đưa lại ${stale} job đang chạy dở vào hàng đợi.`);
for (const ws of db.select({ id: workspace.id }).from(workspace).where(isNull(workspace.archivedAt)).all()) {
  const r = backfillSitesFromSources(db, ws.id);
  if (r.sitesCreated || r.sourcesLinked) log(`Thư viện nguồn: thêm ${r.sitesCreated} site, gắn ${r.sourcesLinked} nguồn.`);
}
scheduleReindex();
const reindexTimer = setInterval(scheduleReindex, REINDEX_CHECK_MS);

// Scheduled publishing: queue due schedules every 30 s. Missed ones (app was off) are only reported.
function scheduleTick() {
  if (holding()) return;
  try {
    const ids = queueDueSchedules(db);
    if (ids.length) log(`Đến giờ đăng: xếp ${ids.length} bài (job ${ids.map((id) => `#${id}`).join(", ")}).`);
  } catch (err) {
    log(`Không kiểm tra được lịch đăng: ${err instanceof Error ? err.message : String(err)}`);
  }
}
{
  let missed = 0;
  for (const ws of db.select({ id: workspace.id }).from(workspace).where(isNull(workspace.archivedAt)).all()) missed += missedItems(db, ws.id).length;
  if (missed) log(`${missed} bài quá giờ chưa đăng (không đăng muộn; xem Tổng quan).`);
}
scheduleTick();
const scheduleTimer = setInterval(scheduleTick, TICK_MS);

// Daily backup: checked at start and every hour; queued when the newest backup is older than a day.
function backupTick() {
  if (holding()) return;
  try {
    const id = maybeQueueDailyBackup(db, DATA);
    if (id) log(`Đã xếp lịch sao lưu tự động (job #${id}).`);
  } catch (err) {
    log(`Không xếp lịch sao lưu được: ${err instanceof Error ? err.message : String(err)}`);
  }
}
backupTick();
const backupTimer = setInterval(backupTick, REINDEX_CHECK_MS);

// Restore handshake (see src/lib/backup/maintenance.ts) and heartbeat.
let lastBeat = 0;
function maintenanceTick() {
  if (stopping) return;
  const at = pauseRequestedAt(DATA);
  if (at !== null && Date.now() - at > PAUSE_STALE_MS) {
    clearPause(DATA);
    log("Bỏ yêu cầu tạm dừng cũ (khôi phục trước đó không hoàn tất).");
  }
  const want = pauseRequested(DATA);
  if (want && !paused && busy === 0) {
    closeDb();
    paused = true;
    log("Tạm dừng và nhả database để khôi phục dữ liệu...");
    writeWorkerStatus(DATA, "paused");
    lastBeat = Date.now();
  } else if (!want && paused) {
    db = getDb();
    runMigrations(db);
    paused = false;
    log("Chạy lại sau khi khôi phục dữ liệu.");
    writeWorkerStatus(DATA, "running");
    lastBeat = Date.now();
  } else if (Date.now() - lastBeat >= WORKER_HEARTBEAT_MS) {
    writeWorkerStatus(DATA, paused ? "paused" : "running");
    lastBeat = Date.now();
  }
}
maintenanceTick();
const maintenanceTimer = setInterval(maintenanceTick, 500);

const running = Promise.all([loop("main"), loop("library"), loop("images"), loop("publish")]);

function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  clearInterval(reindexTimer);
  clearInterval(scheduleTimer);
  clearInterval(backupTimer);
  clearInterval(maintenanceTimer);
  log(`Nhận ${signal}, đang dừng...`);
  for (const w of [...wakers]) w();
  const force = setTimeout(() => {
    log("Job hiện tại chưa xong, huỷ và thoát.");
    abort.abort();
  }, SHUTDOWN_GRACE_MS);
  running
    .catch((err) => log(`Lỗi vòng lặp: ${err instanceof Error ? err.message : String(err)}`))
    .finally(() => {
      clearTimeout(force);
      clearWorkerStatus(DATA);
      if (!paused) closeDb();
      log("Đã dừng.");
      process.exit(0);
    });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
