// Tải đăng tìm xe (Load) — logic thuần, không DB.
// Nguồn thiết kế: Bản A "Lớp trung gian giao tiếp Kho ↔ Vận tải" mục 2.2.7 + 2.6.
// Vòng đời: DRAFT -> POSTED -> ASSIGNED -> BOOKED; POSTED -> EXPIRED/CANCELLED;
// ASSIGNED -> POSTED (nhà xe từ chối chỉ định, tải mở lại);
// BOOKED -> POSTED (booking bị huỷ trước khi lấy hàng, tải mở lại);
// EXPIRED -> POSTED (đăng lại). T1 chưa có chào giá (Bid ở T2) nên không có
// trạng thái BIDDING trong máy này — sẽ bổ sung ở T2 cùng load_bids.

export const LOAD_STATUSES = ['DRAFT', 'POSTED', 'ASSIGNED', 'BOOKED', 'EXPIRED', 'CANCELLED'] as const
export type LoadStatus = (typeof LOAD_STATUSES)[number]

export const LOAD_STATUS_LABELS: Record<LoadStatus, string> = {
  DRAFT: 'Nháp',
  POSTED: 'Đang tìm xe',
  ASSIGNED: 'Đã chỉ định, chờ nhà xe xác nhận',
  BOOKED: 'Đã chốt chuyến',
  EXPIRED: 'Hết hạn đăng',
  CANCELLED: 'Đã huỷ',
}

export const LOAD_VISIBILITIES = ['DIRECT', 'NETWORK', 'PUBLIC'] as const
export type LoadVisibility = (typeof LOAD_VISIBILITIES)[number]

export const LOAD_VISIBILITY_LABELS: Record<LoadVisibility, string> = {
  DIRECT: 'Chỉ định nhà xe',
  NETWORK: 'Mạng lưới đã kết nối',
  PUBLIC: 'Công khai',
}

const TRANSITIONS: Record<LoadStatus, readonly LoadStatus[]> = {
  DRAFT: ['POSTED', 'CANCELLED'],
  POSTED: ['ASSIGNED', 'BOOKED', 'EXPIRED', 'CANCELLED'],
  ASSIGNED: ['BOOKED', 'POSTED', 'CANCELLED'],
  BOOKED: ['POSTED'],
  EXPIRED: ['POSTED', 'CANCELLED'],
  CANCELLED: [],
}

export function canTransitionLoad(from: LoadStatus, to: LoadStatus): boolean {
  return (TRANSITIONS[from] ?? []).includes(to)
}

export function assertLoadTransition(from: LoadStatus, to: LoadStatus): void {
  if (!canTransitionLoad(from, to)) {
    throw new Error(`Không chuyển được tải từ ${LOAD_STATUS_LABELS[from] ?? from} sang ${LOAD_STATUS_LABELS[to] ?? to}`)
  }
}

/** Tải đang mở để nhà xe nhận/chỉ định (chưa có booking đang sống). */
export const isLoadOpen = (s: LoadStatus): boolean => s === 'POSTED'

export interface LoadInput {
  goods_desc: string
  weight_kg?: number | null
  packages?: number | null
  volume_m3?: number | null
  pickup_address?: string | null
  delivery_address?: string | null
  pickup_window_from?: string | null
  pickup_window_to?: string | null
  visibility: LoadVisibility
  /** T1 (theo group) — giữ để tương thích dữ liệu/RPC cũ. */
  directed_group_id?: string | null
  /** R1 (theo tài khoản): tài khoản nhà xe được chỉ định ở mức DIRECT. */
  directed_account_id?: string | null
  asking_price?: number | null
}

/**
 * Validate MỀM cho tải đăng: chỉ chặn rỗng/sai định dạng cơ bản (mô tả hàng
 * trống, số lượng âm, cửa sổ giờ ngược, DIRECT mà không chọn nhà xe).
 * Không có bất kỳ kiểm tra nào về giấy tờ/pháp lý — đúng triết lý Bản A.
 * Trả danh sách lỗi (rỗng = hợp lệ).
 */
export function validateLoadInput(i: LoadInput): string[] {
  const errs: string[] = []
  if (!i.goods_desc?.trim()) errs.push('Cần mô tả hàng hoá.')
  if (i.weight_kg != null && !(i.weight_kg > 0)) errs.push('Khối lượng phải lớn hơn 0.')
  if (i.packages != null && !(i.packages > 0)) errs.push('Số kiện phải lớn hơn 0.')
  if (i.volume_m3 != null && !(i.volume_m3 > 0)) errs.push('Thể tích phải lớn hơn 0.')
  if (i.asking_price != null && i.asking_price < 0) errs.push('Giá mong muốn không được âm.')
  if (!i.pickup_address?.trim() && !i.delivery_address?.trim()) errs.push('Cần ít nhất địa chỉ lấy hàng hoặc địa chỉ giao hàng.')
  if (i.pickup_window_from && i.pickup_window_to && i.pickup_window_from > i.pickup_window_to) {
    errs.push('Cửa sổ giờ lấy hàng không hợp lệ (từ > đến).')
  }
  if (i.visibility === 'DIRECT' && !i.directed_group_id && !i.directed_account_id) {
    errs.push('Mức "Chỉ định" cần chọn một nhà xe.')
  }
  return errs
}

/**
 * Dòng tuyến rút gọn cho thẻ gọn / tiêu đề chi tiết (UI-6): mỗi phía
 * ưu tiên TỈNH, thiếu tỉnh mới lấy địa chỉ (cắt khoảng trắng thừa).
 * Phía nào trống hẳn thì BỎ phía đó — không in "—" (trông như lỗi dữ
 * liệu trên thẻ). Cả hai phía trống → "Chưa rõ tuyến"; chỉ một phía
 * có dữ liệu → in mình phía đó.
 */
export function formatRouteLine(
  pickupProvince: string | null | undefined,
  pickupAddress: string | null | undefined,
  deliveryProvince: string | null | undefined,
  deliveryAddress: string | null | undefined,
): string {
  const side = (province: string | null | undefined, address: string | null | undefined) =>
    province?.trim() || address?.trim() || ''
  const from = side(pickupProvince, pickupAddress)
  const to = side(deliveryProvince, deliveryAddress)
  if (from && to) return `${from} → ${to}`
  if (from) return from
  if (to) return to
  return 'Chưa rõ tuyến'
}

/**
 * Giờ lấy hàng / giờ trống rút gọn kiểu mockup (UI-7) cho ô meta trên
 * thẻ feed: cùng ngày với `now` -> "Hôm nay · HH:mm"; ngày mai ->
 * "Ngày mai · HH:mm"; khác -> "dd/MM · HH:mm". So theo NGÀY LỊCH địa
 * phương (không phải 24h trượt). Rỗng/không parse được -> "—".
 */
export function formatPickupShort(iso: string | null | undefined, now: Date): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  const pad = (n: number) => String(n).padStart(2, '0')
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const dayDiff = Math.round((startOfDay(d) - startOfDay(now)) / 86_400_000)
  if (dayDiff === 0) return `Hôm nay · ${time}`
  if (dayDiff === 1) return `Ngày mai · ${time}`
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} · ${time}`
}
