/** Vietnam local date-time (UTC+7 all year, no DST) <-> instants, for schedules typed by the owner. */

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/;

/** "2026-11-17T20:00" (Vietnam time) -> Date, or null when malformed. */
export function parseVnLocal(s: string): Date | null {
  const m = LOCAL_RE.exec(s.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const ms = Date.UTC(y, mo - 1, d, h, mi) - VN_OFFSET_MS;
  const back = new Date(ms + VN_OFFSET_MS);
  if (back.getUTCDate() !== d || back.getUTCMonth() !== mo - 1) return null; // e.g. 31/11
  return new Date(ms);
}

/** Date -> "2026-11-17T20:00" in Vietnam time (for inputs and the model). */
export function toVnLocal(d: Date): string {
  return new Date(d.getTime() + VN_OFFSET_MS).toISOString().slice(0, 16);
}

/** "20:00 Thứ Ba 17/11" style label in Vietnam time. */
export function formatVnDateTime(d: Date): string {
  const v = new Date(d.getTime() + VN_OFFSET_MS);
  const days = ["Chủ nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];
  const hh = String(v.getUTCHours()).padStart(2, "0");
  const mm = String(v.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm} ${days[v.getUTCDay()]} ${v.getUTCDate()}/${v.getUTCMonth() + 1}`;
}

export function formatVnTime(d: Date): string {
  const v = new Date(d.getTime() + VN_OFFSET_MS);
  return `${String(v.getUTCHours()).padStart(2, "0")}:${String(v.getUTCMinutes()).padStart(2, "0")}`;
}
