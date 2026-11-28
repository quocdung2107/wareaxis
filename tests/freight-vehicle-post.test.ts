// UI-3 — bài đăng xe trống (freight_vehicle_posts).
// Logic thuần ở src/domain/freight/vehiclePost.ts; các hàm khớp guard
// trong RPC freight_acct_create_vehicle_post của migration (Phần 11):
// invalid_route (tỉnh rỗng), invalid_window (to <= from hoặc to đã
// qua), hết hạn lười theo available_to (không trạng thái EXPIRED).
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  formatPostedAgo,
  formatTimeLeft,
  isPostOpen,
  sortVehicleFeed,
  validateVehiclePostInput,
} from '../src/domain/freight/vehiclePost.ts'

const NOW = new Date('2026-11-29T08:00:00.000Z')
const iso = (h: number) => new Date(NOW.getTime() + h * 3_600_000).toISOString()

describe('Bài đăng xe trống — validate đầu vào', () => {
  it('hợp lệ khi đủ tỉnh + cửa sổ giờ ở tương lai', () => {
    assert.deepEqual(
      validateVehiclePostInput(
        { from_province: 'Hà Nội', to_province: 'Hồ Chí Minh', available_from: iso(1), available_to: iso(30) },
        NOW,
      ),
      [],
    )
  })

  it('tỉnh rỗng -> lỗi tuyến (khớp invalid_route)', () => {
    const errs = validateVehiclePostInput(
      { from_province: '  ', to_province: 'Huế', available_from: iso(1), available_to: iso(5) },
      NOW,
    )
    assert.ok(errs.some((e) => e.includes('tỉnh đi và tỉnh đến')))
    const errs2 = validateVehiclePostInput(
      { from_province: 'Huế', to_province: null, available_from: iso(1), available_to: iso(5) },
      NOW,
    )
    assert.ok(errs2.some((e) => e.includes('tỉnh đi và tỉnh đến')))
  })

  it('thiếu giờ / to <= from / to đã qua -> lỗi cửa sổ (khớp invalid_window)', () => {
    assert.ok(
      validateVehiclePostInput({ from_province: 'A', to_province: 'B', available_from: null, available_to: null }, NOW)
        .length > 0,
    )
    const backwards = validateVehiclePostInput(
      { from_province: 'A', to_province: 'B', available_from: iso(5), available_to: iso(5) },
      NOW,
    )
    assert.ok(backwards.some((e) => e.includes('sau giờ bắt đầu')))
    const past = validateVehiclePostInput(
      { from_province: 'A', to_province: 'B', available_from: iso(-5), available_to: iso(-1) },
      NOW,
    )
    assert.ok(past.some((e) => e.includes('đã qua')))
  })
})

describe('Bài đăng xe trống — hiệu lực + sắp xếp feed', () => {
  it('isPostOpen: OPEN + chưa hết hạn mới sống; CLOSED hoặc quá hạn là chết', () => {
    assert.equal(isPostOpen({ status: 'OPEN', available_to: iso(2) }, NOW), true)
    assert.equal(isPostOpen({ status: 'OPEN', available_to: iso(0) }, NOW), true) // đúng biên: to == now vẫn còn
    assert.equal(isPostOpen({ status: 'OPEN', available_to: iso(-0.5) }, NOW), false)
    assert.equal(isPostOpen({ status: 'CLOSED', available_to: iso(2) }, NOW), false)
  })

  it('sortVehicleFeed: available_from tăng dần, không sửa mảng gốc', () => {
    const posts = [
      { id: 'c', available_from: iso(9) },
      { id: 'a', available_from: iso(1) },
      { id: 'b', available_from: iso(5) },
    ]
    const sorted = sortVehicleFeed(posts)
    assert.deepEqual(sorted.map((p) => p.id), ['a', 'b', 'c'])
    assert.deepEqual(posts.map((p) => p.id), ['c', 'a', 'b'])
  })
})

describe('Bài đăng xe trống — nhãn thời gian trên thẻ feed', () => {
  it('formatTimeLeft: phút / giờ / ngày+giờ / hết hạn', () => {
    assert.equal(formatTimeLeft(iso(0.5), NOW), 'Còn 30 phút')
    assert.equal(formatTimeLeft(iso(5), NOW), 'Còn 5 giờ')
    assert.equal(formatTimeLeft(iso(24 + 3), NOW), 'Còn 1 ngày 3 giờ')
    assert.equal(formatTimeLeft(iso(48), NOW), 'Còn 2 ngày')
    assert.equal(formatTimeLeft(iso(-1), NOW), 'Đã hết hạn')
  })

  it('formatPostedAgo: vừa đăng / phút / giờ / ngày trước', () => {
    assert.equal(formatPostedAgo(iso(-0.005), NOW), 'vừa đăng')
    assert.equal(formatPostedAgo(iso(-0.75), NOW), '45 phút trước')
    assert.equal(formatPostedAgo(iso(-3), NOW), '3 giờ trước')
    assert.equal(formatPostedAgo(iso(-50), NOW), '2 ngày trước')
  })
})
