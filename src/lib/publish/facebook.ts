/**
 * Facebook adapter (Phase 3): connection check and the client for this workspace. Page ID and API
 * version are workspace settings; the Page access token is the workspace's encrypted secret (rule 10).
 * Publishing lives in `src/lib/social/publish.ts`.
 */
import type { Db } from "../db/client";
import { getSecret, SecretsError } from "../secrets";
import { getFacebookSettings, getWorkspaceSetting, setWorkspaceSetting, type FacebookTokenInfo } from "../workspace-settings";
import { createFacebookClient, FacebookApiError, fbErrorMessage, type FacebookClient } from "./facebook-graph";

export class FacebookSetupError extends Error {}

/** Warn this long before the token (or the app's data access) expires. */
export const TOKEN_WARN_MS = 14 * 24 * 60 * 60_000;

export type FacebookClientFactory = (db: Db, workspaceId: number) => FacebookClient;

/** Builds the client from workspace settings + secret, or explains in Vietnamese what is missing. */
export const facebookClientFor: FacebookClientFactory = (db, workspaceId) => {
  const s = getFacebookSettings(db, workspaceId);
  if (!s.pageId) throw new FacebookSetupError("Chưa nhập Facebook Page ID (Cài đặt › Kết nối › Facebook).");
  let token: string | null;
  try {
    token = getSecret(db, workspaceId, "facebook.pageToken");
  } catch (err) {
    throw new FacebookSetupError(err instanceof SecretsError ? err.message : "Không đọc được Page access token.");
  }
  if (!token) throw new FacebookSetupError("Chưa có Facebook Page access token (Cài đặt › Kết nối).");
  return createFacebookClient({ pageId: s.pageId, token, apiVersion: s.apiVersion });
};

/** Settings still missing before anything can be posted (no network call). */
export function facebookMissing(db: Db, workspaceId: number, hasToken: boolean): string[] {
  const s = getFacebookSettings(db, workspaceId);
  return [!s.pageId && "Facebook Page ID", !hasToken && "Facebook Page access token"].filter((x): x is string => Boolean(x));
}

export function lastTokenInfo(db: Db, workspaceId: number): FacebookTokenInfo | null {
  return getWorkspaceSetting(db, workspaceId, "facebook.tokenInfo") ?? null;
}

const fmtDate = (ms: number) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10).split("-").reverse().join("/");

/**
 * Warning for Tổng quan and Cài đặt: the last check failed, the Page changed since, or the token / data
 * access expires within TOKEN_WARN_MS. Null when there is nothing to say (or no check yet).
 */
export function tokenWarning(info: FacebookTokenInfo | null, currentPageId: string, now: Date = new Date()): string | null {
  if (!info) return null;
  if (!info.ok) return `Kết nối Facebook lỗi ở lần kiểm tra gần nhất: ${info.message}`;
  if (currentPageId && info.pageId !== currentPageId) return "Page ID đã đổi từ lần kiểm tra trước: bấm \"Kiểm tra kết nối\" ở Cài đặt › Kết nối.";
  const soon = (ms: number | null) => ms != null && ms > 0 && ms - now.getTime() < TOKEN_WARN_MS;
  if (soon(info.expiresAt)) return `Page access token hết hạn ngày ${fmtDate(info.expiresAt!)}: tạo token mới trước ngày đó.`;
  if (soon(info.dataAccessExpiresAt)) return `Quyền truy cập dữ liệu của app Meta hết hạn ngày ${fmtDate(info.dataAccessExpiresAt!)}: tạo lại token trước ngày đó.`;
  return null;
}

/**
 * "Kiểm tra kết nối": reads the Page (and the token's expiry when Facebook allows), stores the result
 * (never the token) and posts nothing.
 */
export async function checkFacebookConnection(db: Db, workspaceId: number, client: FacebookClient, now: Date = new Date()): Promise<FacebookTokenInfo> {
  const pageId = getFacebookSettings(db, workspaceId).pageId;
  let info: FacebookTokenInfo;
  try {
    const page = await client.getPage();
    const tok = await client.debugToken();
    const expiry =
      tok == null
        ? "Facebook không cho biết ngày hết hạn của token này."
        : tok.expiresAt
          ? `Token hết hạn ngày ${fmtDate(tok.expiresAt)}.`
          : "Token không có ngày hết hạn cố định (vẫn mất hiệu lực nếu đổi mật khẩu hoặc mất quyền trên Page).";
    const canPost = page.tasks.length === 0 || page.tasks.includes("CREATE_CONTENT");
    // Pages API › Posts (2026-11-25): the user needs CREATE_CONTENT, MANAGE and MODERATE; posting needs CREATE_CONTENT
    const missingTasks = page.tasks.length ? ["MANAGE", "MODERATE"].filter((t) => !page.tasks.includes(t)) : [];
    const expected = getWorkspaceSetting(db, workspaceId, "facebook.pageName")?.trim() ?? "";
    const notions = [
      missingTasks.length ? `Lưu ý: tài khoản cấp token thiếu quyền ${missingTasks.join(", ")} trên Page; đăng được nhưng sửa/xóa bài có thể bị từ chối.` : "",
      expected && expected !== page.name ? `Đây KHÔNG phải fanpage chính "${expected}" (ví dụ fanpage thử nghiệm).` : "",
    ].filter(Boolean);
    info = {
      checkedAt: now.getTime(),
      ok: canPost && (tok?.isValid ?? true),
      pageId: page.id,
      pageName: page.name,
      message: (canPost
        ? `Kết nối được fanpage "${page.name}" (${page.id}). ${expiry} Không đăng gì.${notions.length ? ` ${notions.join(" ")}` : ""}`
        : `Đọc được fanpage "${page.name}" nhưng tài khoản cấp token không có quyền tạo nội dung (CREATE_CONTENT).`
      ).slice(0, 500),
      expiresAt: tok?.expiresAt ?? null,
      dataAccessExpiresAt: tok?.dataAccessExpiresAt ?? null,
    };
  } catch (err) {
    const message = err instanceof FacebookApiError ? fbErrorMessage(err) : err instanceof Error ? err.message : String(err);
    info = { checkedAt: now.getTime(), ok: false, pageId, pageName: "", message: message.slice(0, 500), expiresAt: null, dataAccessExpiresAt: null };
  }
  setWorkspaceSetting(db, workspaceId, "facebook.tokenInfo", info);
  return info;
}
