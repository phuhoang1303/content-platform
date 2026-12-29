/**
 * Strict mode for sensitive fields (M4a: health, finance, legal by default). Pure helpers: prompt
 * rules, the disclaimer line and promise phrases. Client-safe (the SEO checker runs in the editor too).
 */
import { normalizeVi } from "../research/text";

/** Added to the brief, draft, revise and social prompts when strict mode is on. */
export const STRICT_RULES = `Chế độ chặt (lĩnh vực nhạy cảm), bắt buộc:
- Mọi khẳng định chuyên môn (sức khỏe, tài chính, pháp lý, an toàn) phải dựa trên một thẻ dữ kiện và có dấu nguồn. Không có thẻ thì không khẳng định.
- Không hứa hay ngụ ý kết quả chắc chắn (khỏi bệnh, lợi nhuận, thắng kiện...). Dùng cách nói thận trọng: "có thể", "theo nguồn ...".
- Không đưa lời khuyên cá nhân thay cho chuyên gia; khuyên người đọc hỏi ý kiến người có chuyên môn khi cần.
- Không viết dòng miễn trừ trách nhiệm: app tự thêm ở cuối bài.`;

/** The system prompt with the strict rules when the mode is on (unchanged otherwise). */
export function withStrict(system: string, strict: { enabled: boolean }): string {
  return strict.enabled ? `${system}\n\n${STRICT_RULES}` : system;
}

const norm = (s: string) => ` ${normalizeVi(s).replace(/[^a-z0-9]+/g, " ").trim()} `;

/** True when the disclaimer sentence is in the text (case, diacritics and punctuation ignored). */
export function hasDisclaimer(md: string, disclaimer: string): boolean {
  const d = norm(disclaimer).trim();
  return !d || norm(md).includes(d);
}

/** Appends the disclaimer as the last paragraph (italic) when it is missing. */
export function appendDisclaimer(md: string, disclaimer: string): string {
  if (!disclaimer.trim() || hasDisclaimer(md, disclaimer)) return md;
  return `${md.trimEnd()}\n\n*${disclaimer.trim()}*\n`;
}

/** Promise phrases found in the text (whole phrases, diacritics ignored). */
export function findPromises(text: string, phrases: string[]): string[] {
  const hay = norm(text);
  return phrases.filter((p) => {
    const n = norm(p).trim();
    return n && hay.includes(` ${n} `);
  });
}
