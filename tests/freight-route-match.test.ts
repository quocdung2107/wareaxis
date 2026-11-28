// UI-4 — khớp tuyến (hành lang hai chiều) cho 2 bộ lọc nhanh của Sàn:
// "⚡ Khớp tuyến của tôi" (feed Tìm xe, phía Nhà xe) và "⚡ Khớp với tải
// của tôi" (feed Tìm hàng, phía Chủ hàng). Logic thuần ở
// src/domain/freight/routeMatch.ts. KHÔNG xét loại xe (text tự do).
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  corridorsMatch,
  loadMatchesRoutes,
  normalizeProvince,
  postMatchesLoads,
} from '../src/domain/freight/routeMatch.ts'

describe('normalizeProvince — chuẩn hoá nhẹ, giữ dấu', () => {
  it('trim + lowercase + gộp khoảng trắng, giữ nguyên dấu tiếng Việt', () => {
    assert.equal(normalizeProvince('  Hồ   Chí Minh '), 'hồ chí minh')
    assert.equal(normalizeProvince('HÀ NỘI'), 'hà nội')
    assert.equal(normalizeProvince('Đà Nẵng'), 'đà nẵng')
  })

  it('null/undefined/rỗng -> chuỗi rỗng', () => {
    assert.equal(normalizeProvince(null), '')
    assert.equal(normalizeProvince(undefined), '')
    assert.equal(normalizeProvince('   '), '')
  })
})

describe('corridorsMatch — hành lang hai chiều', () => {
  it('cùng chiều thì khớp', () => {
    assert.equal(corridorsMatch('Hà Nội', 'Hồ Chí Minh', 'Hà Nội', 'Hồ Chí Minh'), true)
  })

  it('ngược chiều (xe quay đầu) vẫn khớp', () => {
    assert.equal(corridorsMatch('Hà Nội', 'Hồ Chí Minh', 'Hồ Chí Minh', 'Hà Nội'), true)
  })

  it('khác một đầu thì không khớp', () => {
    assert.equal(corridorsMatch('Hà Nội', 'Hồ Chí Minh', 'Hà Nội', 'Đà Nẵng'), false)
    assert.equal(corridorsMatch('Hà Nội', 'Hồ Chí Minh', 'Hải Phòng', 'Hà Nội'), false)
  })

  it('chênh hoa thường/khoảng trắng vẫn khớp nhờ normalize', () => {
    assert.equal(corridorsMatch('  hà   nội ', 'HỒ CHÍ MINH', 'Hà Nội', 'Hồ Chí Minh'), true)
  })

  it('thiếu tỉnh ở bất kỳ đầu nào -> không khớp', () => {
    assert.equal(corridorsMatch(null, 'Hồ Chí Minh', 'Hà Nội', 'Hồ Chí Minh'), false)
    assert.equal(corridorsMatch('Hà Nội', '', 'Hà Nội', 'Hồ Chí Minh'), false)
    assert.equal(corridorsMatch('Hà Nội', 'Hồ Chí Minh', null, null), false)
  })
})

describe('loadMatchesRoutes — tải khớp tuyến nhà xe đã khai', () => {
  const routes = [
    { from_province: 'Hà Nội', to_province: 'Hồ Chí Minh' },
    { from_province: 'Đà Nẵng', to_province: 'Huế' },
  ]

  it('khớp cùng chiều với một tuyến trong danh sách', () => {
    assert.equal(loadMatchesRoutes({ pickup_province: 'Đà Nẵng', delivery_province: 'Huế' }, routes), true)
  })

  it('khớp ngược chiều (tải chiều về trên hành lang đã khai)', () => {
    assert.equal(loadMatchesRoutes({ pickup_province: 'Hồ Chí Minh', delivery_province: 'Hà Nội' }, routes), true)
  })

  it('không tuyến nào khớp -> false', () => {
    assert.equal(loadMatchesRoutes({ pickup_province: 'Cần Thơ', delivery_province: 'An Giang' }, routes), false)
  })

  it('danh sách tuyến rỗng -> false', () => {
    assert.equal(loadMatchesRoutes({ pickup_province: 'Hà Nội', delivery_province: 'Hồ Chí Minh' }, []), false)
  })

  it('tải thiếu tỉnh -> false', () => {
    assert.equal(loadMatchesRoutes({ pickup_province: null, delivery_province: 'Hà Nội' }, routes), false)
  })
})

describe('postMatchesLoads — bài xe trống khớp tải đang mở', () => {
  const loads = [
    { pickup_province: 'Hà Nội', delivery_province: 'Hồ Chí Minh' },
    { pickup_province: 'Bình Dương', delivery_province: null },
  ]

  it('khớp cùng chiều với một tải', () => {
    assert.equal(postMatchesLoads({ from_province: 'Hà Nội', to_province: 'Hồ Chí Minh' }, loads), true)
  })

  it('khớp ngược chiều (xe trống chiều về)', () => {
    assert.equal(postMatchesLoads({ from_province: 'Hồ Chí Minh', to_province: 'Hà Nội' }, loads), true)
  })

  it('không tải nào khớp -> false; danh sách tải rỗng -> false', () => {
    assert.equal(postMatchesLoads({ from_province: 'Huế', to_province: 'Quảng Nam' }, loads), false)
    assert.equal(postMatchesLoads({ from_province: 'Hà Nội', to_province: 'Hồ Chí Minh' }, []), false)
  })

  it('tải thiếu tỉnh bị bỏ qua, không làm sai kết quả', () => {
    assert.equal(postMatchesLoads({ from_province: 'Bình Dương', to_province: 'Hà Nội' }, loads), false)
  })
})
