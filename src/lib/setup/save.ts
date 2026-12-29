/**
 * Saving "Thiết lập workspace" answers (the server actions call these; tests call them directly).
 * Core steps (2026-12-05): 1 customers and scope, 2 voice, 3 topics and keywords, 4 posts per week;
 * plus the optional "Hoàn thiện sau" group. Customers and place are the Brand Profile's own fields.
 */
import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { brandProfile, workspace } from "../db/schema";
import { emptySetupProfile, setupProfileSchema, SETUP_STEPS, type SetupProfile } from "../setup-profile";
import { getSetupProfile, setWorkspaceSetting } from "../workspace-settings";

export type SaveResult = { ok: boolean; message: string };

/** Fields each core step may change (other answers stay as they are). */
export const STEP_FIELDS: Record<number, (keyof SetupProfile)[]> = {
  1: ["scope", "scopeNote"],
  2: ["tones", "avoid"],
  3: ["topicsWant", "topicsAvoid", "keywords"],
  4: ["seoPerWeek", "socialPerWeek"],
};
export const LATER_FIELDS: (keyof SetupProfile)[] = ["model", "goals", "languages", "competitors"];

function pick(answers: Partial<SetupProfile>, keys: (keyof SetupProfile)[] = []): Partial<SetupProfile> {
  return Object.fromEntries(keys.filter((k) => k in answers).map((k) => [k, answers[k]])) as Partial<SetupProfile>;
}

/**
 * One core step: merges that step's answers into `profile.setup` (validated as a whole) and marks it
 * saved, or skipped. Step 1 writes customers and place to the Brand Profile and drops the older copy
 * of the customers answer from the setup profile.
 */
export function saveSetupStep(
  db: Db,
  workspaceId: number,
  step: number,
  answers: Partial<SetupProfile>,
  extra: { brand?: { targetGuests: string; location: string } } = {},
  skip = false,
): SaveResult {
  if (!Number.isInteger(step) || step < 1 || step > SETUP_STEPS) return { ok: false, message: "Bước không hợp lệ." };
  const current = getSetupProfile(db, workspaceId) ?? emptySetupProfile();
  const brand = !skip && step === 1 ? extra.brand : undefined;
  const next = setupProfileSchema.safeParse({
    ...current,
    ...(skip ? {} : pick(answers, STEP_FIELDS[step])),
    ...(brand ? { audience: "" } : {}),
    done: skip ? current.done.filter((d) => d !== step) : [...new Set([...current.done, step])].sort((a, b) => a - b),
    skipped: skip ? [...new Set([...current.skipped, step])].sort((a, b) => a - b) : current.skipped.filter((d) => d !== step),
  });
  if (!next.success) return { ok: false, message: `Chưa lưu được: ${next.error.issues[0]?.message ?? "dữ liệu không hợp lệ"}.` };
  if (brand) {
    const targetGuests = brand.targetGuests.trim().slice(0, 3000);
    const location = brand.location.trim().slice(0, 500);
    const row = db.select({ id: brandProfile.id }).from(brandProfile).where(eq(brandProfile.workspaceId, workspaceId)).get();
    if (row) db.update(brandProfile).set({ targetGuests, location, updatedAt: new Date() }).where(eq(brandProfile.id, row.id)).run();
    else {
      const name = db.select({ name: workspace.name }).from(workspace).where(eq(workspace.id, workspaceId)).get()?.name ?? "";
      db.insert(brandProfile).values({ workspaceId, name, targetGuests, location }).run();
    }
  }
  setWorkspaceSetting(db, workspaceId, "profile.setup", next.data);
  return { ok: true, message: skip ? "Đã bỏ qua bước này." : "Đã lưu." };
}

/** "Hoàn thiện sau": optional answers, saved together; they mark no step. */
export function saveSetupLater(db: Db, workspaceId: number, answers: Partial<SetupProfile>): SaveResult {
  const current = getSetupProfile(db, workspaceId) ?? emptySetupProfile();
  const next = setupProfileSchema.safeParse({ ...current, ...pick(answers, LATER_FIELDS) });
  if (!next.success) return { ok: false, message: `Chưa lưu được: ${next.error.issues[0]?.message ?? "dữ liệu không hợp lệ"}.` };
  setWorkspaceSetting(db, workspaceId, "profile.setup", next.data);
  return { ok: true, message: "Đã lưu phần hoàn thiện." };
}
