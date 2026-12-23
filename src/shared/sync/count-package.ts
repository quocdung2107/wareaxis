// Gói trao đổi kiểm kê giữa máy tính và điện thoại (bước A, xem Doc phần "Quy trình của thủ kho").
//   - Bảng kiểm (máy tính → điện thoại): một kỳ kiểm và các dòng của nó, kèm mã bảng ngắn để so hai màn hình.
//   - Kết quả (điện thoại → máy tính): TRẠNG THÁI đầy đủ mọi phần đếm của một máy trong một kỳ, kèm mã đã xoá.
// Máy tính ghi theo uid, nên gửi lại bao nhiêu lần cũng như gửi một lần. Gói đi qua P2P (bước C) hay qua
// file (dự phòng khi mất mạng) đều cùng định dạng này.
//
// Hàm thuần, không import client/repo: test được dưới node.

export const BOARD_FORMAT = 'wms-bang-kiem'
export const RESULTS_FORMAT = 'wms-ket-qua'
export const PACKAGE_VERSION = 1

export interface BoardLine {
  uid: string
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

export interface BoardPeriod {
  uid: string
  name: string
  opened_at: string
  source: string
  file_name: string
  loaded_at: string
}

export interface BoardPackage {
  format: typeof BOARD_FORMAT
  version: number
  /** Mã máy tính phát bảng. */
  from_device: string
  period: BoardPeriod
  lines: BoardLine[]
  /** Mã bảng ngắn (6 ký tự) tính từ kỳ + dòng. */
  code: string
}

export interface ResultLine { uid: string; seq: number; expr: string; value: number; kind: string | null; gross: number | null; tare: number | null }

export interface ResultPart {
  uid: string
  /** Dòng bảng được đếm; null = hàng ngoài bảng (đếm trên điện thoại mà máy tính chưa có). */
  line_uid: string | null
  sku: string
  description: string
  batch_no: string
  uom: string
  location: string
  count_location: string | null
  qty_system: number
  qty_counted: number
  diff: number
  counted_at: string
  updated_at: string
  note: string
  counter: string | null
  pack_name: string | null
  pack_size: number | null
  pack_count: number | null
  tare_kg: number | null
  loose_kg: number | null
  lines: ResultLine[]
}

export interface ResultsPackage {
  format: typeof RESULTS_FORMAT
  version: number
  from_device: string
  counter: string | null
  period_uid: string
  board_code: string
  sent_at: string
  parts: ResultPart[]
  /** uid phần đếm đã xoá trên máy gửi. */
  deleted: string[]
}

// ---------- mã bảng ----------

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ' // bỏ I, L, O, U để đọc to không nhầm

function fnv1a(s: string, seed: number): number {
  let h = seed >>> 0
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

/** Mã bảng 6 ký tự: đổi bất kỳ dòng, số lượng hay kỳ nào thì mã đổi. Chỉ để người so bằng mắt, không phải bảo mật. */
export function boardCode(periodUid: string, lines: Pick<BoardLine, 'uid' | 'sku' | 'location' | 'batch_no' | 'qty_system'>[]): string {
  const text = [periodUid, ...lines.map((l) => [l.uid, l.sku, l.location, l.batch_no, l.qty_system].join('\u0001'))].join('\u0002')
  // 30 bit từ hai lần băm khác hạt giống.
  const v = ((fnv1a(text, 0x811c9dc5) & 0x7fff) * 0x8000) + (fnv1a(text, 0x01000193) & 0x7fff)
  let out = ''
  let n = v
  for (let i = 0; i < 6; i++) {
    out = CROCKFORD[n % 32] + out
    n = Math.floor(n / 32)
  }
  return out
}

// ---------- kiểm tra gói ----------

export const MSG_NOT_BOARD = 'Đây không phải bảng kiểm của Trợ lý kho.'
export const MSG_NOT_RESULTS = 'Đây không phải kết quả kiểm của Trợ lý kho.'
export const MSG_NEWER = 'Gói này do phiên bản app mới hơn tạo. Hãy cập nhật app.'
export const MSG_BAD_CODE = 'Bảng kiểm bị thiếu hoặc sai dòng (mã bảng không khớp). Hãy nhận lại bảng.'

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const isStr = (x: unknown): x is string => typeof x === 'string'

/** Trả lỗi tiếng Việt hoặc null. */
export function validateBoard(x: unknown): string | null {
  if (!isObj(x) || x.format !== BOARD_FORMAT) return MSG_NOT_BOARD
  if (typeof x.version !== 'number' || x.version < 1) return MSG_NOT_BOARD
  if (x.version > PACKAGE_VERSION) return MSG_NEWER
  const p = x.period
  if (!isObj(p) || !isStr(p.uid) || !isStr(p.name) || !isStr(p.source) || !p.source.trim()) return MSG_NOT_BOARD
  if (!isStr(x.from_device) || !Array.isArray(x.lines) || !isStr(x.code)) return MSG_NOT_BOARD
  for (const l of x.lines) if (!isObj(l) || !isStr(l.uid) || !isStr(l.sku) || typeof l.qty_system !== 'number') return MSG_NOT_BOARD
  if (boardCode(p.uid, x.lines as BoardLine[]) !== x.code) return MSG_BAD_CODE
  return null
}

export function validateResults(x: unknown): string | null {
  if (!isObj(x) || x.format !== RESULTS_FORMAT) return MSG_NOT_RESULTS
  if (typeof x.version !== 'number' || x.version < 1) return MSG_NOT_RESULTS
  if (x.version > PACKAGE_VERSION) return MSG_NEWER
  if (!isStr(x.from_device) || !isStr(x.period_uid) || !Array.isArray(x.parts) || !Array.isArray(x.deleted)) return MSG_NOT_RESULTS
  for (const p of x.parts) {
    if (!isObj(p) || !isStr(p.uid) || !isStr(p.sku) || typeof p.qty_counted !== 'number' || !Array.isArray(p.lines)) return MSG_NOT_RESULTS
  }
  if (!x.deleted.every(isStr)) return MSG_NOT_RESULTS
  return null
}

// ---------- ghi kết quả không trùng ----------

export interface ExistingPart { uid: string; updated_at: string | null; split_applied: number; device_uid: string | null }

export type PartAction = 'add' | 'update' | 'same' | 'locked' | 'foreign' | 'removed'
export type DeleteAction = 'delete' | 'locked' | 'foreign' | 'missing'

export interface ApplyPlan {
  parts: { part: ResultPart; action: PartAction }[]
  deletes: { uid: string; action: DeleteAction }[]
}

/**
 * Quyết định cho từng phần đếm trong gói kết quả, so với phần đã có trên máy tính (theo uid):
 *   add     chưa có → thêm
 *   update  có, cùng máy gửi, giờ sửa trong gói mới hơn → cập nhật
 *   same    có, không mới hơn → bỏ qua (gửi lại)
 *   locked  đã Chốt vị trí trên máy tính → không sửa/xoá, báo thủ kho
 *   foreign uid thuộc máy khác → không đụng
 *   removed máy tính đã xoá phần này (Kiểm lại, xoá) → không thêm lại
 * Phần có trong `deleted` mà gói vẫn gửi (không thể xảy ra nếu máy gửi đúng) thì bỏ khỏi danh sách xoá.
 */
export function planResultsApply(
  pkg: Pick<ResultsPackage, 'from_device' | 'parts' | 'deleted'>, existing: Map<string, ExistingPart>, removedHere: Set<string> = new Set(),
): ApplyPlan {
  const sent = new Set(pkg.parts.map((p) => p.uid))
  const parts = pkg.parts.map((part) => {
    const cur = existing.get(part.uid)
    let action: PartAction
    if (!cur) action = removedHere.has(part.uid) ? 'removed' : 'add'
    else if (cur.device_uid && cur.device_uid !== pkg.from_device) action = 'foreign'
    else if (cur.split_applied) action = 'locked'
    else action = (part.updated_at || part.counted_at) > (cur.updated_at ?? '') ? 'update' : 'same'
    return { part, action }
  })
  const deletes = [...new Set(pkg.deleted)].filter((u) => !sent.has(u)).map((uid) => {
    const cur = existing.get(uid)
    let action: DeleteAction
    if (!cur) action = 'missing'
    else if (cur.device_uid && cur.device_uid !== pkg.from_device) action = 'foreign'
    else if (cur.split_applied) action = 'locked'
    else action = 'delete'
    return { uid, action }
  })
  return { parts, deletes }
}

export interface ApplySummary { added: number; updated: number; unchanged: number; deleted: number; locked: number; foreign: number; removed: number; outside: number }

export function summarizePlan(plan: ApplyPlan): ApplySummary {
  const s: ApplySummary = { added: 0, updated: 0, unchanged: 0, deleted: 0, locked: 0, foreign: 0, removed: 0, outside: 0 }
  for (const { part, action } of plan.parts) {
    if (action === 'add') s.added++
    else if (action === 'update') s.updated++
    else if (action === 'same') s.unchanged++
    else if (action === 'locked') s.locked++
    else if (action === 'removed') s.removed++
    else s.foreign++
    if ((action === 'add' || action === 'update') && !part.line_uid) s.outside++
  }
  for (const d of plan.deletes) {
    if (d.action === 'delete') s.deleted++
    else if (d.action === 'locked') s.locked++
    else if (d.action === 'foreign') s.foreign++
  }
  return s
}

export function resultsSummaryText(s: ApplySummary): string {
  const parts = [`thêm ${s.added}`, `cập nhật ${s.updated}`, `xoá ${s.deleted}`]
  if (s.unchanged) parts.push(`${s.unchanged} đã có`)
  if (s.locked) parts.push(`${s.locked} đã chốt vị trí nên giữ nguyên`)
  if (s.foreign) parts.push(`${s.foreign} của máy khác nên bỏ qua`)
  if (s.removed) parts.push(`${s.removed} đã xoá trên máy tính nên không thêm lại`)
  if (s.outside) parts.push(`${s.outside} hàng ngoài bảng`)
  return `Đã nhận kết quả: ${parts.join(', ')}.`
}
