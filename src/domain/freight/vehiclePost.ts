// Bài đăng XE TRỐNG (freight_vehicle_posts) — logic thuần, không DB.
// UI-3 của thiết kế UI/UX v2 (thiet-ke-ui-ux-san-van-tai-v2.md mục
// 3.6 + 4): nhà xe chủ động đăng xe đang chờ hàng theo tuyến + cửa sổ
// giờ lên bảng tin Tìm hàng; chủ hàng bấm "Mời chở" = tạo tải DIRECT
// chỉ định đúng nhà xe đó (cơ chế chỉ định trực tiếp sẵn có, không có
// đường chốt chuyến riêng cho bài đăng).
// Trạng thái bài chỉ có OPEN/CLOSED — "còn hiệu lực" là điều kiện SUY
// RA từ available_to (hết hạn lười như bid ở T2, không trạng thái
// EXPIRED, không cron). Guard khớp RPC
// freight_acct_create_vehicle_post / freight_acct_close_vehicle_post.

export type VehiclePostStatus = 'OPEN' | 'CLOSED'

export interface VehiclePostWindowLike {
  status: string
  available_to: string
}

export interface VehiclePostInput {
  from_province: string | null | undefined
  to_province: string | null | undefined
  /** ISO timestamptz; null/rỗng khi người dùng chưa chọn giờ. */
  available_from: string | null | undefined
  available_to: string | null | undefined
}

/**
 * Validate đầu vào đăng xe trống phía client (RPC kiểm lại cùng điều
 * kiện: invalid_route / invalid_window). `now` truyền vào để test
 * được và để khớp thời điểm kiểm phía server.
 */
export function validateVehiclePostInput(i: VehiclePostInput, now: Date = new Date()): string[] {
  const errs: string[] = []
  if (!i.from_province?.trim() || !i.to_province?.trim()) {
    errs.push('Cần ghi tỉnh đi và tỉnh đến của xe trống.')
  }
  const from = i.available_from ? new Date(i.available_from) : null
  const to = i.available_to ? new Date(i.available_to) : null
  if (!from || !to || Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    errs.push('Cần chọn cửa sổ giờ xe trống (từ giờ — đến giờ).')
  } else {
    if (to <= from) errs.push('Giờ kết thúc trống phải sau giờ bắt đầu.')
    if (to < now) errs.push('Cửa sổ giờ đã qua — hãy chọn giờ kết thúc ở tương lai.')
  }
  return errs
}

/** Bài còn "sống" trên feed: đang OPEN và chưa qua giờ kết thúc trống. */
export function isPostOpen(p: VehiclePostWindowLike, now: Date = new Date()): boolean {
  if (p.status !== 'OPEN') return false
  const to = new Date(p.available_to)
  return !Number.isNaN(to.getTime()) && to >= now
}

/** Sắp xếp feed: xe trống sớm nhất trước (available_from tăng dần). Bản sao, không sửa mảng gốc. */
export function sortVehicleFeed<T extends { available_from: string }>(posts: readonly T[]): T[] {
  return [...posts].sort((a, b) => a.available_from.localeCompare(b.available_from))
}

/** Nhãn hạn còn lại của bài đăng, dạng thô cho thẻ feed: "Còn 5 giờ", "Còn 2 ngày 3 giờ", "Đã hết hạn". */
export function formatTimeLeft(availableTo: string, now: Date = new Date()): string {
  const ms = new Date(availableTo).getTime() - now.getTime()
  if (Number.isNaN(ms)) return ''
  if (ms <= 0) return 'Đã hết hạn'
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 60) return `Còn ${Math.max(minutes, 1)} phút`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `Còn ${hours} giờ`
  const days = Math.floor(hours / 24)
  const rest = hours % 24
  return rest > 0 ? `Còn ${days} ngày ${rest} giờ` : `Còn ${days} ngày`
}

/** Thời gian đăng tương đối cho thẻ feed: "vừa đăng", "45 phút trước", "3 giờ trước", "2 ngày trước". */
export function formatPostedAgo(createdAt: string, now: Date = new Date()): string {
  const ms = now.getTime() - new Date(createdAt).getTime()
  if (Number.isNaN(ms) || ms < 0) return ''
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return 'vừa đăng'
  if (minutes < 60) return `${minutes} phút trước`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} giờ trước`
  return `${Math.floor(hours / 24)} ngày trước`
}
