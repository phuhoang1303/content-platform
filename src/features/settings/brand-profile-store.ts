import "server-only";
import { sql } from "drizzle-orm";
import type { Db } from "@/lib/db/client";
import { brandProfile } from "@/lib/db/schema";
import type { BrandProfileInput } from "./schema";

/**
 * Writes the Brand Profile form. Only the form's own fields are set: "Website" and "Liên hệ" are not in
 * the form any more (2026-12-05), so their stored values are left untouched.
 */
export function saveBrandProfileValues(db: Db, workspaceId: number, input: BrandProfileInput): void {
  const values = {
    ...input,
    bannedPhrases: input.bannedPhrases
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .join("\n"),
  };
  db.insert(brandProfile)
    .values({ workspaceId, ...values })
    .onConflictDoUpdate({
      target: brandProfile.workspaceId,
      set: { ...values, updatedAt: sql`(cast(unixepoch('subsec') * 1000 as integer))` },
    })
    .run();
}
