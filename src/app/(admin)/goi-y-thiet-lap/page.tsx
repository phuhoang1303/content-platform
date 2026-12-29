import { PageHeader } from "@/components/layout/page-header";
import { getSuggestData } from "@/features/setup/queries";
import { SuggestionsClient } from "@/features/setup/suggestions-client";
import { getCurrentWorkspace } from "@/features/workspace/server";

export default async function SetupSuggestionsPage() {
  const ws = await getCurrentWorkspace();
  return (
    <>
      <PageHeader
        title="Gợi ý thiết lập"
        description={`Đề xuất cho workspace ${ws.name}: chủ đề và từ khóa, giọng văn và cụm từ cấm, nhóm ảnh, quy tắc, nguồn tham khảo. Bạn duyệt từng mục.`}
      />
      <SuggestionsClient {...getSuggestData(ws.id)} />
    </>
  );
}
