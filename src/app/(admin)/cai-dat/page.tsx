import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getSettingsData } from "@/features/settings/queries";
import { AiSection } from "@/features/settings/ui/ai-section";
import { BrandProfileForm } from "@/features/settings/ui/brand-profile-form";
import { ConnectionsSection } from "@/features/settings/ui/connections-section";
import { ExamplesSection } from "@/features/settings/ui/examples-section";
import { PillarsSection } from "@/features/settings/ui/pillars-section";
import { SanitySection } from "@/features/settings/ui/sanity-section";
import { SanityFieldsSection, WebsiteKindSection } from "@/features/settings/ui/website-connection";
import { FacebookSection, SocialRulesSection } from "@/features/settings/ui/facebook-section";
import { PublishModeSection } from "@/features/settings/ui/publish-mode-section";
import { BackupSection } from "@/features/backup/ui/backup-section";
import { getBackupData } from "@/features/backup/queries";
import { WorkspaceSecrets } from "@/features/settings/ui/workspace-secrets";
import { WorkspaceSection } from "@/features/settings/ui/workspace-section";
import { ImageSection } from "@/features/settings/ui/image-section";
import { ProfileSection } from "@/features/settings/ui/profile-section";
import { getCurrentWorkspace } from "@/features/workspace/server";
import { RenameWorkspaceForm } from "@/features/workspace/rename-form";
import { WorkspacesSection } from "@/features/workspace/workspaces-section";
import { listAllWorkspaces } from "@/features/workspace/server";

const SECTIONS = [
  { id: "profile", label: "Lĩnh vực" },
  { id: "brand", label: "Brand Profile" },
  { id: "pillars", label: "Chủ đề" },
  { id: "examples", label: "Bài mẫu" },
  { id: "website", label: "Website" },
  { id: "images", label: "Ảnh" },
  { id: "social", label: "Bài Social" },
  { id: "ai", label: "AI" },
  { id: "connections", label: "Kết nối" },
  { id: "backup", label: "Sao lưu" },
  { id: "workspaces", label: "Workspace" },
];

export default async function SettingsPage() {
  const ws = await getCurrentWorkspace();
  const data = getSettingsData(ws.id);
  const p = data.profile;

  return (
    <>
      <PageHeader title="Cài đặt" description={`Thiết lập cho workspace ${ws.name}.`} />
      <nav className="mb-6 flex flex-wrap gap-2 text-sm" aria-label="Các mục cài đặt">
        {SECTIONS.map((s) => (
          <a key={s.id} href={`#${s.id}`} className="rounded-full border bg-card px-3 py-1 hover:bg-muted">
            {s.label}
          </a>
        ))}
      </nav>
      <div className="space-y-6">
        <Card id="profile" className="scroll-mt-6">
          <CardHeader>
            <CardTitle>Lĩnh vực &amp; quy tắc</CardTitle>
            <CardDescription>
              Lĩnh vực quyết định từ ngữ app dùng trong prompt và màn hình; quy tắc địa phương, kiểm tra độ dài và chế độ chặt bật tắt riêng cho workspace {ws.name}. Khách hàng, mục tiêu, giọng văn và chủ đề:{" "}
              <Link href="/thiet-lap" className="underline">
                bộ câu hỏi thiết lập
              </Link>
              ; đề xuất chủ đề, giọng văn, nhóm ảnh và nguồn:{" "}
              <Link href="/goi-y-thiet-lap" className="underline">
                Gợi ý thiết lập
              </Link>
              .
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ProfileSection initial={data.contentProfile} />
          </CardContent>
        </Card>

        <Card id="brand" className="scroll-mt-6">
          <CardHeader>
            <CardTitle>Brand Profile</CardTitle>
            <CardDescription>
              Dữ kiện về thương hiệu mà AI được phép dùng. Mục có ghi (verify) cần xác nhận trước khi đăng.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <BrandProfileForm
              initial={{
                name: p?.name ?? ws.name,
                tagline: p?.tagline ?? "",
                location: p?.location ?? "",
                description: p?.description ?? "",
                targetGuests: p?.targetGuests ?? "",
                rooms: p?.rooms ?? "",
                seoStyleRules: p?.seoStyleRules ?? "",
                socialStyleRules: p?.socialStyleRules ?? "",
                bannedPhrases: p?.bannedPhrases ?? "",
              }}
            />
          </CardContent>
        </Card>

        <Card id="pillars" className="scroll-mt-6">
          <CardHeader>
            <CardTitle>Chủ đề nội dung</CardTitle>
            <CardDescription>Các trụ cột nội dung dùng khi lên kế hoạch tuần.</CardDescription>
          </CardHeader>
          <CardContent>
            <PillarsSection pillars={data.pillars.map(({ id, name }) => ({ id, name }))} />
          </CardContent>
        </Card>

        <Card id="examples" className="scroll-mt-6">
          <CardHeader>
            <CardTitle>Bài mẫu</CardTitle>
            <CardDescription>
              Bài Facebook mẫu: AI viết bài social theo giọng và bố cục của 3 bài đầu. Không bao giờ đăng lại.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ExamplesSection
              examples={data.examples.map(({ id, type, title, format, body, url }) => ({
                id,
                type,
                title,
                format,
                body,
                url,
              }))}
            />
          </CardContent>
        </Card>

        <Card id="website" className="scroll-mt-6">
          <CardHeader>
            <CardTitle>Website &amp; liên kết nội bộ</CardTitle>
            <CardDescription>Riêng cho workspace {ws.name}: website, liên kết nội bộ cho bài SEO, tên bot đọc trang, cách research.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <RenameWorkspaceForm name={ws.name} />
            <WorkspaceSection initial={data.workspace} />
          </CardContent>
        </Card>

        <Card id="images" className="scroll-mt-6">
          <CardHeader>
            <CardTitle>Ảnh</CardTitle>
            <CardDescription>Thư mục ảnh của workspace {ws.name} (thư mục Google Drive đã đồng bộ về máy) và cách lưu ảnh lên website.</CardDescription>
          </CardHeader>
          <CardContent>
            <ImageSection initial={data.images} />
          </CardContent>
        </Card>

        <Card id="ai" className="scroll-mt-6">
          <CardHeader>
            <CardTitle>AI</CardTitle>
            <CardDescription>
              Dùng chung cho mọi workspace. Hạn mức chỉ áp dụng cho API trả phí. Cảnh báo ở 80%, chặn khi chạm hạn mức.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <AiSection provider={data.provider} monthlyPaidCapUsd={data.monthlyPaidCapUsd} />
          </CardContent>
        </Card>

        <Card id="social" className="scroll-mt-6">
          <CardHeader>
            <CardTitle>Bài Social</CardTitle>
            <CardDescription>Quy tắc kiểm tra bằng code cho bài Facebook của workspace này. Cụm từ cấm dùng chung danh sách ở Brand Profile.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <PublishModeSection mode={data.publishMode.mode} facebookBlocker={data.publishMode.facebookBlocker} />
            <SocialRulesSection initial={data.socialRules} />
          </CardContent>
        </Card>

        <Card id="connections" className="scroll-mt-6">
          <CardHeader>
            <CardTitle>Kết nối</CardTitle>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="space-y-2">
              <h3 className="text-sm font-medium">Kết nối của workspace {ws.name}</h3>
              <p className="text-sm text-muted-foreground">
                Lưu trong cơ sở dữ liệu, mã hoá AES-256-GCM, chỉ dùng cho workspace này. Trang chỉ cho biết đã có hay chưa.
              </p>
              <WorkspaceSecrets secrets={data.secrets} encryptionKeyPresent={data.encryptionKeyPresent} generateKeyCommand={data.generateKeyCommand} />
            </div>
            <div className="space-y-4">
              <h3 className="text-sm font-medium">Kết nối website</h3>
              <WebsiteKindSection kind={data.website.kind} />
              {data.website.kind === "sanity" ? (
                <>
                  <SanitySection initial={data.sanity} />
                  <h4 className="pt-2 text-sm font-medium">Ánh xạ trường bài viết (Sanity)</h4>
                  <SanityFieldsSection initial={data.website.fields} preset={data.website.preset} />
                </>
              ) : null}
            </div>
            <div className="space-y-2">
              <h3 className="text-sm font-medium">Facebook (fanpage)</h3>
              <FacebookSection initial={data.facebook} />
            </div>
            <div className="space-y-2">
              <h3 className="text-sm font-medium">Khoá dùng chung (.env.local)</h3>
              <ConnectionsSection env={data.env} tavilyCredits={data.tavilyCredits} />
            </div>
          </CardContent>
        </Card>
        <Card id="workspaces" className="scroll-mt-6">
          <CardHeader>
            <CardTitle>Workspace</CardTitle>
            <CardDescription>Mỗi workspace tách biệt hoàn toàn. Lưu trữ thay vì xóa; chỉ xóa hẳn workspace đã lưu trữ.</CardDescription>
          </CardHeader>
          <CardContent>
            <WorkspacesSection
              rows={listAllWorkspaces().map((w) => ({ id: w.id, name: w.name, slug: w.slug, archivedAt: w.archivedAt?.toISOString() ?? null, current: w.id === ws.id }))}
            />
          </CardContent>
        </Card>
        <Card id="backup" className="scroll-mt-6">
          <CardHeader>
            <CardTitle>Sao lưu</CardTitle>
            <CardDescription>Sao lưu toàn bộ dữ liệu của app (mọi workspace). Khôi phục thay toàn bộ dữ liệu hiện tại.</CardDescription>
          </CardHeader>
          <CardContent>
            <BackupSection data={getBackupData()} />
          </CardContent>
        </Card>
      </div>
    </>
  );
}
