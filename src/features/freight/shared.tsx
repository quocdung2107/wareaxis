import { Fragment } from 'react'
import { SELF_DECLARED_LABEL } from '../../domain/freight/profile'
import {
  BOOKING_STATUS_LABELS,
  bookingProgressStep,
  bookingStatusTone,
  type BookingStatus,
  type BookingStatusTone,
} from '../../domain/freight/booking'
import { LOAD_STATUS_LABELS, type LoadStatus } from '../../domain/freight/load'
import type { AccountProfile } from '../../shared/supabase/freightAccount'

/**
 * Thực thể làm việc trong Sàn (UI v2): tại một thời điểm người dùng chỉ
 * thao tác với MỘT vai — Chủ hàng hoặc Nhà xe — và mọi dữ liệu "của tôi"
 * lọc theo phía đang chọn. Khác BookingSide: thực thể không có DRIVER
 * (tài xế thuộc phía Nhà xe).
 */
export type FreightEntity = 'SHIPPER' | 'CARRIER'

export const ENTITY_LABELS: Record<FreightEntity, string> = {
  SHIPPER: 'Chủ hàng',
  CARRIER: 'Nhà xe',
}

/** Class Tailwind cho từng tông màu trạng thái (thiết kế UI v2 mục 3.7, ép đúng palette mockup UI-5). */
export const TONE_CLASSES: Record<BookingStatusTone, string> = {
  amber: 'bg-amber-100 text-amber-800',
  blue: 'bg-blue-100 text-blue-800',
  teal: 'bg-teal-100 text-teal-800',
  green: 'bg-green-100 text-green-800',
  red: 'bg-red-100 text-red-800',
  gray: 'bg-slate-200 text-slate-600',
}

/** Hộp thẻ chuẩn của Sàn: trắng, viền #DCE5DE, bo 12px, bóng rất nhẹ, đệm 16px (UI-7: viền theo mockup). */
export const CARD_CLASS = 'rounded-xl border border-[#DCE5DE] bg-white p-4 shadow-sm'

/**
 * Class đè màu cho nút primary của freight (UI-7): xanh lá mockup
 * #367858 / hover #2C6247. Button dùng chung nhận className và nối
 * SAU class theo kind nên bộ class này thắng bg-brand-600 trong cùng
 * lượt render; ngoài ra vùng .vantai-scope còn đổi biến --color-brand-*
 * sang hệ xanh lá (xem app-shell/vantai.css) — hai lớp cùng về một màu.
 */
export const GREEN_BTN = 'border-transparent bg-[#367858] text-white hover:bg-[#2C6247]'

/** Chip trạng thái chuyến CÓ MÀU — thay chip xám đồng loạt của bản cũ. */
export function BookingStatusChip({ status }: { status: BookingStatus }) {
  return (
    <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${TONE_CLASSES[bookingStatusTone(status)]}`}>
      {BOOKING_STATUS_LABELS[status]}
    </span>
  )
}

const LOAD_TONES: Record<LoadStatus, BookingStatusTone> = {
  DRAFT: 'gray',
  POSTED: 'blue',
  ASSIGNED: 'amber',
  BOOKED: 'teal',
  EXPIRED: 'gray',
  CANCELLED: 'gray',
}

/** Chip trạng thái tải có màu (cùng hệ tông với chip chuyến). */
export function LoadStatusChip({ status }: { status: LoadStatus }) {
  return (
    <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${TONE_CLASSES[LOAD_TONES[status]]}`}>
      {LOAD_STATUS_LABELS[status]}
    </span>
  )
}

/** Nhãn "CỦA TÔI" trên thẻ feed (UI-5): pill hổ phách nhỏ. */
export function MinePill() {
  return (
    <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[11.5px] font-bold text-amber-800">CỦA TÔI</span>
  )
}

/**
 * Avatar chữ cái đầu trên thẻ feed. UI-7 (theo mockup): nền ĐẶC luân
 * phiên 4 màu theo hash đơn giản của tên (tổng mã ký tự) — xanh lá
 * #367858 / xanh dương #2F6DB3 / vàng nâu #B7791F / tím #6D5BD0 — chữ
 * trắng bold; cùng một đơn vị luôn cùng một màu ở mọi thẻ. Cỡ: small
 * 28px (dòng đối tác trên thẻ chuyến), mặc định 32px, large 40px (đầu
 * thẻ feed).
 */
const AVATAR_TONES = ['bg-[#367858]', 'bg-[#2F6DB3]', 'bg-[#B7791F]', 'bg-[#6D5BD0]'] as const

export function FeedAvatar({
  name,
  small = false,
  large = false,
}: {
  name: string
  small?: boolean
  large?: boolean
}) {
  const trimmed = name.trim()
  let hash = 0
  for (let i = 0; i < trimmed.length; i++) hash += trimmed.charCodeAt(i)
  const tone = AVATAR_TONES[hash % AVATAR_TONES.length]
  return (
    <span
      aria-hidden
      className={`flex flex-none items-center justify-center rounded-full font-bold text-white ${tone} ${
        small ? 'h-7 w-7 text-[11px]' : large ? 'h-10 w-10 text-[15px]' : 'h-8 w-8 text-[13px]'
      }`}
    >
      {trimmed.charAt(0).toUpperCase() || '?'}
    </span>
  )
}

/**
 * Dòng tuyến kiểu mockup (UI-7): "📍 {đi} → 📍 {đến}" — phía nào trống
 * thì bỏ cả 📍 lẫn phía đó (như formatRouteLine); cả hai trống ->
 * "Chưa rõ tuyến". Nhận hai phía ĐÃ rút gọn (tỉnh hoặc địa chỉ).
 */
export function RoutePins({ from, to }: { from: string | null | undefined; to: string | null | undefined }) {
  const f = from?.trim() ?? ''
  const t = to?.trim() ?? ''
  if (f && t)
    return (
      <>
        📍 {f} <span aria-hidden>→</span> 📍 {t}
      </>
    )
  if (f) return <>📍 {f}</>
  if (t) return <>📍 {t}</>
  return <>Chưa rõ tuyến</>
}

/** Khối lượng rút gọn kiểu mockup: >= 1000 kg -> tấn ("8 tấn", "2,5 tấn"); dưới -> kg. */
export function fmtWeight(kg: number | null | undefined): string {
  if (kg == null) return '—'
  const fmt = new Intl.NumberFormat('vi-VN')
  if (kg >= 1000) return `${fmt.format(kg / 1000)} tấn`
  return `${fmt.format(kg)} kg`
}

// ----- Thanh tiến trình 6 mốc của chuyến (UI-5, theo mockup) -----

const PROGRESS_FULL = ['Chốt chuyến', 'Lấy hàng', 'Đang giao', 'Đến nơi giao', 'POD', 'Hoàn thành'] as const
const PROGRESS_SHORT = ['Chốt', 'Lấy hàng', 'Đang giao', 'Đến nơi', 'POD', 'Hoàn thành'] as const

/**
 * Thanh tiến trình trạng thái chuyến: 6 chấm nối bằng đường 2px.
 * Mốc đã qua = xanh lá #367858 (UI-7, đơn sắc như mockup); mốc đang
 * dở = vòng viền; chưa tới = xám. DISPUTED dùng đỏ cho phần đã qua;
 * CANCELLED/DECLINED xám toàn bộ. Bản `full` (trang chi tiết) có nhãn
 * rút gọn 11px dưới từng chấm; bản mini (thẻ gọn) chỉ chấm + đường +
 * nhãn trạng thái hiện tại bên phải.
 */
export function BookingProgress({ status, full = false }: { status: BookingStatus; full?: boolean }) {
  const step = bookingProgressStep(status)
  const dead = status === 'CANCELLED' || status === 'DECLINED'
  const disputed = status === 'DISPUTED'
  // UI-7: mốc đã qua dùng xanh lá #367858 đơn sắc như mockup (kể cả mốc
  // Hoàn thành khi COMPLETED); DISPUTED giữ đỏ, huỷ/từ chối giữ xám.
  const doneColor = disputed ? 'bg-red-500' : 'bg-[#367858]'
  const ringColor = disputed ? 'border-red-500' : 'border-[#367858]'
  const dotClass = (i: number) => {
    if (dead) return 'bg-slate-300'
    if (i < step) return doneColor
    if (i === step) return `border-2 ${ringColor} bg-white`
    return 'bg-slate-300'
  }
  const lineClass = (i: number) => (!dead && i < step ? doneColor : 'bg-slate-200')
  const miniLabel = BOOKING_STATUS_LABELS[status].replace(/\s*\(.*\)$/, '')

  if (!full) {
    // UI-6: bản mini FULL-WIDTH — thanh (chấm + đoạn nối flex-1) chiếm
    // phần rộng còn lại của thẻ, nhãn trạng thái giữ bên phải.
    return (
      <div className="flex w-full items-center" aria-label={`Tiến trình chuyến: ${miniLabel}`}>
        <div className="flex flex-1 items-center">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Fragment key={i}>
              <span className={`h-3 w-3 flex-none rounded-full ${dotClass(i)}`} />
              {i < 5 && <span className={`h-0.5 flex-1 ${lineClass(i)}`} />}
            </Fragment>
          ))}
        </div>
        <span className="ml-3 whitespace-nowrap text-xs text-slate-500">{miniLabel}</span>
      </div>
    )
  }
  // UI-6: bản đầy đủ — mỗi mốc là một cột flex-1 (chấm căn giữa + nhãn
  // dưới), đoạn nối flex-1: thanh trải đều hết bề ngang card.
  return (
    <div className="flex w-full items-start" aria-label={`Tiến trình chuyến: ${miniLabel}`}>
      {PROGRESS_SHORT.map((label, i) => (
        <Fragment key={label}>
          <div className="flex flex-1 flex-col items-center gap-1 text-center">
            <span className={`h-3 w-3 rounded-full ${dotClass(i)}`} />
            <span
              className={`text-[11px] leading-tight ${
                !dead && i === step ? 'font-bold text-slate-800' : i < step && !dead ? 'text-slate-500' : 'text-slate-400'
              }`}
            >
              {label}
            </span>
          </div>
          {i < 5 && <span className={`mt-[5px] h-0.5 flex-1 ${lineClass(i)}`} />}
        </Fragment>
      ))}
    </div>
  )
}

/** Nhãn đầy đủ của 6 mốc tiến trình (dùng khi cần hiển thị dạng chữ). */
export const BOOKING_PROGRESS_LABELS = PROGRESS_FULL

/**
 * Nhãn tự khai cố định — bắt buộc xuất hiện ở mọi màn hình hồ sơ đối
 * tác (Bản A mục 0.2). UI-6: thu gọn thành một dòng nhỏ (trước là dải
 * cảnh báo vàng to chiếm chỗ) — giữ nguyên câu chữ pháp lý.
 */
export function SelfDeclaredNote() {
  return <p className="rounded-md bg-slate-100/60 px-3 py-1.5 text-xs text-slate-500">ℹ️ {SELF_DECLARED_LABEL}</p>
}

/**
 * Ngữ cảnh trang freight ở R1: tài khoản đang đăng nhập + hồ sơ đăng ký
 * của chính tài khoản đó. KHÔNG còn group ở cổng vào — group chỉ xuất
 * hiện trong dialog tạo tải từ đơn và dialog chia sẻ tải vào group.
 */
export interface FreightCtx {
  me: string
  account: AccountProfile
}

export const numOrNull = (v: string): number | null => {
  const t = v.trim()
  if (t === '') return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

export const strOrNull = (v: string): string | null => (v.trim() === '' ? null : v.trim())

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('vi-VN')
}

export function fmtDate(d: string | null | undefined): string {
  if (!d) return '—'
  const dt = new Date(`${d}T00:00:00`)
  return Number.isNaN(dt.getTime()) ? d : dt.toLocaleDateString('vi-VN')
}

export function fmtMoney(n: number | null | undefined): string {
  if (n == null) return '—'
  return `${new Intl.NumberFormat('vi-VN').format(n)} đ`
}

/** datetime-local -> ISO; rỗng -> null. */
export const localToIso = (v: string): string | null => (v ? new Date(v).toISOString() : null)

/** ISO -> giá trị cho input datetime-local; rỗng/không hợp lệ -> ''. */
export function isoToLocal(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
