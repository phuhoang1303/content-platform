/**
 * Setup checklist (M4a) shown on Tổng quan: what a workspace needs before its first week.
 * Read-only; each item links to where it is fixed.
 */
import { and, count, desc, eq, gt, ne } from "drizzle-orm";
import type { Db } from "../db/client";
import { aiUsage, brandProfile, image, pillar, site, weekPlan } from "../db/schema";
import { secretStatus } from "../secrets";
import { getProviderName } from "../settings";
import { coreStepsDone, SETUP_STEPS } from "../setup-profile";
import { getImageSettings, getSetupProfile, getSocialPublishMode, getWebsiteKind, getWorkspaceSetting } from "../workspace-settings";

export const MIN_INDEXED_SITES = 3;

export type ChecklistItem = { id: string; label: string; required: boolean; done: boolean; detail: string; href: string };

const fmt = (d: Date) => d.toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", year: "numeric" });

/** The Claude CLI login is shared by every workspace: judged from the last claude-cli call of any workspace. */
function claudeItem(db: Db): Pick<ChecklistItem, "done" | "detail"> {
  const provider = getProviderName(db);
  if (provider !== "claude-cli") return { done: true, detail: `Đang dùng ${provider === "anthropic-api" ? "Anthropic API" : "chế độ thủ công"}, không cần Claude CLI.` };
  const last = db.select().from(aiUsage).where(eq(aiUsage.provider, "claude-cli")).orderBy(desc(aiUsage.createdAt), desc(aiUsage.id)).get();
  if (!last) return { done: false, detail: 'Chưa có lần gọi Claude nào. Bấm "Kiểm tra kết nối Claude" ở Cài đặt › AI.' };
  if (last.ok) return { done: true, detail: `Lần gọi gần nhất thành công lúc ${fmt(last.createdAt)}.` };
  const login = /đăng nhập|auth login|not logged in/i.test(last.error ?? "");
  return {
    done: false,
    detail: login ? 'Claude Code trên máy đã hết phiên đăng nhập: chạy "claude auth login" trong terminal, rồi bấm "Kiểm tra kết nối Claude".' : `Lần gọi gần nhất bị lỗi (${fmt(last.createdAt)}). Bấm "Kiểm tra kết nối Claude" ở Cài đặt › AI.`,
  };
}

export function setupChecklist(db: Db, workspaceId: number): ChecklistItem[] {
  const bp = db.select().from(brandProfile).where(eq(brandProfile.workspaceId, workspaceId)).get();
  const brandOk = Boolean(bp?.name.trim() && bp.description.trim().length >= 20 && bp.targetGuests.trim() && bp.seoStyleRules.trim() && bp.socialStyleRules.trim());
  const setup = getSetupProfile(db, workspaceId);
  const answered = coreStepsDone(setup);
  const pillars = db.select({ n: count() }).from(pillar).where(eq(pillar.workspaceId, workspaceId)).get()?.n ?? 0;
  const indexed = db
    .select({ n: count() })
    .from(site)
    .where(and(eq(site.workspaceId, workspaceId), ne(site.status, "blocked"), gt(site.articlesCount, 0)))
    .get()?.n ?? 0;
  const img = getImageSettings(db, workspaceId);
  const images = db.select({ n: count() }).from(image).where(and(eq(image.workspaceId, workspaceId), ne(image.status, "missing"))).get()?.n ?? 0;
  const kind = getWebsiteKind(db, workspaceId);
  const token = secretStatus(db, workspaceId).find((s) => s.key === "sanity.token")?.present ?? false;
  const check = getWorkspaceSetting(db, workspaceId, "sanity.lastCheck");
  const mode = getSocialPublishMode(db, workspaceId);
  const fbInfo = getWorkspaceSetting(db, workspaceId, "facebook.tokenInfo");
  const claude = claudeItem(db);

  return [
    {
      id: "brand",
      label: "Hồ sơ thương hiệu",
      required: true,
      done: brandOk,
      detail: brandOk
        ? "Có tên, mô tả, khách mục tiêu, quy tắc viết SEO và social."
        : `Còn thiếu: ${[!bp?.name.trim() && "tên", !(bp && bp.description.trim().length >= 20) && "mô tả (ít nhất một câu)", !bp?.targetGuests.trim() && "khách mục tiêu (bước 1 của bộ câu hỏi)", !bp?.seoStyleRules.trim() && "quy tắc viết SEO", !bp?.socialStyleRules.trim() && "quy tắc viết social"].filter(Boolean).join(", ")}.`,
      href: "/cai-dat#brand",
    },
    {
      id: "setup",
      label: "Bộ câu hỏi thiết lập",
      required: false,
      done: answered >= SETUP_STEPS,
      detail: `${answered}/${SETUP_STEPS} bước đã trả lời${setup?.skipped.length ? `, ${setup.skipped.length} bước bỏ qua` : ""}. Câu trả lời giúp AI hiểu khách hàng, giọng văn và chủ đề.`,
      href: "/thiet-lap",
    },
    { id: "pillars", label: "Ít nhất một chủ đề", required: true, done: pillars > 0, detail: `${pillars} chủ đề.`, href: "/cai-dat#pillars" },
    {
      id: "library",
      label: `Thư viện nguồn có ít nhất ${MIN_INDEXED_SITES} site đã lập chỉ mục`,
      required: true,
      done: indexed >= MIN_INDEXED_SITES,
      detail: `${indexed} site có bài đã lập chỉ mục. Thêm site ở Research › Thư viện nguồn (nhập hàng loạt), hoặc lấy nguồn đề xuất ở Gợi ý thiết lập.`,
      href: "/research?view=library",
    },
    {
      id: "images",
      label: "Thư mục ảnh đã chọn và đã quét",
      required: true,
      done: Boolean(img.rootPath) && images > 0,
      detail: !img.rootPath ? "Chưa chọn thư mục ảnh (Cài đặt › Ảnh)." : images > 0 ? `${images} ảnh trong thư viện.` : 'Đã chọn thư mục nhưng chưa có ảnh: bấm "Quét lại" ở Thư viện ảnh.',
      href: img.rootPath ? "/thu-vien-anh" : "/cai-dat#images",
    },
    {
      id: "website",
      label: "Kết nối website",
      required: true,
      done: kind === "export" || Boolean(token && check?.ok && check.matched),
      detail:
        kind === "export"
          ? 'Chỉ xuất file: tự đăng lên website rồi bấm "Đánh dấu đã đăng".'
          : !token
            ? "Sanity: chưa có write token."
            : check?.ok && check.matched
              ? `Sanity đã kiểm tra, ánh xạ khớp (${fmt(new Date(check.at))}).`
              : check
                ? `Sanity: ${check.message}`
                : 'Sanity: chưa bấm "Kiểm tra kết nối (chỉ đọc)".',
      href: "/cai-dat#connections",
    },
    { id: "claude", label: "Claude CLI đã đăng nhập", required: true, ...claude, href: "/cai-dat#ai" },
    {
      id: "facebook",
      label: "Facebook (không bắt buộc)",
      required: false,
      done: mode === "manual" || Boolean(fbInfo?.ok),
      detail: mode === "manual" ? "Đăng thủ công: app nhắc, bạn tự đăng rồi đánh dấu." : fbInfo?.ok ? "Đã kết nối fanpage." : "Chưa kiểm tra token fanpage.",
      href: "/cai-dat#social",
    },
  ];
}

/** Required items still missing, only while the workspace has no week plan yet (warning before the first week). */
export function missingBeforeFirstWeek(db: Db, workspaceId: number): ChecklistItem[] {
  if (db.select({ id: weekPlan.id }).from(weekPlan).where(eq(weekPlan.workspaceId, workspaceId)).get()) return [];
  return setupChecklist(db, workspaceId).filter((i) => i.required && !i.done);
}
