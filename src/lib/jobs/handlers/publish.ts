/** Worker handler for scheduled publishing (lane "publish"): SEO articles to the website, social posts to Facebook. */
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { contentItem } from "../../db/schema";
import { publishArticle, writerFor, type SanityWriter } from "../../publish/sanity";
import { facebookClientFor, FacebookSetupError, type FacebookClientFactory } from "../../publish/facebook";
import { PUBLISH_SCHEDULED_JOB } from "../../schedule";
import { SocialPublishError } from "../../social/publish";
import { publisherFor } from "../../social/publishers";
import type { Db } from "../../db/client";
import { assertJobWorkspace } from "../guard";
import type { JobHandler } from "../runner";

export { PUBLISH_SCHEDULED_JOB };

const payload = z.object({ itemId: z.number().int(), at: z.number().int() });

export function createPublishHandlers(d: { writer?: (db: Db, workspaceId: number) => SanityWriter; facebook?: FacebookClientFactory } = {}): Record<string, JobHandler> {
  return {
    [PUBLISH_SCHEDULED_JOB]: async (ctx) => {
      const p = payload.parse(ctx.payload);
      assertJobWorkspace(ctx.db, ctx.job.workspaceId, "contentItem", p.itemId);
      const item = ctx.db
        .select()
        .from(contentItem)
        .where(and(eq(contentItem.id, p.itemId), eq(contentItem.workspaceId, ctx.job.workspaceId)))
        .get();
      // The owner may have cancelled, rescheduled, edited or published it since the job was queued.
      // A social post whose earlier attempt is still unresolved keeps its marker and is retried here.
      if (!item || item.status !== "scheduled" || item.scheduledAt?.getTime() !== p.at) {
        return { skipped: true, reason: "Lịch đã thay đổi hoặc bài không còn ở trạng thái Đã lên lịch." };
      }
      if (item.type === "social") {
        const publisher = publisherFor(ctx.db, ctx.job.workspaceId);
        // switched to manual after the job was queued: the owner posts by hand
        if (!publisher.autoPublish) return { skipped: true, reason: "Chế độ đăng thủ công: bài hiện ở Tổng quan để chủ đăng tay." };
        const factory = d.facebook ?? facebookClientFor;
        try {
          factory(ctx.db, ctx.job.workspaceId);
        } catch (err) {
          const message = err instanceof FacebookSetupError ? err.message : String(err);
          ctx.db.update(contentItem).set({ status: "failed", lastError: message, scheduledAt: null, updatedAt: new Date() }).where(eq(contentItem.id, item.id)).run();
          throw new SocialPublishError(message);
        }
        const final = ctx.job.attempts >= ctx.job.maxAttempts;
        const r = await publisher.publish(ctx.db, ctx.job.workspaceId, p.itemId, { facebook: factory, final });
        return { published: true, channel: "facebook", url: r.url, action: r.action, reconciled: r.reconciled ?? false };
      }
      const writer = (d.writer ?? writerFor)(ctx.db, ctx.job.workspaceId);
      const r = await publishArticle(ctx.db, ctx.job.workspaceId, p.itemId, writer);
      return { published: true, url: r.url, action: r.action, images: r.images };
    },
  };
}
