/**
 * Handshake between the web app and the worker for a restore, through two small files in DATA_DIR
 * (the database itself is what gets replaced, so it cannot carry the signal):
 * - `maintenance.json`, written by the web app: "pause and let go of the database";
 * - `worker-status.json`, written by the worker every few seconds: running / paused, with a timestamp.
 * A worker whose status is older than WORKER_STALE_MS is treated as stopped.
 */
import fs from "node:fs";
import path from "node:path";

export const WORKER_HEARTBEAT_MS = 5_000;
export const WORKER_STALE_MS = 30_000;

export type WorkerState = "running" | "paused";
export type WorkerStatus = { state: WorkerState; at: number; pid: number };

const maintenanceFile = (root: string) => path.join(root, "maintenance.json");
const statusFile = (root: string) => path.join(root, "worker-status.json");

function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value), "utf8");
  fs.renameSync(tmp, file);
}

export function requestPause(root: string, reason: string, now: Date = new Date()): void {
  writeJson(maintenanceFile(root), { reason, at: now.getTime() });
}

export function clearPause(root: string): void {
  fs.rmSync(maintenanceFile(root), { force: true });
}

export function pauseRequested(root: string): boolean {
  return fs.existsSync(maintenanceFile(root));
}

/** A pause request older than this is left over from a restore that crashed; the worker drops it. */
export const PAUSE_STALE_MS = 15 * 60_000;

export function pauseRequestedAt(root: string): number | null {
  try {
    const v = JSON.parse(fs.readFileSync(maintenanceFile(root), "utf8")) as { at?: number };
    return typeof v.at === "number" ? v.at : 0;
  } catch {
    return fs.existsSync(maintenanceFile(root)) ? 0 : null;
  }
}

export function writeWorkerStatus(root: string, state: WorkerState, now: Date = new Date()): void {
  writeJson(statusFile(root), { state, at: now.getTime(), pid: process.pid } satisfies WorkerStatus);
}

export function clearWorkerStatus(root: string): void {
  fs.rmSync(statusFile(root), { force: true });
}

export function readWorkerStatus(root: string): WorkerStatus | null {
  try {
    const v = JSON.parse(fs.readFileSync(statusFile(root), "utf8")) as WorkerStatus;
    return v && (v.state === "running" || v.state === "paused") && typeof v.at === "number" ? v : null;
  } catch {
    return null;
  }
}

/** "stopped" when there is no recent heartbeat (the worker is not running at all). */
export function workerState(root: string, now: Date = new Date()): WorkerState | "stopped" {
  const s = readWorkerStatus(root);
  if (!s || now.getTime() - s.at > WORKER_STALE_MS) return "stopped";
  return s.state;
}

/** Waits until the worker has paused (or is not running). False on timeout. */
export async function waitForWorkerToLetGo(root: string, timeoutMs: number, pollMs = 500): Promise<boolean> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const s = workerState(root);
    if (s !== "running") return true;
    if (Date.now() >= until) return false;
    await new Promise((r) => setTimeout(r, pollMs));
  }
}
