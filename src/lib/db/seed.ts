import fs from "node:fs";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import type { Db } from "./client";
import { ensureSite } from "../library/sites";
import { getWorkspaceSetting, parseWorkspaceSetting, setWorkspaceSetting, WORKSPACE_SETTING_KEYS, type WorkspaceSettingKey } from "../workspace-settings";
import { defaultLocal, industryShort, type Industry } from "../industry";
import { brandProfile, examplePost, pillar, workspace, type Workspace } from "./schema";
import { DEFAULT_PILLARS, parseBannedPhrases, parseBoldBullets, parseBrandProfile, parsePillars, parseSocialExamples, parseUrls } from "./seed-parsers";

export type SeedSummary = {
  workspaceId: number;
  slug: string;
  createdWorkspace: boolean;
  createdBrandProfile: boolean;
  pillarsAdded: number;
  examplesAdded: number;
  /** Library sites seeded as trusted (domains of the SEO reference URLs). */
  trustedSites: string[];
  /** Workspace settings filled because they were missing (website, crawler name/URL). */
  workspaceSettingsAdded: string[];
};

/** Folder of per-workspace seed docs; `_template` (and any `_name`) is not a workspace. */
export const WORKSPACES_DIR = "workspaces";
export const TEMPLATE_DIR = "_template";

const readIf = (dir: string, file: string) => {
  const p = path.join(dir, file);
  return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : "";
};

/** Website, crawler name and URL derived from the brand profile, only when missing (never overwrites). */
function fillWorkspaceSettings(db: Db, ws: Workspace): string[] {
  const added: string[] = [];
  const profile = db.select().from(brandProfile).where(eq(brandProfile.workspaceId, ws.id)).get();
  const website = profile?.website.match(/https?:\/\/[^\s)]+/)?.[0]?.replace(/\/+$/, "") ?? "";
  const crawlerName = `${ws.name.replace(/đ/g, "d").replace(/Đ/g, "D").normalize("NFD").replace(/[^A-Za-z0-9]/g, "")}ContentBot`;
  const fill = (key: "site.baseUrl" | "crawler.name" | "crawler.url", value: string) => {
    if (!value || getWorkspaceSetting(db, ws.id, key) !== undefined) return;
    setWorkspaceSetting(db, ws.id, key, value);
    added.push(key);
  };
  fill("site.baseUrl", website);
  fill("crawler.name", /^[A-Za-z][A-Za-z0-9-]{1,40}$/.test(crawlerName) ? crawlerName : "");
  fill("crawler.url", website);
  return added;
}

/**
 * `settings.json` of a workspace folder: workspace settings by key (e.g. industry, image groups).
 * Fills only keys that are not set yet; unknown keys and invalid values are reported, not written.
 */
export function seedSettingsFile(db: Db, folder: string, workspaceId: number): { added: string[]; invalid: string[] } {
  const raw = readIf(folder, "settings.json");
  const out = { added: [] as string[], invalid: [] as string[] };
  if (!raw.trim()) return out;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return { added: [], invalid: ["settings.json"] };
  }
  for (const [key, value] of Object.entries(parsed)) {
    if (key.startsWith("_")) continue;
    if (!(WORKSPACE_SETTING_KEYS as string[]).includes(key)) {
      out.invalid.push(key);
      continue;
    }
    const k = key as WorkspaceSettingKey;
    if (getWorkspaceSetting(db, workspaceId, k) !== undefined) continue;
    const p = parseWorkspaceSetting(k, value);
    if (!p.success) {
      out.invalid.push(key);
      continue;
    }
    setWorkspaceSetting(db, workspaceId, k, p.data as never);
    out.added.push(key);
  }
  return out;
}

/**
 * Idempotent seed of one workspace from its folder (`docs/workspaces/<slug>/`). Only fills what is
 * missing; never overwrites rows the owner has edited.
 */
export function seedWorkspaceFolder(db: Db, folder: string, slug: string): SeedSummary {
  const brandMd = readIf(folder, "brand.md");
  const seoMd = readIf(folder, "seo-style.md");
  const socialMd = readIf(folder, "social-style.md");
  const examplesMd = readIf(folder, "social-examples.md");
  const pillarsMd = readIf(folder, "pillars.md");
  const name = parseBoldBullets(brandMd).get("workspace") || parseBrandProfile(brandMd).name || slug;

  const summary = db.transaction((tx) => {
    let createdWorkspace = false;
    let ws = tx.select().from(workspace).where(eq(workspace.slug, slug)).get();
    if (!ws) {
      ws = tx.insert(workspace).values({ slug, name }).returning().get();
      createdWorkspace = true;
    }
    const workspaceId = ws.id;

    let createdBrandProfile = false;
    if (!tx.select({ id: brandProfile.id }).from(brandProfile).where(eq(brandProfile.workspaceId, workspaceId)).get()) {
      tx.insert(brandProfile)
        .values({ workspaceId, ...parseBrandProfile(brandMd), seoStyleRules: seoMd.trim(), socialStyleRules: socialMd.trim(), bannedPhrases: parseBannedPhrases(socialMd).join("\n") })
        .run();
      createdBrandProfile = true;
    }

    let pillarsAdded = 0;
    (pillarsMd ? parsePillars(pillarsMd) : [...DEFAULT_PILLARS]).forEach((p, i) => {
      pillarsAdded += tx.insert(pillar).values({ workspaceId, name: p, sortOrder: i }).onConflictDoNothing().run().changes;
    });

    const examples = [
      ...parseSocialExamples(examplesMd).map((e) => ({ workspaceId, type: "social" as const, seedKey: e.seedKey, title: e.title, format: e.format, body: e.body, url: null })),
      ...parseUrls(seoMd).map((url) => ({ workspaceId, type: "seo" as const, seedKey: `seo-url:${url}`, title: url, format: null, body: null, url })),
    ];
    let examplesAdded = 0;
    for (const e of examples) {
      if (!tx.select({ id: examplePost.id }).from(examplePost).where(and(eq(examplePost.workspaceId, workspaceId), eq(examplePost.seedKey, e.seedKey))).get()) {
        tx.insert(examplePost).values(e).run();
        examplesAdded++;
      }
    }
    return { workspaceId, ws, createdWorkspace, createdBrandProfile, pillarsAdded, examplesAdded };
  });

  // Phase 1b: the domains of the workspace's SEO reference URLs are trusted library sites.
  const trustedSites: string[] = [];
  for (const url of parseUrls(seoMd)) if (ensureSite(db, summary.workspaceId, url, { origin: "seed", status: "trusted" }).id !== null) trustedSites.push(url);
  const { ws, ...rest } = summary;
  return {
    ...rest,
    slug,
    trustedSites: [...new Set(trustedSites.map((u) => new URL(u).hostname.replace(/^www\./, "")))],
    workspaceSettingsAdded: [...fillWorkspaceSettings(db, ws), ...seedSettingsFile(db, folder, ws.id).added],
  };
}

/**
 * `npm run db:seed`: seeds every workspace folder under `docs/workspaces/` (skipping `_template`).
 * Returns an empty list when there is none (a shared copy without the owner's data).
 */
export function seedDatabase(db: Db, docsDir: string): SeedSummary[] {
  const root = path.join(docsDir, WORKSPACES_DIR);
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith("_") && fs.existsSync(path.join(root, e.name, "brand.md")))
    .map((e) => seedWorkspaceFolder(db, path.join(root, e.name), e.name));
}

/** Vietnamese, user-facing. */
export class WorkspaceCreateError extends Error {}

/** ASCII slug from a brand name ("Nhà Gỗ Đà Lạt" -> "nha-go-da-lat"), unique among workspaces. */
export function workspaceSlug(db: Db, name: string): string {
  const base =
    name
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/đ/gi, "d")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "workspace";
  let slug = base;
  for (let i = 2; db.select({ id: workspace.id }).from(workspace).where(eq(workspace.slug, slug)).get(); i++) slug = `${base}-${i}`;
  return slug;
}

/** `description`: the one-line description typed on the create form (stored as the brand description). */
export type NewWorkspaceInput = { name: string; website?: string; location?: string; description?: string; industry?: Industry | null };

/**
 * "Bắt đầu" (first workspace) and later workspaces: a workspace from the neutral template in
 * `docs/workspaces/_template/` (`{brand}` replaced by the name). No example posts, no library sites,
 * nothing from another workspace.
 */
export function createWorkspaceFromTemplate(db: Db, input: NewWorkspaceInput, docsDir: string): Workspace {
  const name = input.name.trim();
  if (name.length < 2 || name.length > 80) throw new WorkspaceCreateError("Tên thương hiệu cần từ 2 đến 80 ký tự.");
  const website = (input.website ?? "").trim().replace(/\/+$/, "");
  if (website) {
    try {
      const u = new URL(website);
      if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("protocol");
    } catch {
      throw new WorkspaceCreateError("Website phải là địa chỉ đầy đủ, ví dụ https://ten-thuong-hieu.vn (hoặc để trống).");
    }
  }
  const dir = path.join(docsDir, WORKSPACES_DIR, TEMPLATE_DIR);
  const field = industryShort(input.industry ?? null) || `lĩnh vực của ${name}`;
  const fill = (s: string) => s.replaceAll("{field}", field).replaceAll("{brand}", name);
  const seoMd = fill(readIf(dir, "seo-style.md"));
  const socialMd = fill(readIf(dir, "social-style.md"));
  const pillarsMd = fill(readIf(dir, "pillars.md"));
  const ws = db.transaction((tx) => {
    const row = tx.insert(workspace).values({ slug: workspaceSlug(tx as unknown as Db, name), name }).returning().get();
    tx.insert(brandProfile)
      .values({
        workspaceId: row.id,
        name,
        website,
        location: (input.location ?? "").trim().slice(0, 300),
        description: (input.description ?? "").replace(/\s+/g, " ").trim().slice(0, 300),
        seoStyleRules: seoMd.trim(),
        socialStyleRules: socialMd.trim(),
        bannedPhrases: parseBannedPhrases(socialMd).join("\n"),
      })
      .run();
    (pillarsMd ? parsePillars(pillarsMd) : []).forEach((p, i) => tx.insert(pillar).values({ workspaceId: row.id, name: p, sortOrder: i }).onConflictDoNothing().run());
    return row;
  });
  fillWorkspaceSettings(db, ws);
  if (input.industry) {
    setWorkspaceSetting(db, ws.id, "profile.industry", input.industry);
    setWorkspaceSetting(db, ws.id, "seo.localRules", defaultLocal(input.industry));
  }
  return ws;
}

/** Cài đặt › Workspace: the display name (the slug stays). */
export function renameWorkspace(db: Db, workspaceId: number, name: string): Workspace {
  const n = name.trim();
  if (n.length < 2 || n.length > 80) throw new WorkspaceCreateError("Tên workspace cần từ 2 đến 80 ký tự.");
  const row = db.update(workspace).set({ name: n }).where(eq(workspace.id, workspaceId)).returning().get();
  if (!row) throw new WorkspaceCreateError("Không tìm thấy workspace.");
  return row;
}
