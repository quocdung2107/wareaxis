// UI-4 — khớp TUYẾN (hành lang tỉnh đi → tỉnh đến) giữa tải, tuyến khai
// của nhà xe và bài đăng xe trống. Logic thuần, dùng cho 2 bộ lọc nhanh:
//  - Feed Tìm xe (phía Nhà xe): "⚡ Khớp tuyến của tôi" — chỉ hiện tải
//    chạy trên hành lang nhà xe đã khai (freight_my_routes).
//  - Feed Tìm hàng (phía Chủ hàng): "⚡ Khớp với tải của tôi" — chỉ hiện
//    bài xe trống chạy trên hành lang của một tải đang mở của chủ hàng.
//
// QUYẾT ĐỊNH CỐ Ý:
//  - Tuyến là HÀNH LANG HAI CHIỀU: cặp (A→B) khớp cả (B→A) — xe chạy
//    chiều về/quay đầu vẫn phục vụ được hành lang đó.
//  - KHÔNG xét loại xe: vehicle_type là text tự do, hai phía khai khác
//    nhau ("xe 5 tấn" vs "5T thùng kín") nên xét vào sẽ lọc mất tải/bài
//    khớp thật. Lọc theo loại xe để người dùng tự nhìn trên thẻ.
//  - Chỉ chuẩn hoá nhẹ (trim + lowercase + gộp khoảng trắng), GIỮ NGUYÊN
//    dấu tiếng Việt: tỉnh đến từ cùng một danh mục khai báo nên không
//    cần bỏ dấu; bỏ dấu có rủi ro gộp nhầm tên khác nghĩa.

/** Chuẩn hoá tên tỉnh để so khớp: bỏ khoảng trắng thừa, chữ thường. */
export function normalizeProvince(s: string | null | undefined): string {
  return (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
}

/**
 * Hai hành lang (đi, đến) có khớp nhau không — cùng chiều HOẶC ngược
 * chiều đều khớp. Thiếu tỉnh ở bất kỳ đầu nào → không khớp.
 */
export function corridorsMatch(
  aFrom: string | null | undefined,
  aTo: string | null | undefined,
  bFrom: string | null | undefined,
  bTo: string | null | undefined,
): boolean {
  const af = normalizeProvince(aFrom)
  const at = normalizeProvince(aTo)
  const bf = normalizeProvince(bFrom)
  const bt = normalizeProvince(bTo)
  if (!af || !at || !bf || !bt) return false
  return (af === bf && at === bt) || (af === bt && at === bf)
}

/** Một đầu hành lang của tải (trường thật trong freight_loads/discover). */
export interface LoadCorridor {
  pickup_province: string | null
  delivery_province: string | null
}

/** Một tuyến đã khai của nhà xe (trường thật trong freight_my_routes). */
export interface RouteCorridor {
  from_province: string
  to_province: string
}

/** Một bài đăng xe trống (trường thật trong freight_vehicle_posts/feed). */
export interface PostCorridor {
  from_province: string
  to_province: string
}

/** Tải có chạy trên hành lang của ÍT NHẤT MỘT tuyến đã khai không. */
export function loadMatchesRoutes(load: LoadCorridor, routes: readonly RouteCorridor[]): boolean {
  return routes.some((r) => corridorsMatch(load.pickup_province, load.delivery_province, r.from_province, r.to_province))
}

/** Bài xe trống có chạy trên hành lang của ÍT NHẤT MỘT tải không. */
export function postMatchesLoads(post: PostCorridor, loads: readonly LoadCorridor[]): boolean {
  return loads.some((l) => corridorsMatch(post.from_province, post.to_province, l.pickup_province, l.delivery_province))
}
