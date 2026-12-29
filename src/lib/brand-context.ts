/** The active workspace's brand, as text for AI prompts (rule 9: prompts get only this workspace's context). */
import { eq } from "drizzle-orm";
import type { Db } from "./db/client";
import { brandProfile } from "./db/schema";
import { getContentProfile, getSetupProfile } from "./workspace-settings";
import { profileBlock } from "./setup-profile";

export type BrandContext = {
  /** Brand name, or a neutral word when the profile is empty. */
  name: string;
  location: string;
  /** One line: name, tagline, location. */
  short: string;
  /** Multi-line profile block (name, tagline, location, description, guests, rooms). */
  text: string;
};

export const FALLBACK_BRAND_NAME = "thương hiệu";

export function brandContext(db: Db, workspaceId: number): BrandContext {
  const bp = db.select().from(brandProfile).where(eq(brandProfile.workspaceId, workspaceId)).get();
  const name = bp?.name.trim() || FALLBACK_BRAND_NAME;
  const location = bp?.location.trim() ?? "";
  const short = [`Tên: ${name}`, bp?.tagline && `Tagline: ${bp.tagline}`, location && `Địa điểm: ${location}`].filter(Boolean).join(". ");
  const profile = profileBlock(getSetupProfile(db, workspaceId), { description: bp?.description, targetGuests: bp?.targetGuests });
  const text = bp
    ? [
        `Tên: ${name}`,
        bp.tagline && `Tagline: ${bp.tagline}`,
        location && `Địa điểm: ${location}`,
        bp.description && `Mô tả:\n${bp.description}`,
        bp.targetGuests && `Khách mục tiêu: ${bp.targetGuests}`,
        bp.rooms && `${getContentProfile(db, workspaceId).vocab.productsPromptLabel}:\n${bp.rooms}`,
        profile,
      ]
        .filter(Boolean)
        .join("\n")
    : "";
  return { name, location, short, text };
}
