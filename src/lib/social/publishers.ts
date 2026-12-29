/**
 * Social publishers behind one interface (owner decision 2026-11-25): "manual" (the owner posts by hand,
 * the app reminds and records) and "facebook" (Graph API). The workspace setting `social.publishMode`
 * picks one; switching to Facebook is allowed only after a successful connection check for the
 * current Page.
 */
import type { Db } from "../db/client";
import { facebookClientFor, facebookMissing, lastTokenInfo, type FacebookClientFactory } from "../publish/facebook";
import { secretStatus } from "../secrets";
import { getFacebookSettings, getSocialPublishMode, setWorkspaceSetting, type SocialPublishMode } from "../workspace-settings";
import { markPostedManually } from "./manual";
import { markSeenOnPage, publishSocialPost, SocialPublishError, type SocialPublishResult } from "./publish";

export type PublishDeps = { facebook?: FacebookClientFactory; now?: Date; final?: boolean };

export interface SocialPublisher {
  id: SocialPublishMode;
  label: string;
  /** True when the worker posts at the scheduled time; false = the owner is reminded and posts by hand. */
  autoPublish: boolean;
  /** Settings still missing before this publisher can work (empty = ready). */
  missing(db: Db, workspaceId: number): string[];
  /** Posts now (owner's confirmed click or the worker). */
  publish(db: Db, workspaceId: number, itemId: number, deps?: PublishDeps): Promise<SocialPublishResult>;
  /** The owner says the post is on the Page, with its link if known. */
  markPosted(db: Db, workspaceId: number, itemId: number, url: string, now?: Date): void;
}

export const manualPublisher: SocialPublisher = {
  id: "manual",
  label: "Thủ công",
  autoPublish: false,
  missing: () => [],
  async publish() {
    throw new SocialPublishError("Đang ở chế độ đăng thủ công: sao chép nội dung, tải ảnh, đăng trên Facebook rồi bấm \"Đánh dấu đã đăng\".");
  },
  markPosted(db, workspaceId, itemId, url, now) {
    markPostedManually(db, workspaceId, itemId, url, now);
  },
};

export const facebookPublisher: SocialPublisher = {
  id: "facebook",
  label: "Facebook (Graph API)",
  autoPublish: true,
  missing(db, workspaceId) {
    const hasToken = Boolean(secretStatus(db, workspaceId).find((s) => s.key === "facebook.pageToken")?.present);
    return facebookMissing(db, workspaceId, hasToken);
  },
  async publish(db, workspaceId, itemId, deps = {}) {
    const client = (deps.facebook ?? facebookClientFor)(db, workspaceId);
    return publishSocialPost(db, workspaceId, itemId, client, deps.now ?? new Date(), { final: deps.final });
  },
  markPosted(db, workspaceId, itemId, url, now) {
    // only for a failed post whose outcome was unknown ("Đã thấy trên fanpage")
    markSeenOnPage(db, workspaceId, itemId, url, now);
  },
};

export const PUBLISHERS: Record<SocialPublishMode, SocialPublisher> = { manual: manualPublisher, facebook: facebookPublisher };

export function publisherFor(db: Db, workspaceId: number): SocialPublisher {
  return PUBLISHERS[getSocialPublishMode(db, workspaceId)];
}

/** Why Facebook cannot be switched on yet (null = it can): settings complete and the last check passed for this Page. */
export function facebookEnableBlocker(db: Db, workspaceId: number): string | null {
  const missing = facebookPublisher.missing(db, workspaceId);
  if (missing.length) return `Chưa cài đặt: ${missing.join(", ")}.`;
  const info = lastTokenInfo(db, workspaceId);
  const pageId = getFacebookSettings(db, workspaceId).pageId;
  if (!info || !info.ok || info.pageId !== pageId) return "Bấm \"Kiểm tra kết nối\" ở Cài đặt › Kết nối › Facebook và cần kết quả thành công cho đúng Page ID này.";
  return null;
}

/** Owner switches the publisher (Cài đặt › Bài Social). Facebook only after a successful check. */
export function setPublishMode(db: Db, workspaceId: number, mode: SocialPublishMode): void {
  if (mode === "facebook") {
    const blocker = facebookEnableBlocker(db, workspaceId);
    if (blocker) throw new SocialPublishError(`Chưa bật được đăng qua Facebook. ${blocker}`);
  }
  setWorkspaceSetting(db, workspaceId, "social.publishMode", mode);
}
