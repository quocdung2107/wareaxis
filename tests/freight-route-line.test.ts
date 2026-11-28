// UI-6 — formatRouteLine (src/domain/freight/load.ts): dòng tuyến rút
// gọn trên thẻ chuyến. Mỗi phía ưu tiên tỉnh, thiếu tỉnh lấy địa chỉ;
// phía trống hẳn thì bỏ (không in "—"); cả hai trống -> "Chưa rõ tuyến".
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { formatRouteLine } from '../src/domain/freight/load.ts'

describe('formatRouteLine — dòng tuyến rút gọn', () => {
  it('cả hai phía có tỉnh: in "Tỉnh đi → Tỉnh đến"', () => {
    assert.equal(
      formatRouteLine('Hồ Chí Minh', '35 Nguyen Chanh', 'Hà Nội', 'Kho Bãi 2'),
      'Hồ Chí Minh → Hà Nội',
    )
  })

  it('thiếu tỉnh thì lấy địa chỉ của phía đó', () => {
    assert.equal(formatRouteLine(null, '35 Nguyen Chanh', 'Hà Nội', null), '35 Nguyen Chanh → Hà Nội')
    assert.equal(formatRouteLine('Hồ Chí Minh', null, null, 'Kho Bãi 2'), 'Hồ Chí Minh → Kho Bãi 2')
    assert.equal(formatRouteLine(null, '35 Nguyen Chanh', null, 'Kho Bãi 2'), '35 Nguyen Chanh → Kho Bãi 2')
  })

  it('chuỗi rỗng / toàn khoảng trắng coi như trống; giá trị dùng được bị cắt khoảng trắng thừa', () => {
    assert.equal(formatRouteLine('  ', '  35 Nguyen Chanh  ', '', null), '35 Nguyen Chanh')
    assert.equal(formatRouteLine(' Hồ Chí Minh ', null, ' Hà Nội ', null), 'Hồ Chí Minh → Hà Nội')
  })

  it('một phía trống hẳn: chỉ in phía còn lại, không có "—" và không có mũi tên', () => {
    assert.equal(formatRouteLine('Hồ Chí Minh', null, null, null), 'Hồ Chí Minh')
    assert.equal(formatRouteLine(null, null, null, 'Kho Bãi 2'), 'Kho Bãi 2')
    assert.equal(formatRouteLine(undefined, undefined, 'Đà Nẵng', undefined), 'Đà Nẵng')
  })

  it('cả hai phía trống: "Chưa rõ tuyến"', () => {
    assert.equal(formatRouteLine(null, null, null, null), 'Chưa rõ tuyến')
    assert.equal(formatRouteLine('', ' ', undefined, ''), 'Chưa rõ tuyến')
  })
})
