import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  aggregatePacks, computePackCount, defaultSpec, diffLevel, fmtAgg, fmtBook, groupSpecs, looseNet, normalizeSettings,
  packUpgradeSql, parsePackSheet, resolveTolerance, splitBook, validatePackCount, type PackSpec,
} from '../src/shared/inventory/pack.ts'
import { periodCounts, periodPacks } from '../src/shared/inventory/count-period.ts'
import { buildCountExport, fmtCountLine, type CountSession } from '../src/shared/inventory/history.ts'
import type { SheetData } from '../src/shared/excel/reader.ts'
import type { InvRow } from '../src/shared/inventory/sheet.ts'

const sheet = (matrix: SheetData['matrix']): SheetData => ({ name: 'S', matrix, merges: [], formulaCols: [] })

// Số liệu lấy từ biên bản kiểm kê NVL mẫu của khách.
test('computePackCount: bao × quy cách + kg lẻ (biên bản: 12 × 25 + 18,83 = 318,83)', () => {
  const r = computePackCount({ pack_name: 'Bao', pack_size: 25, tare_kg: null, packs: [{ expr: '12', count: 12 }], weighs: [{ gross: 18.83, useTare: false }] })
  assert.equal(r.qty_counted, 318.83)
  assert.equal(r.pack_kg, 300)
  assert.equal(r.loose_kg, 18.83)
  assert.deepEqual(r.lines.map((l) => l.kind), ['pack', 'loose'])
})

test('computePackCount: Jumbo 750 × 2 không lẻ', () => {
  const r = computePackCount({ pack_name: 'Jumbo', pack_size: 750, tare_kg: null, packs: [{ expr: '2', count: 2 }], weighs: [] })
  assert.equal(r.qty_counted, 1500)
  assert.equal(r.lines.length, 1)
})

test('computePackCount: phi có vỏ, cân cả vỏ thì trừ vỏ từng lần cân', () => {
  const r = computePackCount({ pack_name: 'Phi', pack_size: 195, tare_kg: 20, packs: [{ expr: '10', count: 10 }], weighs: [{ gross: 195, useTare: true }, { gross: 40, useTare: true }] })
  assert.equal(r.loose_kg, 175 + 20)
  assert.equal(r.qty_counted, 1950 + 195)
  assert.equal(r.lines[1].gross, 195)
  assert.equal(r.lines[1].tare, 20)
  assert.equal(r.lines[1].expr, '195 - vỏ 20')
})

test('computePackCount: bỏ tick vỏ thì không trừ; nhiều bao dở cộng dồn', () => {
  const r = computePackCount({ pack_name: 'Phi', pack_size: 195, tare_kg: 20, packs: [{ expr: '0', count: 0 }], weighs: [{ gross: 50, useTare: false }, { gross: 2.5, useTare: false }] })
  assert.equal(r.qty_counted, 52.5)
  assert.deepEqual(r.lines.map((l) => l.kind), ['pack', 'loose', 'loose'])
})

test('computePackCount: 0 bao, không lẻ vẫn có một dòng (ghi nhận hết hàng)', () => {
  const r = computePackCount({ pack_name: 'Bao', pack_size: 25, tare_kg: null, packs: [], weighs: [] })
  assert.equal(r.qty_counted, 0)
  assert.equal(r.lines.length, 1)
})

test('computePackCount: nhiều cụm bao nguyên (pallet) cộng dồn, mỗi cụm một dòng', () => {
  const r = computePackCount({ pack_name: 'Bao', pack_size: 25, tare_kg: null, packs: [{ expr: '40*5', count: 200 }, { expr: '17', count: 17 }], weighs: [{ gross: 2.3, useTare: false }] })
  assert.equal(r.pack_count, 217)
  assert.equal(r.qty_counted, 5427.3)
  assert.deepEqual(r.lines.map((l) => [l.kind, l.expr, l.value]), [['pack', '40*5', 5000], ['pack', '17', 425], ['loose', '2,3', 2.3]])
})

test('looseNet: không âm', () => {
  assert.equal(looseNet({ gross: 10, useTare: true }, 20), 0)
  assert.equal(looseNet({ gross: 10, useTare: true }, null), 10)
})

test('validatePackCount: bao phải nguyên, cân lẻ > 0, cân nhỏ hơn vỏ báo lỗi', () => {
  const one = (count: number) => [{ expr: String(count), count }]
  assert.equal(validatePackCount({ pack_size: 25, packs: one(3), weighs: [], tare_kg: null }), null)
  assert.match(validatePackCount({ pack_size: 25, packs: one(2.5), weighs: [], tare_kg: null })!, /số nguyên/)
  assert.match(validatePackCount({ pack_size: 0, packs: one(1), weighs: [], tare_kg: null })!, /Quy cách/)
  assert.match(validatePackCount({ pack_size: 25, packs: one(1), weighs: [{ gross: 0, useTare: false }], tare_kg: null })!, /lớn hơn 0/)
  assert.match(validatePackCount({ pack_size: 195, packs: one(1), weighs: [{ gross: 15, useTare: true }], tare_kg: 20 })!, /nhỏ hơn vỏ/)
})

test('splitBook / fmtBook: quy tồn sổ ra bao + lẻ', () => {
  assert.deepEqual(splitBook(5425.5, 25), { packs: 217, loose: 0.5 })
  assert.deepEqual(splitBook(1500, 750), { packs: 2, loose: 0 })
  assert.deepEqual(splitBook(318.83, 25), { packs: 12, loose: 18.83 })
  assert.deepEqual(splitBook(-15, 25), { packs: 0, loose: -15 })
  assert.deepEqual(splitBook(100, 0), { packs: 0, loose: 100 })
  assert.equal(fmtBook(5425.5, { pack_name: 'Bao', pack_size: 25 }), '≈ 217 bao + 0,5')
  assert.equal(fmtBook(1500, { pack_name: 'Jumbo', pack_size: 750 }), '≈ 2 jumbo')
})

test('splitBook: số thực không bị sai do làm tròn (0.3 / 0.1)', () => {
  assert.deepEqual(splitBook(0.3, 0.1), { packs: 3, loose: 0 })
})

test('diffLevel: khớp / trong ngưỡng / vượt ngưỡng; lấy mức lớn hơn của % và kg', () => {
  const none = { tol_pct: null, tol_kg: null }
  assert.equal(diffLevel(0, 100, none), 'match')
  assert.equal(diffLevel(0.1, 100, none), 'over')
  assert.equal(diffLevel(8.9, 20768.4, { tol_pct: 0.5, tol_kg: null }), 'within') // 0,5% ≈ 103,8 kg
  assert.equal(diffLevel(-15, 15, { tol_pct: 0.5, tol_kg: null }), 'over')
  assert.equal(diffLevel(-15, 15, { tol_pct: 0.5, tol_kg: 20 }), 'within')
  assert.equal(diffLevel(2, 100, { tol_pct: null, tol_kg: 2 }), 'within')
})

test('resolveTolerance: ngưỡng SKU thay ngưỡng chung', () => {
  const g = { tol_pct: 0.5, tol_kg: null }
  assert.deepEqual(resolveTolerance(g, null), g)
  assert.deepEqual(resolveTolerance(g, { tol_pct: null, tol_kg: null }), g)
  assert.deepEqual(resolveTolerance(g, { tol_pct: null, tol_kg: 3 }), { tol_pct: null, tol_kg: 3 })
})

test('normalizeSettings: mặc định bật, ngưỡng không hợp lệ thành null', () => {
  assert.deepEqual(normalizeSettings({}), { enabled: true, tol_pct: null, tol_kg: null })
  assert.deepEqual(normalizeSettings({ enabled: false, tol_pct: '0.5', tol_kg: -1 }), { enabled: false, tol_pct: 0.5, tol_kg: null })
  assert.deepEqual(normalizeSettings(null), { enabled: true, tol_pct: null, tol_kg: null })
})

test('groupSpecs / defaultSpec: mặc định lên đầu, không có thì lấy dòng đầu', () => {
  const s = (pack_size: number, is_default: boolean): PackSpec => ({ sku_key: 'A', sku: 'A', pack_name: 'Bao', pack_size, tare_kg: null, is_default })
  const g = groupSpecs([s(25, false), s(50, true)]).get('A')!
  assert.equal(g[0].pack_size, 50)
  assert.equal(defaultSpec([s(25, false), s(50, false)])!.pack_size, 25)
  assert.equal(defaultSpec([]), null)
})

test('parsePackSheet: nhiều mức mỗi SKU, dòng đầu là mặc định, bỏ dòng lỗi', () => {
  const r = parsePackSheet(sheet([
    ['Mã', 'Tên bao bì', 'Quy cách', 'Vỏ'],
    ['01.01.04', 'Bao', 25, null],
    ['01.01.04', 'Bao', 50, null],
    ['01.01.0007', 'Sắt 200L', 195, 20],
    ['01.01.20', 'Jumbo', 750, ''],
    ['', null, null, null],
    ['X', 'Bao', 0, null],
    ['01.01.04', 'Bao', 25, null],
  ]), { sku: 0, name: 1, size: 2, tare: 3 })
  assert.equal(r.skipped, 1)
  assert.equal(r.rows.length, 4)
  const a = r.rows.filter((x) => x.sku_key === '01.01.04')
  assert.deepEqual(a.map((x) => [x.pack_size, x.is_default]), [[25, true], [50, false]])
  assert.equal(r.rows.find((x) => x.pack_size === 195)!.tare_kg, 20)
})

test('parsePackSheet: không có cột tên thì tên là Bao', () => {
  const r = parsePackSheet(sheet([['SKU', 'QC'], ['A', 30]]), { sku: 0, size: 1 })
  assert.equal(r.rows[0].pack_name, 'Bao')
})

test('aggregatePacks / fmtAgg: cộng các phần cùng quy cách, phần nhập kg tính vào lẻ', () => {
  const a = aggregatePacks([
    { qty_counted: 2502.3, pack_name: 'Bao', pack_size: 25, pack_count: 100, tare_kg: null, loose_kg: 2.3 },
    { qty_counted: 2900, pack_name: 'Bao', pack_size: 25, pack_count: 116, tare_kg: null, loose_kg: 0 },
    { qty_counted: 1.5 },
  ])
  assert.equal(a.specs.length, 1)
  assert.equal(a.specs[0].count, 216)
  assert.equal(a.pack_kg, 5400)
  assert.equal(a.loose_kg, 3.8)
  assert.equal(a.total_kg, 5403.8)
  assert.equal(fmtAgg(a), '216 bao + 3,8')
  const b = aggregatePacks([
    { qty_counted: 250, pack_name: 'Bao', pack_size: 25, pack_count: 10 },
    { qty_counted: 200, pack_name: 'Bao', pack_size: 50, pack_count: 4 },
  ])
  assert.equal(fmtAgg(b), '10 bao 25 + 4 bao 50')
  assert.equal(aggregatePacks([{ qty_counted: 5 }]).hasPack, false)
})

const row = (id: number, sku: string): InvRow => ({
  id, source_id: 1, warehouse: '', location: 'A-01', sku, description: '', category: '', uom_raw: 'Kg', qty_system: 100,
  qty_available: null, qty_damaged: null, qty_hold: null, condition: '', batch_no: '', lot_no: '', manuf_date: '', receive_date: '', expiry_date: '',
})

test('periodPacks: theo khoá dòng phiếu, chỉ khoá có phần theo quy cách; periodCounts không đổi', () => {
  const rows = [row(1, 'A'), row(2, 'B')]
  const parts = [
    { count_period_id: 1, origin_lot_id: 1, location: 'A-01', qty_counted: 77.3, pack_name: 'Bao', pack_size: 25, pack_count: 3, loose_kg: 2.3 },
    { count_period_id: 1, origin_lot_id: 2, location: 'A-01', qty_counted: 10 },
  ]
  const packs = periodPacks(rows, parts, true)
  assert.equal(packs.size, 1)
  const [agg] = [...packs.values()]
  assert.equal(agg.specs[0].count, 3)
  assert.equal(agg.loose_kg, 2.3)
  const pc = periodCounts(rows, parts, true)
  assert.deepEqual([...pc.counts.values()].sort(), [10, 77.3])
})

test('packUpgradeSql: tạo bảng + thêm cột thiếu; chạy lại chỉ còn CREATE IF NOT EXISTS', () => {
  const first = packUpgradeSql({ count_sessions: ['id'], count_lines: ['id'] })
  const all = first.join('\n')
  for (const c of ['pack_name', 'pack_size', 'pack_count', 'tare_kg', 'loose_kg']) assert.match(all, new RegExp(`ALTER TABLE count_sessions ADD COLUMN ${c}`))
  for (const c of ['kind', 'gross', 'tare']) assert.match(all, new RegExp(`ALTER TABLE count_lines ADD COLUMN ${c}`))
  const again = packUpgradeSql({
    count_sessions: ['id', 'pack_name', 'pack_size', 'pack_count', 'tare_kg', 'loose_kg'],
    count_lines: ['id', 'kind', 'gross', 'tare'],
  })
  assert.ok(again.every((s) => /IF NOT EXISTS/.test(s)))
})

test('fmtCountLine / buildCountExport: dòng bao và cân lẻ đọc được', () => {
  const s = { pack_name: 'Bao', pack_size: 25 }
  assert.equal(fmtCountLine({ seq: 1, expr: '40*5+17', value: 5425, kind: 'pack' }, s), '40*5+17 bao × 25 = 5425')
  assert.equal(fmtCountLine({ seq: 2, expr: '195 - vỏ 20', value: 175, kind: 'loose' }, s), 'cân lẻ 195 - vỏ 20 = 175')
  assert.equal(fmtCountLine({ seq: 3, expr: '6*12', value: 72 }, {}), '6*12 = 72')
  const sess: CountSession = {
    id: 1, sku: 'A', description: '', source: 'S', location: 'A-01', batch_no: '', uom: 'Kg', qty_system: 5425.5, qty_counted: 5427.3, diff: 1.8,
    counted_at: '2026-12-05 10:00', note: '', pack_name: 'Bao', pack_size: 25, pack_count: 217, loose_kg: 2.3,
  }
  const out = buildCountExport([sess], { 1: [{ seq: 1, expr: '217', value: 5425, kind: 'pack' }, { seq: 2, expr: '2.3', value: 2.3, kind: 'loose' }] })
  assert.equal(out[1][10], '217 bao × 25 = 5425; cân lẻ 2.3 = 2.3')
})

test('packExportCells: từ phần đếm, từ quy cách mặc định, nhiều quy cách', async () => {
  const { packExportCells } = await import('../src/shared/inventory/pack.ts')
  const a = aggregatePacks([{ qty_counted: 2125, pack_name: 'Phi', pack_size: 195, pack_count: 10, tare_kg: 20, loose_kg: 175 }])
  assert.deepEqual(packExportCells(a, null), ['Phi', 195, 20, 10, 175])
  assert.deepEqual(packExportCells(undefined, { pack_name: 'Bao', pack_size: 25, tare_kg: null }), ['Bao', 25, '', '', ''])
  assert.deepEqual(packExportCells(undefined, null), ['', '', '', '', ''])
  const b = aggregatePacks([
    { qty_counted: 250, pack_name: 'Bao', pack_size: 25, pack_count: 10 },
    { qty_counted: 203, pack_name: 'Bao', pack_size: 50, pack_count: 4 },
  ])
  assert.deepEqual(packExportCells(b, null), ['Bao; Bao', '25; 50', '', '10; 4', 3])
})

test('file mẫu: đọc lại được bằng parsePackSheet, dòng đầu mỗi SKU là mặc định', async () => {
  const { packTemplateRows } = await import('../src/shared/inventory/pack.ts')
  const r = parsePackSheet(sheet(packTemplateRows()), { sku: 0, name: 1, size: 2, tare: 3 })
  assert.equal(r.skipped, 0)
  assert.equal(r.rows.length, 5)
  assert.deepEqual(r.rows.filter((x) => x.sku_key === '01.01.02').map((x) => [x.pack_size, x.is_default]), [[25, true], [50, false]])
  assert.equal(r.rows.find((x) => x.sku_key === '01.01.0007')!.tare_kg, 20)
})

test('applyKey: bàn phím số trong app', async () => {
  const { applyKey } = await import('../src/shared/ui/numpad-keys.ts')
  let v = ''
  for (const k of ['4', '0', '×', '5', '+', '1', '7']) v = applyKey(v, k)
  assert.equal(v, '40*5+17')
  assert.equal(applyKey('12', '⌫'), '1')
  assert.equal(applyKey('', '⌫'), '')
  assert.equal(applyKey('9', '÷'), '9/')
  assert.equal(applyKey('9', '−'), '9-')
  assert.equal(applyKey('2', ','), '2,')
})
