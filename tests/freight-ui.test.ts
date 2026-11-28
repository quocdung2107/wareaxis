// UI v2 (đợt UI-1/UI-2) — logic thuần phục vụ trình bày Sàn vận tải:
// nhóm lọc "Chuyến của tôi" (bookingFilterGroup) và tông màu chip trạng
// thái (bookingStatusTone) trong src/domain/freight/booking.ts. Quy tắc
// nhóm khớp thiết kế UI v2 mục 3.4: "Cần xử lý" = việc chờ CHÍNH phía
// đang xem; chuyến hoàn thành / đã huỷ tách riêng hẳn.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  BOOKING_STATUSES,
  bookingFilterGroup,
  bookingProgressStep,
  bookingStatusTone,
  type BookingSide,
} from '../src/domain/freight/booking.ts'

describe('bookingFilterGroup — nhóm lọc theo phía đang xem', () => {
  it('COMPLETED luôn là hoanthanh; CANCELLED/DECLINED luôn là dahuy (mọi phía)', () => {
    for (const side of ['SHIPPER', 'CARRIER', 'DRIVER'] as BookingSide[]) {
      assert.equal(bookingFilterGroup('COMPLETED', side, null), 'hoanthanh')
      assert.equal(bookingFilterGroup('CANCELLED', side, null), 'dahuy')
      assert.equal(bookingFilterGroup('DECLINED', side, null), 'dahuy')
    }
  })

  it('DISPUTED là canxuly cho cả hai phía', () => {
    assert.equal(bookingFilterGroup('DISPUTED', 'SHIPPER', 'CONFIRMED'), 'canxuly')
    assert.equal(bookingFilterGroup('DISPUTED', 'CARRIER', null), 'canxuly')
    assert.equal(bookingFilterGroup('DISPUTED', 'DRIVER', null), 'canxuly')
  })

  it('PENDING_CONFIRM: nhà xe chờ trả lời chỉ định -> canxuly; chủ hàng đang chờ -> dangchay', () => {
    assert.equal(bookingFilterGroup('PENDING_CONFIRM', 'CARRIER', null), 'canxuly')
    assert.equal(bookingFilterGroup('PENDING_CONFIRM', 'SHIPPER', null), 'dangchay')
    // Tài xế không trả lời chỉ định được (máy trạng thái chỉ cho CARRIER).
    assert.equal(bookingFilterGroup('PENDING_CONFIRM', 'DRIVER', null), 'dangchay')
  })

  it('POD_CONFIRMED: chủ hàng chờ bấm Hoàn thành -> canxuly; phía nhà xe -> dangchay', () => {
    assert.equal(bookingFilterGroup('POD_CONFIRMED', 'SHIPPER', 'CONFIRMED'), 'canxuly')
    assert.equal(bookingFilterGroup('POD_CONFIRMED', 'CARRIER', 'CONFIRMED'), 'dangchay')
    assert.equal(bookingFilterGroup('POD_CONFIRMED', 'DRIVER', 'CONFIRMED'), 'dangchay')
  })

  it('DELIVERED: chủ hàng + POD đang SUBMITTED -> canxuly (chờ xác nhận POD); các trường hợp còn lại dangchay', () => {
    assert.equal(bookingFilterGroup('DELIVERED', 'SHIPPER', 'SUBMITTED'), 'canxuly')
    assert.equal(bookingFilterGroup('DELIVERED', 'SHIPPER', null), 'dangchay')
    assert.equal(bookingFilterGroup('DELIVERED', 'SHIPPER', 'CONFIRMED'), 'dangchay')
    assert.equal(bookingFilterGroup('DELIVERED', 'SHIPPER', 'REJECTED'), 'dangchay')
    assert.equal(bookingFilterGroup('DELIVERED', 'CARRIER', 'SUBMITTED'), 'dangchay')
    assert.equal(bookingFilterGroup('DELIVERED', 'DRIVER', 'SUBMITTED'), 'dangchay')
  })

  it('mọi trạng thái vận hành còn lại đều là dangchay cho cả hai phía', () => {
    for (const s of ['BOOKED', 'ARRIVED_PICKUP', 'PICKED_UP', 'IN_TRANSIT', 'ARRIVED_DELIVERY'] as const) {
      assert.equal(bookingFilterGroup(s, 'SHIPPER', null), 'dangchay', s)
      assert.equal(bookingFilterGroup(s, 'CARRIER', null), 'dangchay', s)
    }
  })

  it('mọi trạng thái đều rơi vào đúng một nhóm (không lọt)', () => {
    const groups = new Set(['canxuly', 'dangchay', 'hoanthanh', 'dahuy'])
    for (const s of BOOKING_STATUSES) {
      for (const side of ['SHIPPER', 'CARRIER', 'DRIVER'] as BookingSide[]) {
        assert.ok(groups.has(bookingFilterGroup(s, side, 'SUBMITTED')), `${s}/${side}`)
      }
    }
  })
})

describe('bookingStatusTone — đủ 6 nhóm màu theo thiết kế mục 3.7', () => {
  it('ánh xạ từng trạng thái sang đúng tông', () => {
    assert.equal(bookingStatusTone('PENDING_CONFIRM'), 'amber')
    for (const s of ['BOOKED', 'ARRIVED_PICKUP', 'PICKED_UP', 'IN_TRANSIT'] as const) {
      assert.equal(bookingStatusTone(s), 'blue', s)
    }
    for (const s of ['ARRIVED_DELIVERY', 'DELIVERED'] as const) {
      assert.equal(bookingStatusTone(s), 'teal', s)
    }
    for (const s of ['POD_CONFIRMED', 'COMPLETED'] as const) {
      assert.equal(bookingStatusTone(s), 'green', s)
    }
    assert.equal(bookingStatusTone('DISPUTED'), 'red')
    for (const s of ['CANCELLED', 'DECLINED'] as const) {
      assert.equal(bookingStatusTone(s), 'gray', s)
    }
  })

  it('mọi trạng thái đều có tông thuộc 6 nhóm', () => {
    const tones = new Set(['amber', 'blue', 'teal', 'green', 'red', 'gray'])
    for (const s of BOOKING_STATUSES) assert.ok(tones.has(bookingStatusTone(s)), s)
  })
})

describe('bookingProgressStep — số mốc đã hoàn thành trên thanh tiến trình 6 mốc (UI-5)', () => {
  it('ánh xạ từng trạng thái sang đúng số mốc', () => {
    assert.equal(bookingProgressStep('PENDING_CONFIRM'), 0)
    assert.equal(bookingProgressStep('BOOKED'), 1)
    assert.equal(bookingProgressStep('ARRIVED_PICKUP'), 1)
    assert.equal(bookingProgressStep('PICKED_UP'), 2)
    assert.equal(bookingProgressStep('IN_TRANSIT'), 2)
    assert.equal(bookingProgressStep('ARRIVED_DELIVERY'), 3)
    assert.equal(bookingProgressStep('DELIVERED'), 4)
    assert.equal(bookingProgressStep('POD_CONFIRMED'), 5)
    assert.equal(bookingProgressStep('COMPLETED'), 6)
    // Tranh chấp đóng băng ở mốc đã giao hàng.
    assert.equal(bookingProgressStep('DISPUTED'), 4)
    // Huỷ / từ chối: không mốc nào hoàn thành.
    assert.equal(bookingProgressStep('CANCELLED'), 0)
    assert.equal(bookingProgressStep('DECLINED'), 0)
  })

  it('mọi trạng thái đều cho số mốc trong khoảng 0..6', () => {
    for (const s of BOOKING_STATUSES) {
      const n = bookingProgressStep(s)
      assert.ok(Number.isInteger(n) && n >= 0 && n <= 6, s)
    }
  })
})
