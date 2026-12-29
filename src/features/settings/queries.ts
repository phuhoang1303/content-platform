import "server-only";
import { asc, desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { brandProfile, examplePost, pillar } from "@/lib/db/schema";
import { getMonthlyCapUsd, getProviderName } from "@/lib/settings";
import { GENERATE_KEY_COMMAND, hasEncryptionKey, secretStatus } from "@/lib/secrets";
import { getContentProfile, getSanityPostFields, getSeoRules, getStrictMode, getWebsiteKind, SANITY_POST_PRESET_NEUTRAL } from "@/lib/workspace-settings";
import { formatInternalLinks, getFacebookSettings, getImageSettings, getSanityImageFields, getSanitySettings, getSocialPublishMode, getSocialRules, getWorkspaceSettings } from "@/lib/workspace-settings";
import { lastTokenInfo, tokenWarning } from "@/lib/publish/facebook";
import { facebookEnableBlocker } from "@/lib/social/publishers";
import { monthlyTavilyCredits } from "@/lib/research/tavily-usage";
import { getEnvStatus } from "./env-status";

export function getSettingsData(workspaceId: number) {
  const db = getDb();
  return {
    profile: db.select().from(brandProfile).where(eq(brandProfile.workspaceId, workspaceId)).get(),
    pillars: db
      .select()
      .from(pillar)
      .where(eq(pillar.workspaceId, workspaceId))
      .orderBy(asc(pillar.sortOrder), asc(pillar.id))
      .all(),
    examples: db
      .select()
      .from(examplePost)
      .where(eq(examplePost.workspaceId, workspaceId))
      .orderBy(asc(examplePost.type), desc(examplePost.createdAt), desc(examplePost.id))
      .all(),
    provider: getProviderName(db),
    monthlyPaidCapUsd: getMonthlyCapUsd(db),
    env: getEnvStatus(),
    tavilyCredits: monthlyTavilyCredits(db),
    workspace: (() => {
      const s = getWorkspaceSettings(db, workspaceId);
      return { ...s, internalLinksText: formatInternalLinks(s.internalLinks) };
    })(),
    /** Present/missing only; never values. */
    secrets: secretStatus(db, workspaceId).map((s) => ({ key: s.key, label: s.label, phase: s.phase, present: s.present })),
    sanity: getSanitySettings(db, workspaceId),
    website: { kind: getWebsiteKind(db, workspaceId), fields: getSanityPostFields(db, workspaceId), preset: { ...SANITY_POST_PRESET_NEUTRAL } },
    images: { ...getImageSettings(db, workspaceId), sanity: getSanityImageFields(db, workspaceId) },
    facebook: (() => {
      const s = getFacebookSettings(db, workspaceId);
      const info = lastTokenInfo(db, workspaceId);
      return { ...s, lastCheck: info, warning: tokenWarning(info, s.pageId) };
    })(),
    socialRules: getSocialRules(db, workspaceId),
    contentProfile: (() => {
      const p = getContentProfile(db, workspaceId);
      return { industry: p.industry, local: p.local, lengthCheck: p.lengthCheck, lengthRanges: getSeoRules(db, workspaceId).lengthRanges, strict: getStrictMode(db, workspaceId) };
    })(),
    publishMode: { mode: getSocialPublishMode(db, workspaceId), facebookBlocker: facebookEnableBlocker(db, workspaceId) },
    encryptionKeyPresent: hasEncryptionKey(),
    generateKeyCommand: GENERATE_KEY_COMMAND,
  };
}
