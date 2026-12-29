/** Kinds of photo (stored as keys, shown with the Vietnamese label). Client-safe: no Node imports. */
export const IMAGE_KINDS = {
  toan_canh: "Toàn cảnh",
  phong_ngu: "Phòng ngủ",
  bep: "Bếp",
  phong_tam: "Phòng tắm",
  bon_tam: "Bồn tắm",
  chi_tiet: "Chi tiết",
  tien_ich: "Tiện ích",
  mat_tien: "Mặt tiền",
  duong_pho: "Đường phố",
  mon_an: "Món ăn",
  do_uong: "Đồ uống",
  quan_xa: "Quán xá",
  canh_quan: "Cảnh quan",
  khac: "Khác",
} as const;
export type ImageKind = keyof typeof IMAGE_KINDS;
export const IMAGE_KIND_KEYS = Object.keys(IMAGE_KINDS) as ImageKind[];
