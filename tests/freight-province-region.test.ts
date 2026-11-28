// UI-7 — regionOfProvince (src/domain/freight/provinceRegion.ts): ánh
// xạ tỉnh/thành -> miền cho bộ lọc miền của 2 feed Sàn. Tỉnh là text
// tự do trong app nên so khớp chuẩn hoá nhẹ (giữ dấu) + bỏ tiền tố
// hành chính ("TP.", "Thành phố", "Tỉnh").
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { regionOfProvince } from '../src/domain/freight/provinceRegion.ts'

describe('regionOfProvince — tỉnh đại diện mỗi miền', () => {
  it('Miền Bắc: Hà Nội, Hải Phòng, Quảng Ninh, Lào Cai', () => {
    assert.equal(regionOfProvince('Hà Nội'), 'BAC')
    assert.equal(regionOfProvince('Hải Phòng'), 'BAC')
    assert.equal(regionOfProvince('Quảng Ninh'), 'BAC')
    assert.equal(regionOfProvince('Lào Cai'), 'BAC')
  })

  it('Miền Trung: Đà Nẵng, Huế (cả hai cách gọi), Nghệ An, Đắk Lắk', () => {
    assert.equal(regionOfProvince('Đà Nẵng'), 'TRUNG')
    assert.equal(regionOfProvince('Huế'), 'TRUNG')
    assert.equal(regionOfProvince('Thừa Thiên Huế'), 'TRUNG')
    assert.equal(regionOfProvince('Nghệ An'), 'TRUNG')
    assert.equal(regionOfProvince('Đắk Lắk'), 'TRUNG')
  })

  it('Miền Nam: TP. Hồ Chí Minh, Cần Thơ, Bình Dương, Cà Mau', () => {
    assert.equal(regionOfProvince('TP. Hồ Chí Minh'), 'NAM')
    assert.equal(regionOfProvince('Cần Thơ'), 'NAM')
    assert.equal(regionOfProvince('Bình Dương'), 'NAM')
    assert.equal(regionOfProvince('Cà Mau'), 'NAM')
  })
})

describe('regionOfProvince — chuẩn hoá đầu vào', () => {
  it('không phân biệt hoa thường + khoảng trắng thừa + tiền tố hành chính', () => {
    assert.equal(regionOfProvince('  HÀ   NỘI '), 'BAC')
    assert.equal(regionOfProvince('Thành phố Hồ Chí Minh'), 'NAM')
    assert.equal(regionOfProvince('TP Hồ Chí Minh'), 'NAM')
    assert.equal(regionOfProvince('Tỉnh Bình Dương'), 'NAM')
    assert.equal(regionOfProvince('thành phố đà nẵng'), 'TRUNG')
  })

  it('biến thể Bà Rịa - Vũng Tàu đều về Nam', () => {
    assert.equal(regionOfProvince('Bà Rịa - Vũng Tàu'), 'NAM')
    assert.equal(regionOfProvince('Vũng Tàu'), 'NAM')
  })

  it('tỉnh lạ / rỗng / null -> null', () => {
    assert.equal(regionOfProvince('Tỉnh Không Tồn Tại'), null)
    assert.equal(regionOfProvince(''), null)
    assert.equal(regionOfProvince('   '), null)
    assert.equal(regionOfProvince(null), null)
    assert.equal(regionOfProvince(undefined), null)
  })
})
