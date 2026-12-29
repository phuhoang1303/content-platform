import type { ImageSlotStatus, ImageStatus } from "@/lib/db/schema";

export { IMAGE_KINDS } from "@/lib/images/kinds";

export const STATUS_LABELS: Record<ImageStatus, string> = {
  new: "Mới, chưa gắn nhãn",
  labeled: "Đã gắn nhãn",
  unavailable: "Chưa có trên máy",
  missing_credit: "Thiếu nguồn",
  error: "Lỗi",
  missing: "Không còn",
};

export const STATUS_TONE: Record<ImageStatus, string> = {
  new: "bg-seo-tint text-seo",
  labeled: "bg-success-tint text-success",
  unavailable: "bg-warning-tint text-warning",
  missing_credit: "bg-warning-tint text-warning",
  error: "bg-destructive/10 text-destructive",
  missing: "bg-muted text-muted-foreground",
};

export const LABEL_ORIGIN: Record<string, string> = { ai: "AI gắn nhãn", folder: "Theo tên thư mục", owner: "Bạn đã sửa" };

export const SLOT_STATUS_LABELS: Record<ImageSlotStatus, string> = {
  no_candidates: "Chưa có ứng viên",
  candidates: "Có ứng viên",
  selected: "Đã chọn",
  approved: "Đã duyệt",
};

export const SLOT_STATUS_TONE: Record<ImageSlotStatus, string> = {
  no_candidates: "bg-warning-tint text-warning",
  candidates: "bg-seo-tint text-seo",
  selected: "bg-accent text-primary",
  approved: "bg-success-tint text-success",
};

export const thumbUrl = (id: number, v: "thumb" | "preview" = "thumb") => `/api/images/${id}?v=${v}`;
