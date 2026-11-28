// POD (bằng chứng giao hàng) — logic thuần, không DB. T3 của Bản A
// (thiet-ke-lop-trung-gian-giao-tiep-v1.md mục T3): nhà xe nộp POD
// (tối thiểu 1 ảnh + tên người nhận) ở mốc giao hàng, chủ hàng tự xác
// nhận hoặc phản hồi; phản hồi -> chuyến DISPUTED, nhà xe nộp lại.
// Hệ thống chỉ ghi nhận — không phê duyệt thay hai phía. Các hàm ở đây
// khớp 1-1 với guard trong RPC freight_acct_submit_pod /
// freight_acct_confirm_pod / freight_acct_reject_pod của migration.

import type { BookingStatus } from './booking.ts'

export const POD_STATUSES = ['SUBMITTED', 'CONFIRMED', 'REJECTED'] as const
export type PodStatus = (typeof POD_STATUSES)[number]

export const POD_STATUS_LABELS: Record<PodStatus, string> = {
  SUBMITTED: 'Đã nộp — chờ chủ hàng xác nhận',
  CONFIRMED: 'Chủ hàng đã xác nhận',
  REJECTED: 'Chủ hàng phản hồi — cần nộp lại',
}

export interface PodLike {
  status: PodStatus
  submitted_at: string
}

/** POD gần nhất (một chuyến có thể có nhiều lần nộp — nộp lại sau khi bị phản hồi). */
export function latestPod<T extends PodLike>(pods: readonly T[]): T | null {
  let best: T | null = null
  for (const p of pods) {
    if (!best || p.submitted_at > best.submitted_at) best = p
  }
  return best
}

/**
 * Phía nhà xe được nộp (hoặc nộp lại) POD khi:
 * - ARRIVED_DELIVERY: nộp lần đầu, chuyến -> DELIVERED;
 * - DELIVERED và chuyến chưa có POD nào: nộp bổ sung sau mốc giao tay;
 * - DISPUTED và POD gần nhất bị REJECTED: nộp lại, chuyến -> DELIVERED.
 */
export function canSubmitPod(bookingStatus: BookingStatus, latest: PodStatus | null): boolean {
  if (bookingStatus === 'ARRIVED_DELIVERY') return true
  if (bookingStatus === 'DELIVERED') return latest === null
  if (bookingStatus === 'DISPUTED') return latest === 'REJECTED'
  return false
}

/** Chủ hàng được xác nhận / phản hồi khi POD gần nhất đang SUBMITTED và chuyến ở DELIVERED hoặc DISPUTED. */
export function canRespondPod(bookingStatus: BookingStatus, latest: PodStatus | null): boolean {
  return latest === 'SUBMITTED' && (bookingStatus === 'DELIVERED' || bookingStatus === 'DISPUTED')
}

/** Validate đầu vào nộp POD phía client (RPC kiểm lại cùng điều kiện). */
export function validatePodInput(input: { receiverName: string; photoCount: number }): string[] {
  const errs: string[] = []
  if (input.receiverName.trim() === '') errs.push('Cần ghi tên người nhận hàng.')
  if (!Number.isFinite(input.photoCount) || input.photoCount < 1) errs.push('POD cần ít nhất 1 ảnh.')
  return errs
}
