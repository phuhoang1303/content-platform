import { eq } from "drizzle-orm";
import { PageHeader } from "@/components/layout/page-header";
import { getDb } from "@/lib/db/client";
import { brandProfile } from "@/lib/db/schema";
import { emptySetupProfile, wantsOtherLanguage } from "@/lib/setup-profile";
import { getSetupProfile } from "@/lib/workspace-settings";
import { SetupWizard } from "@/features/setup/setup-wizard";
import { getCurrentWorkspace } from "@/features/workspace/server";

export default async function SetupPage() {
  const ws = await getCurrentWorkspace();
  const db = getDb();
  const profile = getSetupProfile(db, ws.id) ?? emptySetupProfile();
  const bp = db.select({ name: brandProfile.name, targetGuests: brandProfile.targetGuests, location: brandProfile.location }).from(brandProfile).where(eq(brandProfile.workspaceId, ws.id)).get();
  const brandName = bp?.name || ws.name;
  // customers: the Brand Profile field; an older answer saved in the setup profile fills it until saved
  const brand = { targetGuests: bp?.targetGuests || profile.audience, location: bp?.location ?? "" };
  return (
    <>
      <PageHeader
        title="Thiết lập workspace"
        description={`4 câu hỏi ngắn để AI hiểu ${brandName}: câu trả lời thành hồ sơ mà mọi bước nghiên cứu, viết bài SEO, bài social và gợi ý ảnh đều đọc. Bước nào cũng bỏ qua được và sửa lại sau.`}
      />
      {wantsOtherLanguage(profile) ? (
        <p className="mb-4 rounded-lg bg-warning-tint px-3 py-2 text-sm text-warning">Hiện app chỉ viết nội dung tiếng Việt. Lựa chọn ngôn ngữ khác đã được lưu để dùng sau.</p>
      ) : null}
      <SetupWizard initial={profile} brand={brand} brandName={brandName} />
    </>
  );
}
