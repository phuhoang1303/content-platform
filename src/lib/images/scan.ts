/**
 * Indexes the workspace's image folder (a Google Drive folder synced to this PC). Known files (same
 * path, size and mtime) are never re-read. New files get a SHA-1, dimensions and a thumbnail, then a
 * label job. Files Drive has not downloaded are reported as `unavailable`, never skipped silently.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { and, eq, inArray, sql } from "drizzle-orm";
import sharp, { type Metadata } from "sharp";
import { dataDir, type Db } from "../db/client";
import { image, job, type Image, type ImageSource, type ImageStatus } from "../db/schema";
import { enqueue } from "../jobs/queue";
import { getImageSettings, type ImageGroup } from "../workspace-settings";
import {
  classify,
  CREDITS_FILE,
  creditFromFileName,
  extOf,
  groupOfFolder,
  IMAGE_EXTENSIONS,
  parseCreditsCsv,
  toRelPath,
  UNSUPPORTED_EXTENSIONS,
  type Credit,
} from "./folders";

export const IMAGES_LABEL_JOB = "images.label";
export const IMAGES_SCAN_JOB = "images.scan";
export const READ_TIMEOUT_MS = 60_000;
export const THUMB_SIZE = 400;

/** Vietnamese, user-facing, not retried. */
export class ImageScanError extends Error {
  readonly retryable = false;
}

export type ReadFileFn = (absPath: string, signal: AbortSignal) => Promise<Buffer>;

export type ScanDeps = {
  db: Db;
  workspaceId: number;
  /** Tests inject failures (Drive placeholder offline, timeout). */
  readFile?: ReadFileFn;
  readTimeoutMs?: number;
  thumbsDir?: string;
};

export type ScanResult = {
  found: number;
  known: number;
  added: number;
  changed: number;
  moved: number;
  unavailable: number;
  missingCredit: number;
  unsupported: number;
  broken: number;
  missing: number;
  queuedLabels: number;
  folderErrors: string[];
};

const defaultRead: ReadFileFn = (abs, signal) => fs.promises.readFile(abs, { signal });

export function thumbsRoot(override?: string): string {
  return override ?? path.join(dataDir(), "thumbs");
}

export function thumbPath(workspaceId: number, imageId: number, override?: string): string {
  return path.join(thumbsRoot(override), String(workspaceId), `${imageId}.webp`);
}

/** Message for a file that could not be read (Drive placeholder, still syncing, permission). */
export function unreadableMessage(err: unknown): string {
  const e = err as NodeJS.ErrnoException | undefined;
  if (e?.name === "AbortError" || e?.name === "TimeoutError" || e?.code === "ABORT_ERR") {
    return "Đọc ảnh quá lâu: có thể Google Drive chưa tải file về máy. Trong Google Drive, chọn \"Có thể dùng khi không có mạng\" cho thư mục ảnh, đợi đồng bộ xong rồi bấm Quét lại.";
  }
  return `Không đọc được file (${e?.code ?? "lỗi không rõ"}): có thể Google Drive chưa tải file về máy hoặc đang đồng bộ. Trong Google Drive, chọn "Có thể dùng khi không có mạng" cho thư mục ảnh rồi bấm Quét lại.`;
}

export const MISSING_CREDIT_MESSAGE =
  "Ảnh Stock thiếu nguồn: thêm một dòng vào nguon.csv (file, tác giả, nguồn, link) hoặc đặt tên file \"<mô tả> - <tác giả> - pexels.jpg\". Chỉ nhận ảnh từ Pexels hoặc Unsplash.";

export function unsupportedMessage(ext: string): string {
  return `Định dạng ${ext} chưa hỗ trợ. Hãy xuất ảnh sang JPEG rồi đặt lại vào thư mục.`;
}

async function readWithTimeout(read: ReadFileFn, abs: string, ms: number): Promise<Buffer> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      const e = new Error("timeout");
      e.name = "TimeoutError";
      reject(e);
    }, ms);
  });
  try {
    return await Promise.race([read(abs, controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Reads a library image from disk (used by labelling and upload); throws with the Vietnamese message. */
export async function readImageFile(db: Db, workspaceId: number, row: Pick<Image, "relPath">, read: ReadFileFn = defaultRead, ms = READ_TIMEOUT_MS): Promise<Buffer> {
  const { rootPath } = getImageSettings(db, workspaceId);
  if (!rootPath) throw new ImageScanError("Chưa nhập thư mục ảnh trong Cài đặt › Website.");
  const abs = absPathOf(rootPath, row.relPath);
  try {
    return await readWithTimeout(read, abs, ms);
  } catch (err) {
    throw new ImageScanError(unreadableMessage(err));
  }
}

/** Absolute path of a stored relative path; refuses anything that escapes the root. */
export function absPathOf(rootPath: string, relPath: string): string {
  const root = path.resolve(rootPath);
  const abs = path.resolve(root, ...relPath.split("/"));
  if (abs !== root && !abs.startsWith(root + path.sep)) throw new ImageScanError("Đường dẫn ảnh không hợp lệ.");
  return abs;
}

type FileEntry = { abs: string; relPath: string; source: ImageSource; groupName: string; credit: Credit | null };

async function walk(root: string, groups: ImageGroup[], errors: string[]): Promise<FileEntry[]> {
  const out: FileEntry[] = [];
  async function visit(dir: string): Promise<void> {
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (err) {
      errors.push(`${toRelPath(root, dir) || "."}: ${unreadableMessage(err)}`);
      return;
    }
    let credits = new Map<string, Credit>();
    const csv = entries.find((e) => e.isFile() && e.name.toLowerCase() === CREDITS_FILE);
    if (csv) {
      try {
        credits = parseCreditsCsv(await fs.promises.readFile(path.join(dir, csv.name), "utf8"));
      } catch (err) {
        errors.push(`${toRelPath(root, path.join(dir, csv.name))}: ${unreadableMessage(err)}`);
      }
    }
    for (const e of entries) {
      if (e.name.startsWith(".") || e.name.startsWith("~$") || e.name.toLowerCase() === "desktop.ini") continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) {
        // A group folder of another role nested in one (e.g. "Phòng/Khu vực Quận 3") would file context
        // photos as brand photos (hard rule 5): skip it and tell the owner to move it next to the others.
        const rel = toRelPath(root, abs);
        const parts = rel.split("/");
        const parent = classify(`${rel}/x`, groups);
        const inner = groupOfFolder(e.name, groups);
        const nested = parts.length >= 2 && parent && inner && inner.role !== parent.source;
        if (nested) {
          errors.push(`"${rel}": thư mục này trùng tên thư mục nguồn khác nên chưa được quét. Hãy chuyển nó ra thư mục gốc, cùng cấp với "${parts[0]}", rồi bấm Quét lại.`);
          continue;
        }
        await visit(abs);
        continue;
      }
      if (!e.isFile()) continue;
      const relPath = toRelPath(root, abs);
      const ext = extOf(relPath);
      if (!(IMAGE_EXTENSIONS as readonly string[]).includes(ext) && !(UNSUPPORTED_EXTENSIONS as readonly string[]).includes(ext)) continue;
      const cls = classify(relPath, groups);
      if (!cls) continue;
      const name = e.name.normalize("NFC");
      const credit = cls.source === "stock" ? (credits.get(name.toLowerCase()) ?? creditFromFileName(name)) : null;
      out.push({ abs, relPath, ...cls, credit });
    }
  }
  await visit(root);
  return out;
}

function isLabelQueued(db: Db, imageId: number): boolean {
  return Boolean(
    db
      .select({ id: job.id })
      .from(job)
      .where(and(eq(job.type, IMAGES_LABEL_JOB), inArray(job.status, ["queued", "running"]), sql`json_extract(${job.payload}, '$.imageId') = ${imageId}`))
      .get(),
  );
}

export function queueLabel(db: Db, workspaceId: number, imageId: number): boolean {
  if (isLabelQueued(db, imageId)) return false;
  enqueue(db, { workspaceId, type: IMAGES_LABEL_JOB, payload: { imageId } });
  return true;
}

export async function scanImages(deps: ScanDeps): Promise<ScanResult> {
  const { db, workspaceId } = deps;
  const read = deps.readFile ?? defaultRead;
  const ms = deps.readTimeoutMs ?? READ_TIMEOUT_MS;
  const settings = getImageSettings(db, workspaceId);
  if (!settings.rootPath) throw new ImageScanError("Chưa nhập thư mục ảnh trong Cài đặt › Website.");
  const root = path.resolve(settings.rootPath);
  let st: fs.Stats;
  try {
    st = await fs.promises.stat(root);
  } catch {
    throw new ImageScanError(`Không tìm thấy thư mục ảnh "${settings.rootPath}". Kiểm tra Google Drive đang chạy và đường dẫn trong Cài đặt.`);
  }
  if (!st.isDirectory()) throw new ImageScanError(`"${settings.rootPath}" không phải là thư mục.`);

  const r: ScanResult = { found: 0, known: 0, added: 0, changed: 0, moved: 0, unavailable: 0, missingCredit: 0, unsupported: 0, broken: 0, missing: 0, queuedLabels: 0, folderErrors: [] };
  const files = await walk(root, settings.groups, r.folderErrors);
  r.found = files.length;

  const rows = db.select().from(image).where(eq(image.workspaceId, workspaceId)).all();
  const byPath = new Map(rows.map((x) => [x.relPath, x]));
  const currentPaths = new Set(files.map((f) => f.relPath));
  const seen = new Set<number>();
  const thumbs = thumbsRoot(deps.thumbsDir);

  const update = (id: number, set: Partial<typeof image.$inferInsert>) =>
    db.update(image).set({ ...set, updatedAt: new Date() }).where(eq(image.id, id)).run();

  for (const f of files) {
    const existing = byPath.get(f.relPath);
    let stat: fs.Stats;
    try {
      stat = await fs.promises.stat(f.abs);
    } catch (err) {
      r.unavailable++;
      if (existing) {
        seen.add(existing.id);
        update(existing.id, { status: "unavailable", error: unreadableMessage(err) });
      }
      continue;
    }
    const size = stat.size;
    const mtime = Math.floor(stat.mtimeMs);
    const credit = f.credit;

    if (existing) seen.add(existing.id);
    const unchanged = existing && existing.fileSize === size && existing.fileMtime === mtime;
    if (existing && unchanged && !["missing", "unavailable", "missing_credit"].includes(existing.status)) {
      r.known++;
      continue;
    }
    // a stock file that only lacked its credit: the image itself is known
    if (existing && unchanged && existing.status === "missing_credit") {
      if (!credit) {
        r.known++;
        r.missingCredit++;
        continue;
      }
      const status: ImageStatus = existing.labelOrigin ? "labeled" : "new";
      update(existing.id, { status, error: null, creditAuthor: credit.author, creditSource: credit.site, creditUrl: credit.url });
      if (status === "new" && queueLabel(db, workspaceId, existing.id)) r.queuedLabels++;
      r.known++;
      continue;
    }

    const ext = extOf(f.relPath);
    const base = { workspaceId, relPath: f.relPath, source: f.source, groupName: f.groupName, fileSize: size, fileMtime: mtime };
    if ((UNSUPPORTED_EXTENSIONS as readonly string[]).includes(ext)) {
      r.unsupported++;
      if (existing) update(existing.id, { ...base, status: "error", error: unsupportedMessage(ext) });
      else db.insert(image).values({ ...base, status: "error", error: unsupportedMessage(ext) }).run();
      continue;
    }

    let buf: Buffer;
    try {
      buf = await readWithTimeout(read, f.abs, ms);
    } catch (err) {
      r.unavailable++;
      if (existing) update(existing.id, { ...base, status: "unavailable", error: unreadableMessage(err) });
      else {
        const id = db.insert(image).values({ ...base, status: "unavailable", error: unreadableMessage(err) }).returning({ id: image.id }).get().id;
        seen.add(id);
      }
      continue;
    }
    const sha1 = createHash("sha1").update(buf).digest("hex");
    let meta: Metadata;
    try {
      meta = await sharp(buf).metadata();
    } catch {
      r.broken++;
      const set = { ...base, sha1, status: "error" as const, error: "File ảnh hỏng hoặc không đọc được." };
      if (existing) update(existing.id, set);
      else seen.add(db.insert(image).values(set).returning({ id: image.id }).get().id);
      continue;
    }
    // EXIF orientation 5-8 swaps width and height
    const rotated = (meta.orientation ?? 1) >= 5;
    const dims = { width: (rotated ? meta.height : meta.width) ?? null, height: (rotated ? meta.width : meta.height) ?? null };
    const creditCols = { creditAuthor: credit?.author ?? null, creditSource: credit?.site ?? null, creditUrl: credit?.url ?? null };
    const needsCredit = f.source === "stock" && !credit;

    let id: number;
    let status: ImageStatus;
    if (existing) {
      // same path, new content: re-label unless the owner wrote the labels
      const ownerLabels = existing.labelOrigin === "owner";
      status = needsCredit ? "missing_credit" : ownerLabels ? "labeled" : "new";
      update(existing.id, {
        ...base,
        ...dims,
        ...creditCols,
        sha1,
        status,
        error: needsCredit ? MISSING_CREDIT_MESSAGE : null,
        ...(ownerLabels ? {} : { labelOrigin: null }),
      });
      id = existing.id;
      r.changed++;
    } else {
      const vanished = rows.find((x) => x.sha1 === sha1 && !currentPaths.has(x.relPath) && !seen.has(x.id));
      if (vanished) {
        // renamed or moved: keep its labels
        status = needsCredit ? "missing_credit" : vanished.labelOrigin ? "labeled" : "new";
        update(vanished.id, { ...base, ...dims, ...creditCols, sha1, status, error: needsCredit ? MISSING_CREDIT_MESSAGE : null });
        id = vanished.id;
        seen.add(id);
        r.moved++;
      } else {
        status = needsCredit ? "missing_credit" : "new";
        id = db
          .insert(image)
          .values({ ...base, ...dims, ...creditCols, sha1, status, error: needsCredit ? MISSING_CREDIT_MESSAGE : null })
          .returning({ id: image.id })
          .get().id;
        seen.add(id);
        r.added++;
      }
    }
    if (needsCredit) r.missingCredit++;

    try {
      const out = thumbPath(workspaceId, id, thumbs);
      await fs.promises.mkdir(path.dirname(out), { recursive: true });
      await sharp(buf).rotate().resize(THUMB_SIZE, THUMB_SIZE, { fit: "inside", withoutEnlargement: true }).webp({ quality: 70 }).toFile(out);
      update(id, { hasThumb: true });
    } catch {
      update(id, { hasThumb: false });
    }
    if (status === "new" && queueLabel(db, workspaceId, id)) r.queuedLabels++;
  }

  for (const row of rows) {
    if (seen.has(row.id) || row.status === "missing") continue;
    update(row.id, { status: "missing", error: "File không còn trong thư mục ảnh." });
    r.missing++;
  }
  return r;
}
