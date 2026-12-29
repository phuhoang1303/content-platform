/**
 * Facebook Graph API client (Phase 3). Server-side only. The Page access token is the workspace's
 * encrypted secret; it travels in the Authorization header, never in a URL, a log line or an error.
 * Endpoints and permissions: docs/meta-graph-api.md. Tests use `createFakeFacebook`.
 */

export type FbPage = { id: string; name: string; tasks: string[] };
export type FbTokenInfo = { isValid: boolean; expiresAt: number | null; dataAccessExpiresAt: number | null; scopes: string[] };
export type FbRecentPost = { id: string; message: string; createdTime: number };

/** What publishing needs from Facebook; the real client and the in-memory fake implement it. */
export interface FacebookClient {
  /** Reads the Page (proves the token works for this Page). Posts nothing. */
  getPage(): Promise<FbPage>;
  /** Token validity and expiry if Facebook tells us (null when the token cannot inspect itself). */
  debugToken(): Promise<FbTokenInfo | null>;
  /** Text post, link post, or a post with photos uploaded unpublished (`attachedMedia`). */
  createFeedPost(input: { message: string; link?: string; attachedMedia?: string[] }): Promise<{ id: string }>;
  /** Uploads one photo. `published: true` with a caption creates a photo post (returns its post id). */
  uploadPhoto(input: { data: Buffer; filename: string; caption?: string; published: boolean }): Promise<{ id: string; postId: string | null }>;
  /** The Page's own posts created at or after `sinceMs` (to reconcile an unknown outcome). */
  recentPosts(sinceMs: number): Promise<FbRecentPost[]>;
  /** Public link of a post, if Facebook returns one. */
  permalink(postId: string): Promise<string | null>;
  /** Only the message of a post this app created can be changed. */
  editPost(postId: string, message: string): Promise<void>;
  deletePost(postId: string): Promise<void>;
}

/**
 * auth: token invalid/expired (code 190). permission: missing permission or Page role (10, 200-299).
 * transient: network, 5xx, throttling (1, 2, 4, 17, 32, 341, 613). invalid: anything else (bad request,
 * policy block); never retried.
 */
export type FbErrorKind = "auth" | "permission" | "transient" | "invalid";

export class FacebookApiError extends Error {
  constructor(
    message: string,
    readonly kind: FbErrorKind,
    readonly code: number | null = null,
    readonly httpStatus: number | null = null,
  ) {
    super(message);
  }
}

const TRANSIENT_CODES = new Set([1, 2, 4, 17, 32, 341, 613]);

export function classifyFbError(httpStatus: number | null, code: number | null): FbErrorKind {
  if (code === 190) return "auth";
  if (code === 10 || (code != null && code >= 200 && code <= 299)) return "permission";
  if (code != null && TRANSIENT_CODES.has(code)) return "transient";
  if (httpStatus == null || httpStatus >= 500) return "transient";
  if (httpStatus === 401) return "auth";
  if (httpStatus === 403) return "permission";
  return "invalid";
}

/** Vietnamese message for the owner, with how to fix it. Never contains the token. */
export function fbErrorMessage(err: FacebookApiError): string {
  const detail = err.message ? ` (Facebook: ${err.message.slice(0, 200)})` : "";
  switch (err.kind) {
    case "auth":
      return `Page access token không còn hiệu lực hoặc đã hết hạn${detail}. Tạo token mới cho fanpage rồi nhập lại ở Cài đặt › Kết nối › Facebook, bấm "Kiểm tra kết nối".`;
    case "permission":
      return `Token thiếu quyền đăng lên fanpage${detail}. Cần quyền pages_manage_posts, pages_read_engagement, pages_show_list và vai trò quản trị/biên tập trên Page; tạo lại token rồi nhập ở Cài đặt › Kết nối › Facebook.`;
    case "transient":
      return `Facebook tạm thời không phản hồi${detail}. App sẽ thử lại.`;
    default:
      return `Facebook từ chối yêu cầu${detail}.`;
  }
}

type FetchFn = typeof fetch;
const TIMEOUT_MS = 60_000;

export function createFacebookClient(cfg: { pageId: string; token: string; apiVersion: string; fetchFn?: FetchFn }): FacebookClient {
  const base = `https://graph.facebook.com/${cfg.apiVersion}`;
  const doFetch = cfg.fetchFn ?? fetch;

  async function call<T>(method: "GET" | "POST" | "DELETE", path: string, params: Record<string, string> = {}, body?: FormData | URLSearchParams): Promise<T> {
    const qs = new URLSearchParams(params).toString();
    const url = `${base}/${path}${qs ? `?${qs}` : ""}`;
    let res: Response;
    try {
      res = await doFetch(url, { method, headers: { Authorization: `Bearer ${cfg.token}` }, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (err) {
      throw new FacebookApiError(err instanceof Error ? err.message : "lỗi mạng", "transient");
    }
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    const e = (json as { error?: { message?: string; code?: number } } | null)?.error;
    if (!res.ok || e) {
      const code = typeof e?.code === "number" ? e.code : null;
      throw new FacebookApiError(String(e?.message ?? `HTTP ${res.status}`).replaceAll(cfg.token, "***"), classifyFbError(res.status, code), code, res.status);
    }
    return json as T;
  }

  const form = (fields: Record<string, string>) => new URLSearchParams(fields);

  return {
    async getPage() {
      const r = await call<{ id: string; name: string; tasks?: string[] }>("GET", cfg.pageId, { fields: "id,name,tasks" });
      return { id: String(r.id), name: String(r.name ?? ""), tasks: Array.isArray(r.tasks) ? r.tasks.map(String) : [] };
    },
    async debugToken() {
      try {
        const r = await call<{ data?: { is_valid?: boolean; expires_at?: number; data_access_expires_at?: number; scopes?: string[] } }>("GET", "debug_token", {
          input_token: cfg.token,
        });
        const d = r.data ?? {};
        const ms = (s: number | undefined) => (typeof s === "number" ? s * 1000 : null);
        return { isValid: Boolean(d.is_valid), expiresAt: ms(d.expires_at), dataAccessExpiresAt: ms(d.data_access_expires_at), scopes: d.scopes ?? [] };
      } catch (err) {
        if (err instanceof FacebookApiError && err.kind === "auth") throw err;
        return null;
      }
    },
    async createFeedPost({ message, link, attachedMedia }) {
      const f: Record<string, string> = { message };
      if (link) f.link = link;
      (attachedMedia ?? []).forEach((id, i) => (f[`attached_media[${i}]`] = JSON.stringify({ media_fbid: id })));
      const r = await call<{ id: string }>("POST", `${cfg.pageId}/feed`, {}, form(f));
      return { id: String(r.id) };
    },
    async uploadPhoto({ data, filename, caption, published }) {
      const fd = new FormData();
      fd.append("source", new Blob([new Uint8Array(data)], { type: "image/jpeg" }), filename);
      fd.append("published", published ? "true" : "false");
      if (caption) fd.append("message", caption);
      const r = await call<{ id: string; post_id?: string }>("POST", `${cfg.pageId}/photos`, {}, fd);
      return { id: String(r.id), postId: r.post_id ? String(r.post_id) : null };
    },
    async recentPosts(sinceMs) {
      const r = await call<{ data?: { id: string; message?: string; created_time?: string }[] }>("GET", `${cfg.pageId}/published_posts`, {
        fields: "id,message,created_time",
        since: String(Math.floor(sinceMs / 1000) - 60),
        limit: "25",
      });
      return (r.data ?? []).map((p) => ({ id: String(p.id), message: String(p.message ?? ""), createdTime: p.created_time ? Date.parse(p.created_time) : 0 }));
    },
    async permalink(postId) {
      try {
        const r = await call<{ permalink_url?: string }>("GET", postId, { fields: "permalink_url" });
        return r.permalink_url ?? null;
      } catch {
        return null;
      }
    },
    async editPost(postId, message) {
      await call("POST", postId, {}, form({ message }));
    },
    async deletePost(postId) {
      await call("DELETE", postId);
    },
  };
}
