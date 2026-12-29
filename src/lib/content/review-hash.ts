import { createHash } from "node:crypto";

/** What an expert review covers (strict mode): title, body and FAQ. Editing any of them needs a new review. */
export function reviewHash(a: { title: string | null; bodyMd: string | null; faq: string | null }): string {
  return createHash("sha256").update(JSON.stringify([a.title ?? "", a.bodyMd ?? "", a.faq ?? ""])).digest("hex");
}
