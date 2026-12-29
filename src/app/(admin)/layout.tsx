import { redirect } from "next/navigation";
import { SidebarNav } from "@/components/layout/sidebar";
import { getCurrentWorkspace, listWorkspaces } from "@/features/workspace/server";
import { WorkspaceSwitcher } from "@/features/workspace/workspace-switcher";
import { dataDir, getDb } from "@/lib/db/client";
import { TrialBanner } from "@/components/layout/trial-banner";
import { chatHistory, pendingCount, syncRewriteSuggestions } from "@/lib/assistant/service";
import { AssistantPanel } from "@/features/assistant/ui/assistant-panel";
import { VocabProvider } from "@/features/workspace/vocab-context";
import { uiVocab } from "@/lib/industry";
import { getContentProfile } from "@/lib/workspace-settings";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  // a fresh install has no workspace yet: the "Bắt đầu" screen creates the first one
  if (!listWorkspaces().length) redirect("/bat-dau");
  const current = await getCurrentWorkspace();
  const workspaces = listWorkspaces().map((w) => ({ id: w.id, name: w.name }));
  const db = getDb();
  syncRewriteSuggestions(db, current.id);
  const chat = { messages: chatHistory(db, current.id), pending: pendingCount(db, current.id) };
  const profile = getContentProfile(db, current.id);

  return (
    <VocabProvider value={uiVocab(profile.vocab, profile.local)}>
    <div className="min-h-screen bg-background">
      <aside className="fixed inset-y-0 left-0 z-20 flex w-60 flex-col border-r border-sidebar-border bg-sidebar">
        <div className="px-4 pb-3 pt-5">
          <div className="mb-4 flex items-center gap-2">
            <div className="flex size-7 items-center justify-center rounded-md bg-primary text-xs font-semibold text-primary-foreground">
              C
            </div>
            <span className="text-sm font-semibold">Content Platform</span>
          </div>
          <TrialBanner dataDir={dataDir()} />
          <WorkspaceSwitcher workspaces={workspaces} currentId={current.id} />
        </div>
        <div className="flex-1 overflow-y-auto py-2">
          <SidebarNav />
        </div>
        <div className="border-t border-sidebar-border px-4 py-3 text-xs text-muted-foreground">
          Chạy trên máy này · localhost
        </div>
      </aside>
      <main className="pl-60 transition-[padding] lg:[html[data-assistant=open]_&]:pr-[380px]">
        <div className="mx-auto max-w-6xl px-8 py-7">{children}</div>
      </main>
      <AssistantPanel workspaceName={current.name} initial={chat} />
    </div>
    </VocabProvider>
  );
}
