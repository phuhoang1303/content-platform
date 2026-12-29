import path from "node:path";

/**
 * Shown when the app runs on another data folder than `.data` (the M5 trial copy started by
 * start-trial.cmd), so a trial is never mistaken for the real app.
 */
export function TrialBanner({ dataDir }: { dataDir: string }) {
  if (path.basename(dataDir) === ".data") return null;
  return (
    <p className="mb-3 rounded-md bg-warning-tint px-2 py-1.5 text-xs font-semibold text-warning" role="status">
      BẢN THỬ · dữ liệu: {path.basename(dataDir)}
    </p>
  );
}
