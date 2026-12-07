// Kiểm theo quy cách đóng gói (bao/thùng/phi/jumbo/tank) + kg lẻ cân thực tế.
// Hàm thuần, không import repo/client để test được dưới node.
// Nguyên tắc: kg (qty_counted) là căn cứ duy nhất tính lệch; số bao chỉ để báo cáo.
import { asNumber, asText, type SheetData } from '../excel/reader.ts'
import { weightKey } from './weight.ts'

/** Một mức quy cách của SKU. pack_size theo ĐVT của SKU (thường kg). tare_kg: khối lượng vỏ, null = không có. */
export interface PackSpec {
  id?: number
  sku_key: string
  sku: string
  pack_name: string
  pack_size: number
  tare_kg: number | null
  is_default: boolean
}

/** Ngưỡng lệch chấp nhận. null = không dùng tiêu chí đó. */
export interface Tolerance { tol_pct: number | null; tol_kg: number | null }

export interface CountSettings extends Tolerance {
  /** Bật kiểm theo quy cách. Tắt: ô kiểm nhập kg như cũ. */
  enabled: boolean
}

export const DEFAULT_COUNT_SETTINGS: CountSettings = { enabled: true, tol_pct: null, tol_kg: null }

export interface SkuTolerance extends Tolerance { sku_key: string; sku: string }

/** Khoá SKU dùng chung với bảng khối lượng (bỏ khoảng trắng, không phân biệt hoa thường). */
export const packKey = (sku: string) => weightKey(sku)

const r6 = (n: number) => Math.round(n * 1e6) / 1e6
const posOrNull = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) && n > 0 ? n : null
}

/** Đọc số người dùng gõ: chấp nhận dấu phẩy thập phân (2,3 = 2.3). */
export const normalizeNumInput = (s: string) => s.replace(/,/g, '.')

export function normalizeSettings(raw: unknown): CountSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    enabled: o.enabled === undefined ? DEFAULT_COUNT_SETTINGS.enabled : Boolean(o.enabled),
    tol_pct: posOrNull(o.tol_pct),
    tol_kg: posOrNull(o.tol_kg),
  }
}

/** Mức mặc định của SKU: dòng is_default, không có thì dòng đầu. */
export function defaultSpec(specs: PackSpec[]): PackSpec | null {
  return specs.find((s) => s.is_default) ?? specs[0] ?? null
}

/** Gom danh sách quy cách theo khoá SKU (giữ thứ tự, mặc định lên đầu). */
export function groupSpecs(specs: PackSpec[]): Map<string, PackSpec[]> {
  const m = new Map<string, PackSpec[]>()
  for (const s of specs) {
    const g = m.get(s.sku_key)
    if (g) g.push(s)
    else m.set(s.sku_key, [s])
  }
  for (const g of m.values()) g.sort((a, b) => Number(b.is_default) - Number(a.is_default))
  return m
}

/** Nhãn ngắn: "Bao 25", "Phi 195 (vỏ 20)". */
export const specLabel = (s: { pack_name: string; pack_size: number; tare_kg?: number | null }) =>
  `${s.pack_name || 'Bao'} ${fmtN(s.pack_size)}${s.tare_kg ? ` (vỏ ${fmtN(s.tare_kg)})` : ''}`

export const fmtN = (q: number) => {
  const v = Math.round(q * 1000) / 1000
  return Number.isInteger(v) ? String(v) : String(v).replace('.', ',')
}

// ---------- Tính khi kiểm ----------

/** Một lần cân phần dở dang. useTare: số cân gồm cả vỏ → trừ vỏ. */
export interface LooseWeigh { gross: number; useTare: boolean }

/** Kg tịnh của một lần cân (không âm). */
export function looseNet(w: LooseWeigh, tare: number | null | undefined): number {
  const t = w.useTare && tare ? tare : 0
  return Math.max(0, r6(w.gross - t))
}

export interface PackCountInput {
  pack_name: string
  pack_size: number
  tare_kg: number | null
  /** Các cụm bao nguyên (mỗi pallet/cụm một dòng). expr = phép tính người dùng gõ (vd "40*5+17"), count = kết quả. */
  packs: { expr: string; count: number }[]
  weighs: LooseWeigh[]
}

export interface CountLineIn { expr: string; value: number; kind?: 'pack' | 'loose' | 'kg'; gross?: number | null; tare?: number | null }

export interface PackCountResult {
  /** Tổng số đơn vị nguyên của mọi cụm. */
  pack_count: number
  pack_kg: number
  loose_kg: number
  /** Thực tế (kg) = bao × quy cách + Σ kg tịnh lẻ. */
  qty_counted: number
  lines: CountLineIn[]
}

/** Quy một lần kiểm theo quy cách về kg + các dòng lưu (count_lines). */
export function computePackCount(i: PackCountInput): PackCountResult {
  const pack_count = r6(i.packs.reduce((a, p) => a + p.count, 0))
  const pack_kg = r6(pack_count * i.pack_size)
  const lines: CountLineIn[] = i.packs.map((p) => ({ kind: 'pack', expr: p.expr || fmtN(p.count), value: r6(p.count * i.pack_size) }))
  // Không nhập gì: vẫn ghi một dòng 0 (ghi nhận hết hàng).
  if (!lines.length && !i.weighs.length) lines.push({ kind: 'pack', expr: '0', value: 0 })
  let loose_kg = 0
  for (const w of i.weighs) {
    const net = looseNet(w, i.tare_kg)
    loose_kg = r6(loose_kg + net)
    const tare = w.useTare && i.tare_kg ? i.tare_kg : null
    lines.push({ kind: 'loose', expr: tare ? `${fmtN(w.gross)} - vỏ ${fmtN(tare)}` : fmtN(w.gross), value: net, gross: w.gross, tare })
  }
  return { pack_count, pack_kg, loose_kg, qty_counted: r6(pack_kg + loose_kg), lines }
}

/** Kiểm tra trước khi lưu; trả về lỗi đầu tiên hoặc null. */
export function validatePackCount(i: Pick<PackCountInput, 'pack_size' | 'packs' | 'weighs' | 'tare_kg'>): string | null {
  if (!(i.pack_size > 0)) return 'Quy cách phải lớn hơn 0'
  for (const p of i.packs) {
    if (!(p.count >= 0) || !Number.isFinite(p.count)) return 'Số nguyên không hợp lệ'
    if (!Number.isInteger(p.count)) return 'Số nguyên phải là số nguyên (phần dở dang nhập ở ô Lẻ)'
  }
  for (const w of i.weighs) {
    if (!(w.gross > 0)) return 'Số cân lẻ phải lớn hơn 0'
    if (w.useTare && i.tare_kg && w.gross < i.tare_kg) return `Số cân ${fmtN(w.gross)} nhỏ hơn vỏ ${fmtN(i.tare_kg)}: bỏ tick "Cân cả vỏ" nếu đã trừ vỏ`
  }
  return null
}

// ---------- Đối chiếu tồn sổ ----------

/** Quy tồn sổ ra bao nguyên + kg lẻ (chỉ để đối chiếu, không phải số thực). */
export function splitBook(qty: number | null | undefined, packSize: number): { packs: number; loose: number } {
  const q = qty ?? 0
  if (!(packSize > 0) || q <= 0) return { packs: 0, loose: r6(q) }
  const packs = Math.floor(r6(q / packSize) + 1e-9)
  return { packs, loose: r6(q - packs * packSize) + 0 }
}

/** "≈ 830 bao + 18,4" (đơn vị lẻ do nơi gọi thêm). */
export function fmtBook(qty: number | null | undefined, spec: { pack_name: string; pack_size: number }): string {
  const { packs, loose } = splitBook(qty, spec.pack_size)
  const name = (spec.pack_name || 'bao').toLowerCase()
  return `≈ ${packs} ${name}${loose ? ` + ${fmtN(loose)}` : ''}`
}

/** Ngưỡng áp cho SKU: dòng riêng của SKU (nếu có) thay ngưỡng chung. */
export function resolveTolerance(global: Tolerance, sku?: Tolerance | null): Tolerance {
  if (sku && (sku.tol_pct != null || sku.tol_kg != null)) return { tol_pct: sku.tol_pct, tol_kg: sku.tol_kg }
  return { tol_pct: global.tol_pct, tol_kg: global.tol_kg }
}

export type DiffLevel = 'match' | 'within' | 'over'

/** Mức lệch: khớp / trong ngưỡng / vượt ngưỡng. Ngưỡng = mức lớn hơn của %·|sổ| và kg. Không có ngưỡng: lệch là vượt. */
export function diffLevel(diff: number, book: number | null | undefined, tol: Tolerance): DiffLevel {
  const d = Math.abs(diff)
  if (d < 1e-9) return 'match'
  const limits: number[] = []
  if (tol.tol_pct != null) limits.push((Math.abs(book ?? 0) * tol.tol_pct) / 100)
  if (tol.tol_kg != null) limits.push(tol.tol_kg)
  if (!limits.length) return 'over'
  return d <= Math.max(...limits) + 1e-9 ? 'within' : 'over'
}

// ---------- Tổng hợp phần đếm (phiếu / biên bản) ----------

/** Trường quy cách lưu trên một phần đếm (count_sessions). null = phần nhập kg. */
export interface PackPartFields {
  qty_counted: number
  pack_name?: string | null
  pack_size?: number | null
  pack_count?: number | null
  tare_kg?: number | null
  loose_kg?: number | null
}

export interface PackAgg {
  /** Theo từng quy cách đã dùng. */
  specs: { pack_name: string; pack_size: number; tare_kg: number | null; count: number }[]
  pack_kg: number
  /** Kg dở dang = tổng đếm − kg bao nguyên (gồm cả phần nhập kg không theo quy cách). */
  loose_kg: number
  total_kg: number
  /** Có ít nhất một phần nhập theo quy cách. */
  hasPack: boolean
}

export function aggregatePacks(parts: PackPartFields[]): PackAgg {
  const m = new Map<string, PackAgg['specs'][number]>()
  let pack_kg = 0
  let total = 0
  for (const p of parts) {
    total = r6(total + p.qty_counted)
    if (p.pack_size == null || p.pack_count == null) continue
    const k = `${p.pack_name ?? ''}|${p.pack_size}|${p.tare_kg ?? ''}`
    const cur = m.get(k)
    if (cur) cur.count = r6(cur.count + p.pack_count)
    else m.set(k, { pack_name: p.pack_name ?? '', pack_size: p.pack_size, tare_kg: p.tare_kg ?? null, count: p.pack_count })
    pack_kg = r6(pack_kg + p.pack_count * p.pack_size)
  }
  return { specs: [...m.values()], pack_kg, loose_kg: r6(total - pack_kg), total_kg: total, hasPack: m.size > 0 }
}

/** "217 bao + 2,3" hoặc "10 bao 25 + 4 bao 50 + 3,1" khi nhiều quy cách. */
export function fmtAgg(a: PackAgg): string {
  if (!a.hasPack) return ''
  const multi = a.specs.length > 1
  const parts = a.specs.map((s) => `${fmtN(s.count)} ${(s.pack_name || 'bao').toLowerCase()}${multi ? ` ${fmtN(s.pack_size)}` : ''}`)
  if (a.loose_kg) parts.push(fmtN(a.loose_kg))
  return parts.join(' + ')
}

// ---------- Nạp file quy cách ----------

export interface PackCols { sku: number; size: number; name?: number | null; tare?: number | null }

/**
 * Đọc file quy cách. Một SKU có thể nhiều dòng (nhiều mức). Trùng (SKU, tên, quy cách) lấy dòng cuối.
 * Dòng đầu của mỗi SKU trong file là mặc định.
 */
export function parsePackSheet(sheet: SheetData, cols: PackCols, headerRow = 0): { rows: PackSpec[]; skipped: number } {
  const map = new Map<string, PackSpec>()
  const firstOf = new Set<string>()
  let skipped = 0
  for (let i = headerRow + 1; i < sheet.matrix.length; i++) {
    const r = sheet.matrix[i] ?? []
    const sku = asText(r[cols.sku])
    const size = asNumber(r[cols.size])
    const blank = !sku && (r[cols.size] === null || r[cols.size] === undefined || r[cols.size] === '')
    if (blank) continue
    if (!sku || size === null || size <= 0) { skipped++; continue }
    const sku_key = packKey(sku)
    const pack_name = (cols.name != null ? asText(r[cols.name]) : '') || 'Bao'
    const tare = cols.tare != null ? asNumber(r[cols.tare]) : null
    const k = `${sku_key}|${pack_name.toUpperCase()}|${size}`
    const is_default = !firstOf.has(sku_key)
    firstOf.add(sku_key)
    const prev = map.get(k)
    map.set(k, { sku_key, sku, pack_name, pack_size: size, tare_kg: tare && tare > 0 ? tare : null, is_default: prev ? prev.is_default : is_default })
  }
  return { rows: [...map.values()], skipped }
}

// ---------- Nâng cấp DB ----------

export interface PackTableCols { count_sessions: string[]; count_lines: string[] }

/** Bảng/cột cho kiểm theo quy cách. Chạy lại không đổi gì (chỉ CREATE IF NOT EXISTS + ALTER cột thiếu). */
export function packUpgradeSql(cols: PackTableCols): string[] {
  const out = [
    'CREATE TABLE IF NOT EXISTS sku_pack (id INTEGER PRIMARY KEY AUTOINCREMENT, sku_key TEXT NOT NULL, sku TEXT NOT NULL, pack_name TEXT NOT NULL, pack_size REAL NOT NULL, tare_kg REAL, is_default INTEGER NOT NULL DEFAULT 0)',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_sku_pack_unique ON sku_pack(sku_key, pack_name, pack_size)',
    'CREATE TABLE IF NOT EXISTS sku_tolerance (sku_key TEXT PRIMARY KEY, sku TEXT NOT NULL, tol_pct REAL, tol_kg REAL)',
    'CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT)',
  ]
  const cs = cols.count_sessions
  for (const [c, t] of [['pack_name', 'TEXT'], ['pack_size', 'REAL'], ['pack_count', 'REAL'], ['tare_kg', 'REAL'], ['loose_kg', 'REAL']] as const)
    if (!cs.includes(c)) out.push(`ALTER TABLE count_sessions ADD COLUMN ${c} ${t}`)
  const cl = cols.count_lines
  for (const [c, t] of [['kind', 'TEXT'], ['gross', 'REAL'], ['tare', 'REAL']] as const)
    if (!cl.includes(c)) out.push(`ALTER TABLE count_lines ADD COLUMN ${c} ${t}`)
  return out
}

// ---------- Biên bản kiểm kê ----------

export const PACK_EXPORT_HEADER = ['Tên bao bì', 'Quy cách', 'KL vỏ', 'SL bao/thùng/phi nguyên', 'KL dở dang']

/**
 * Ô biên bản cho một dòng phiếu: lấy từ phần đếm theo quy cách nếu có, không thì từ quy cách mặc định (chỉ tên/quy cách/vỏ).
 * Nhiều quy cách trong một dòng: nối bằng "; ".
 */
export function packExportCells(agg: PackAgg | undefined, spec: { pack_name: string; pack_size: number; tare_kg: number | null } | null): (string | number)[] {
  if (agg?.hasPack) {
    const one = agg.specs.length === 1
    const join = (f: (s: PackAgg['specs'][number]) => string | number) => (one ? f(agg.specs[0]) : agg.specs.map((s) => String(f(s))).join('; '))
    return [join((s) => s.pack_name), join((s) => s.pack_size), agg.specs.every((s) => s.tare_kg == null) ? '' : join((s) => s.tare_kg ?? ''), join((s) => s.count), agg.loose_kg]
  }
  if (spec) return [spec.pack_name, spec.pack_size, spec.tare_kg ?? '', '', '']
  return ['', '', '', '', '']
}

// ---------- File mẫu ----------

export const PACK_TEMPLATE_HEADER = ['Mã SKU', 'Tên bao bì', 'Quy cách (kg)', 'Khối lượng vỏ (kg)', 'Ghi chú']

/** Dòng file mẫu nạp quy cách (dòng đầu mỗi SKU là mặc định). */
export function packTemplateRows(): (string | number)[][] {
  return [
    PACK_TEMPLATE_HEADER,
    ['01.01.04', 'Bao', 25, '', 'Một quy cách'],
    ['01.01.02', 'Bao', 25, '', 'Dòng đầu = mặc định'],
    ['01.01.02', 'Bao', 50, '', 'Dòng sau = lựa chọn khác khi kiểm'],
    ['01.01.20', 'Jumbo', 750, '', ''],
    ['01.01.0007', 'Phi', 195, 20, 'Có vỏ: khi cân phần dở cả vỏ, app tự trừ'],
  ]
}

export const PACK_TEMPLATE_GUIDE = [
  ['Hướng dẫn'],
  ['Mỗi dòng là một quy cách. Một SKU có nhiều quy cách thì ghi nhiều dòng; dòng đầu tiên của SKU là mặc định khi kiểm.'],
  ['Mã SKU: đúng mã trong file tồn (không phân biệt hoa thường, bỏ khoảng trắng).'],
  ['Tên bao bì: Bao, Thùng, Phi, Jumbo, Tank, Can… Để trống = Bao.'],
  ['Quy cách: số kg (theo ĐVT của SKU) của một đơn vị nguyên. Bắt buộc, lớn hơn 0.'],
  ['Khối lượng vỏ: để trống nếu không cân cả vỏ. Có giá trị thì khi cân phần dở cả vỏ, app trừ vỏ.'],
  ['Nạp lại file: thêm mới hoặc cập nhật, không xoá quy cách đã có; mặc định lấy theo file.'],
]
