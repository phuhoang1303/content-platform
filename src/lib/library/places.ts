/**
 * Place awareness for library search. Keywords drop area words ("quận 3", "Sài Gòn") before matching,
 * so without this a "quán cà phê Quận 3" query happily returns cafés in Đà Lạt or Quận 7.
 * Works on normalised text (lowercase, no diacritics), like site_article.search_text.
 */

export type Places = { districts: Set<string>; cities: Set<string> };
export type PlaceFit = "district" | "city" | "neutral" | "conflict";

const HCM = "hcm";
export const HCM_PHRASES = ["sai gon", "saigon", "sai thanh", "ho chi minh", "tp hcm", "tphcm", "hcm"];
/** Named districts of Ho Chi Minh City; numbered ones ("quan 3", "q3") are matched by pattern. */
export const HCM_DISTRICTS = [
  "binh thanh", "phu nhuan", "go vap", "tan binh", "tan phu", "binh tan", "thu duc",
  "nha be", "can gio", "cu chi", "hoc mon", "binh chanh",
];
/**
 * Other cities, provinces and countries that mark an article as being about somewhere else.
 * Ambiguous names are left out on purpose: "hue" (Nguyễn Huệ street), "hai phong" (two rooms), "my".
 */
export const OTHER_PLACES = [
  "ha noi", "hanoi", "da nang", "da lat", "dalat", "nha trang", "phu quoc", "hoi an", "vung tau", "can tho",
  "quy nhon", "phu yen", "sa pa", "sapa", "ha long", "ninh binh", "mui ne", "phan thiet", "con dao", "ha giang",
  "quang ninh", "lam dong", "khanh hoa", "binh dinh", "quang nam", "kien giang", "dong nai", "binh duong",
  "tay ninh", "long an", "ben tre", "tien giang", "an giang", "ca mau", "buon ma thuot", "dak lak", "gia lai",
  "kon tum", "pleiku", "quang binh", "nghe an", "thanh hoa", "ha tinh", "lao cai", "moc chau", "son la",
  "cao bang", "lang son", "bac ninh", "thai nguyen", "nam dinh", "ninh thuan", "binh thuan", "dong thap",
  "vinh long", "bien hoa", "quang tri", "quang ngai", "soc trang", "bac lieu", "tra vinh", "chau doc", "my tho", "tam dao", "cat ba", "mai chau",
  "singapore", "bangkok", "thai lan", "han quoc", "seoul", "nhat ban", "tokyo", "bali", "trung quoc",
  "dai loan", "hong kong", "paris", "chau au",
];

const hasPhrase = (text: string, phrase: string) => ` ${text} `.includes(` ${phrase} `);

/** Places named in a normalised text (words separated by spaces). */
export function placesIn(normalized: string): Places {
  const text = normalized.replace(/[^a-z0-9]+/g, " ").trim();
  const districts = new Set<string>();
  const cities = new Set<string>();
  for (const m of text.matchAll(/\b(?:quan|q)\s?(\d{1,2})\b/g)) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 12) districts.add(String(n));
  }
  for (const d of HCM_DISTRICTS) if (hasPhrase(text, d)) districts.add(d);
  if (districts.size || HCM_PHRASES.some((p) => hasPhrase(text, p))) cities.add(HCM);
  for (const c of OTHER_PLACES) if (hasPhrase(text, c)) cities.add(c.replace(/\s/g, ""));
  return { districts, cities };
}

/**
 * How an article's places relate to the query's. "conflict": the article names a different
 * district (when the query names one) or a different city, and none of the query's places.
 */
export function placeFit(query: Places, article: Places): PlaceFit {
  if (!query.districts.size && !query.cities.size) return "neutral";
  if ([...article.districts].some((d) => query.districts.has(d))) return "district";
  if (query.districts.size && article.districts.size) return "conflict";
  const otherCity = [...article.cities].some((c) => !query.cities.has(c));
  const sameCity = [...article.cities].some((c) => query.cities.has(c));
  if (otherCity && !sameCity) return "conflict";
  return sameCity ? "city" : "neutral";
}

/** Score multipliers per fit. */
export const PLACE_WEIGHT: Record<PlaceFit, number> = { district: 1.5, city: 1.15, neutral: 1, conflict: 0.3 };

/** FTS5 phrases that pull articles naming the query's district(s) into the candidate set. */
export function placePhrases(query: Places): string[] {
  return [...query.districts].flatMap((d) => (/^\d+$/.test(d) ? [`quan ${d}`, `q${d}`] : [d]));
}
