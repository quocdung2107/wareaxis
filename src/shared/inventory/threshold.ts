// Cảnh báo ngưỡng tồn: Tối thiểu / Tối đa theo SKU (nạp từ file riêng) + cảnh báo cả kho theo tỷ lệ SKU chạm Tối đa.
// Hàm thuần, không import repo/client để test được dưới node.
// Nguyên tắc: SKU không có ngưỡng thì không cảnh báo; tồn để so = tồn file − đã lấy từ lúc nạp file (kỳ hiện tại).
import { asNumber, asText, type SheetData } from '../excel/reader.ts'
import { weightKey } from './weight.ts'

/** Ngưỡng của một SKU, theo ĐVT của file tồn. null = không dùng tiêu chí đó. */
export interface SkuThreshold {
  sku_key: string
  sku: string
  min_qty: number | null
  max_qty: number | null
  note: string
}

export interface StockAlertSettings {
  /** Nguồn (file tồn) dùng để so ngưỡng. null = tự chọn khi chỉ có 1 nguồn. */
  source: string | null
  /** Trừ thêm phần lệnh lấy hàng đang mở chưa lấy. */
  subtractOpen: boolean
  /** % SKU (có Tối đa) chạm Tối đa → "Kho tồn nhiều". */
  warnPct: number
  /** % SKU (có Tối đa) chạm Tối đa → "Vượt ngưỡng kho". */
  critPct: number
}

export const DEFAULT_ALERT_SETTINGS: StockAlertSettings = { source: null, subtractOpen: false, warnPct: 60, critPct: 70 }

export const thresholdKey = (sku: string) => weightKey(sku)

const pctOr = (v: unknown, d: number) => {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) && n > 0 && n <= 100 ? n : d
}

export function normalizeAlertSettings(raw: unknown): StockAlertSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const warnPct = pctOr(o.warnPct, DEFAULT_ALERT_SETTINGS.warnPct)
  const critPct = Math.max(warnPct, pctOr(o.critPct, DEFAULT_ALERT_SETTINGS.critPct))
  return {
    source: typeof o.source === 'string' && o.source.trim() ? o.source : null,
    subtractOpen: Boolean(o.subtractOpen),
    warnPct,
    critPct,
  }
}

/** Nguồn dùng để cảnh báo: nguồn đã chọn nếu còn tồn tại; không chọn mà chỉ có 1 nguồn thì dùng nguồn đó. */
export function resolveAlertSource(settings: StockAlertSettings, sources: string[]): string | null {
  if (settings.source && sources.includes(settings.source)) return settings.source
  return sources.length === 1 ? sources[0] : null
}

// ---------- Phân loại ----------

/** out: hết hàng (≤ 0); low: dưới Tối thiểu; max: chạm/vượt Tối đa; ok: trong ngưỡng. */
export type SkuLevel = 'out' | 'low' | 'max' | 'ok'

export const LEVEL_LABEL: Record<Exclude<SkuLevel, 'ok'>, string> = {
  out: 'Hết hàng',
  low: 'Sắp hết',
  max: 'Chạm Tối đa',
}

const r6 = (n: number) => Math.round(n * 1e6) / 1e6

export function classifyStock(avail: number, t: { min_qty: number | null; max_qty: number | null }): SkuLevel {
  if (t.min_qty == null && t.max_qty == null) return 'ok'
  if (avail <= 0) return 'out'
  if (t.min_qty != null && avail < t.min_qty) return 'low'
  if (t.max_qty != null && avail >= t.max_qty) return 'max'
  return 'ok'
}

export interface SkuAlert {
  sku_key: string
  sku: string
  description: string
  /** Tổng SL hệ thống trong file tồn (nguồn cảnh báo). */
  total: number
  /** Đã lấy từ lúc nạp file. */
  picked: number
  /** Lệnh lấy hàng đang mở còn phải lấy. */
  open: number
  /** Tồn để so ngưỡng. */
  avail: number
  min_qty: number | null
  max_qty: number | null
  level: SkuLevel
  /** SKU có ngưỡng nhưng không có dòng nào trong file tồn. */
  missing: boolean
  /** Lấy nhiều hơn tồn file (dữ liệu lệch). */
  overPicked: boolean
}

/** Mức cả kho: tỷ lệ SKU có Tối đa đang chạm Tối đa. */
export type WarehouseLevel = 'crit' | 'warn' | 'ok' | 'none'

export const WAREHOUSE_LABEL: Record<Exclude<WarehouseLevel, 'none' | 'ok'>, string> = {
  crit: 'Vượt ngưỡng kho',
  warn: 'Kho tồn nhiều',
}

export interface StockAlertReport {
  items: SkuAlert[]
  counts: { out: number; low: number; max: number; ok: number }
  /** Số SKU có ngưỡng; số SKU có Tối đa; số SKU chạm Tối đa. */
  withThreshold: number
  withMax: number
  atMax: number
  /** atMax / withMax × 100, làm tròn 1 chữ số; null khi không SKU nào có Tối đa. */
  ratioPct: number | null
  warehouse: WarehouseLevel
  /** SKU có ngưỡng nhưng không có trong file tồn. */
  missing: number
}

export function warehouseLevel(ratioPct: number | null, s: Pick<StockAlertSettings, 'warnPct' | 'critPct'>): WarehouseLevel {
  if (ratioPct == null) return 'none'
  if (ratioPct >= s.critPct) return 'crit'
  if (ratioPct >= s.warnPct) return 'warn'
  return 'ok'
}

const ORDER: Record<SkuLevel, number> = { out: 0, low: 1, max: 2, ok: 3 }

/** Mức nặng trong cùng một mức: hết hàng theo số âm, sắp hết theo % thiếu, chạm Tối đa theo % vượt. */
function severity(a: SkuAlert): number {
  if (a.level === 'out') return -a.avail
  if (a.level === 'low' && a.min_qty) return (a.min_qty - a.avail) / a.min_qty
  if (a.level === 'max' && a.max_qty) return (a.avail - a.max_qty) / a.max_qty
  return 0
}

export interface StockInput {
  /** Dòng tồn của nguồn cảnh báo. */
  rows: { sku: string; description?: string | null; qty_system: number | null }[]
  /** Lần lấy của nguồn cảnh báo (mọi kỳ; hàm tự lọc picked_at ≥ loadedAt). */
  picks: { sku: string; qty: number | null; picked_at: string | null }[]
  loadedAt: string
  /** Phần lệnh mở chưa lấy theo khoá SKU (thresholdKey). */
  open?: Map<string, number>
  thresholds: SkuThreshold[]
  settings: StockAlertSettings
}

/** Tính cảnh báo cho mọi SKU có ngưỡng. Danh sách xếp: Hết hàng, Sắp hết, Chạm Tối đa, Trong ngưỡng; nặng trước. */
export function buildStockReport(i: StockInput): StockAlertReport {
  const total = new Map<string, number>()
  const desc = new Map<string, string>()
  for (const r of i.rows) {
    const k = thresholdKey(r.sku ?? '')
    if (!k) continue
    total.set(k, (total.get(k) ?? 0) + (r.qty_system ?? 0))
    if (r.description && !desc.has(k)) desc.set(k, r.description)
  }
  const picked = new Map<string, number>()
  for (const p of i.picks) {
    if (!p.picked_at || p.picked_at < i.loadedAt) continue
    const k = thresholdKey(p.sku ?? '')
    picked.set(k, (picked.get(k) ?? 0) + (p.qty ?? 0))
  }
  const items: SkuAlert[] = []
  const counts = { out: 0, low: 0, max: 0, ok: 0 }
  let withMax = 0
  let atMax = 0
  let missing = 0
  for (const t of i.thresholds) {
    if (t.min_qty == null && t.max_qty == null) continue
    const k = t.sku_key
    const tot = r6(total.get(k) ?? 0)
    const pk = r6(picked.get(k) ?? 0)
    const open = r6(i.open?.get(k) ?? 0)
    const avail = r6(tot - pk - (i.settings.subtractOpen ? open : 0))
    const level = classifyStock(avail, t)
    const isMissing = !total.has(k)
    if (isMissing) missing++
    counts[level]++
    if (t.max_qty != null) {
      withMax++
      if (avail >= t.max_qty && avail > 0) atMax++
    }
    items.push({
      sku_key: k, sku: t.sku, description: desc.get(k) ?? '', total: tot, picked: pk, open, avail,
      min_qty: t.min_qty, max_qty: t.max_qty, level, missing: isMissing, overPicked: tot - pk < 0,
    })
  }
  items.sort((a, b) => ORDER[a.level] - ORDER[b.level] || severity(b) - severity(a) || a.sku.localeCompare(b.sku))
  const ratioPct = withMax ? Math.round((atMax / withMax) * 1000) / 10 : null
  return {
    items, counts, withThreshold: items.length, withMax, atMax, ratioPct,
    warehouse: warehouseLevel(ratioPct, i.settings), missing,
  }
}

/**
 * Phần lệnh lấy hàng đang mở còn phải lấy, theo khoá SKU:
 * mỗi (lệnh, SKU): max(0, cần − đã lấy cho lệnh đó), rồi cộng theo SKU.
 */
export function openRemaining(
  lines: { pick_order_id: number; sku: string; qty_need: number }[],
  picks: { pick_order_id: number | null; sku: string; qty: number | null }[],
): Map<string, number> {
  const need = new Map<string, number>()
  const id = (o: number, sku: string) => `${o}\u0001${thresholdKey(sku)}`
  for (const l of lines) need.set(id(l.pick_order_id, l.sku), (need.get(id(l.pick_order_id, l.sku)) ?? 0) + (l.qty_need || 0))
  for (const p of picks) {
    if (p.pick_order_id == null) continue
    const k = id(p.pick_order_id, p.sku)
    if (need.has(k)) need.set(k, need.get(k)! - (p.qty ?? 0))
  }
  const out = new Map<string, number>()
  for (const [k, v] of need) {
    if (v <= 0) continue
    const sku = k.split('\u0001')[1]
    out.set(sku, r6((out.get(sku) ?? 0) + v))
  }
  return out
}

/** Một dòng tóm tắt (sau khi nạp file tồn); rỗng khi không có gì cần báo. */
export function reportSummary(r: StockAlertReport): string {
  const parts = [
    r.counts.out ? `${r.counts.out} hết hàng` : '',
    r.counts.low ? `${r.counts.low} sắp hết` : '',
    r.counts.max ? `${r.counts.max} chạm Tối đa` : '',
  ].filter(Boolean)
  const wh = r.warehouse === 'crit' || r.warehouse === 'warn' ? `${WAREHOUSE_LABEL[r.warehouse]} (${fmtPct(r.ratioPct)} SKU chạm Tối đa)` : ''
  if (!parts.length && !wh) return ''
  return `Cảnh báo tồn: ${[wh, ...parts].filter(Boolean).join(', ')}.`
}

export const fmtPct = (p: number | null) => (p == null ? '–' : `${String(p).replace('.', ',')}%`)

// ---------- Đọc file ngưỡng ----------

export interface ThresholdCols { sku: number; min?: number | null; max?: number | null; note?: number | null }

export interface ThresholdParse {
  rows: SkuThreshold[]
  skipped: { noSku: number; noValue: number; invalid: number; minOverMax: number }
}

const isBlank = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '')

/**
 * Đọc file ngưỡng theo chỉ số cột do người dùng chọn. Dòng dữ liệu bắt đầu sau headerRow.
 * Bỏ: SKU rỗng; không có Tối thiểu lẫn Tối đa; số âm/không phải số; Tối thiểu > Tối đa. SKU trùng: dòng cuối thắng.
 */
export function parseThresholdSheet(sheet: SheetData, cols: ThresholdCols, headerRow = 0): ThresholdParse {
  const map = new Map<string, SkuThreshold>()
  const skipped = { noSku: 0, noValue: 0, invalid: 0, minOverMax: 0 }
  const cell = (r: SheetData['matrix'][number], c: number | null | undefined) => (c == null ? null : r[c])
  for (let i = headerRow + 1; i < sheet.matrix.length; i++) {
    const r = sheet.matrix[i] ?? []
    const sku = asText(r[cols.sku])
    const rawMin = cell(r, cols.min)
    const rawMax = cell(r, cols.max)
    if (!sku && isBlank(rawMin) && isBlank(rawMax)) continue
    if (!sku) { skipped.noSku++; continue }
    if (isBlank(rawMin) && isBlank(rawMax)) { skipped.noValue++; continue }
    const min = isBlank(rawMin) ? null : asNumber(rawMin)
    const max = isBlank(rawMax) ? null : asNumber(rawMax)
    if ((!isBlank(rawMin) && (min === null || min < 0)) || (!isBlank(rawMax) && (max === null || max <= 0))) { skipped.invalid++; continue }
    if (min != null && max != null && min > max) { skipped.minOverMax++; continue }
    const key = thresholdKey(sku)
    map.delete(key)
    map.set(key, { sku_key: key, sku, min_qty: min, max_qty: max, note: cols.note == null ? '' : asText(r[cols.note]) })
  }
  return { rows: [...map.values()], skipped }
}

export const skippedText = (s: ThresholdParse['skipped']) =>
  [
    s.noSku ? `${s.noSku} dòng thiếu SKU` : '',
    s.noValue ? `${s.noValue} dòng không có Tối thiểu/Tối đa` : '',
    s.invalid ? `${s.invalid} dòng số không hợp lệ` : '',
    s.minOverMax ? `${s.minOverMax} dòng Tối thiểu > Tối đa` : '',
  ].filter(Boolean).join(', ')

// ---------- Nâng cấp DB ----------

/** Bảng ngưỡng + cài đặt. Chạy lại không đổi gì. */
export function thresholdUpgradeSql(): string[] {
  return [
    'CREATE TABLE IF NOT EXISTS sku_threshold (sku_key TEXT PRIMARY KEY, sku TEXT NOT NULL, min_qty REAL, max_qty REAL, note TEXT)',
    'CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT)',
  ]
}

// ---------- File mẫu ----------

export const THRESHOLD_TEMPLATE_HEADER = ['Mã SKU', 'Tên hàng', 'Tối thiểu', 'Tối đa', 'Ghi chú']

export function thresholdTemplateRows(): (string | number)[][] {
  return [
    THRESHOLD_TEMPLATE_HEADER,
    ['01.01.04', 'Hạt PP', 500, 2000, ''],
    ['01.01.02', 'Phụ gia A', 50, '', 'Chỉ báo sắp hết'],
    ['TP-1001', 'Thùng 24 chai', '', 400, 'Chỉ báo chạm Tối đa'],
  ]
}

export const THRESHOLD_TEMPLATE_GUIDE = [
  ['Hướng dẫn'],
  ['Mỗi dòng một SKU. SKU không có trong file này thì app không cảnh báo.'],
  ['Mã SKU: đúng mã trong file tồn (không phân biệt hoa thường, bỏ khoảng trắng).'],
  ['Tên hàng: chỉ để người đọc file, app bỏ qua.'],
  ['Tối thiểu, Tối đa: cùng đơn vị tính với file tồn. Để trống cột nào thì không báo theo cột đó. Tối thiểu không lớn hơn Tối đa.'],
  ['Tồn dưới Tối thiểu: Sắp hết. Tồn bằng hoặc trên Tối đa: Chạm Tối đa. Tồn bằng 0 hoặc âm: Hết hàng.'],
  ['Cảnh báo cả kho: khi tỷ lệ SKU (có Tối đa) chạm Tối đa vượt mức đặt trong app (mặc định 60% và 70%).'],
  ['Nạp lại file: thay toàn bộ ngưỡng cũ. Bỏ SKU khỏi file = tắt cảnh báo SKU đó.'],
]
