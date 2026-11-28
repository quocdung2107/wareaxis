import type { PodStatus } from './pod.ts'
import type { PaymentStatus } from './record.ts'

// Chuyến đã chốt (Booking) — logic thuần, không DB.
// Nguồn thiết kế: Bản A mục 2.2.9 + 2.6. Máy trạng thái của tài liệu bắt đầu
// ở BOOKED; T1 có thêm hai trạng thái tiền tố do luồng chỉ định trực tiếp:
// PENDING_CONFIRM (chờ nhà xe xác nhận chỉ định) và DECLINED (nhà xe từ chối).
// Sau BOOKED: ARRIVED_PICKUP -> PICKED_UP -> IN_TRANSIT -> ARRIVED_DELIVERY
// -> DELIVERED -> POD_CONFIRMED -> COMPLETED. Nhánh: DISPUTED (một phía gắn
// cờ khi POD/cước không khớp — hai bên tự xử, không có phân xử của sàn),
// CANCELLED chỉ trước PICKED_UP và bắt buộc lý do (RPC/UI kiểm tra lý do).
// DELIVERED -> COMPLETED là đường T1 (chủ hàng xác nhận hoàn thành khi chưa
// dùng POD); POD_CONFIRMED thuộc T3 nhưng đã có trong máy để không phải sửa
// lại khi làm POD.
// T3 (đã triển khai): guard hoàn thành nằm NGOÀI máy trạng thái — xem
// completionBlockReason bên dưới và RPC freight_acct_complete_booking
// (advance_booking phía server uỷ thác mọi lần gọi sang COMPLETED về đó).

export const BOOKING_STATUSES = [
  'PENDING_CONFIRM',
  'BOOKED',
  'ARRIVED_PICKUP',
  'PICKED_UP',
  'IN_TRANSIT',
  'ARRIVED_DELIVERY',
  'DELIVERED',
  'POD_CONFIRMED',
  'COMPLETED',
  'DISPUTED',
  'CANCELLED',
  'DECLINED',
] as const
export type BookingStatus = (typeof BOOKING_STATUSES)[number]

export const BOOKING_STATUS_LABELS: Record<BookingStatus, string> = {
  PENDING_CONFIRM: 'Chờ nhà xe xác nhận',
  BOOKED: 'Đã chốt chuyến',
  ARRIVED_PICKUP: 'Xe đã đến điểm lấy',
  PICKED_UP: 'Đã lấy hàng',
  IN_TRANSIT: 'Đang giao hàng',
  ARRIVED_DELIVERY: 'Đã đến điểm giao',
  DELIVERED: 'Đã giao hàng',
  POD_CONFIRMED: 'Đã xác nhận POD',
  COMPLETED: 'Hoàn thành',
  DISPUTED: 'Đang tranh chấp (hai bên tự xử lý)',
  CANCELLED: 'Đã huỷ',
  DECLINED: 'Nhà xe từ chối',
}

/** Phía thực hiện hành động: chủ hàng / nhà xe / tài xế (tài xế thuộc phía nhà xe). */
export type BookingSide = 'SHIPPER' | 'CARRIER' | 'DRIVER'

export const BOOKING_SIDE_LABELS: Record<BookingSide, string> = {
  SHIPPER: 'Chủ hàng',
  CARRIER: 'Nhà xe',
  DRIVER: 'Tài xế',
}

interface Transition {
  from: BookingStatus
  to: BookingStatus
  sides: readonly BookingSide[]
}

const CARRIER_SIDE: readonly BookingSide[] = ['CARRIER', 'DRIVER']
const BOTH_SIDES: readonly BookingSide[] = ['SHIPPER', 'CARRIER', 'DRIVER']

const TRANSITIONS: readonly Transition[] = [
  // Chỉ định trực tiếp (T1): nhà xe xác nhận hoặc từ chối.
  { from: 'PENDING_CONFIRM', to: 'BOOKED', sides: ['CARRIER'] },
  { from: 'PENDING_CONFIRM', to: 'DECLINED', sides: ['CARRIER'] },
  { from: 'PENDING_CONFIRM', to: 'CANCELLED', sides: ['SHIPPER'] },
  // Chạy chuyến: mốc sự kiện do phía nhà xe/tài xế ghi (PICKED_UP thêm phía
  // chủ hàng — kho xác nhận đã giao hàng cho xe, theo luồng 2.3 bước 9).
  { from: 'BOOKED', to: 'ARRIVED_PICKUP', sides: CARRIER_SIDE },
  { from: 'BOOKED', to: 'CANCELLED', sides: BOTH_SIDES },
  { from: 'ARRIVED_PICKUP', to: 'PICKED_UP', sides: BOTH_SIDES },
  { from: 'ARRIVED_PICKUP', to: 'CANCELLED', sides: BOTH_SIDES },
  { from: 'PICKED_UP', to: 'IN_TRANSIT', sides: CARRIER_SIDE },
  { from: 'IN_TRANSIT', to: 'ARRIVED_DELIVERY', sides: CARRIER_SIDE },
  { from: 'ARRIVED_DELIVERY', to: 'DELIVERED', sides: CARRIER_SIDE },
  // Đóng chuyến: chủ hàng xác nhận (POD ở T3; hoàn thành trực tiếp ở T1).
  { from: 'DELIVERED', to: 'POD_CONFIRMED', sides: ['SHIPPER'] },
  { from: 'DELIVERED', to: 'COMPLETED', sides: ['SHIPPER'] },
  { from: 'DELIVERED', to: 'DISPUTED', sides: BOTH_SIDES },
  { from: 'POD_CONFIRMED', to: 'COMPLETED', sides: ['SHIPPER'] },
  { from: 'POD_CONFIRMED', to: 'DISPUTED', sides: BOTH_SIDES },
  // Tranh chấp do hai bên tự xử: chủ hàng xác nhận lại để đóng.
  { from: 'DISPUTED', to: 'POD_CONFIRMED', sides: ['SHIPPER'] },
  { from: 'DISPUTED', to: 'COMPLETED', sides: ['SHIPPER'] },
]

export function canTransitionBooking(from: BookingStatus, to: BookingStatus, side: BookingSide): boolean {
  return TRANSITIONS.some((t) => t.from === from && t.to === to && t.sides.includes(side))
}

/** Mọi phía được phép thực hiện chuyển đổi from -> to (rỗng = không hợp lệ). */
export function bookingTransitionSides(from: BookingStatus, to: BookingStatus): readonly BookingSide[] {
  return TRANSITIONS.find((t) => t.from === from && t.to === to)?.sides ?? []
}

export function assertBookingTransition(from: BookingStatus, to: BookingStatus, side: BookingSide): void {
  if (!canTransitionBooking(from, to, side)) {
    throw new Error(
      `Phía ${BOOKING_SIDE_LABELS[side]} không chuyển được chuyến từ ${BOOKING_STATUS_LABELS[from] ?? from} sang ${BOOKING_STATUS_LABELS[to] ?? to}`,
    )
  }
}

/** Trạng thái kết thúc — không còn hành động nào. */
export const isBookingTerminal = (s: BookingStatus): boolean => s === 'COMPLETED' || s === 'CANCELLED' || s === 'DECLINED'

/** Booking còn "đang sống" (một load chỉ có tối đa một booking đang sống). */
export const isBookingLive = (s: BookingStatus): boolean => !isBookingTerminal(s)

/** Huỷ chuyến chỉ được trước khi lấy hàng (đúng tài liệu 2.6) và bắt buộc lý do. */
export const canCancelBooking = (s: BookingStatus): boolean =>
  s === 'PENDING_CONFIRM' || s === 'BOOKED' || s === 'ARRIVED_PICKUP'

export interface BookingAction {
  to: BookingStatus
  label: string
}

const ACTION_LABELS: Partial<Record<BookingStatus, string>> = {
  BOOKED: 'Xác nhận nhận chuyến',
  DECLINED: 'Từ chối chuyến',
  ARRIVED_PICKUP: 'Đã đến điểm lấy hàng',
  PICKED_UP: 'Xác nhận đã lấy hàng',
  IN_TRANSIT: 'Bắt đầu giao hàng',
  ARRIVED_DELIVERY: 'Đã đến điểm giao',
  DELIVERED: 'Đã giao hàng',
  // POD_CONFIRMED cố ý KHÔNG còn là nút hành động generic (xem
  // bookingActionsFor): xác nhận POD chỉ qua panel POD (RPC
  // freight_acct_confirm_pod) để bản ghi pod_records được xác nhận
  // nguyên tử cùng trạng thái. Nhãn giữ lại cho mọi hiển thị trạng thái
  // khác dùng chung bảng nhãn này trong tương lai.
  POD_CONFIRMED: 'Xác nhận POD',
  COMPLETED: 'Hoàn thành chuyến',
  DISPUTED: 'Gắn cờ tranh chấp',
  CANCELLED: 'Huỷ chuyến',
}

// ----- Guard hoàn thành chuyến (T3) -----

/** Lý do chặn hoàn thành — mã khớp mã lỗi RPC (client map sang tiếng Việt qua freightErrText). */
export type CompletionBlock = 'pod_not_confirmed' | 'record_disputed'

/**
 * Vì sao chuyến chưa hoàn thành được (null = không bị chặn):
 * - chuyến ĐÃ có POD (podStatus khác null) thì POD gần nhất phải
 *   CONFIRMED — chuyến chưa từng có POD (podStatus null) giữ đường T1;
 * - ghi nhận cước đang DISPUTED_BY_SIDE thì hai bên phải chốt lại đã.
 * Máy trạng thái (canTransitionBooking) vẫn là điều kiện cần riêng.
 */
export function completionBlockReason(podStatus: PodStatus | null, paymentStatus: PaymentStatus | null): CompletionBlock | null {
  if (podStatus !== null && podStatus !== 'CONFIRMED') return 'pod_not_confirmed'
  if (paymentStatus === 'DISPUTED_BY_SIDE') return 'record_disputed'
  return null
}

/** Hoàn thành được = máy trạng thái cho phép phía này VÀ không vướng guard T3. */
export function canCompleteBooking(
  from: BookingStatus,
  side: BookingSide,
  podStatus: PodStatus | null,
  paymentStatus: PaymentStatus | null,
): boolean {
  return canTransitionBooking(from, 'COMPLETED', side) && completionBlockReason(podStatus, paymentStatus) === null
}

/**
 * Các nút hành động UI hiển thị cho một phía ở trạng thái hiện tại.
 * NGOẠI LỆ có chủ đích: chuyển sang POD_CONFIRMED không xuất hiện ở đây
 * — POD chỉ được xác nhận qua panel POD (RPC freight_acct_confirm_pod)
 * để trạng thái booking và bản ghi pod_records luôn khớp nhau; nút
 * generic từng chỉ đổi trạng thái mà không xác nhận bản ghi, khiến
 * complete_booking chặn bằng pod_not_confirmed và người dùng bị kẹt.
 * Máy trạng thái (canTransitionBooking) vẫn giữ chuyển đổi này vì
 * confirm_pod/complete_booking dựa vào nó.
 */
export function bookingActionsFor(status: BookingStatus, side: BookingSide): BookingAction[] {
  return TRANSITIONS.filter((t) => t.from === status && t.sides.includes(side) && t.to !== 'POD_CONFIRMED').map((t) => ({
    to: t.to,
    label: ACTION_LABELS[t.to] ?? BOOKING_STATUS_LABELS[t.to],
  }))
}

// ----- UI v2: nhóm lọc danh sách + màu trạng thái (logic thuần, hiển thị) -----

/** Sáu tông màu chip trạng thái dùng thống nhất toàn Sàn (thiết kế UI v2 mục 3.7). */
export type BookingStatusTone = 'amber' | 'blue' | 'teal' | 'green' | 'red' | 'gray'

export function bookingStatusTone(status: BookingStatus): BookingStatusTone {
  switch (status) {
    case 'PENDING_CONFIRM':
      return 'amber'
    case 'BOOKED':
    case 'ARRIVED_PICKUP':
    case 'PICKED_UP':
    case 'IN_TRANSIT':
      return 'blue'
    case 'ARRIVED_DELIVERY':
    case 'DELIVERED':
      return 'teal'
    case 'POD_CONFIRMED':
    case 'COMPLETED':
      return 'green'
    case 'DISPUTED':
      return 'red'
    case 'CANCELLED':
    case 'DECLINED':
      return 'gray'
  }
}

/**
 * Số mốc ĐÃ hoàn thành trên thanh tiến trình 6 mốc của thẻ chuyến
 * (UI-5, theo mockup đã duyệt): [Chốt chuyến, Lấy hàng, Đang giao, Đến
 * nơi giao, POD, Hoàn thành]. DISPUTED đóng băng ở mốc đã giao (4) —
 * hiển thị tông đỏ ở UI. CANCELLED/DECLINED = 0 và UI vẽ xám toàn bộ
 * (không có mốc "đang dở"). PENDING_CONFIRM = 0 nhưng mốc Chốt vẫn là
 * mốc đang dở (chờ xác nhận) — phân biệt với huỷ ở tầng hiển thị.
 */
export function bookingProgressStep(status: BookingStatus): number {
  switch (status) {
    case 'PENDING_CONFIRM':
      return 0
    case 'BOOKED':
    case 'ARRIVED_PICKUP':
      return 1
    case 'PICKED_UP':
    case 'IN_TRANSIT':
      return 2
    case 'ARRIVED_DELIVERY':
      return 3
    case 'DELIVERED':
    case 'DISPUTED':
      return 4
    case 'POD_CONFIRMED':
      return 5
    case 'COMPLETED':
      return 6
    case 'CANCELLED':
    case 'DECLINED':
      return 0
  }
}

/** Nhóm lọc của tab "Chuyến của tôi" (thiết kế UI v2 mục 3.4 + điều chỉnh đợt UI-2). */
export type BookingFilterGroup = 'canxuly' | 'dangchay' | 'hoanthanh' | 'dahuy'

/**
 * Chuyến thuộc nhóm lọc nào — nhìn từ PHÍA của người đang xem:
 * - "canxuly" = việc đang chờ chính phía này xử lý (không bao giờ bị chôn):
 *   DISPUTED (cả hai phía), nhà xe chờ trả lời chỉ định PENDING_CONFIRM,
 *   chủ hàng có POD đang chờ xác nhận (DELIVERED + POD SUBMITTED) và chủ
 *   hàng ở POD_CONFIRMED chờ bấm Hoàn thành.
 * - "hoanthanh" = COMPLETED; "dahuy" = CANCELLED/DECLINED.
 * - Còn lại là "dangchay" (đang vận hành hoặc đang chờ phía đối tác).
 * latestPodStatus chỉ cần cho trạng thái DELIVERED; các trạng thái khác
 * truyền null.
 */
export function bookingFilterGroup(
  status: BookingStatus,
  side: BookingSide,
  latestPodStatus: PodStatus | null,
): BookingFilterGroup {
  if (status === 'COMPLETED') return 'hoanthanh'
  if (status === 'CANCELLED' || status === 'DECLINED') return 'dahuy'
  if (status === 'DISPUTED') return 'canxuly'
  if (status === 'PENDING_CONFIRM') return side === 'CARRIER' ? 'canxuly' : 'dangchay'
  if (status === 'POD_CONFIRMED') return side === 'SHIPPER' ? 'canxuly' : 'dangchay'
  if (status === 'DELIVERED' && side === 'SHIPPER' && latestPodStatus === 'SUBMITTED') return 'canxuly'
  return 'dangchay'
}
