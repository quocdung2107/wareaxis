import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildStockReport, classifyStock, normalizeAlertSettings, openRemaining, parseThresholdSheet, reportSummary,
  resolveAlertSource, thresholdKey, thresholdUpgradeSql, warehouseLevel, DEFAULT_ALERT_SETTINGS, type SkuThreshold,
} from '../src/shared/inventory/threshold.ts'
import type { SheetData } from '../src/shared/excel/reader.ts'

const sheet = (matrix: SheetData['matrix']): SheetData => ({ name: 'S', matrix, merges: [], formulaCols: [] })
const th = (sku: string, min: number | null, max: number | null): SkuThreshold => ({ sku_key: thresholdKey(sku), sku, min_qty: min, max_qty: max, note: '' })

test('classifyStock: biên Tối thiểu/Tối đa, hết hàng, thiếu cột', () => {
  const t = { min_qty: 10, max_qty: 100 }
  assert.equal(classifyStock(0, t), 'out')
  assert.equal(classifyStock(-5, t), 'out')
  assert.equal(classifyStock(9.9, t), 'low')
  assert.equal(classifyStock(10, t), 'ok')
  assert.equal(classifyStock(99, t), 'ok')
  assert.equal(classifyStock(100, t), 'max')
  assert.equal(classifyStock(150, t), 'max')
  assert.equal(classifyStock(5, { min_qty: null, max_qty: 100 }), 'ok')
  assert.equal(classifyStock(500, { min_qty: 10, max_qty: null }), 'ok')
  assert.equal(classifyStock(0, { min_qty: null, max_qty: null }), 'ok')
})

test('warehouseLevel: 60% cam, 70% đỏ, không SKU có Tối đa thì none', () => {
  const s = { warnPct: 60, critPct: 70 }
  assert.equal(warehouseLevel(null, s), 'none')
  assert.equal(warehouseLevel(59.9, s), 'ok')
  assert.equal(warehouseLevel(60, s), 'warn')
  assert.equal(warehouseLevel(69.9, s), 'warn')
  assert.equal(warehouseLevel(70, s), 'crit')
})

test('normalizeAlertSettings: mặc định, % ngoài 0–100 bỏ, crit không nhỏ hơn warn', () => {
  assert.deepEqual(normalizeAlertSettings(null), DEFAULT_ALERT_SETTINGS)
  const s = normalizeAlertSettings({ source: 'WMS', subtractOpen: 1, warnPct: 80, critPct: 50 })
  assert.deepEqual(s, { source: 'WMS', subtractOpen: true, warnPct: 80, critPct: 80 })
  assert.equal(normalizeAlertSettings({ warnPct: 150 }).warnPct, 60)
})

test('resolveAlertSource: nguồn đã chọn, tự chọn khi chỉ 1 nguồn, nhiều nguồn chưa chọn = null', () => {
  const d = DEFAULT_ALERT_SETTINGS
  assert.equal(resolveAlertSource(d, ['A']), 'A')
  assert.equal(resolveAlertSource(d, ['A', 'B']), null)
  assert.equal(resolveAlertSource({ ...d, source: 'B' }, ['A', 'B']), 'B')
  assert.equal(resolveAlertSource({ ...d, source: 'X' }, ['A', 'B']), null)
})

test('buildStockReport: trừ pick sau giờ nạp, gộp khoá SKU, SKU không ngưỡng bỏ qua', () => {
  const r = buildStockReport({
    rows: [
      { sku: 'A 01', description: 'Hàng A', qty_system: 60 },
      { sku: 'a01', qty_system: 40 },
      { sku: 'B', qty_system: 500 },
      { sku: 'NOTH', qty_system: 1 },
    ],
    picks: [
      { sku: 'A01', qty: 30, picked_at: '2026-12-07 09:00:00' },
      { sku: 'A01', qty: 999, picked_at: '2026-12-06 09:00:00' }, // trước giờ nạp: không trừ
      { sku: 'B', qty: 100, picked_at: '2026-12-07 10:00:00' },
    ],
    loadedAt: '2026-12-07 08:00:00',
    thresholds: [th('A01', 80, 200), th('B', 50, 400)],
    settings: DEFAULT_ALERT_SETTINGS,
  })
  assert.equal(r.withThreshold, 2)
  const a = r.items.find((x) => x.sku_key === 'A01')!
  assert.deepEqual([a.total, a.picked, a.avail, a.level, a.description], [100, 30, 70, 'low', 'Hàng A'])
  const b = r.items.find((x) => x.sku_key === 'B')!
  assert.deepEqual([b.avail, b.level], [400, 'max'])
  assert.deepEqual(r.counts, { out: 0, low: 1, max: 1, ok: 0 })
  assert.equal(r.ratioPct, 50)
  assert.equal(r.warehouse, 'ok')
})

test('buildStockReport: SKU có ngưỡng nhưng không có trong file tồn = hết hàng + missing; lấy vượt = overPicked', () => {
  const r = buildStockReport({
    rows: [{ sku: 'C', qty_system: 10 }],
    picks: [{ sku: 'C', qty: 15, picked_at: '2026-12-07 09:00' }],
    loadedAt: '2026-12-07 08:00',
    thresholds: [th('GONE', 5, null), th('C', 1, null)],
    settings: DEFAULT_ALERT_SETTINGS,
  })
  assert.equal(r.missing, 1)
  assert.ok(r.items.every((x) => x.level === 'out'))
  assert.equal(r.items.find((x) => x.sku_key === 'GONE')!.missing, true)
  assert.equal(r.items.find((x) => x.sku_key === 'C')!.overPicked, true)
  assert.equal(r.items[0].sku_key, 'C') // âm nặng hơn 0
  assert.equal(r.ratioPct, null)
  assert.equal(r.warehouse, 'none')
})

test('buildStockReport: công tắc trừ lệnh mở; cảnh báo cả kho 60/70%', () => {
  const thresholds = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9', 'S10'].map((s) => th(s, null, 100))
  const rows = thresholds.map((t, i) => ({ sku: t.sku, qty_system: i < 7 ? 100 : 50 }))
  const open = new Map([['S1', 10]])
  const base = { rows, picks: [], loadedAt: '', thresholds, open }
  const off = buildStockReport({ ...base, settings: DEFAULT_ALERT_SETTINGS })
  assert.equal(off.atMax, 7)
  assert.equal(off.warehouse, 'crit')
  assert.equal(off.items.find((x) => x.sku_key === 'S1')!.open, 10)
  const on = buildStockReport({ ...base, settings: { ...DEFAULT_ALERT_SETTINGS, subtractOpen: true } })
  assert.equal(on.atMax, 6)
  assert.equal(on.ratioPct, 60)
  assert.equal(on.warehouse, 'warn')
  assert.match(reportSummary(on), /Kho tồn nhiều \(60% SKU chạm Tối đa\)/)
})

test('openRemaining: theo lệnh và SKU, không âm, khoá SKU chuẩn hoá', () => {
  const m = openRemaining(
    [
      { pick_order_id: 1, sku: 'A 1', qty_need: 10 },
      { pick_order_id: 2, sku: 'a1', qty_need: 5 },
      { pick_order_id: 2, sku: 'B', qty_need: 3 },
    ],
    [
      { pick_order_id: 1, sku: 'A1', qty: 4 },
      { pick_order_id: 2, sku: 'B', qty: 5 },
      { pick_order_id: null, sku: 'A1', qty: 100 },
    ],
  )
  assert.deepEqual([...m.entries()], [['A1', 11]])
})

test('parseThresholdSheet: đọc, bỏ dòng lỗi theo lý do, SKU trùng lấy dòng cuối', () => {
  const r = parseThresholdSheet(sheet([
    ['Mã SKU', 'Tên', 'Tối thiểu', 'Tối đa', 'Ghi chú'],
    ['A1', 'x', 10, 100, 'n1'],
    ['B2', 'x', '5,5', '', ''],
    ['C3', 'x', '', 40, ''],
    ['', 'x', 1, 2, ''],
    ['D4', 'x', '', '', ''],
    ['E5', 'x', 'abc', 10, ''],
    ['F6', 'x', -1, 10, ''],
    ['G7', 'x', 50, 10, ''],
    ['H8', 'x', 1, 0, ''],
    ['a 1', 'x', 20, 200, 'n2'],
    [null, null, null, null, null],
  ]), { sku: 0, min: 2, max: 3, note: 4 })
  assert.deepEqual(r.rows.map((x) => [x.sku_key, x.min_qty, x.max_qty, x.note]), [
    ['B2', 5.5, null, ''], ['C3', null, 40, ''], ['A1', 20, 200, 'n2'],
  ])
  assert.deepEqual(r.skipped, { noSku: 1, noValue: 1, invalid: 3, minOverMax: 1 })
})

test('parseThresholdSheet: chỉ có cột Tối thiểu', () => {
  const r = parseThresholdSheet(sheet([['SKU', 'Min'], ['A', 3]]), { sku: 0, min: 1 })
  assert.deepEqual(r.rows.map((x) => [x.sku, x.min_qty, x.max_qty]), [['A', 3, null]])
})

test('thresholdUpgradeSql: chỉ CREATE IF NOT EXISTS', () => {
  assert.ok(thresholdUpgradeSql().every((s) => s.startsWith('CREATE TABLE IF NOT EXISTS')))
})
