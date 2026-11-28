// GPS mức 2 (freight_driver_locations) — logic thuần, không DB. T4
// của Bản A: tài xế/nhà xe CHỦ ĐỘNG bật chia sẻ vị trí trong chuyến
// đang chạy; vị trí chỉ chảy khi đang bật và chuyến đang chạy, tắt là
// dừng ngay. Chỉ hai phía của chuyến xem được (RLS qua
// freight_acct_booking_visible) — trang tracking công khai KHÔNG có
// vị trí. Guard trạng thái khớp RPC freight_acct_ping_location.

import type { BookingStatus } from './booking.ts'

/**
 * Chuyến "đang chạy" cho mục đích vị trí: đã lấy hàng, chưa giao xong.
 * Chốt theo nghiệm thu Bản A ("vị trí chỉ chảy khi chuyến đang chạy"):
 * PICKED_UP và IN_TRANSIT. ARRIVED_PICKUP chưa tính — xe mới đến điểm
 * lấy, hàng chưa lên xe.
 */
export const LOCATION_RUNNING_STATUSES: readonly BookingStatus[] = ['PICKED_UP', 'IN_TRANSIT']

export function isTripRunningForLocation(status: BookingStatus): boolean {
  return LOCATION_RUNNING_STATUSES.includes(status)
}

export interface LatLng {
  lat: number
  lng: number
}

/** Toạ độ hợp lệ theo cùng điều kiện RPC (invalid_coords). */
export function isValidCoords(c: LatLng): boolean {
  return Number.isFinite(c.lat) && Number.isFinite(c.lng) && c.lat >= -90 && c.lat <= 90 && c.lng >= -180 && c.lng <= 180
}

/** Khoảng cách xấp xỉ giữa hai điểm (mét) — công thức haversine gọn. */
export function distanceMeters(a: LatLng, b: LatLng): number {
  const R = 6_371_000
  const dLat = ((b.lat - a.lat) * Math.PI) / 180
  const dLng = ((b.lng - a.lng) * Math.PI) / 180
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)))
}

/** Ngưỡng gửi ping phía client: tối thiểu 20 giây giữa hai lần gửi... */
export const PING_MIN_INTERVAL_MS = 20_000
/** ...hoặc đã di chuyển ít nhất 50 mét so với điểm đã gửi gần nhất. */
export const PING_MIN_DISTANCE_M = 50

/**
 * Có nên gửi ping mới không: chưa từng gửi -> gửi; đã qua khoảng thời
 * gian tối thiểu VÀ (đã di chuyển đủ xa HOẶC đã quá 2 phút từ lần gửi
 * cuối — nhịp tim để phía kia biết chia sẻ còn sống).
 */
export function shouldSendPing(
  lastSentAt: number | null,
  lastPos: LatLng | null,
  now: number,
  next: LatLng,
): boolean {
  if (lastSentAt === null || lastPos === null) return true
  const elapsed = now - lastSentAt
  if (elapsed < PING_MIN_INTERVAL_MS) return false
  if (distanceMeters(lastPos, next) >= PING_MIN_DISTANCE_M) return true
  return elapsed >= 120_000
}

/** Hiển thị toạ độ gọn cho UI: "10.762622, 106.660172". */
export function formatCoords(c: LatLng): string {
  return `${c.lat.toFixed(6)}, ${c.lng.toFixed(6)}`
}

/** Link bản đồ ngoài (OpenStreetMap) cho một điểm vị trí. */
export function mapUrl(c: LatLng): string {
  return `https://www.openstreetmap.org/?mlat=${c.lat}&mlng=${c.lng}#map=15/${c.lat}/${c.lng}`
}
