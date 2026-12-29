/** Typed output of the assistant model and the confirmation card the app builds (Phase 2b). */
import { z } from "zod";

const id = z.number().int().positive();
const localTime = z.string().regex(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}$/, "dạng YYYY-MM-DDTHH:mm");

/** The whitelist. Nothing else can be proposed: no approve, delete, settings or other workspaces. */
export const modelActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("publish_now"), params: z.object({ itemId: id }) }),
  z.object({ type: z.literal("reschedule"), params: z.object({ itemId: id, at: localTime }) }),
  z.object({ type: z.literal("regenerate_topic"), params: z.object({ itemId: id, hint: z.string().trim().max(300).optional() }) }),
  z.object({ type: z.literal("write_draft"), params: z.object({ itemId: id }) }),
  z.object({ type: z.literal("rewrite_section"), params: z.object({ itemId: id, heading: z.string().trim().min(1).max(200), instruction: z.string().trim().max(500).default("") }) }),
  z.object({ type: z.literal("research_topup"), params: z.object({ itemId: id }) }),
]);
export type ModelAction = z.infer<typeof modelActionSchema>;

/** Created by the app (never by the model) after a rewrite suggestion is ready. */
export const applyRewriteSchema = z.object({
  type: z.literal("apply_rewrite"),
  params: z.object({ itemId: id, heading: z.string(), original: z.string(), suggestion: z.string() }),
});
export type ApplyRewrite = z.infer<typeof applyRewriteSchema>;
export type AnyAction = ModelAction | ApplyRewrite;

/** Model output: the action is parsed separately so a bad action never hides the reply. */
export const modelOutputSchema = z.object({
  reply: z.string().trim().min(1).max(3000),
  action: z.unknown().nullable().optional(),
});

export type ActionCard = {
  /** e.g. "Xuất bản ngay lên website" */
  title: string;
  itemId: number;
  itemTitle: string;
  /** Facts shown on the card: status, schedule, URL... */
  lines: string[];
  /** Side effects in plain words: "Lịch 20:00 Thứ Ba 17/11 sẽ bị hủy". */
  effects: string[];
  url?: string | null;
  /** Rewrite suggestion shown in full on an apply card. */
  preview?: string;
};

export const ACTION_LABELS: Record<AnyAction["type"], string> = {
  publish_now: "Đăng ngay",
  reschedule: "Dời lịch",
  regenerate_topic: "Đề xuất lại đề tài",
  write_draft: "Viết bài",
  rewrite_section: "Viết lại một mục",
  research_topup: "Tìm bổ sung dữ kiện",
  apply_rewrite: "Áp dụng đoạn viết lại",
};
