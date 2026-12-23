import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cellLocation, counterLabel, effectiveParts, findLocationConflicts, normLocation, type CellDecision } from '../src/shared/inventory/reconcile.ts'

const p = (origin: number | null, where: string, dev: string | null, counter: string, qty: number) =>
  ({ origin_lot_id: origin, location: 'X', count_location: where, device_uid: dev, counter, qty_counted: qty })
const parts = [
  p(1, 'A-01', 'dA', 'An', 5),
  p(1, 'a-01 ', 'dA', 'An', 2), // cùng người cùng ô: cộng
  p(1, 'A-01', 'dB', 'Bình', 6), // khác người cùng ô: đối chiếu
  p(1, 'B-02', 'dB', 'Bình', 3), // khác ô: cộng
  p(2, '', 'dA', 'An', 1),
  p(2, '', 'dA', 'An', 1),
  p(null, 'C-03', 'dB', 'Bình', 1),
]

test('findLocationConflicts: theo luật đã chốt', () => {
  const c = findLocationConflicts(parts)
  assert.equal(c.length, 1)
  assert.equal(c[0].location, 'A-01')
  assert.deepEqual(c[0].counters, [{ device_uid: 'dA', counter: 'An', qty: 7 }, { device_uid: 'dB', counter: 'Bình', qty: 6 }])
  assert.equal(c[0].decision, null)
  assert.equal(normLocation('  kệ   a-01 '), 'KỆ A-01')
  assert.equal(cellLocation({ location: 'K-9', count_location: ' ' }), 'K-9')
})

test('effectiveParts: giữ số một người bỏ phần người kia ở đúng ô; cộng thì giữ cả', () => {
  const keepB: CellDecision = { origin_lot_id: 1, location: 'a-01', decision: 'keep', keep_device: 'dB', devices: ['dA', 'dB'] }
  const eff = effectiveParts(parts, [keepB])
  assert.equal(eff.length, parts.length - 2)
  assert.ok(eff.every((x) => !(x.device_uid === 'dA' && x.origin_lot_id === 1)))
  assert.equal(findLocationConflicts(parts, [keepB])[0].decision, keepB)
  const sum: CellDecision = { ...keepB, decision: 'sum', keep_device: null }
  assert.equal(effectiveParts(parts, [sum]).length, parts.length)
})

test('lựa chọn hết hiệu lực khi có người mới đếm ô đó', () => {
  const keepB: CellDecision = { origin_lot_id: 1, location: 'A-01', decision: 'keep', keep_device: 'dB', devices: ['dA', 'dB'] }
  const more = [...parts, p(1, 'A-01', 'dC', 'Chi', 4)]
  assert.equal(findLocationConflicts(more, [keepB])[0].decision, null)
  assert.equal(effectiveParts(more, [keepB]).length, more.length)
})

test('counterLabel', () => {
  assert.equal(counterLabel({ device_uid: 'x', counter: 'An' }), 'An')
  assert.equal(counterLabel({ device_uid: 'abcd1234', counter: '' }, 'abcd1234'), 'Máy này')
  assert.equal(counterLabel({ device_uid: 'abcd1234', counter: '' }), 'Máy …1234')
  assert.equal(counterLabel({ device_uid: '', counter: '' }), 'Không rõ người đếm')
})

test('partsSummary: ghi tên người đếm khi có', async () => {
  const { partsSummary } = await import('../src/shared/inventory/count-period.ts')
  const c = (where: string, counter: string | null, q: number) => ({ location: '', count_location: where, qty_counted: q, counter })
  assert.equal(partsSummary([c('A-01', 'An', 6), c('A-01', 'Bình', 7), c('B-02', 'Bình', 3)]), 'A-01: 13 (An 6, Bình 7); B-02: 3 (Bình)')
  assert.equal(partsSummary([c('A-01', null, 6)]), 'A-01: 6')
})

test('groupByLocation: a-01 và A-01 là một vị trí', async () => {
  const { groupByLocation, partsSummary } = await import('../src/shared/inventory/count-period.ts')
  const c = (where: string, counter: string | null, q: number) => ({ location: '', count_location: where, qty_counted: q, counter })
  assert.deepEqual(groupByLocation([c('A-01', null, 6), c('a-01 ', null, 7)]), [{ location: 'A-01', qty: 13 }])
  assert.equal(partsSummary([c('A-01', 'An', 6), c('a-01', 'Bình', 7)]), 'A-01: 13 (An 6, Bình 7)')
})
