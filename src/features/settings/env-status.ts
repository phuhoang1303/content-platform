import "server-only";

export { ENV_KEYS } from "@/lib/env-keys";
import { ENV_KEYS } from "@/lib/env-keys";

export type EnvStatus = { key: string; label: string; phase: number; present: boolean };

/** Returns presence only (boolean). Never return or log the value. */
export function getEnvStatus(env: NodeJS.ProcessEnv = process.env): EnvStatus[] {
  return ENV_KEYS.map((k) => ({ ...k, present: Boolean(env[k.key]?.trim()) }));
}
