/**
 * Industry of a workspace and the words that depend on it (M3, owner decision 2026-11-27). Pure and
 * client-safe. "luu_tru" keeps the app's original lodging wording; every other industry, and a
 * workspace with no industry chosen, gets neutral wording. Whether the brand works in one area
 * ("quy tắc địa phương") is a separate per-workspace switch, defaulted from the industry.
 */
import type { ImageSource } from "./db/schema";

export const INDUSTRIES = [
  { key: "luu_tru", label: "Lưu trú (homestay, khách sạn, căn hộ)", local: true },
  { key: "an_uong", label: "Ăn uống (quán, nhà hàng, cà phê)", local: true },
  { key: "ban_le", label: "Bán lẻ, sản phẩm", local: false },
  { key: "dich_vu", label: "Dịch vụ tại chỗ (spa, salon, sửa chữa...)", local: true },
  { key: "giao_duc", label: "Giáo dục, đào tạo", local: false },
  { key: "suc_khoe", label: "Sức khỏe", local: false, sensitive: true },
  { key: "tai_chinh", label: "Tài chính, bảo hiểm", local: false, sensitive: true },
  { key: "phap_ly", label: "Pháp lý", local: false, sensitive: true },
  { key: "cong_nghe", label: "Công nghệ, phần mềm", local: false },
  { key: "khac", label: "Khác (tự nhập)", local: false },
] as const;
export type IndustryKey = (typeof INDUSTRIES)[number]["key"];
export const INDUSTRY_KEYS = INDUSTRIES.map((i) => i.key) as [IndustryKey, ...IndustryKey[]];
export type Industry = { key: IndustryKey; custom: string };

export function industryInfo(key: IndustryKey) {
  return INDUSTRIES.find((i) => i.key === key)!;
}

/** "Ăn uống (quán, nhà hàng, cà phê)" -> "ăn uống"; "Khác" -> what the owner typed. */
export function industryShort(ind: Industry | null): string {
  if (!ind) return "";
  if (ind.key === "khac") return ind.custom.trim();
  return industryInfo(ind.key).label.replace(/\s*\(.*\)$/, "").toLowerCase();
}

export function industryLabel(ind: Industry | null): string {
  if (!ind) return "Chưa chọn";
  return ind.key === "khac" ? ind.custom.trim() || "Khác" : industryInfo(ind.key).label;
}

/** Strict mode default (M4): on for health, finance and legal. */
export function defaultStrict(ind: Industry | null): boolean {
  if (!ind) return false;
  const info = industryInfo(ind.key);
  return "sensitive" in info && info.sensitive === true;
}

/** Local rules default: on for industries that serve customers in one place. */
export function defaultLocal(ind: Industry | null): boolean {
  return ind ? industryInfo(ind.key).local : false;
}

/** Words used by prompts, checks and screens. Every field is a complete phrase (no grammar glue). */
export type Vocab = {
  /** Who the photo library / blog belongs to: "một thương hiệu lưu trú". */
  brandPhrase: string;
  /** Label prompt: names the model may use only when given. */
  labelNamesRule: string;
  /** UI name of each image role. */
  roleShort: Record<ImageSource, string>;
  /** AI note of each role, used when a group has no note of its own. */
  roleNote: Record<ImageSource, string>;
  /** Image-slot prompt rules. */
  slotsSourceRule: string;
  slotsBrandSectionRule: string;
  slotsSubjectRule: string;
  /** Image-slot prompt: list headings of the brand and context folders. */
  slotsFolders: { room: string; area: string };
  /** Purpose of the image the code adds to the section about the brand. */
  brandSectionPurpose: (brandName: string) => string;
  /** Normalised phrases of a heading about the brand itself (the brand's names are added by code). */
  brandSectionPhrases: string[];
  /** "Ở đâu ..." at the start of a heading asks where to stay (lodging only). */
  whereIsBrandSection: boolean;
  /** Errors when an image of the wrong role is picked. */
  onlyBrandPhotos: string;
  contextOnly: string;
  /** Image position card. */
  slotOnlyBrand: string;
  slotContextStockBrand: string;
  slotContextStock: string;
  searchPlaceholder: string;
  /** Social side panel. */
  socialMomentImages: string;
  socialOtherImages: string;
  /** Brand profile block in prompts and its form label. */
  productsPromptLabel: string;
  productsFormLabel: string;
  /** Social formats. */
  momentHint: string;
  insightHint: string;
  momentRule: string;
  socialNamedFacts: string;
};

const LODGING: Vocab = {
  brandPhrase: "một thương hiệu lưu trú",
  labelNamesRule: `Chỉ dùng tên phòng hoặc địa điểm nếu được cho trong phần "Thư mục"; không tự đặt tên địa điểm, giá hay thương hiệu.`,
  roleShort: { room: "Phòng", area: "Khu vực", stock: "Stock" },
  roleNote: { room: "ảnh thật phòng lưu trú", area: "ảnh khu vực quanh nơi lưu trú", stock: "ảnh stock minh họa" },
  slotsSourceRule: `- source: "room" chỉ khi ảnh cần cho thấy phòng hoặc tiện ích của nơi lưu trú (ảnh thật); mọi ảnh về khu vực, món ăn, quán, đường phố, lộ trình là "area".`,
  slotsBrandSectionRule: `- Nếu bài có mục nói về lưu trú tại thương hiệu, đặt một ảnh ở mục đó với source "room".`,
  slotsSubjectRule: "- subject: chủ thể cụ thể cần thấy trong ảnh (tên địa điểm, món ăn, tên phòng nếu có trong danh sách thư mục).",
  slotsFolders: { room: "Thư mục ảnh phòng", area: "Thư mục ảnh khu vực" },
  brandSectionPurpose: (name) => `Phòng nghỉ tại ${name || "nơi lưu trú"}`,
  brandSectionPhrases: ["luu tru", "nghi tai", "nghi lai", "o tai", "o lai", "cho o", "cho nghi", "phong nghi", "dat phong", "khach san", "homestay", "can ho"],
  whereIsBrandSection: true,
  onlyBrandPhotos: "Vị trí này chỉ dùng ảnh thật của phòng.",
  contextOnly: "Vị trí này chỉ dùng ảnh khu vực hoặc stock. Ảnh phòng chỉ dùng cho ảnh bìa và mục nói về lưu trú.",
  slotOnlyBrand: "chỉ ảnh phòng",
  slotContextStockBrand: "ảnh khu vực / stock / phòng",
  slotContextStock: "ảnh khu vực / stock",
  searchPlaceholder: "Tên phòng, địa điểm, món...",
  socialMomentImages: "Bài khoảnh khắc chỉ dùng ảnh thật của phòng.",
  socialOtherImages: "Ảnh khu vực trước, rồi stock có nguồn; ảnh phòng nếu không có ảnh phù hợp.",
  productsPromptLabel: "Phòng",
  productsFormLabel: "Phòng / sản phẩm",
  momentHint: "khoảnh khắc thật ở {brand}, một chi tiết giác quan của phòng (ánh sáng, đèn, tranh, mùi cà phê), ảnh thật từ Drive",
  insightHint: "góc nhìn / kiến thức về khu vực của {brand}, kiến trúc, nghệ thuật trong phòng; tiêu đề dạng câu hỏi gợi tò mò",
  momentRule:
    "Mở bằng một điều thương hiệu quan tâm, rồi một chi tiết giác quan cụ thể của phòng (ánh sáng, đèn, tranh, mùi cà phê), kết bằng một câu lắng đọng. 3-5 câu. Tối đa 2 emoji. Không cần lời kêu gọi; nếu có thì chỉ một.",
  socialNamedFacts: "tên quán/địa điểm cụ thể",
};

function neutral(ind: Industry | null): Vocab {
  const field = industryShort(ind);
  return {
    brandPhrase: field ? `một thương hiệu trong lĩnh vực ${field}` : "một thương hiệu",
    labelNamesRule: `Chỉ dùng tên sản phẩm, không gian hoặc địa điểm nếu được cho trong phần "Thư mục"; không tự đặt tên, giá hay thương hiệu.`,
    roleShort: { room: "Ảnh thương hiệu", area: "Bối cảnh", stock: "Stock" },
    roleNote: { room: "ảnh thật của thương hiệu (sản phẩm, không gian, con người)", area: "ảnh bối cảnh minh họa chủ đề", stock: "ảnh stock minh họa" },
    slotsSourceRule: `- source: "room" chỉ khi ảnh cần cho thấy chính thương hiệu (sản phẩm, không gian, con người; ảnh thật); mọi ảnh minh họa chủ đề, bối cảnh, địa điểm khác là "area".`,
    slotsBrandSectionRule: `- Nếu bài có mục nói về chính thương hiệu, đặt một ảnh ở mục đó với source "room".`,
    slotsSubjectRule: "- subject: chủ thể cụ thể cần thấy trong ảnh (tên sản phẩm, địa điểm hoặc đối tượng; tên thư mục nếu có trong danh sách).",
    slotsFolders: { room: "Thư mục ảnh thương hiệu", area: "Thư mục ảnh bối cảnh" },
    brandSectionPurpose: (name) => `Ảnh thật của ${name || "thương hiệu"}`,
    brandSectionPhrases: ["ve chung toi", "gioi thieu ve"],
    whereIsBrandSection: false,
    onlyBrandPhotos: "Vị trí này chỉ dùng ảnh thật của thương hiệu.",
    contextOnly: "Vị trí này chỉ dùng ảnh bối cảnh hoặc stock. Ảnh thương hiệu chỉ dùng cho ảnh bìa và mục nói về thương hiệu.",
    slotOnlyBrand: "chỉ ảnh thương hiệu",
    slotContextStockBrand: "ảnh bối cảnh / stock / thương hiệu",
    slotContextStock: "ảnh bối cảnh / stock",
    searchPlaceholder: "Tên sản phẩm, địa điểm, chủ đề...",
    socialMomentImages: "Bài khoảnh khắc chỉ dùng ảnh thật của thương hiệu.",
    socialOtherImages: "Ảnh bối cảnh trước, rồi stock có nguồn; ảnh thương hiệu nếu không có ảnh phù hợp.",
    productsPromptLabel: "Sản phẩm / dịch vụ",
    productsFormLabel: "Sản phẩm / dịch vụ",
    momentHint: "khoảnh khắc thật ở {brand}, một chi tiết giác quan cụ thể có thật (sản phẩm, không gian, cách làm), ảnh thật từ thư mục ảnh",
    insightHint: "góc nhìn / kiến thức trong lĩnh vực của {brand}; tiêu đề dạng câu hỏi gợi tò mò",
    momentRule:
      "Mở bằng một điều thương hiệu quan tâm, rồi một chi tiết giác quan cụ thể có thật ở thương hiệu (sản phẩm, không gian, cách làm), kết bằng một câu lắng đọng. 3-5 câu. Tối đa 2 emoji. Không cần lời kêu gọi; nếu có thì chỉ một.",
    socialNamedFacts: "tên riêng cụ thể (địa điểm, sản phẩm, tổ chức)",
  };
}

/** Lodging wording: what the app used for every workspace before M3. */
export const LODGING_VOCAB: Vocab = LODGING;

export function vocabFor(ind: Industry | null): Vocab {
  return ind?.key === "luu_tru" ? LODGING : neutral(ind);
}

/** Client-safe subset for screens (functions and prompt-only text left out). */
export type UiVocab = Pick<
  Vocab,
  "roleShort" | "slotOnlyBrand" | "slotContextStockBrand" | "slotContextStock" | "searchPlaceholder" | "socialMomentImages" | "socialOtherImages" | "productsFormLabel"
> & { local: boolean };

export function uiVocab(v: Vocab, local: boolean): UiVocab {
  const { roleShort, slotOnlyBrand, slotContextStockBrand, slotContextStock, searchPlaceholder, socialMomentImages, socialOtherImages, productsFormLabel } = v;
  return { roleShort, slotOnlyBrand, slotContextStockBrand, slotContextStock, searchPlaceholder, socialMomentImages, socialOtherImages, productsFormLabel, local };
}

/** Screen wording when no workspace context is available (neutral). */
export const NEUTRAL_UI_VOCAB: UiVocab = uiVocab(vocabFor(null), false);

/** Local-rule wording (prompts, SEO format names). */
export const LOCAL_TEXT = {
  on: {
    planTopicRule: `- Mỗi đề tài cụ thể, hữu ích cho khách và người dân ở khu vực của thương hiệu (xem "Địa điểm"), gắn với khu vực đó khi hợp lý. Không quảng cáo lộ liễu.`,
    queriesIntro: `Bạn lập truy vấn tìm kiếm Google bằng tiếng Việt để nghiên cứu nội dung cho thương hiệu được mô tả ở dòng "Thương hiệu" (gắn với khu vực của thương hiệu khi hợp lý).`,
    briefFormats: `- "format": "listicle" (Top N), "review" (một địa điểm), "guide" (ăn gì / đi đâu), hoặc "explainer" (X là gì), chọn theo đề tài.`,
    formatNames: { listicle: "Listicle (Top N)", review: "Review một địa điểm", guide: "Hướng dẫn (ăn gì / đi đâu)", explainer: "Giải thích (X là gì)" },
  },
  off: {
    planTopicRule: `- Mỗi đề tài cụ thể, hữu ích cho khách hàng mục tiêu của thương hiệu (xem "Khách mục tiêu" nếu có). Không quảng cáo lộ liễu.`,
    queriesIntro: `Bạn lập truy vấn tìm kiếm Google bằng tiếng Việt để nghiên cứu nội dung cho thương hiệu được mô tả ở dòng "Thương hiệu".`,
    briefFormats: `- "format": "listicle" (Top N), "review" (đánh giá một đối tượng cụ thể: sản phẩm, dịch vụ, địa điểm), "guide" (hướng dẫn, cẩm nang), hoặc "explainer" (X là gì), chọn theo đề tài.`,
    formatNames: { listicle: "Listicle (Top N)", review: "Review một đối tượng", guide: "Hướng dẫn / cẩm nang", explainer: "Giải thích (X là gì)" },
  },
} as const;
