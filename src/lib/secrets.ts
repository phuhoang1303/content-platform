/**
 * Per-workspace secrets, AES-256-GCM with APP_ENCRYPTION_KEY (rule 10). The workspace id and key name
 * are bound as additional authenticated data, so a row copied to another workspace does not decrypt.
 * Values never leave the server: only `secretStatus` (present/missing) is meant for the UI.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "./db/client";
import { workspaceSecret } from "./db/schema";

export const SECRET_KEYS = [
  { key: "sanity.token", label: "Sanity write token (Editor)", phase: 2 },
  { key: "facebook.pageToken", label: "Facebook Page access token", phase: 3 },
  { key: "google.refreshToken", label: "Google Drive (refresh token OAuth)", phase: 4 },
] as const;
export type SecretKey = (typeof SECRET_KEYS)[number]["key"];

export const ENCRYPTION_KEY_ENV = "APP_ENCRYPTION_KEY";
/** Shown to the owner when the key is missing. Prints a new key in their own terminal; the app never does. */
export const GENERATE_KEY_COMMAND = `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`;

export class SecretsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SecretsError";
  }
}

/** 32-byte key from APP_ENCRYPTION_KEY (base64 or 64 hex chars). Throws a Vietnamese hint otherwise. */
export function encryptionKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  const raw = env[ENCRYPTION_KEY_ENV]?.trim();
  if (!raw) {
    throw new SecretsError(
      `Chưa có ${ENCRYPTION_KEY_ENV}. Tạo khoá bằng lệnh: ${GENERATE_KEY_COMMAND}, dán vào .env.local (${ENCRYPTION_KEY_ENV}=...) rồi khởi động lại npm run dev.`,
    );
  }
  const key = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  if (key.length !== 32) {
    throw new SecretsError(`${ENCRYPTION_KEY_ENV} phải là 32 byte (base64 44 ký tự hoặc 64 ký tự hex). Tạo khoá mới bằng lệnh: ${GENERATE_KEY_COMMAND}`);
  }
  return key;
}

export function hasEncryptionKey(env: NodeJS.ProcessEnv = process.env): boolean {
  try {
    encryptionKey(env);
    return true;
  } catch {
    return false;
  }
}

const aad = (workspaceId: number, key: string) => Buffer.from(`ws:${workspaceId}:${key}`, "utf8");

export function encryptSecret(plain: string, workspaceId: number, key: string, encKey: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encKey, iv);
  cipher.setAAD(aad(workspaceId, key));
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return { ciphertext: ciphertext.toString("base64"), iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64") };
}

export function decryptSecret(
  row: { ciphertext: string; iv: string; tag: string },
  workspaceId: number,
  key: string,
  encKey: Buffer,
): string {
  try {
    const decipher = createDecipheriv("aes-256-gcm", encKey, Buffer.from(row.iv, "base64"));
    decipher.setAAD(aad(workspaceId, key));
    decipher.setAuthTag(Buffer.from(row.tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(row.ciphertext, "base64")), decipher.final()]).toString("utf8");
  } catch {
    throw new SecretsError("Không giải mã được khoá đã lưu (APP_ENCRYPTION_KEY đã đổi hoặc dữ liệu bị sửa). Hãy nhập lại khoá này trong Cài đặt › Kết nối.");
  }
}

export function setSecret(db: Db, workspaceId: number, key: SecretKey, value: string, env: NodeJS.ProcessEnv = process.env): void {
  const v = value.trim();
  if (!v) throw new SecretsError("Giá trị trống.");
  const enc = encryptSecret(v, workspaceId, key, encryptionKey(env));
  db.insert(workspaceSecret)
    .values({ workspaceId, key, ...enc })
    .onConflictDoUpdate({
      target: [workspaceSecret.workspaceId, workspaceSecret.key],
      set: { ...enc, updatedAt: sql`(cast(unixepoch('subsec') * 1000 as integer))` },
    })
    .run();
}

/** Server-side use only (adapters). Never return this to the browser or log it. */
export function getSecret(db: Db, workspaceId: number, key: SecretKey, env: NodeJS.ProcessEnv = process.env): string | null {
  const row = db
    .select()
    .from(workspaceSecret)
    .where(and(eq(workspaceSecret.workspaceId, workspaceId), eq(workspaceSecret.key, key)))
    .get();
  if (!row) return null;
  return decryptSecret(row, workspaceId, key, encryptionKey(env));
}

export function deleteSecret(db: Db, workspaceId: number, key: SecretKey): void {
  db.delete(workspaceSecret).where(and(eq(workspaceSecret.workspaceId, workspaceId), eq(workspaceSecret.key, key))).run();
}

export type SecretStatus = { key: SecretKey; label: string; phase: number; present: boolean; updatedAt: Date | null };

/** Present/missing per known key for one workspace. Never includes values or ciphertext. */
export function secretStatus(db: Db, workspaceId: number): SecretStatus[] {
  const rows = db
    .select({ key: workspaceSecret.key, updatedAt: workspaceSecret.updatedAt })
    .from(workspaceSecret)
    .where(eq(workspaceSecret.workspaceId, workspaceId))
    .all();
  const byKey = new Map(rows.map((r) => [r.key, r.updatedAt]));
  return SECRET_KEYS.map((k) => ({ ...k, present: byKey.has(k.key), updatedAt: byKey.get(k.key) ?? null }));
}
