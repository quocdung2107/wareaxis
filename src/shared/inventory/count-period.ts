// Kỳ kiểm: hàm thuần (ảnh chụp dòng tồn, cộng phần đếm theo vị trí, trạng thái dòng).
// Không import repo/client để test được dưới node.
import { sheetKey, type InvRow } from './sheet.ts'
import { aggregatePacks, type PackAgg, type PackPartFields } from './pack.ts'

export interface SnapSource {
  lot_id?: number | null
  origin_lot_id?: number | null
  sku: string
  description: string
  uom_raw: string
  warehouse: string
  category: string
  location: string
  batch_no: string
  manuf_date: string
  receive_date: string
  expiry_date: string
  condition: string
  qty_system: number | null
}

export interface SnapshotLine {
  origin_lot_id: number | null
  sku: string
  description: string
  uom_raw: string
  warehouse: string
  category: string
  location: string
  batch_no: string
  manuf_date: string
  receive_date: string
  expiry_date: string
  condition: string
  qty_system: number
}

/** Phần đếm (một bản ghi count_sessions gắn kỳ kiểm). */
export interface CountPart extends Omit<PackPartFields, 'qty_counted'> {
  count_period_id?: number | null
  origin_lot_id?: number | null
  location: string // vị trí dòng lúc đếm
  count_location?: string | null // vị trí người dùng nhập
  qty_counted: number
  device_uid?: string | null // máy đếm (đồng bộ nhiều máy)
  counter?: string | null // tên người đếm
}

export type LineStatus = 'unchecked' | 'diff' | 'match'

const r6 = (n: number) => Math.round(n * 1e6) / 1e6

export const originOf = (r: { lot_id?: number | null; origin_lot_id?: number | null }): number | null => r.origin_lot_id ?? r.lot_id ?? null

/** Một dòng ảnh chụp cho mỗi gốc; SL hệ thống = tổng qty_system các dòng cùng gốc. */
export function snapshotLines(rows: SnapSource[]): SnapshotLine[] {
  const groups = new Map<string, SnapSource[]>()
  rows.forEach((r, i) => {
    const o = originOf(r)
    const k = o === null ? `n${i}` : `o${o}`
    const g = groups.get(k)
    if (g) g.push(r)
    else groups.set(k, [r])
  })
  const out: SnapshotLine[] = []
  for (const g of groups.values()) {
    const o = originOf(g[0])
    const head = g.find((r) => r.lot_id != null && r.lot_id === o) ?? g[0]
    out.push({
      origin_lot_id: o,
      sku: head.sku, description: head.description, uom_raw: head.uom_raw, warehouse: head.warehouse, category: head.category,
      location: head.location, batch_no: head.batch_no, manuf_date: head.manuf_date, receive_date: head.receive_date,
      expiry_date: head.expiry_date, condition: head.condition,
      qty_system: r6(g.reduce((s, r) => s + (r.qty_system ?? 0), 0)),
    })
  }
  return out
}

/** Vị trí của phần đếm: count_location đã trim, bỏ trống thì lấy vị trí dòng lúc đếm. */
export const partLocation = (p: { location: string; count_location?: string | null }): string => {
  const c = (p.count_location ?? '').trim()
  return c || (p.location ?? '').trim()
}

/** Khoá (kỳ kiểm, gốc). */
export const partKey = (p: { count_period_id?: number | null; origin_lot_id?: number | null }) => `${p.count_period_id ?? ''}|${p.origin_lot_id ?? ''}`

/** Tổng đếm theo (kỳ kiểm, gốc). */
export function sumParts(parts: CountPart[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const p of parts) m.set(partKey(p), r6((m.get(partKey(p)) ?? 0) + p.qty_counted))
  return m
}

/** Khoá so vị trí: bỏ khoảng trắng thừa, không phân biệt hoa thường ("a-01" = "A-01"). */
const locKey = (l: string) => l.replace(/\s+/g, ' ').toUpperCase()

/** Cộng các phần cùng vị trí (không phân biệt hoa thường); giữ cách viết và thứ tự xuất hiện đầu tiên. */
export function groupByLocation(parts: CountPart[]): { location: string; qty: number }[] {
  const m = new Map<string, { location: string; qty: number }>()
  for (const p of parts) {
    const l = partLocation(p)
    const g = m.get(locKey(l)) ?? { location: l, qty: 0 }
    g.qty = r6(g.qty + p.qty_counted)
    m.set(locKey(l), g)
  }
  return [...m.values()]
}

export function lineStatus(snapshotQty: number, parts: { qty_counted: number }[]): LineStatus {
  if (!parts.length) return 'unchecked'
  const total = r6(parts.reduce((s, p) => s + p.qty_counted, 0))
  return total === r6(snapshotQty) ? 'match' : 'diff'
}

const fmtN = (q: number) => String(Math.round(q * 1000) / 1000)

/**
 * "A-01: 500; B-02: 600". Vị trí rỗng hiện là "(không vị trí)". Phần có tên người đếm thì thêm tên:
 * "A-01: 13 (An 6, Bình 7)", một người: "B-02: 3 (Bình)".
 */
export function partsSummary(parts: CountPart[]): string {
  return groupByLocation(parts).map((g) => {
    const head = `${g.location || '(không vị trí)'}: ${fmtN(g.qty)}`
    const here = parts.filter((p) => locKey(partLocation(p)) === locKey(g.location))
    if (!here.some((p) => (p.counter ?? '').trim())) return head
    const by = new Map<string, number>()
    for (const p of here) {
      const name = (p.counter ?? '').trim() || '?'
      by.set(name, r6((by.get(name) ?? 0) + p.qty_counted))
    }
    return by.size === 1 ? `${head} (${[...by.keys()][0]})` : `${head} (${[...by].map(([n, q]) => `${n} ${fmtN(q)}`).join(', ')})`
  }).join('; ')
}

/** Phần đếm kèm thông tin dòng (dùng khi dòng tồn đã mất, dựng dòng "ngoài file"). */
export type PeriodPart = CountPart & { sku?: string; description?: string; batch_no?: string; uom?: string }

const blankRow = (id: number, sourceId: number): InvRow => ({
  id, source_id: sourceId, warehouse: '', location: '', sku: '', description: '', category: '', uom_raw: '', qty_system: 0,
  qty_available: null, qty_damaged: null, qty_hold: null, condition: '', batch_no: '', lot_no: '', manuf_date: '', receive_date: '', expiry_date: '',
})

/**
 * Dòng tồn hiện tại dùng cho "ngoài file" của kỳ đang xem: chỉ khi kỳ còn mở, hoặc file tồn chưa nạp lại
 * (file_period = kỳ file hiện tại của nguồn). Kỳ đã chốt sau khi nạp file mới: [] (ngoài file chỉ lấy từ phần đếm).
 */
export function periodCurrentRows<T>(period: { closed_at: string | null; file_period: number } | null | undefined, sourcePeriod: number | null | undefined, rows: T[]): T[] {
  if (!period) return []
  if (!period.closed_at) return rows
  return period.file_period === (Number(sourcePeriod) || 1) ? rows : []
}

/**
 * Dòng phiếu theo kỳ kiểm: mỗi dòng ảnh chụp 1 dòng (id = gốc), rồi các dòng "ngoài file" (SL = 0, out_of_file)
 * cho gốc không có trong ảnh chụp: lấy từ dòng tồn hiện tại, nếu đã mất thì từ phần đếm.
 */
export function buildPeriodSheetRows(snapshot: SnapshotLine[], parts: PeriodPart[], currentRows: SnapSource[], sourceId: number): InvRow[] {
  const out: InvRow[] = []
  const known = new Set<number>()
  snapshot.forEach((l, i) => {
    const id = l.origin_lot_id ?? -(i + 1)
    if (l.origin_lot_id != null) known.add(l.origin_lot_id)
    out.push({ ...blankRow(id, sourceId), ...l, id })
  })
  const extra = snapshotLines(currentRows.filter((r) => { const o = originOf(r); return o !== null && !known.has(o) }))
  for (const l of extra) {
    known.add(l.origin_lot_id!)
    out.push({ ...blankRow(l.origin_lot_id!, sourceId), ...l, id: l.origin_lot_id!, qty_system: 0, out_of_file: true })
  }
  for (const p of parts) {
    const o = p.origin_lot_id
    if (o == null || known.has(o)) continue
    known.add(o)
    out.push({ ...blankRow(o, sourceId), sku: p.sku ?? '', description: p.description ?? '', location: p.location ?? '', batch_no: p.batch_no ?? '', uom_raw: p.uom ?? '', qty_system: 0, out_of_file: true })
  }
  return out
}

/** Số đếm và ghi chú tóm tắt theo khoá dòng phiếu (cộng theo khoá gộp). Chỉ dòng có phần đếm mới có số đếm. */
export function periodCounts(rows: InvRow[], parts: CountPart[], merge: boolean): { counts: Map<string, number>; notes: Map<string, string> } {
  const { keyParts, outKeys } = partsByKey(rows, parts, merge)
  const counts = new Map<string, number>()
  const notes = new Map<string, string>()
  for (const k of new Set([...keyParts.keys(), ...outKeys])) {
    const ps = keyParts.get(k) ?? []
    if (ps.length) counts.set(k, r6(ps.reduce((s, p) => s + p.qty_counted, 0)))
    const note = [outKeys.has(k) ? 'ngoài file' : '', ps.length ? partsSummary(ps) : ''].filter(Boolean).join(' · ')
    if (note) notes.set(k, note)
  }
  return { counts, notes }
}

/** Tổng hợp bao nguyên + kg lẻ theo khoá dòng phiếu; chỉ khoá có ít nhất một phần nhập theo quy cách. */
export function periodPacks(rows: InvRow[], parts: CountPart[], merge: boolean): Map<string, PackAgg> {
  const out = new Map<string, PackAgg>()
  for (const [k, ps] of partsByKey(rows, parts, merge).keyParts) {
    const a = aggregatePacks(ps)
    if (a.hasPack) out.set(k, a)
  }
  return out
}

/** Gom phần đếm theo khoá dòng phiếu (qua gốc của dòng); outKeys = khoá có dòng "ngoài file". */
function partsByKey(rows: InvRow[], parts: CountPart[], merge: boolean): { keyParts: Map<string, CountPart[]>; outKeys: Set<string> } {
  const byOrigin = new Map<number, CountPart[]>()
  for (const p of parts) {
    if (p.origin_lot_id == null) continue
    const g = byOrigin.get(p.origin_lot_id)
    if (g) g.push(p)
    else byOrigin.set(p.origin_lot_id, [p])
  }
  const keyParts = new Map<string, CountPart[]>()
  const outKeys = new Set<string>()
  for (const r of rows) {
    const k = sheetKey(r, merge)
    if (r.out_of_file) outKeys.add(k)
    const ps = byOrigin.get(r.id)
    if (ps) keyParts.set(k, [...(keyParts.get(k) ?? []), ...ps])
  }
  return { keyParts, outKeys }
}
