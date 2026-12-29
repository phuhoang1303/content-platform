/**
 * Validation and execution of assistant actions. Every check is the one the UI button uses (rule 11):
 * a proposal only becomes a confirmation card when the same guard would let the owner click it, and
 * it runs only after "Xác nhận", re-checked at that moment.
 */
import { and, eq } from "drizzle-orm";
import { saveArticle, snapshotOf } from "../content/versions";
import type { Db } from "../db/client";
import { contentItem, researchPack, weekPlan, type ContentItem } from "../db/schema";
import { PLAN_REGENERATE_ITEM_JOB } from "../jobs/handlers/plan";
import { RESEARCH_TOPUP_JOB } from "../jobs/handlers/research";
import { isItemWriting, queueWriting, SEO_REWRITE_JOB } from "../jobs/handlers/seo";
import { enqueue } from "../jobs/queue";
import { planPublish, publishArticle, PublishError, writerFor, type SanityWriter } from "../publish/sanity";
import { MIN_COVERAGE, packCoverage } from "../research/coverage";
import { tokensVi } from "../research/text";
import { publishBlockers, scheduleItem, ScheduleError, MIN_LEAD_MS } from "../schedule";
import { formatVnDateTime, parseVnLocal } from "../schedule/time";
import { runSeoCheck } from "../seo/run-check";
import { loadWritableItem, WriterError } from "../seo/writer";
import { isSocialWriting, queueSocialDraft, SOCIAL_REWRITE_JOB } from "../jobs/handlers/social";
import { facebookClientFor, FacebookSetupError, lastTokenInfo, type FacebookClientFactory } from "../publish/facebook";
import { runSocialCheck } from "../social/check";
import { socialLink } from "../social/link";
import { publishSocialPost, SocialPublishError } from "../social/publish";
import { loadWritableSocial, SocialWriterError } from "../social/writer";
import { getFacebookSettings } from "../workspace-settings";
import { publisherFor } from "../social/publishers";
import type { ActionCard, AnyAction } from "./types";

export type Validation = { ok: true; card: ActionCard } | { ok: false; reason: string };
export type ExecResult = { message: string; url?: string | null; jobId?: number };
export type ExecDeps = { writer?: (db: Db, workspaceId: number) => SanityWriter; facebook?: FacebookClientFactory; now?: Date };

function loadItem(db: Db, workspaceId: number, itemId: number): ContentItem | null {
  return db.select().from(contentItem).where(and(eq(contentItem.id, itemId), eq(contentItem.workspaceId, workspaceId))).get() ?? null;
}

const titleOf = (i: ContentItem) => i.title || i.topic;
const STATUS_VI: Record<string, string> = { idea: "Ý tưởng", draft: "Nháp", in_review: "Chờ duyệt", approved: "Đã duyệt", scheduled: "Đã lên lịch", published: "Đã đăng", failed: "Thất bại" };

const norm = (s: string) => tokensVi(s).join(" ");

type Passage = { start: number; end: number; text: string; heading: string };
const clip = (s: string) => (s.length > 50 ? `${s.slice(0, 49)}…` : s);

/** Name of the connected Page (from the last connection check), for confirmation cards. */
function pageLabel(db: Db, workspaceId: number): string {
  const fb = getFacebookSettings(db, workspaceId);
  const info = lastTokenInfo(db, workspaceId);
  return info?.ok && info.pageId === fb.pageId ? `fanpage "${info.pageName}"` : fb.pageId ? `Page ${fb.pageId}` : "fanpage (chưa cài đặt)";
}

/** Social posts have no headings: the paragraph of the caption that contains the owner's words (diacritics ignored). */
export function findParagraph(text: string, phrase: string): Passage | null {
  const want = norm(phrase);
  if (!want) return null;
  let pos = 0;
  for (const part of text.split(/(\n\s*\n)/)) {
    if (part.trim() && !/^\n\s*\n$/.test(part) && norm(part).includes(want)) {
      const lead = part.length - part.trimStart().length;
      const body = part.trim();
      return { start: pos + lead, end: pos + lead + body.length, text: body, heading: clip(body) };
    }
    pos += part.length;
  }
  return null;
}

/** The exact passage in a social caption (a rewrite suggestion replaces it while it is unchanged). */
function locate(text: string, original: string): Passage | null {
  const at = original ? text.indexOf(original) : -1;
  return at === -1 ? null : { start: at, end: at + original.length, text: original, heading: clip(original) };
}

const sectionOf = (item: ContentItem, key: string): Passage | null => (item.type === "social" ? findParagraph(item.bodyMd ?? "", key) : findSection(item.bodyMd ?? "", key));

/** The Markdown of the H2/H3 section whose heading matches (from its heading line to the next H2/H3 of the same or higher level). */
export function findSection(md: string, heading: string): { start: number; end: number; text: string; heading: string } | null {
  const lines = md.split("\n");
  const want = norm(heading);
  if (!want) return null;
  let at = -1;
  let level = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = /^(#{2,3})\s+(.+?)\s*$/.exec(lines[i]);
    if (!m) continue;
    const h = norm(m[2]);
    if (h === want || h.includes(want) || (want.length >= 6 && want.includes(h))) {
      at = i;
      level = m[1].length;
      break;
    }
  }
  if (at === -1) return null;
  let end = lines.length;
  for (let i = at + 1; i < lines.length; i++) {
    const m = /^(#{2,3})\s/.exec(lines[i]);
    if (m && m[1].length <= level) {
      end = i;
      break;
    }
  }
  const before = lines.slice(0, at).join("\n");
  const text = lines.slice(at, end).join("\n").trimEnd();
  const start = at === 0 ? 0 : before.length + 1;
  return { start, end: start + text.length, text, heading: lines[at].replace(/^#{2,3}\s+/, "") };
}

export function validateAction(db: Db, workspaceId: number, action: AnyAction, now: Date = new Date()): Validation {
  const item = loadItem(db, workspaceId, action.params.itemId);
  if (!item) return { ok: false, reason: `Không tìm thấy bài #${action.params.itemId} trong workspace này.` };
  const base = { itemId: item.id, itemTitle: titleOf(item) };

  switch (action.type) {
    case "publish_now": {
      if (item.status === "published") return { ok: false, reason: `"${titleOf(item)}" đã được đăng rồi. Sửa và duyệt lại nếu muốn cập nhật.` };
      if (item.type === "social" && !publisherFor(db, workspaceId).autoPublish) {
        return {
          ok: false,
          reason: `Đang ở chế độ đăng thủ công nên app không tự đăng "${titleOf(item)}". Mở bài (hoặc Tổng quan khi đến giờ hẹn), bấm "Sao chép nội dung" và "Tải ảnh đã duyệt", đăng trên fanpage rồi bấm "Đánh dấu đã đăng".`,
        };
      }
      const blockers = publishBlockers(db, workspaceId, item.id);
      if (blockers.length) return { ok: false, reason: `Chưa đăng được "${titleOf(item)}": ${blockers.join(" ")}` };
      if (item.type === "social") {
        const update = Boolean(item.externalId);
        return {
          ok: true,
          card: {
            ...base,
            title: update ? "Cập nhật chữ trên Facebook" : "Đăng ngay lên Facebook",
            lines: [`Trạng thái: ${STATUS_VI[item.status]}`, `Đăng lên ${pageLabel(db, workspaceId)}`],
            effects: [
              ...(item.status === "scheduled" && item.scheduledAt ? [`Lịch cũ ${formatVnDateTime(item.scheduledAt)} sẽ bị hủy`] : []),
              update ? "Chữ của bài trên fanpage được thay bằng bản này; ảnh và link giữ như cũ" : "Bài hiện công khai trên fanpage ngay",
            ],
            url: item.postKind === "link" ? socialLink(db, item).url : null,
          },
        };
      }
      const plan = planPublish(db, workspaceId, item.id);
      return {
        ok: true,
        card: {
          ...base,
          title: plan.isUpdate ? "Cập nhật ngay trên website" : "Xuất bản ngay lên website",
          lines: [`Trạng thái: ${STATUS_VI[item.status]}`],
          effects: [
            ...(item.status === "scheduled" && item.scheduledAt ? [`Lịch cũ ${formatVnDateTime(item.scheduledAt)} sẽ bị hủy`] : []),
            plan.isUpdate ? "Nội dung trên website được thay bằng bản này" : "Bài hiển thị công khai ngay",
          ],
          url: plan.url,
        },
      };
    }
    case "reschedule": {
      if (item.status !== "approved" && item.status !== "scheduled") return { ok: false, reason: `Chỉ lên lịch được bài Đã duyệt; "${titleOf(item)}" đang ở trạng thái ${STATUS_VI[item.status]}.` };
      const at = parseVnLocal(action.params.at);
      if (!at) return { ok: false, reason: "Mình chưa hiểu giờ đăng, bạn nói rõ ngày và giờ nhé." };
      if (at.getTime() < now.getTime() + MIN_LEAD_MS) return { ok: false, reason: `${formatVnDateTime(at)} đã qua hoặc quá sát giờ. Chọn giờ sau bây giờ ít nhất 1 phút.` };
      const blockers = publishBlockers(db, workspaceId, item.id);
      if (blockers.length) return { ok: false, reason: `Chưa lên lịch được "${titleOf(item)}": ${blockers.join(" ")}` };
      return {
        ok: true,
        card: {
          ...base,
          title: item.status === "scheduled" ? "Dời lịch đăng" : "Lên lịch đăng",
          lines: [`Giờ mới: ${formatVnDateTime(at)} (giờ Việt Nam)`],
          effects: [
            ...(item.scheduledAt ? [`Lịch cũ ${formatVnDateTime(item.scheduledAt)} sẽ được thay`] : []),
            ...(item.type === "social" ? [`Đăng lên ${pageLabel(db, workspaceId)}`] : []),
            "Máy phải bật và app phải chạy lúc đó; quá giờ thì không đăng muộn",
          ],
          url: item.type === "social" ? (item.postKind === "link" ? socialLink(db, item).url : null) : planPublish(db, workspaceId, item.id).url,
        },
      };
    }
    case "regenerate_topic": {
      const plan = db.select().from(weekPlan).where(eq(weekPlan.id, item.weekPlanId)).get();
      if (plan?.status === "locked") return { ok: false, reason: `Tuần của "${titleOf(item)}" đã chốt. Mở khoá tuần ở Kế hoạch tuần trước khi đề xuất lại.` };
      return {
        ok: true,
        card: {
          ...base,
          title: "Đề xuất lại đề tài",
          lines: [`Đề tài hiện tại: ${item.topic}`, ...(action.params.hint ? [`Yêu cầu: ${action.params.hint}`] : [])],
          effects: ["AI thay đề tài, từ khoá và góc viết của bài này (chạy nền)"],
        },
      };
    }
    case "write_draft": {
      if (item.type === "social") {
        try {
          loadWritableSocial(db, item.id);
        } catch (err) {
          return { ok: false, reason: err instanceof SocialWriterError ? err.message : "Chưa viết được bài này." };
        }
        if (isSocialWriting(db, item.id)) return { ok: false, reason: `"${titleOf(item)}" đang được viết.` };
        return {
          ok: true,
          card: {
            ...base,
            title: item.bodyMd?.trim() ? "Viết lại bài Facebook" : "Viết bài Facebook",
            lines: [`Đề tài: ${item.topic}`],
            effects: [item.bodyMd?.trim() ? "Bản hiện tại được thay bằng bản mới (phiên bản cũ vẫn khôi phục được)" : "AI viết bản nháp, chạy kiểm tra và gợi ý ảnh (chạy nền)"],
          },
        };
      }
      try {
        loadWritableItem(db, item.id);
      } catch (err) {
        return { ok: false, reason: err instanceof WriterError ? err.message : "Chưa viết được bài này." };
      }
      if (isItemWriting(db, item.id)) return { ok: false, reason: `"${titleOf(item)}" đang được viết.` };
      return {
        ok: true,
        card: {
          ...base,
          title: "Viết bài",
          lines: [`Từ khoá: ${item.mainKeyword ?? "(chưa có)"}`],
          effects: [item.bodyMd?.trim() ? "Bản nháp hiện tại được thay bằng bản mới (phiên bản cũ vẫn khôi phục được)" : "AI lập brief, viết nháp và sửa một lượt (chạy nền, vài phút)"],
        },
      };
    }
    case "rewrite_section":
    case "apply_rewrite": {
      if (!item.bodyMd?.trim()) return { ok: false, reason: "Bài này chưa có nội dung." };
      const social = item.type === "social";
      if (social ? isSocialWriting(db, item.id) : isItemWriting(db, item.id)) return { ok: false, reason: `"${titleOf(item)}" đang được AI xử lý, đợi xong rồi thử lại.` };
      const section = action.type === "apply_rewrite" && social ? locate(item.bodyMd, action.params.original) : sectionOf(item, action.params.heading);
      if (!section) {
        if (action.type === "apply_rewrite" && social) return { ok: false, reason: "Đoạn này đã thay đổi từ lúc AI viết đề xuất. Hãy yêu cầu viết lại lần nữa." };
        return { ok: false, reason: social ? `Không tìm thấy đoạn có "${action.params.heading}" trong bài.` : `Không tìm thấy mục "${action.params.heading}" trong bài.` };
      }
      if (action.type === "rewrite_section") {
        try {
          if (social) loadWritableSocial(db, item.id);
          else loadWritableItem(db, item.id);
        } catch (err) {
          return { ok: false, reason: `${err instanceof WriterError || err instanceof SocialWriterError ? err.message : "Chưa viết lại được."} Trả bài về Chờ duyệt trước nếu muốn sửa.` };
        }
        return {
          ok: true,
          card: {
            ...base,
            title: social ? "Viết lại một đoạn" : "Viết lại một mục",
            lines: [`${social ? "Đoạn" : "Mục"}: ${section.heading}`, ...(action.params.instruction ? [`Yêu cầu: ${action.params.instruction}`] : [])],
            effects: ["AI viết bản đề xuất (chạy nền); bài chưa thay đổi cho tới khi bạn bấm áp dụng"],
          },
        };
      }
      if (section.text !== action.params.original) return { ok: false, reason: "Mục này đã thay đổi từ lúc AI viết đề xuất. Hãy yêu cầu viết lại lần nữa." };
      const reopen = ["approved", "scheduled", "published", "failed"].includes(item.status);
      return {
        ok: true,
        card: {
          ...base,
          title: "Áp dụng đoạn viết lại",
          lines: [`${social ? "Đoạn" : "Mục"}: ${section.heading}`],
          effects: ["Mục này được thay bằng đoạn mới (lưu thành phiên bản mới)", ...(reopen ? ["Bài về Chờ duyệt để duyệt lại"] : [])],
          preview: action.params.suggestion,
        },
      };
    }
    case "research_topup": {
      if (item.type !== "seo" || !item.mainKeyword || !item.researchPackId) return { ok: false, reason: "Bài này chưa có gói research." };
      const pack = db.select().from(researchPack).where(eq(researchPack.id, item.researchPackId)).get();
      if (pack?.status !== "done") return { ok: false, reason: "Gói research chưa xong." };
      const coverage = packCoverage(db, pack.id, item.mainKeyword, now);
      if (coverage >= MIN_COVERAGE) return { ok: false, reason: `Đã đủ ${coverage} thẻ dữ kiện cho từ khoá "${item.mainKeyword}", không cần tìm thêm.` };
      return {
        ok: true,
        card: { ...base, title: "Tìm bổ sung dữ kiện", lines: [`Từ khoá: ${item.mainKeyword}`, `Hiện có ${coverage} thẻ phù hợp`], effects: ["Gọi Tavily tìm thêm nguồn (có thể tốn credit)"] },
      };
    }
  }
}

/** Runs a confirmed action with the same services as the buttons. Throws with a Vietnamese message on failure. */
export async function executeAction(db: Db, workspaceId: number, action: AnyAction, deps: ExecDeps = {}): Promise<ExecResult> {
  const now = deps.now ?? new Date();
  const v = validateAction(db, workspaceId, action, now);
  if (!v.ok) throw new Error(v.reason);
  const item = loadItem(db, workspaceId, action.params.itemId)!;
  switch (action.type) {
    case "publish_now": {
      if (item.type === "social") {
        try {
          const r = await publishSocialPost(db, workspaceId, item.id, (deps.facebook ?? facebookClientFor)(db, workspaceId), now);
          return { message: `${r.action === "update" ? "Đã cập nhật chữ trên Facebook" : "Đã đăng lên Facebook"} lúc ${formatVnDateTime(now)}.`, url: r.url };
        } catch (err) {
          throw new Error(err instanceof SocialPublishError || err instanceof FacebookSetupError ? err.message : "Không đăng được.");
        }
      }
      try {
        const r = await publishArticle(db, workspaceId, item.id, (deps.writer ?? writerFor)(db, workspaceId), now);
        return { message: `${r.action === "update" ? "Đã cập nhật" : "Đã đăng"} lúc ${formatVnDateTime(now)}.`, url: r.url };
      } catch (err) {
        throw new Error(err instanceof PublishError ? err.message : "Không đăng được.");
      }
    }
    case "reschedule": {
      try {
        const at = parseVnLocal(action.params.at)!;
        scheduleItem(db, workspaceId, item.id, at, now);
        return { message: `Đã lên lịch đăng lúc ${formatVnDateTime(at)}.` };
      } catch (err) {
        throw new Error(err instanceof ScheduleError ? err.message : "Không lên lịch được.");
      }
    }
    case "regenerate_topic": {
      const j = enqueue(db, { workspaceId, type: PLAN_REGENERATE_ITEM_JOB, payload: { itemId: item.id, ...(action.params.hint ? { hint: action.params.hint } : {}) }, maxAttempts: 2 });
      return { message: "Đang đề xuất lại đề tài (chạy nền). Xem kết quả ở Kế hoạch tuần.", jobId: j.id };
    }
    case "write_draft": {
      if (item.type === "social") {
        const jobId = queueSocialDraft(db, workspaceId, item.id);
        return { message: "Đang viết bài Facebook (chạy nền). Xem ở Bài Social.", jobId };
      }
      const jobId = queueWriting(db, workspaceId, item.id, "brief");
      return { message: "Đang viết bài: brief, bản nháp rồi một lượt sửa (vài phút).", jobId };
    }
    case "rewrite_section": {
      const social = item.type === "social";
      const section = sectionOf(item, action.params.heading)!;
      const j = enqueue(db, { workspaceId, type: social ? SOCIAL_REWRITE_JOB : SEO_REWRITE_JOB, payload: { itemId: item.id, passage: section.text, instruction: action.params.instruction }, maxAttempts: 2 });
      return { message: `AI đang viết lại ${social ? "đoạn" : "mục"} "${section.heading}". Đề xuất sẽ hiện ở đây khi xong.`, jobId: j.id };
    }
    case "apply_rewrite": {
      const body = item.bodyMd ?? "";
      const social = item.type === "social";
      const section = (social ? locate(body, action.params.original) : findSection(body, action.params.heading))!;
      const next = `${body.slice(0, section.start)}${action.params.suggestion.trim()}${body.slice(section.end)}`;
      saveArticle(db, workspaceId, item.id, { ...snapshotOf(item), bodyMd: next }, { author: "ai", reason: "rewrite" });
      const reopen = ["approved", "scheduled", "published", "failed"].includes(item.status);
      if (reopen) db.update(contentItem).set({ status: "in_review", scheduledAt: null, updatedAt: now }).where(eq(contentItem.id, item.id)).run();
      if (social) runSocialCheck(db, workspaceId, item.id);
      else runSeoCheck(db, workspaceId, item.id);
      return { message: `Đã áp dụng đoạn viết lại cho ${social ? "đoạn" : "mục"} "${section.heading}".${reopen ? " Bài về Chờ duyệt." : ""}` };
    }
    case "research_topup": {
      const j = enqueue(db, { workspaceId, type: RESEARCH_TOPUP_JOB, payload: { packId: item.researchPackId, keyword: item.mainKeyword } });
      return { message: "Đang tìm bổ sung dữ kiện (chạy nền).", jobId: j.id };
    }
  }
}
