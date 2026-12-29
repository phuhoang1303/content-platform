import { cn } from "@/lib/utils";

/** SEO / Social label in the mockup colours (SEO #2457A6 on #E8EEF9, Social #6B4FA3 on #F0ECF8). */
export function TypeBadge({ type, className }: { type: "seo" | "social"; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-md px-2 py-0.5 text-xs font-semibold",
        type === "seo" ? "bg-seo-tint text-seo" : "bg-social-tint text-social",
        className,
      )}
    >
      {type === "seo" ? "SEO" : "Social"}
    </span>
  );
}
