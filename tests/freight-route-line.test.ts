// UI-6 — formatRouteLine (src/domain/freight/load.ts): dòng tuyến rút
// gọn trên thẻ chuyến. Mỗi phía ưu tiên tỉnh, thiếu tỉnh lấy địa chỉ;
// phía trống hẳn thì bỏ (không in "—"); cả hai trống -> "Chưa rõ tuyến".
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { formatPickupShort, formatRouteLine } from '../src/domain/freight/load.ts'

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

describe('formatPickupShort — giờ lấy hàng rút gọn (UI-7)', () => {
  // now cố định: 29/11/2026 09:30 giờ địa phương của máy chạy test.
  const now = new Date(2026, 10, 29, 9, 30)
  const iso = (d: Date) => d.toISOString()

  it('cùng ngày -> "Hôm nay · HH:mm"', () => {
    assert.equal(formatPickupShort(iso(new Date(2026, 10, 29, 14, 0)), now), 'Hôm nay · 14:00')
    assert.equal(formatPickupShort(iso(new Date(2026, 10, 29, 8, 5)), now), 'Hôm nay · 08:05')
  })

  it('ngày mai -> "Ngày mai · HH:mm" (kể cả khi chỉ cách vài giờ)', () => {
    assert.equal(formatPickupShort(iso(new Date(2026, 10, 30, 0, 15)), now), 'Ngày mai · 00:15')
  })

  it('ngày khác -> "dd/MM · HH:mm"', () => {
    assert.equal(formatPickupShort(iso(new Date(2026, 11, 2, 14, 0)), now), '02/12 · 14:00')
    assert.equal(formatPickupShort(iso(new Date(2026, 10, 28, 14, 0)), now), '28/11 · 14:00')
  })

  it('rỗng / không parse được -> "—"', () => {
    assert.equal(formatPickupShort(null, now), '—')
    assert.equal(formatPickupShort(undefined, now), '—')
    assert.equal(formatPickupShort('', now), '—')
    assert.equal(formatPickupShort('không-phải-ngày', now), '—')
  })
})
