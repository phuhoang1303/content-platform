import { notFound } from "next/navigation";
import { getSocialEditorData } from "@/features/social/queries";
import { SocialEditorClient } from "@/features/social/ui/social-editor-client";
import { getCurrentWorkspace } from "@/features/workspace/server";

export default async function SocialEditorPage({ params }: { params: Promise<{ id: string }> }) {
  const ws = await getCurrentWorkspace();
  const id = Number((await params).id);
  const data = Number.isInteger(id) ? getSocialEditorData(ws.id, id) : null;
  if (!data) notFound();
  return <SocialEditorClient key={data.item.id} data={data} />;
}
