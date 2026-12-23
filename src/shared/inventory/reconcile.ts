// Đối chiếu khi nhiều người đếm cùng một kỳ (bước B). Hàm thuần, test được dưới node.
//
// Luật (anh Dung chốt 23/12/2026):
//   - Cùng dòng, khác vị trí: cộng.
//   - Cùng dòng, cùng vị trí, cùng người (cùng máy): cộng, vì một người hay đếm một ô làm nhiều lượt.
//   - Cùng dòng, cùng vị trí, khác người: cần đối chiếu; thủ kho chọn giữ số của một người, hoặc cộng cả hai.
//     Chưa chọn thì vẫn hiện tổng của mọi người, kèm cảnh báo.
// "Người" = máy đếm (device_uid). Phần đếm không có mã máy (đếm trước bản đồng bộ) coi là cùng một máy.

export const normLocation = (s: string | null | undefined) => (s ?? '').trim().replace(/\s+/g, ' ').toUpperCase()

export interface ReconcilePart {
  origin_lot_id?: number | null
  location: string
  count_location?: string | null
  device_uid?: string | null
  counter?: string | null
  qty_counted: number
}

/** Vị trí so sánh của một phần: vị trí nhập, bỏ trống thì vị trí dòng; đã chuẩn hoá. */
export const cellLocation = (p: Pick<ReconcilePart, 'location' | 'count_location'>) => normLocation((p.count_location ?? '').trim() || p.location)

export const cellKey = (origin: number, location: string) => `${origin}\u0001${normLocation(location)}`

/** Lựa chọn của thủ kho cho một ô (kỳ, dòng gốc, vị trí). `devices`: các máy có mặt lúc chọn. */
export interface CellDecision {
  origin_lot_id: number
  location: string
  decision: 'keep' | 'sum'
  keep_device: string | null
  devices: string[]
}

export interface CellCounter { device_uid: string; counter: string; qty: number }

export interface LocationConflict {
  origin_lot_id: number
  location: string
  counters: CellCounter[]
  /** Lựa chọn đã có cho ô này (còn hiệu lực), hoặc null nếu đang chờ đối chiếu. */
  decision: CellDecision | null
}

const r6 = (n: number) => Math.round(n * 1e6) / 1e6

function cells(parts: ReconcilePart[]) {
  const out = new Map<string, { origin: number; location: string; by: Map<string, { counter: string; qty: number }> }>()
  for (const p of parts) {
    if (p.origin_lot_id == null) continue
    const loc = cellLocation(p)
    const k = cellKey(p.origin_lot_id, loc)
    let c = out.get(k)
    if (!c) out.set(k, (c = { origin: p.origin_lot_id, location: loc, by: new Map() }))
    const dev = p.device_uid ?? ''
    const cur = c.by.get(dev) ?? { counter: '', qty: 0 }
    cur.qty = r6(cur.qty + p.qty_counted)
    if (!cur.counter && p.counter) cur.counter = p.counter.trim()
    c.by.set(dev, cur)
  }
  return out
}

/** Lựa chọn còn hiệu lực: mọi máy hiện có trong ô đều đã có mặt lúc chọn (thêm người mới đếm thì phải chọn lại). */
function liveDecision(d: CellDecision | undefined, devices: string[]): CellDecision | null {
  if (!d) return null
  return devices.every((x) => d.devices.includes(x)) ? d : null
}

const decisionMap = (decisions: CellDecision[]) => new Map(decisions.map((d) => [cellKey(d.origin_lot_id, d.location), d]))

/** Mọi ô có từ hai máy đếm trở lên, kèm lựa chọn còn hiệu lực nếu có. */
export function findLocationConflicts(parts: ReconcilePart[], decisions: CellDecision[] = []): LocationConflict[] {
  const dm = decisionMap(decisions)
  const out: LocationConflict[] = []
  for (const [k, c] of cells(parts)) {
    if (c.by.size < 2) continue
    const counters = [...c.by].map(([device_uid, v]) => ({ device_uid, counter: v.counter, qty: v.qty }))
    out.push({ origin_lot_id: c.origin, location: c.location, counters, decision: liveDecision(dm.get(k), counters.map((x) => x.device_uid)) })
  }
  return out
}

/** Phần đếm dùng để tính tổng: bỏ phần của máy không được giữ ở ô đã chọn "giữ số của một người". */
export function effectiveParts<T extends ReconcilePart>(parts: T[], decisions: CellDecision[]): T[] {
  if (!decisions.length) return parts
  const dm = decisionMap(decisions)
  const devicesOf = new Map<string, string[]>()
  for (const [k, c] of cells(parts)) devicesOf.set(k, [...c.by.keys()])
  return parts.filter((p) => {
    if (p.origin_lot_id == null) return true
    const k = cellKey(p.origin_lot_id, cellLocation(p))
    const d = liveDecision(dm.get(k), devicesOf.get(k) ?? [])
    return !d || d.decision !== 'keep' || (p.device_uid ?? '') === (d.keep_device ?? '')
  })
}

/** Tên hiện cho một máy đếm: tên người đếm, không có thì "Máy này" hoặc 4 ký tự cuối mã máy. */
export function counterLabel(c: { device_uid: string; counter: string }, myDevice?: string): string {
  if (c.counter) return c.counter
  if (!c.device_uid) return 'Không rõ người đếm'
  return c.device_uid === myDevice ? 'Máy này' : `Máy …${c.device_uid.slice(-4)}`
}
