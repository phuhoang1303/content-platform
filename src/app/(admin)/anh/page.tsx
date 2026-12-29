import { getDb } from "@/lib/db/client";
import { IMAGE_SLOT_STATUSES, type ImageSlotStatus } from "@/lib/db/schema";
import { imageQueue } from "@/lib/images/queue";
import { ImageQueue } from "@/features/images/ui/image-queue";
import { getCurrentWorkspace } from "@/features/workspace/server";

type Search = Promise<Record<string, string | string[] | undefined>>;

export default async function ImagesPage({ searchParams }: { searchParams: Search }) {
  const ws = await getCurrentWorkspace();
  const raw = (await searchParams).status;
  const status = IMAGE_SLOT_STATUSES.find((s) => s === (Array.isArray(raw) ? raw[0] : raw)) as ImageSlotStatus | undefined;
  const db = getDb();
  const all = imageQueue(db, ws.id);
  const counts = Object.fromEntries(IMAGE_SLOT_STATUSES.map((s) => [s, 0])) as Record<ImageSlotStatus, number>;
  for (const a of all) for (const s of a.slots) counts[s.status]++;
  const articles = status ? all.map((a) => ({ ...a, slots: a.slots.filter((s) => s.status === status) })).filter((a) => a.slots.length) : all;
  return <ImageQueue articles={articles} filter={status ?? "all"} counts={counts} />;
}
