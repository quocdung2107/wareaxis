// T4 (Bản A) — đánh giá tham khảo hai phía + GPS mức 2.
// Logic thuần ở src/domain/freight/review.ts và location.ts; các hàm
// khớp guard trong RPC freight_acct_create_review /
// freight_acct_ping_location của migration.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { averageStars, formatRatingSummary, formatStars, starsText, validateReviewInput } from '../src/domain/freight/review.ts'
import {
  distanceMeters,
  formatCoords,
  isTripRunningForLocation,
  isValidCoords,
  mapUrl,
  shouldSendPing,
} from '../src/domain/freight/location.ts'

describe('Đánh giá tham khảo — hiển thị tính trực tiếp từ reviews', () => {
  it('điểm trung bình + tóm tắt kiểu Việt; chưa có đánh giá thì báo rõ', () => {
    assert.equal(averageStars([]), null)
    assert.equal(formatRatingSummary([]), 'Chưa có đánh giá')
    assert.equal(formatRatingSummary([{ stars: 5 }, { stars: 4 }]), '4,5★ (2 đánh giá)')
    assert.equal(formatRatingSummary([{ stars: 5 }]), '5,0★ (1 đánh giá)')
    assert.equal(formatStars(4.25), '4,3')
    assert.equal(averageStars([{ stars: 5 }, { stars: 5 }, { stars: 4 }]), 14 / 3)
  })

  it('starsText vẽ đủ 5 ký tự; validate sao 1..5 nguyên', () => {
    assert.equal(starsText(4), '★★★★☆')
    assert.equal(starsText(5), '★★★★★')
    assert.equal(starsText(0), '☆☆☆☆☆')
    assert.deepEqual(validateReviewInput({ stars: 3 }), [])
    assert.ok(validateReviewInput({ stars: 0 }).length > 0)
    assert.ok(validateReviewInput({ stars: 6 }).length > 0)
    assert.ok(validateReviewInput({ stars: 4.5 }).length > 0)
  })
})

describe('GPS mức 2 — điều kiện chảy vị trí', () => {
  it('chỉ PICKED_UP / IN_TRANSIT mới là đang chạy cho vị trí', () => {
    assert.equal(isTripRunningForLocation('PICKED_UP'), true)
    assert.equal(isTripRunningForLocation('IN_TRANSIT'), true)
    assert.equal(isTripRunningForLocation('BOOKED'), false)
    assert.equal(isTripRunningForLocation('ARRIVED_PICKUP'), false)
    assert.equal(isTripRunningForLocation('ARRIVED_DELIVERY'), false)
    assert.equal(isTripRunningForLocation('DELIVERED'), false)
    assert.equal(isTripRunningForLocation('COMPLETED'), false)
  })

  it('toạ độ hợp lệ theo biên lat/lng; khoảng cách haversine hợp lý', () => {
    assert.equal(isValidCoords({ lat: 10.76, lng: 106.66 }), true)
    assert.equal(isValidCoords({ lat: 91, lng: 0 }), false)
    assert.equal(isValidCoords({ lat: 0, lng: -181 }), false)
    assert.equal(isValidCoords({ lat: Number.NaN, lng: 0 }), false)
    // ~1 km theo kinh độ ở vĩ độ Hà Nội (0.01 độ lng ~ 1.04 km).
    const d = distanceMeters({ lat: 21.0, lng: 105.8 }, { lat: 21.0, lng: 105.81 })
    assert.ok(d > 900 && d < 1200, `khoảng cách lạ: ${d}`)
    assert.equal(distanceMeters({ lat: 1, lng: 1 }, { lat: 1, lng: 1 }), 0)
  })

  it('shouldSendPing: lần đầu gửi ngay; throttle 20 giây; di chuyển >= 50m hoặc nhịp tim 2 phút', () => {
    const base = { lat: 10.0, lng: 106.0 }
    const near = { lat: 10.0001, lng: 106.0 } // ~11 m
    const far = { lat: 10.001, lng: 106.0 } // ~111 m
    assert.equal(shouldSendPing(null, null, 1_000_000, base), true)
    // Mới gửi 5 giây trước, dù đi xa cũng chờ throttle.
    assert.equal(shouldSendPing(995_000, base, 1_000_000, far), false)
    // Sau 25 giây + di chuyển xa -> gửi.
    assert.equal(shouldSendPing(975_000, base, 1_000_000, far), true)
    // Sau 25 giây nhưng gần như đứng yên -> chưa gửi (chờ nhịp tim).
    assert.equal(shouldSendPing(975_000, base, 1_000_000, near), false)
    // Sau 2 phút đứng yên -> nhịp tim.
    assert.equal(shouldSendPing(870_000, base, 1_000_000, near), true)
  })

  it('formatCoords + mapUrl OpenStreetMap', () => {
    assert.equal(formatCoords({ lat: 10.762622, lng: 106.660172 }), '10.762622, 106.660172')
    assert.equal(
      mapUrl({ lat: 10.762622, lng: 106.660172 }),
      'https://www.openstreetmap.org/?mlat=10.762622&mlng=106.660172#map=15/10.762622/106.660172',
    )
  })
})
