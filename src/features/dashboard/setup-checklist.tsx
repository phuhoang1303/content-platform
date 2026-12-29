import Link from "next/link";
import { CheckCircle2, CircleAlert, Circle } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { ChecklistItem } from "@/lib/workspace/checklist";

/** "Việc cần làm" on Tổng quan: what is done and what is missing before the workspace is ready to run. */
export function SetupChecklist({ items }: { items: ChecklistItem[] }) {
  const missing = items.filter((i) => i.required && !i.done);
  // hidden once every required item is done (optional ones stay reachable in Cài đặt)
  if (!missing.length) return null;
  return (
    <Card className="mb-4">
      <CardHeader>
        <CardTitle>Việc cần làm để workspace chạy đủ quy trình</CardTitle>
        <CardDescription>
          Còn {missing.length} mục bắt buộc chưa xong. Bấm từng mục để mở chỗ cần sửa. Thẻ này tự ẩn khi đủ.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="space-y-2 text-sm">
          {items.map((i) => {
            const Icon = i.done ? CheckCircle2 : i.required ? CircleAlert : Circle;
            return (
              <li key={i.id} className="flex gap-2">
                <Icon className={`mt-0.5 size-4 shrink-0 ${i.done ? "text-success" : i.required ? "text-warning" : "text-muted-foreground"}`} aria-hidden />
                <div className="min-w-0">
                  <Link href={i.href} className="font-medium underline-offset-2 hover:underline">
                    {i.label}
                  </Link>
                  <span className={`ml-2 text-xs ${i.done ? "text-success" : i.required ? "text-warning" : "text-muted-foreground"}`}>
                    {i.done ? "Xong" : i.required ? "Thiếu" : "Chưa có"}
                  </span>
                  <p className="text-xs text-muted-foreground">{i.detail}</p>
                </div>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
