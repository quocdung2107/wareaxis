import { test } from 'node:test'
import assert from 'node:assert/strict'
import { snapshotLines, buildPeriodSheetRows, periodCounts, sumParts, lineStatus, type SnapSource, type CountPart } from '../src/shared/inventory/count-period.ts'
import { planCountSplit, type EditRow, type EditOp, type PickedMap, type CountPartIn } from '../src/shared/inventory/edit.ts'
import { sheetKey } from '../src/shared/inventory/sheet.ts'

const none: PickedMap = new Map()
const base = (): EditRow => ({
  id: 10, lot_id: 10, source_id: 1, source: 'MISA', warehouse: 'W', location: '', sku: 'QX32', description: 'd', category: 'c', uom_raw: 'PCS',
  qty_system: 1200, qty_available: null, qty_damaged: null, qty_hold: null, condition: 'OK', batch_no: 'B1', lot_no: '',
  manuf_date: '', receive_date: '', expiry_date: '',
})
const cpi = (loc: string, qty: number, at: string): CountPartIn => ({ location: '', count_location: loc, qty_counted: qty, counted_at: at })
const toPart = (p: CountPartIn): CountPart => ({ count_period_id: 1, origin_lot_id: 10, location: p.location, count_location: p.count_location, qty_counted: p.qty_counted })

let nid = 100
function apply(rows: EditRow[], ops: EditOp[]): EditRow[] {
  const out = rows.map((r) => ({ ...r }))
  for (const o of ops) {
    if (o.op === 'update') Object.assign(out.find((r) => r.id === o.id)!, o.set)
    else if (o.op === 'insert') out.push({ ...o.row, id: nid, source_id: o.source_id, source: 'MISA', lot_id: nid++, origin_lot_id: o.origin_lot_id })
    else if (o.op === 'delete') out.splice(out.findIndex((r) => r.id === o.id), 1)
  }
  return out
}

function flow(inputs: CountPartIn[]) {
  const before = [base()]
  const snapshot = snapshotLines(before)
  const snapCopy = JSON.stringify(snapshot)
  const plan = planCountSplit(before[0], inputs, before, none)
  assert.ok(plan.ok)
  const after = apply(before, plan.ops)
  const parts = inputs.map(toPart)
  return { snapshot, snapCopy, plan, after, parts }
}

function checkSheet(snapshot: ReturnType<typeof snapshotLines>, parts: CountPart[], current: EditRow[]) {
  const rows = buildPeriodSheetRows(snapshot, parts, current, 1)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].qty_system, 1200)
  const { counts } = periodCounts(rows, parts, true)
  const counted = counts.get(sheetKey(rows[0], true))
  assert.equal(counted, 1200)
  assert.equal(counted! - rows[0].qty_system, 0)
  assert.equal(lineStatus(rows[0].qty_system, parts), 'match')
}

test('luồng: ảnh chụp 1200 -> 3 phần A/B/C -> chốt tách -> ảnh chụp không đổi -> phiếu 1 dòng 1200/1200/lệch 0', () => {
  const { snapshot, snapCopy, plan, after, parts } = flow([cpi('A-01', 500, '1'), cpi('B-02', 600, '2'), cpi('C-03', 100, '3')])
  assert.equal(snapshot.length, 1)
  assert.equal(snapshot[0].qty_system, 1200)
  assert.equal(snapshot[0].location, '')
  assert.equal(plan.over, 0)
  assert.equal(after.length, 3)
  assert.equal(after.reduce((s, r) => s + r.qty_system, 0), 1200)
  assert.deepEqual(after.map((r) => r.location).sort(), ['A-01', 'B-02', 'C-03'])
  assert.equal(JSON.stringify(snapshot), snapCopy) // ảnh chụp không đổi sau chốt
  assert.equal(sumParts(parts).get('1|10'), 1200)
  checkSheet(snapshot, parts, after)
})

test('luồng nạp lại: dòng tồn đã tách/mất, phiếu vẫn lấy từ ảnh chụp -> 1 dòng 1200/1200/lệch 0', () => {
  const { snapshot, parts } = flow([cpi('A-01', 500, '1'), cpi('B-02', 600, '2'), cpi('C-03', 100, '3')])
  checkSheet(snapshot, parts, []) // file mới thay hết dòng tồn
  const reloaded: EditRow[] = [{ ...base(), id: 900, lot_id: 900, qty_system: 7 }] // gốc khác sau nạp lại
  const rows = buildPeriodSheetRows(snapshot, parts, reloaded, 1)
  assert.equal(rows.length, 2)
  assert.equal(rows[0].qty_system, 1200)
  assert.equal(rows[1].out_of_file, true)
})

test('ảnh chụp lại từ dòng đã tách (cùng gốc) vẫn 1 dòng = 1200', () => {
  const { after } = flow([cpi('A-01', 500, '1'), cpi('B-02', 600, '2'), cpi('C-03', 100, '3')])
  const s = snapshotLines(after)
  assert.equal(s.length, 1)
  assert.equal(s[0].qty_system, 1200)
})

test('DEC-0037: phần không vị trí cộng vào phần của chính dòng (vị trí dòng rỗng), không tách', () => {
  const inputs = [cpi('A-01', 500, '1'), cpi('B-02', 500, '2'), cpi('C-03', 100, '3'), cpi('', 60, '4'), cpi('', 40, '5')]
  const { snapshot, plan, after, parts } = flow(inputs)
  assert.equal(plan.over, 0)
  assert.equal(plan.remainder, 100) // 60 + 40 ở dòng gốc
  assert.equal(after.length, 4)
  assert.equal(after.find((r) => r.id === 10)!.qty_system, 100)
  assert.equal(after.find((r) => r.id === 10)!.location, '')
  checkSheet(snapshot, parts, after)
})
