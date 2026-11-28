import { Notice } from '../../shared/ui/ui'
import { SELF_DECLARED_LABEL } from '../../domain/freight/profile'
import {
  BOOKING_STATUS_LABELS,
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

/** Class Tailwind cho từng tông màu trạng thái (thiết kế UI v2 mục 3.7). */
export const TONE_CLASSES: Record<BookingStatusTone, string> = {
  amber: 'bg-amber-100 text-amber-800',
  blue: 'bg-blue-100 text-blue-800',
  teal: 'bg-teal-100 text-teal-800',
  green: 'bg-emerald-100 text-emerald-800',
  red: 'bg-red-100 text-red-800',
  gray: 'bg-slate-200 text-slate-600',
}

/** Chip trạng thái chuyến CÓ MÀU — thay chip xám đồng loạt của bản cũ. */
export function BookingStatusChip({ status }: { status: BookingStatus }) {
  return (
    <span className={`rounded-full px-2 py-0.5 text-sm font-medium ${TONE_CLASSES[bookingStatusTone(status)]}`}>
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
    <span className={`rounded-full px-2 py-0.5 text-sm font-medium ${TONE_CLASSES[LOAD_TONES[status]]}`}>
      {LOAD_STATUS_LABELS[status]}
    </span>
  )
}

/** Nhãn tự khai cố định — bắt buộc xuất hiện ở mọi màn hình hồ sơ đối tác (Bản A mục 0.2). */
export function SelfDeclaredNote() {
  return <Notice kind="warn">{SELF_DECLARED_LABEL}</Notice>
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
