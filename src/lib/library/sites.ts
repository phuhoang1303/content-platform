/** Site registry for the source library. */
import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "../db/client";
import { site, source, type SiteStatus } from "../db/schema";
import { domainOf, isSocialOrVideo, normalizeUrl } from "../research/url-filter";
import { ownDomainsOf } from "../workspace-settings";

/** The owner's own domains (workspace website setting). */
export const ownDomains = ownDomainsOf;

/** "https://www.Example.vn/x" or "example.vn" -> "example.vn"; null if not a usable web domain. */
export function toDomain(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  const url = normalizeUrl(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  const d = url ? domainOf(url) : "";
  return d && d.includes(".") ? d : null;
}

export type EnsureSiteResult = { id: number; created: boolean } | { id: null; reason: string };

/**
 * Adds a domain to the library if missing. Never adds social networks, video sites or the owner's
 * own domain. Seed may upgrade an auto-added pending site to trusted.
 */
export function ensureSite(
  db: Db,
  workspaceId: number,
  domainOrUrl: string,
  opts: { origin: "auto" | "manual" | "seed"; status?: SiteStatus; name?: string },
): EnsureSiteResult {
  const domain = toDomain(domainOrUrl);
  if (!domain) return { id: null, reason: "Tên miền không hợp lệ." };
  if (isSocialOrVideo(`https://${domain}/`)) return { id: null, reason: "Không thêm mạng xã hội hay trang video." };
  if (ownDomains(db, workspaceId).some((d) => domain === d || domain.endsWith(`.${d}`))) {
    return { id: null, reason: "Không thêm tên miền của chính mình." };
  }
  const existing = db.select().from(site).where(and(eq(site.workspaceId, workspaceId), eq(site.domain, domain))).get();
  if (existing) {
    if (opts.origin === "seed" && existing.status === "pending" && opts.status === "trusted") {
      db.update(site).set({ status: "trusted", origin: "seed", updatedAt: new Date() }).where(eq(site.id, existing.id)).run();
    }
    return { id: existing.id, created: false };
  }
  const row = db
    .insert(site)
    .values({ workspaceId, domain, name: opts.name ?? domain, origin: opts.origin, status: opts.status ?? "pending" })
    .returning({ id: site.id })
    .get();
  return { id: row.id, created: true };
}

/** Links sources without a site to (possibly new, pending) sites of their domain. Idempotent. */
export function backfillSitesFromSources(db: Db, workspaceId: number): { sitesCreated: number; sourcesLinked: number } {
  const rows = db
    .select({ id: source.id, url: source.url, status: source.status })
    .from(source)
    .where(and(eq(source.workspaceId, workspaceId), isNull(source.siteId)))
    .all();
  let sitesCreated = 0;
  let sourcesLinked = 0;
  for (const r of rows) {
    // Only active sources propose new sites; dropped ones are linked only if the site already exists.
    const domain = toDomain(r.url);
    if (!domain) continue;
    const existing = db.select({ id: site.id }).from(site).where(and(eq(site.workspaceId, workspaceId), eq(site.domain, domain))).get();
    let siteId = existing?.id ?? null;
    if (!siteId && r.status === "active") {
      const res = ensureSite(db, workspaceId, domain, { origin: "auto" });
      if (res.id) {
        siteId = res.id;
        if (res.created) sitesCreated++;
      }
    }
    if (siteId) {
      db.update(source).set({ siteId }).where(eq(source.id, r.id)).run();
      sourcesLinked++;
    }
  }
  return { sitesCreated, sourcesLinked };
}

export function siteIdForUrl(db: Db, workspaceId: number, url: string, autoAdd: boolean): number | null {
  const domain = toDomain(url);
  if (!domain) return null;
  const existing = db.select({ id: site.id }).from(site).where(and(eq(site.workspaceId, workspaceId), eq(site.domain, domain))).get();
  if (existing) return existing.id;
  if (!autoAdd) return null;
  const r = ensureSite(db, workspaceId, domain, { origin: "auto" });
  return r.id;
}
