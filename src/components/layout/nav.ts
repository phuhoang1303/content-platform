export type NavItem = {
  href: string;
  label: string;
  icon:
    | "dashboard"
    | "calendar"
    | "research"
    | "seo"
    | "social"
    | "image"
    | "library"
    | "settings";
  /** Phase that builds this screen; undefined = available now. */
  phase?: string;
  description: string;
};

export const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Tổng quan", icon: "dashboard", description: "Tình hình tuần này và chi phí tháng này" },
  { href: "/ke-hoach-tuan", label: "Kế hoạch tuần", icon: "calendar", phase: "1", description: "Chọn tuần, đặt số bài theo chủ đề, AI đề xuất đề tài, kéo thả lịch đăng." },
  { href: "/research", label: "Research", icon: "research", phase: "1", description: "Gói research cho từng chủ đề trong tuần: nguồn, thẻ dữ kiện, dán URL." },
  { href: "/bai-seo", label: "Bài SEO", icon: "seo", phase: "2", description: "Viết bài SEO, trình soạn thảo và bảng điểm SEO, xuất bản lên website của workspace." },
  { href: "/bai-social", label: "Bài Social", icon: "social", phase: "3", description: "Bài Facebook của tuần: viết, kiểm tra, ảnh, duyệt, lên lịch và đăng lên fanpage." },
  { href: "/anh", label: "Ảnh", icon: "image", phase: "2c", description: "Các vị trí ảnh của mọi bài: ứng viên, chọn ảnh, duyệt hàng loạt." },
  { href: "/thu-vien-anh", label: "Thư viện ảnh", icon: "library", phase: "2c", description: "Ảnh quét từ thư mục Google Drive trên máy: lọc theo nguồn, sửa nhãn và alt, ảnh còn thiếu." },
  { href: "/cai-dat", label: "Cài đặt", icon: "settings", description: "Brand Profile, chủ đề, bài mẫu, AI và kết nối" },
];
