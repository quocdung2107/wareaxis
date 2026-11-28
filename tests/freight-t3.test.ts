// T3 (Bản A) — POD + ghi nhận cước + guard hoàn thành chuyến.
// Logic thuần ở src/domain/freight/pod.ts, record.ts và guard trong
// booking.ts; các hàm này khớp 1-1 với RPC freight_acct_* của migration
// (submit_pod / confirm_pod / reject_pod / complete_booking / *_fee /
// mark_paid / confirm_payment / dispute_record).
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { canRespondPod, canSubmitPod, latestPod, validatePodInput, type PodStatus } from '../src/domain/freight/pod.ts'
import {
  canConfirmFee,
  canRemoveFee,
  computeFinalAmount,
  confirmedExtrasTotal,
  isPaymentSettled,
  pendingFees,
  recordBlocksCompletion,
  type ExtraFee,
} from '../src/domain/freight/record.ts'
import { bookingActionsFor, canCompleteBooking, completionBlockReason } from '../src/domain/freight/booking.ts'

const fee = (over: Partial<ExtraFee>): ExtraFee => ({
  label: 'Chờ hàng',
  amount: 200_000,
  proposed_by: 'carrier-1',
  proposed_side: 'CARRIER',
  confirmed_by: null,
  confirmed_at: null,
  created_at: '2026-11-28T10:00:00Z',
  ...over,
})

describe('POD — điều kiện nộp / xác nhận', () => {
  it('nộp lần đầu ở ARRIVED_DELIVERY; nộp bổ sung ở DELIVERED khi chưa có POD', () => {
    assert.equal(canSubmitPod('ARRIVED_DELIVERY', null), true)
    assert.equal(canSubmitPod('DELIVERED', null), true)
    assert.equal(canSubmitPod('DELIVERED', 'SUBMITTED'), false)
    assert.equal(canSubmitPod('DELIVERED', 'CONFIRMED'), false)
    assert.equal(canSubmitPod('IN_TRANSIT', null), false)
    assert.equal(canSubmitPod('POD_CONFIRMED', 'CONFIRMED'), false)
  })

  it('nộp lại chỉ khi chuyến DISPUTED vì POD bị phản hồi', () => {
    assert.equal(canSubmitPod('DISPUTED', 'REJECTED'), true)
    assert.equal(canSubmitPod('DISPUTED', 'SUBMITTED'), false)
    assert.equal(canSubmitPod('DISPUTED', null), false)
  })

  it('chủ hàng phản hồi/xác nhận chỉ khi POD đang SUBMITTED và chuyến ở DELIVERED/DISPUTED', () => {
    assert.equal(canRespondPod('DELIVERED', 'SUBMITTED'), true)
    assert.equal(canRespondPod('DISPUTED', 'SUBMITTED'), true)
    assert.equal(canRespondPod('DELIVERED', 'CONFIRMED'), false)
    assert.equal(canRespondPod('DELIVERED', null), false)
    assert.equal(canRespondPod('ARRIVED_DELIVERY', 'SUBMITTED'), false)
  })

  it('latestPod lấy bản nộp mới nhất; validate bắt buộc tên người nhận + >= 1 ảnh', () => {
    const pods: { status: PodStatus; submitted_at: string }[] = [
      { status: 'REJECTED', submitted_at: '2026-11-28T09:00:00Z' },
      { status: 'SUBMITTED', submitted_at: '2026-11-28T11:00:00Z' },
      { status: 'CONFIRMED', submitted_at: '2026-11-28T10:00:00Z' },
    ]
    assert.equal(latestPod(pods)?.status, 'SUBMITTED')
    assert.equal(latestPod([]), null)
    assert.deepEqual(validatePodInput({ receiverName: 'Anh Tuấn', photoCount: 2 }), [])
    assert.ok(validatePodInput({ receiverName: '  ', photoCount: 1 }).length > 0)
    assert.ok(validatePodInput({ receiverName: 'Anh Tuấn', photoCount: 0 }).length > 0)
  })
})

describe('Ghi nhận cước — phụ phí hai phía xác nhận', () => {
  it('chỉ phụ phí ĐÃ xác nhận mới vào tổng cuối', () => {
    const fees = [fee({}), fee({ amount: 300_000, confirmed_by: 'shipper-1' }), fee({ amount: 50_000 })]
    assert.equal(confirmedExtrasTotal(fees), 300_000)
    assert.equal(computeFinalAmount(5_000_000, fees), 5_300_000)
    assert.equal(computeFinalAmount(null, fees), 300_000)
    assert.equal(pendingFees(fees).length, 2)
  })

  it('không tự xác nhận / không rút khoản của người khác; khoản đã xác nhận không rút được', () => {
    const mine = fee({ proposed_by: 'me' })
    const theirs = fee({ proposed_by: 'them' })
    assert.equal(canConfirmFee(mine, 'me'), false)
    assert.equal(canConfirmFee(theirs, 'me'), true)
    assert.equal(canConfirmFee(fee({ confirmed_by: 'me' }), 'them'), false)
    assert.equal(canRemoveFee(mine, 'me'), true)
    assert.equal(canRemoveFee(theirs, 'me'), false)
    assert.equal(canRemoveFee(fee({ proposed_by: 'me', confirmed_by: 'them' }), 'me'), false)
  })

  it('thanh toán chốt khi một phía đánh dấu + phía còn lại xác nhận; tranh chấp cước chặn hoàn thành', () => {
    assert.equal(isPaymentSettled({ payment_status: 'PAID_OUTSIDE', confirmed_by: 'them' }), true)
    assert.equal(isPaymentSettled({ payment_status: 'PAID_OUTSIDE', confirmed_by: null }), false)
    assert.equal(isPaymentSettled({ payment_status: 'UNPAID', confirmed_by: null }), false)
    assert.equal(recordBlocksCompletion('DISPUTED_BY_SIDE'), true)
    assert.equal(recordBlocksCompletion('PAID_OUTSIDE'), false)
    assert.equal(recordBlocksCompletion(null), false)
  })
})

describe('Nút hành động generic — POD_CONFIRMED chỉ qua panel POD (bản sửa luồng T4)', () => {
  it('DELIVERED phía chủ hàng: không còn nút Xác nhận POD generic, vẫn còn Hoàn thành + Tranh chấp', () => {
    const tos = bookingActionsFor('DELIVERED', 'SHIPPER').map((a) => a.to)
    assert.ok(!tos.includes('POD_CONFIRMED'))
    assert.ok(tos.includes('COMPLETED'))
    assert.ok(tos.includes('DISPUTED'))
  })

  it('POD_CONFIRMED phía chủ hàng: vẫn hoàn thành được', () => {
    const tos = bookingActionsFor('POD_CONFIRMED', 'SHIPPER').map((a) => a.to)
    assert.ok(tos.includes('COMPLETED'))
    assert.ok(!tos.includes('POD_CONFIRMED'))
  })

  it('DISPUTED phía chủ hàng: không nút POD_CONFIRMED generic (xác nhận lại qua panel POD)', () => {
    const tos = bookingActionsFor('DISPUTED', 'SHIPPER').map((a) => a.to)
    assert.ok(!tos.includes('POD_CONFIRMED'))
    assert.ok(tos.includes('COMPLETED'))
  })
})

describe('Guard hoàn thành chuyến (T3) — khớp freight_acct_complete_booking', () => {
  it('chưa có POD: giữ đường T1 (DELIVERED/POD_CONFIRMED/DISPUTED -> COMPLETED cho chủ hàng)', () => {
    assert.equal(completionBlockReason(null, null), null)
    assert.equal(canCompleteBooking('DELIVERED', 'SHIPPER', null, null), true)
    assert.equal(canCompleteBooking('DISPUTED', 'SHIPPER', null, 'UNPAID'), true)
    // Phía nhà xe không tự hoàn thành được kể cả khi không vướng guard.
    assert.equal(canCompleteBooking('DELIVERED', 'CARRIER', null, null), false)
  })

  it('đã có POD: POD phải CONFIRMED mới hoàn thành', () => {
    assert.equal(completionBlockReason('SUBMITTED', null), 'pod_not_confirmed')
    assert.equal(completionBlockReason('REJECTED', null), 'pod_not_confirmed')
    assert.equal(completionBlockReason('CONFIRMED', null), null)
    assert.equal(canCompleteBooking('POD_CONFIRMED', 'SHIPPER', 'CONFIRMED', null), true)
    assert.equal(canCompleteBooking('DELIVERED', 'SHIPPER', 'SUBMITTED', null), false)
    assert.equal(canCompleteBooking('DISPUTED', 'SHIPPER', 'REJECTED', null), false)
  })

  it('cước đang tranh chấp chặn hoàn thành kể cả khi POD đã xác nhận', () => {
    assert.equal(completionBlockReason('CONFIRMED', 'DISPUTED_BY_SIDE'), 'record_disputed')
    assert.equal(canCompleteBooking('POD_CONFIRMED', 'SHIPPER', 'CONFIRMED', 'DISPUTED_BY_SIDE'), false)
    assert.equal(canCompleteBooking('POD_CONFIRMED', 'SHIPPER', 'CONFIRMED', 'PAID_OUTSIDE'), true)
    // POD chưa xác nhận được ưu tiên báo trước tranh chấp cước.
    assert.equal(completionBlockReason('SUBMITTED', 'DISPUTED_BY_SIDE'), 'pod_not_confirmed')
  })
})
