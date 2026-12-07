import { test } from 'node:test'
import assert from 'node:assert/strict'
import { snapshotLines, partLocation, sumParts, groupByLocation, lineStatus, type SnapSource, type CountPart } from '../src/shared/inventory/count-period.ts'
import { planCountSplit, rowEstimate, type EditRow, type EditOp, type PickedMap, type CountPartIn } from '../src/shared/inventory/edit.ts'

const src = (o: Partial<SnapSource> = {}): SnapSource => ({
  lot_id: 1, origin_lot_id: null, sku: 'S1', description: 'd', uom_raw: 'PCS', warehouse: 'W', category: 'c', location: '',
  batch_no: 'B', manuf_date: '', receive_date: '', expiry_date: '', condition: 'OK', qty_system: 100, ...o,
})

test('snapshotLines: nguồn chưa tách -> mỗi dòng 1 dòng ảnh chụp', () => {
  const s = snapshotLines([src({ lot_id: 1 }), src({ lot_id: 2, sku: 'S2', qty_system: 5 })])
  assert.equal(s.length, 2)
  assert.deepEqual(s.map((x) => x.qty_system), [100, 5])
  assert.deepEqual(s.map((x) => x.origin_lot_id), [1, 2])
})

test('snapshotLines: 3 dòng cùng gốc -> 1 dòng, SL = tổng, thuộc tính theo dòng gốc', () => {
  const s = snapshotLines([
    src({ lot_id: 11, origin_lot_id: 10, location: 'B-02', qty_system: 600 }),
    src({ lot_id: 10, location: 'A-01', qty_system: 500 }),
    src({ lot_id: 12, origin_lot_id: 10, location: 'C-03', qty_system: 100 }),
  ])
  assert.equal(s.length, 1)
  assert.equal(s[0].qty_system, 1200)
  assert.equal(s[0].location, 'A-01')
  assert.equal(s[0].origin_lot_id, 10)
})

test('snapshotLines: không còn dòng gốc -> lấy dòng đầu', () => {
  const s = snapshotLines([src({ lot_id: 11, origin_lot_id: 10, location: 'B-02', qty_system: 6 }), src({ lot_id: 12, origin_lot_id: 10, location: 'C-03', qty_system: 4 })])
  assert.equal(s.length, 1)
  assert.equal(s[0].location, 'B-02')
  assert.equal(s[0].qty_system, 10)
})

const part = (location: string, count_location: string | null, qty: number): CountPart => ({ count_period_id: 1, origin_lot_id: 7, location, count_location, qty_counted: qty })

test('partLocation / sumParts / groupByLocation', () => {
  assert.equal(partLocation({ location: 'X', count_location: ' A-01 ' }), 'A-01')
  assert.equal(partLocation({ location: ' X ', count_location: '  ' }), 'X')
  assert.equal(partLocation({ location: '', count_location: null }), '')
  const parts = [part('', 'A-01', 500), part('', 'B-02', 600), part('', 'C-03', 100)]
  assert.equal(sumParts(parts).get('1|7'), 1200)
  assert.equal(lineStatus(1200, parts), 'match')
  assert.deepEqual(groupByLocation([part('', 'A-01', 300), part('', 'A-01', 200)]), [{ location: 'A-01', qty: 500 }])
  assert.deepEqual(groupByLocation([part('', null, 5), part('', '', 7), part('', 'A', 1)]), [{ location: '', qty: 12 }, { location: 'A', qty: 1 }])
})

test('sumParts tách theo kỳ và gốc', () => {
  const m = sumParts([part('', 'A', 1), { ...part('', 'A', 2), count_period_id: 2 }, { ...part('', 'A', 4), origin_lot_id: 8 }])
  assert.equal(m.size, 3)
})

test('lineStatus', () => {
  assert.equal(lineStatus(100, []), 'unchecked')
  assert.equal(lineStatus(100, [{ qty_counted: 90 }]), 'diff')
  assert.equal(lineStatus(100, [{ qty_counted: 60 }, { qty_counted: 40 }]), 'match')
  assert.equal(lineStatus(0, [{ qty_counted: 3 }]), 'diff') // dòng ngoài file
  assert.equal(lineStatus(0, []), 'unchecked')
})

// ---- planCountSplit ----
let nid = 100
const row = (o: Partial<EditRow> = {}): EditRow => ({
  id: nid, lot_id: nid++, source_id: 1, source: 'A', warehouse: 'W', location: '', sku: 'S1', description: 'd', category: 'c', uom_raw: 'PCS',
  qty_system: 1200, qty_available: null, qty_damaged: null, qty_hold: null, condition: 'OK', batch_no: 'B1', lot_no: '',
  manuf_date: '', receive_date: '', expiry_date: '', ...o,
})
const cp = (loc: string, qty: number, at = '2026-12-01 10:00'): CountPartIn => ({ location: '', count_location: loc, qty_counted: qty, counted_at: at })
const none: PickedMap = new Map()
function apply(rows: EditRow[], ops: EditOp[]): EditRow[] {
  const out = rows.map((r) => ({ ...r }))
  for (const o of ops) {
    if (o.op === 'update') Object.assign(out.find((r) => r.id === o.id)!, o.set)
    else if (o.op === 'insert') out.push({ ...o.row, id: nid, source_id: o.source_id, source: 'A', lot_id: nid++, origin_lot_id: o.origin_lot_id })
    else if (o.op === 'delete') out.splice(out.findIndex((r) => r.id === o.id), 1)
  }
  return out
}
const okPlan = (p: ReturnType<typeof planCountSplit>) => { assert.ok(p.ok, p.ok ? '' : p.error); return p as Extract<typeof p, { ok: true }> }
const sum = (rows: EditRow[], p: PickedMap) => rows.reduce((s, r) => s + rowEstimate(r, p), 0)

test('planCountSplit (a): đếm = tồn, 3 vị trí khác gốc', () => {
  const base = row()
  const p = okPlan(planCountSplit(base, [cp('A-01', 500), cp('B-02', 600), cp('C-03', 100)], [base], none))
  assert.equal(p.over, 0)
  assert.equal(p.remainder, 0)
  assert.equal(p.ops.filter((o) => o.op === 'insert').length, 2)
  const upd = p.ops[0] as Extract<EditOp, { op: 'update' }>
  assert.equal(upd.id, base.id)
  assert.equal(upd.set.location, 'A-01')
  const rows = apply([base], p.ops)
  assert.equal(sum(rows, none), 1200)
  assert.equal(rows[0].lot_id, base.lot_id)
  for (const o of p.ops) if (o.op === 'insert') assert.equal(o.origin_lot_id, base.lot_id)
})

test('planCountSplit (b): đếm < tồn -> dòng gốc giữ vị trí với SL còn lại', () => {
  const base = row({ location: 'Z-09' })
  const p = okPlan(planCountSplit(base, [cp('A-01', 500), cp('B-02', 100)], [base], none))
  assert.equal(p.remainder, 600)
  assert.equal(p.over, 0)
  const rows = apply([base], p.ops)
  assert.equal(rows[0].location, 'Z-09')
  assert.equal(rows[0].qty_system, 600)
  assert.equal(rows.length, 3)
  assert.equal(sum(rows, none), 1200)
})

test('planCountSplit (c): đếm > tồn -> không tăng tồn, phần muộn nhất bị giảm', () => {
  const base = row({ qty_system: 1000, location: 'Z-09' })
  const p = okPlan(planCountSplit(base, [cp('A-01', 500, '2026-12-01 10:00'), cp('B-02', 400, '2026-12-01 11:00'), cp('C-03', 300, '2026-12-01 12:00')], [base], none))
  assert.equal(p.over, 200)
  assert.equal(p.remainder, 0)
  const rows = apply([base], p.ops)
  assert.equal(sum(rows, none), 1000)
  assert.deepEqual(rows.map((r) => [r.location, r.qty_system]), [['A-01', 500], ['B-02', 400], ['C-03', 100]])
})

test('planCountSplit (c2): phần được 0 thì bỏ; phần ở vị trí gốc được ưu tiên', () => {
  const base = row({ qty_system: 100, location: 'Z-09' })
  const p = okPlan(planCountSplit(base, [cp('A-01', 50, '2026-12-01 10:00'), cp('Z-09', 80, '2026-12-01 11:00'), cp('B-02', 30, '2026-12-01 12:00')], [base], none))
  assert.equal(p.over, 60)
  const rows = apply([base], p.ops)
  assert.deepEqual(rows.map((r) => [r.location, r.qty_system]), [['Z-09', 80], ['A-01', 20]])
})

test('planCountSplit (d): mọi phần ở vị trí gốc/bỏ trống -> ops rỗng', () => {
  const base = row({ location: '' })
  assert.deepEqual(okPlan(planCountSplit(base, [cp('', 700), cp('', 500)], [base], none)).ops, [])
  const b2 = row({ location: 'A-01' })
  assert.deepEqual(okPlan(planCountSplit(b2, [{ location: 'A-01', count_location: '', qty_counted: 5, counted_at: 'x' }], [b2], none)).ops, [])
})

test('planCountSplit (e): chốt lần 2 cộng vào dòng cùng gốc, không insert', () => {
  const base = row({ qty_system: 700 })
  const first = okPlan(planCountSplit(base, [cp('A-01', 300), cp('B-02', 400)], [base], none))
  const rows = apply([base], first.ops) // base -> A-01 300, dòng mới B-02 400 (cùng gốc)
  const second = okPlan(planCountSplit({ ...rows[0], qty_system: 350 }, [cp('B-02', 50)], rows, none))
  assert.equal(second.ops.filter((o) => o.op === 'insert').length, 0)
  const tgt = second.ops.find((o) => o.op === 'update' && o.id !== rows[0].id) as Extract<EditOp, { op: 'update' }>
  assert.equal(tgt.set.qty_system, 450)
})

test('planCountSplit (f): có picks ở dòng gốc, tồn ước tính đúng', () => {
  const base = row({ qty_system: 1200 })
  const picked: PickedMap = new Map([[base.lot_id!, 200]]) // tồn ước tính 1000
  const p = okPlan(planCountSplit(base, [cp('A-01', 600), cp('B-02', 400)], [base], picked))
  const upd = p.ops[0] as Extract<EditOp, { op: 'update' }>
  assert.equal(upd.set.qty_system, 600 + 200) // dòng gốc vẫn tính phần đã lấy
  const ins = p.ops[1] as Extract<EditOp, { op: 'insert' }>
  assert.equal(ins.row.qty_system, 400)
  assert.equal(sum(apply([base], p.ops), picked), 1000)
})

test('planCountSplit (g): tồn ước tính <= 0 -> lỗi', () => {
  const base = row({ qty_system: 100 })
  assert.equal(planCountSplit(base, [cp('A-01', 5)], [base], new Map([[base.lot_id!, 100]])).ok, false)
})

test('planCountSplit: dòng đã tách -> dòng insert mang origin của gốc', () => {
  const base = row({ lot_id: 55, origin_lot_id: 40, qty_system: 100 })
  const p = okPlan(planCountSplit(base, [cp('A', 30), cp('B', 30)], [base], none))
  assert.ok(p.ops.some((o) => o.op === 'insert'))
  for (const o of p.ops) if (o.op === 'insert') assert.equal(o.origin_lot_id, 40)
})

// (e) khi remainder = 0: dòng gốc không được chuyển lên vị trí đã có dòng cùng gốc (tránh dòng trùng).
const dupKeys = (rows: EditRow[]) => {
  const ks = rows.map((r) => [r.origin_lot_id ?? r.lot_id, r.location, r.batch_no, r.manuf_date].join('|'))
  return ks.length - new Set(ks).size
}
const repoint = (p: PickedMap, ops: EditOp[]): PickedMap => {
  const m = new Map(p)
  for (const o of ops) if (o.op === 'repoint_picks') { m.set(o.to, (m.get(o.to) ?? 0) + (m.get(o.from) ?? 0)); m.delete(o.from) }
  return m
}

test('planCountSplit (e2): remainder = 0, vị trí đã có dòng cùng gốc -> gộp dòng gốc vào đó, không trùng', () => {
  const base = row({ qty_system: 700, location: '' })
  const tgt = row({ qty_system: 400, location: 'B-02', origin_lot_id: base.lot_id })
  const p = okPlan(planCountSplit(base, [cp('B-02', 700)], [base, tgt], none))
  assert.equal(p.remainder, 0)
  assert.equal(p.ops.filter((o) => o.op === 'insert').length, 0)
  assert.ok(!p.ops.some((o) => o.op === 'update' && o.id === base.id))
  assert.ok(p.ops.some((o) => o.op === 'delete' && o.id === base.id))
  assert.ok(p.ops.some((o) => o.op === 'repoint_picks' && o.from === base.lot_id && o.to === tgt.lot_id))
  const rows = apply([base, tgt], p.ops)
  assert.deepEqual(rows.map((r) => [r.id, r.location, r.qty_system]), [[tgt.id, 'B-02', 1100]])
  assert.equal(dupKeys(rows), 0)
  assert.equal(sum(rows, none), 1100)
})

test('planCountSplit (e3): remainder = 0, chỉ một vị trí có dòng cùng gốc -> dòng gốc chuyển sang vị trí còn lại', () => {
  const base = row({ qty_system: 700, location: '' })
  const tgt = row({ qty_system: 400, location: 'B-02', origin_lot_id: base.lot_id })
  const p = okPlan(planCountSplit(base, [cp('B-02', 300, '2026-12-01 10:00'), cp('C-03', 400, '2026-12-01 11:00')], [base, tgt], none))
  assert.equal(p.ops.filter((o) => o.op === 'insert').length, 0)
  const rows = apply([base, tgt], p.ops)
  assert.equal(dupKeys(rows), 0)
  assert.deepEqual(rows.map((r) => [r.id, r.location, r.qty_system]), [[base.id, 'C-03', 400], [tgt.id, 'B-02', 700]])
  assert.equal(sum(rows, none), 1100)
})

test('planCountSplit (e4): gộp dòng gốc có picks vào dòng cùng gốc -> picks chuyển theo, tồn ước tính đúng', () => {
  const base = row({ qty_system: 700, location: '' })
  const tgt = row({ qty_system: 450, location: 'B-02', origin_lot_id: base.lot_id })
  const picked: PickedMap = new Map([[base.lot_id!, 100], [tgt.lot_id!, 50]]) // ước tính 600 + 400
  const p = okPlan(planCountSplit(base, [cp('B-02', 600)], [base, tgt], picked))
  const upd = p.ops.find((o) => o.op === 'update' && o.id === tgt.id) as Extract<EditOp, { op: 'update' }>
  assert.equal(upd.set.qty_system, 1000 + 150)
  const rows = apply([base, tgt], p.ops)
  assert.equal(rows.length, 1)
  assert.equal(sum(rows, repoint(picked, p.ops)), 1000)
})

// ---- TASK-0120: nâng cấp schema + origin của dòng tách ----
import { countPeriodUpgradeSql } from '../src/shared/inventory/lot-migrate.ts'
import { planMove, planSplit } from '../src/shared/inventory/edit.ts'

test('countPeriodUpgradeSql: DB cũ được thêm bảng/cột, chạy lại thì rỗng', () => {
  const old = { inventory_rows: ['id', 'lot_id'], count_sessions: ['id', 'sku', 'qty_counted'], count_periods: [], count_period_lines: [] }
  const sql = countPeriodUpgradeSql(old)
  const all = sql.join('\n')
  assert.match(all, /CREATE TABLE IF NOT EXISTS count_periods/)
  assert.match(all, /CREATE TABLE IF NOT EXISTS count_period_lines/)
  assert.match(all, /ALTER TABLE inventory_rows ADD COLUMN origin_lot_id/)
  for (const c of ['count_period_id', 'origin_lot_id', 'count_location', 'split_applied']) assert.match(all, new RegExp(`ALTER TABLE count_sessions ADD COLUMN ${c}`))
  assert.ok(!sql.some((s) => /DELETE|UPDATE|DROP/.test(s)), 'không đụng số đếm cũ')
  const done = {
    inventory_rows: [...old.inventory_rows, 'origin_lot_id'],
    count_sessions: [...old.count_sessions, 'count_period_id', 'origin_lot_id', 'count_location', 'split_applied'],
    count_periods: ['id'], count_period_lines: ['id'],
  }
  assert.deepEqual(countPeriodUpgradeSql(done), [])
})

test('origin_lot_id của dòng tách từ planMove / planSplit = origin ?? lot_id nguồn', () => {
  const r = row({ qty_system: 100, location: 'L1' })
  const mv = okPlan(planMove(r, 30, 'L2', [r], none))
  const ins = mv.ops.filter((o): o is Extract<EditOp, { op: 'insert' }> => o.op === 'insert')
  assert.equal(ins.length, 1)
  assert.equal(ins[0].origin_lot_id, r.lot_id)
  // dòng nguồn đã là dòng tách: giữ gốc cũ
  const child = row({ qty_system: 100, location: 'L1', origin_lot_id: 7 })
  const mv2 = okPlan(planMove(child, 30, 'L3', [child], none))
  assert.equal((mv2.ops.find((o) => o.op === 'insert') as Extract<EditOp, { op: 'insert' }>).origin_lot_id, 7)
  const sp = okPlan(planSplit(child, [{ location: 'L1', batch_no: 'B1', manuf_date: '', qty: 60 }, { location: 'L4', batch_no: 'B1', manuf_date: '', qty: 40 }], none))
  for (const o of sp.ops) if (o.op === 'insert') assert.equal(o.origin_lot_id, 7)
  assert.ok(sp.ops.some((o) => o.op === 'insert'))
})

import { partsSummary, buildPeriodSheetRows, periodCounts, periodCurrentRows } from '../src/shared/inventory/count-period.ts'
import { sheetKey, buildSheet, DEFAULT_OPTIONS, type InvRow } from '../src/shared/inventory/sheet.ts'

const cpart = (o: Partial<CountPart>): CountPart => ({ count_period_id: 1, origin_lot_id: 10, location: '', count_location: null, qty_counted: 0, ...o })
const invs = (o: Partial<SnapSource> = {}): SnapSource => src({ sku: 'S1', ...o })

test('partsSummary: gom theo vị trí, rỗng là (không vị trí)', () => {
  assert.equal(partsSummary([cpart({ count_location: 'A-01', qty_counted: 500 }), cpart({ count_location: 'B-02', qty_counted: 600 }), cpart({ count_location: 'A-01', qty_counted: 100 })]), 'A-01: 600; B-02: 600')
  assert.equal(partsSummary([cpart({ qty_counted: 5 })]), '(không vị trí): 5')
})

test('buildPeriodSheetRows + periodCounts: 1 dòng MISA 1200/1200, ngoài file, chốt không đổi phiếu', () => {
  const snap = snapshotLines([src({ lot_id: 10, qty_system: 1200 })])
  const parts = [cpart({ count_location: 'A-01', qty_counted: 500 }), cpart({ count_location: 'B-02', qty_counted: 600 }), cpart({ count_location: 'C-03', qty_counted: 100 })]
  // sau khi chốt: 3 dòng tồn cùng gốc + 1 dòng nhập mới (gốc 99, không có trong ảnh chụp)
  const current = [
    invs({ lot_id: 10, location: 'A-01', qty_system: 500 }),
    invs({ lot_id: 11, origin_lot_id: 10, location: 'B-02', qty_system: 600 }),
    invs({ lot_id: 12, origin_lot_id: 10, location: 'C-03', qty_system: 100 }),
    invs({ lot_id: 99, sku: 'NEW', qty_system: 7 }),
  ]
  const rows = buildPeriodSheetRows(snap, parts, current, 1)
  assert.equal(rows.length, 2)
  assert.equal(rows[0].qty_system, 1200)
  assert.equal(rows[1].out_of_file, true)
  assert.equal(rows[1].qty_system, 0)
  const { counts, notes } = periodCounts(rows, parts, true)
  const k0 = sheetKey(rows[0], true)
  assert.equal(counts.get(k0), 1200)
  assert.equal(notes.get(k0), 'A-01: 500; B-02: 600; C-03: 100')
  assert.equal(notes.get(sheetKey(rows[1], true)), 'ngoài file')
  assert.notEqual(sheetKey(rows[1], true), sheetKey({ ...rows[1], out_of_file: false }, true))
  const groups = buildSheet(rows.filter((r: InvRow) => !r.out_of_file), DEFAULT_OPTIONS, (u) => u)
  assert.equal(groups[0].lines[0].key, k0)
})

test('periodCounts: cộng theo khoá gộp; ngoài file lấy từ phần đếm khi dòng tồn đã mất', () => {
  const snap = snapshotLines([src({ lot_id: 1, qty_system: 10 }), src({ lot_id: 2, qty_system: 20 })])
  const parts = [cpart({ origin_lot_id: 1, qty_counted: 4 }), cpart({ origin_lot_id: 2, qty_counted: 6 }), cpart({ origin_lot_id: 55, qty_counted: 3, location: 'Z' })]
  const rows = buildPeriodSheetRows(snap, parts, [], 1)
  assert.equal(rows.length, 3)
  assert.equal(rows[2].out_of_file, true)
  const { counts } = periodCounts(rows, parts, true)
  assert.equal(counts.get(sheetKey(rows[0], true)), 10) // 2 dòng cùng khoá gộp
  assert.equal(counts.get(sheetKey(rows[2], true)), 3)
  assert.equal(periodCounts(rows, parts, false).counts.size, 3)
})

test('periodCurrentRows: kỳ chốt + file đã nạp lại -> không dùng dòng tồn mới (không có dòng ngoài file thừa)', () => {
  const cur = [invs({ lot_id: 200, qty_system: 5 }), invs({ lot_id: 201, sku: 'S2', qty_system: 6 })]
  assert.deepEqual(periodCurrentRows(null, 2, cur), [])
  assert.equal(periodCurrentRows({ closed_at: null, file_period: 1 }, 2, cur), cur) // kỳ mở: luôn dùng
  assert.equal(periodCurrentRows({ closed_at: '2026-12-01', file_period: 2 }, 2, cur), cur) // chốt, chưa nạp lại
  assert.deepEqual(periodCurrentRows({ closed_at: '2026-12-01', file_period: 1 }, 2, cur), []) // chốt, đã nạp lại
  const snap = snapshotLines([src({ lot_id: 10, qty_system: 1200 })])
  const parts = [cpart({ qty_counted: 1200 }), cpart({ origin_lot_id: 55, qty_counted: 3, location: 'Z' })]
  const rows = buildPeriodSheetRows(snap, parts, periodCurrentRows({ closed_at: '2026-12-01', file_period: 1 }, 2, cur), 1)
  assert.equal(rows.length, 2) // 1 dòng ảnh chụp + 1 ngoài file từ phần đếm (gốc 55), không có lot 200/201
  assert.deepEqual(rows.filter((r) => r.out_of_file).map((r) => r.id), [55])
})
