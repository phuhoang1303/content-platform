import { cn } from "@/lib/utils";

export const SEO_STATUS_LABELS: Record<string, string> = {
  idea: "Ý tưởng",
  draft: "Nháp",
  in_review: "Chờ duyệt",
  approved: "Đã duyệt",
  scheduled: "Đã lên lịch",
  published: "Đã đăng",
  failed: "Thất bại",
};

const TONE: Record<string, string> = {
  idea: "bg-muted text-muted-foreground",
  draft: "bg-muted text-foreground",
  in_review: "bg-warning-tint text-warning",
  approved: "bg-success-tint text-success",
  scheduled: "bg-seo-tint text-seo",
  published: "bg-primary text-primary-foreground",
  failed: "bg-destructive/10 text-destructive",
};

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center rounded-md px-2 py-0.5 text-xs font-semibold", TONE[status] ?? TONE.idea, className)}>
      {SEO_STATUS_LABELS[status] ?? status}
    </span>
  );
}
