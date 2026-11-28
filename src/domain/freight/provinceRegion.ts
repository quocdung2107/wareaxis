// UI-7 — ánh xạ TỈNH/THÀNH -> MIỀN (Bắc / Trung / Nam) cho bộ lọc miền
// của 2 feed Sàn (Tìm xe + Tìm hàng), theo mockup đã duyệt.
//
// BỐI CẢNH: app KHÔNG có danh mục tỉnh — tỉnh là TEXT TỰ DO ở mọi form
// (đăng tải, đăng xe trống, hồ sơ...). Vì vậy bảng dưới đây liệt kê đầy
// đủ 63 tỉnh/thành của Việt Nam (danh mục quen thuộc trước sáp nhập
// 2025 — tên cũ vẫn là cách người dùng gõ) + vài biến thể viết phổ biến
// (Huế / Thừa Thiên Huế, Vũng Tàu / Bà Rịa - Vũng Tàu...). Tên tỉnh
// sau sáp nhập trùng tên một tỉnh cũ đã có trong bảng nên vẫn khớp.
//
// So khớp: chuẩn hoá bằng normalizeProvince của routeMatch (trim +
// lowercase + gộp khoảng trắng, GIỮ DẤU — cùng giới hạn đã biết: gõ
// không dấu như "Ha Noi" thì không khớp), rồi bỏ tiền tố hành chính
// ("tỉnh", "thành phố", "tp.", "tp") ở cả hai phía trước khi tra bảng.

import { normalizeProvince } from './routeMatch.ts'

export type ProvinceRegion = 'BAC' | 'TRUNG' | 'NAM'

/** Bỏ tiền tố hành chính sau khi đã normalize: "tp. hồ chí minh" -> "hồ chí minh". */
function regionKey(name: string | null | undefined): string {
  return normalizeProvince(name)
    .replace(/^tp\.?\s+/, '')
    .replace(/^thành phố\s+/, '')
    .replace(/^tỉnh\s+/, '')
}

const BAC = [
  'Hà Nội', 'Hải Phòng', 'Quảng Ninh', 'Bắc Ninh', 'Hải Dương', 'Hưng Yên', 'Vĩnh Phúc',
  'Bắc Giang', 'Thái Nguyên', 'Phú Thọ', 'Hòa Bình', 'Sơn La', 'Điện Biên', 'Lai Châu',
  'Lào Cai', 'Yên Bái', 'Hà Giang', 'Cao Bằng', 'Lạng Sơn', 'Tuyên Quang', 'Bắc Kạn',
  'Thái Bình', 'Nam Định', 'Ninh Bình', 'Hà Nam',
] as const

const TRUNG = [
  'Thanh Hóa', 'Nghệ An', 'Hà Tĩnh', 'Quảng Bình', 'Quảng Trị', 'Thừa Thiên Huế', 'Huế',
  'Đà Nẵng', 'Quảng Nam', 'Quảng Ngãi', 'Bình Định', 'Phú Yên', 'Khánh Hòa', 'Ninh Thuận',
  'Bình Thuận', 'Kon Tum', 'Gia Lai', 'Đắk Lắk', 'Đắk Nông', 'Lâm Đồng',
] as const

const NAM = [
  'Hồ Chí Minh', 'Bình Dương', 'Đồng Nai', 'Bà Rịa - Vũng Tàu', 'Bà Rịa Vũng Tàu', 'Vũng Tàu',
  'Long An', 'Tây Ninh', 'Bình Phước', 'Tiền Giang', 'Bến Tre', 'Trà Vinh', 'Vĩnh Long',
  'Đồng Tháp', 'An Giang', 'Kiên Giang', 'Cần Thơ', 'Hậu Giang', 'Sóc Trăng', 'Bạc Liêu', 'Cà Mau',
] as const

const REGION_BY_KEY = new Map<string, ProvinceRegion>()
for (const p of BAC) REGION_BY_KEY.set(regionKey(p), 'BAC')
for (const p of TRUNG) REGION_BY_KEY.set(regionKey(p), 'TRUNG')
for (const p of NAM) REGION_BY_KEY.set(regionKey(p), 'NAM')

/**
 * Tỉnh/thành thuộc miền nào; không nhận ra (tỉnh lạ, gõ không dấu, rỗng)
 * -> null (bộ lọc miền coi là KHÔNG khớp miền nào).
 */
export function regionOfProvince(name: string | null | undefined): ProvinceRegion | null {
  const key = regionKey(name)
  if (!key) return null
  return REGION_BY_KEY.get(key) ?? null
}
