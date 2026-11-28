// Ghi nhận cước (freight_records) — logic thuần, không DB. T3 của Bản A
// mục 2.5: hệ thống CHỈ GHI NHẬN — giá chốt đóng băng từ booking, phụ
// phí do một phía đề xuất và chỉ tính vào tổng khi phía CÒN LẠI xác
// nhận, thanh toán ngoài app do một phía đánh dấu + phía còn lại xác
// nhận. Không có bước sàn đối soát/phân xử nào. Các hàm khớp 1-1 với
// RPC freight_acct_*_extra_fee / mark_paid / confirm_payment /
// dispute_record của migration.

export const PAYMENT_STATUSES = ['UNPAID', 'PAID_OUTSIDE', 'DISPUTED_BY_SIDE'] as const
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number]

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  UNPAID: 'Chưa ghi nhận thanh toán',
  PAID_OUTSIDE: 'Đã thanh toán ngoài app',
  DISPUTED_BY_SIDE: 'Đang tranh chấp cước (hai bên tự chốt lại)',
}

/** Một khoản phụ phí trong mảng extra_fees (jsonb) của freight_records. */
export interface ExtraFee {
  label: string
  amount: number
  proposed_by: string
  proposed_side: string | null
  confirmed_by: string | null
  confirmed_at: string | null
  created_at: string
}

/** Tổng phụ phí ĐÃ được xác nhận (chỉ các khoản này tính vào tổng cuối). */
export function confirmedExtrasTotal(fees: readonly ExtraFee[]): number {
  return fees.reduce((sum, f) => (f.confirmed_by ? sum + (Number(f.amount) || 0) : sum), 0)
}

/** Tổng cuối ghi nhận = giá chốt + phụ phí đã xác nhận. Khớp freight_record_final_amount phía SQL. */
export function computeFinalAmount(priceAgreed: number | null | undefined, fees: readonly ExtraFee[]): number {
  return (priceAgreed ?? 0) + confirmedExtrasTotal(fees)
}

/** Các khoản đang chờ phía còn lại xác nhận. */
export function pendingFees(fees: readonly ExtraFee[]): ExtraFee[] {
  return fees.filter((f) => !f.confirmed_by)
}

/** Phía còn lại mới xác nhận được khoản — tự xác nhận khoản của mình bị RPC từ chối (cannot_confirm_own_fee). */
export function canConfirmFee(fee: ExtraFee, me: string): boolean {
  return !fee.confirmed_by && fee.proposed_by !== me
}

/** Chỉ phía đề xuất mới rút được khoản, và chỉ khi chưa ai xác nhận. */
export function canRemoveFee(fee: ExtraFee, me: string): boolean {
  return !fee.confirmed_by && fee.proposed_by === me
}

/** Cước đang tranh chấp thì chặn hoàn thành chuyến (guard trong freight_acct_complete_booking). */
export function recordBlocksCompletion(paymentStatus: PaymentStatus | null): boolean {
  return paymentStatus === 'DISPUTED_BY_SIDE'
}

/** Đã chốt thanh toán xong chưa: một phía đánh dấu + phía còn lại xác nhận. */
export function isPaymentSettled(r: { payment_status: PaymentStatus; confirmed_by: string | null }): boolean {
  return r.payment_status === 'PAID_OUTSIDE' && !!r.confirmed_by
}
