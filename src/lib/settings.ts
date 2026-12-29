import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "./db/client";
import { setting } from "./db/schema";

export const PROVIDER_NAMES = ["claude-cli", "anthropic-api", "manual"] as const;
/** Research mode is a per-workspace setting (src/lib/workspace-settings.ts); its values live here. */
export const RESEARCH_MODES = ["library_first", "tavily_only"] as const;
export type ResearchMode = (typeof RESEARCH_MODES)[number];
export type ProviderName = (typeof PROVIDER_NAMES)[number];

const SETTING_SCHEMAS = {
  "ai.provider": z.enum(PROVIDER_NAMES),
  "cost.monthlyPaidCapUsd": z.number().min(0).max(10_000),
  /**
   * Paid spend and Tavily credits of deleted workspaces, per calendar month ("YYYY-MM"), so deleting a
   * workspace (its ai_usage rows go with it) never lowers the month's total against the cap.
   */
  "usage.deletedCarry": z.array(z.object({ month: z.string().regex(/^\d{4}-\d{2}$/), usd: z.number().min(0), credits: z.number().min(0) })).max(240),
} as const;

type SettingKey = keyof typeof SETTING_SCHEMAS;
type SettingValue<K extends SettingKey> = z.infer<(typeof SETTING_SCHEMAS)[K]>;

export function getSetting<K extends SettingKey>(db: Db, key: K): SettingValue<K> | undefined {
  const row = db.select().from(setting).where(eq(setting.key, key)).get();
  if (!row) return undefined;
  try {
    const parsed = SETTING_SCHEMAS[key].safeParse(JSON.parse(row.value));
    return parsed.success ? (parsed.data as SettingValue<K>) : undefined;
  } catch {
    return undefined;
  }
}

export function setSetting<K extends SettingKey>(db: Db, key: K, value: SettingValue<K>): void {
  const json = JSON.stringify(SETTING_SCHEMAS[key].parse(value));
  db.insert(setting)
    .values({ key, value: json })
    .onConflictDoUpdate({
      target: setting.key,
      set: { value: json, updatedAt: sql`(cast(unixepoch('subsec') * 1000 as integer))` },
    })
    .run();
}

/** Local calendar month key, matching monthRange() in src/lib/cost/cap.ts. */
export const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

/** Carried usage of deleted workspaces for the month of `now`. */
export function deletedCarry(db: Db, now: Date = new Date()): { usd: number; credits: number } {
  const row = (getSetting(db, "usage.deletedCarry") ?? []).find((r) => r.month === monthKey(now));
  return { usd: row?.usd ?? 0, credits: row?.credits ?? 0 };
}

export function addDeletedCarry(db: Db, now: Date, usd: number, credits: number): void {
  if (!usd && !credits) return;
  const rows = getSetting(db, "usage.deletedCarry") ?? [];
  const k = monthKey(now);
  const cur = rows.find((r) => r.month === k);
  if (cur) {
    cur.usd += usd;
    cur.credits += credits;
  } else rows.push({ month: k, usd, credits });
  setSetting(db, "usage.deletedCarry", rows.slice(-240));
}

export const DEFAULT_PROVIDER: ProviderName = "claude-cli";
export const DEFAULT_MONTHLY_CAP_USD = 10;

export function getProviderName(db: Db): ProviderName {
  return getSetting(db, "ai.provider") ?? DEFAULT_PROVIDER;
}

/** Cap from Settings, else MONTHLY_PAID_CAP_USD env, else the default. */
export function getMonthlyCapUsd(db: Db): number {
  const fromDb = getSetting(db, "cost.monthlyPaidCapUsd");
  if (fromDb !== undefined) return fromDb;
  const fromEnv = Number(process.env.MONTHLY_PAID_CAP_USD);
  return Number.isFinite(fromEnv) && fromEnv >= 0 && process.env.MONTHLY_PAID_CAP_USD
    ? fromEnv
    : DEFAULT_MONTHLY_CAP_USD;
}
