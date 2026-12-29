import path from "node:path";
import { getDb, runMigrations } from "@/lib/db/client";
import { seedDatabase } from "@/lib/db/seed";

const db = getDb();
runMigrations(db);
const all = seedDatabase(db, path.resolve(process.cwd(), "docs"));
if (!all.length) console.log("Không có dữ liệu mẫu nào trong docs/workspaces/. Mở app và tạo workspace ở màn hình Bắt đầu.");
for (const s of all) {
  console.log(
    `Seed xong workspace "${s.slug}" (#${s.workspaceId}): ` +
      `workspace mới=${s.createdWorkspace}, brand profile mới=${s.createdBrandProfile}, ` +
      `thêm ${s.pillarsAdded} chủ đề, thêm ${s.examplesAdded} bài mẫu, site tin cậy: ${s.trustedSites.join(", ") || "không có"}, ` +
      `cài đặt workspace mới: ${s.workspaceSettingsAdded.join(", ") || "không có"}.`,
  );
}
