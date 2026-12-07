// Mô hình nhãn dạng khối dùng chung cho mọi loại nhãn. Module thuần (không React, không DOM) để test được.
//
// Phương án A: khối in theo thứ tự mảng, xếp dọc. Trường `box` (mm) để dành cho phương án C (kéo thả tự do):
// A bỏ qua `box`; C đặt khối tuyệt đối theo `box`. Không xoá trường này khi chuẩn hoá.

export type Align = 'left' | 'center' | 'right'
export type FontId = 'sans' | 'narrow' | 'mono'
export type PerPage = 1 | 2 | 4 | 8
export type CodeKind = 'code128' | 'qr'

export interface Box { x: number; y: number; w: number; h: number }

export interface Block {
  field: string
  show: boolean
  /** Cỡ chữ (pt). Khối mã vạch: chiều cao mã (mm). 'auto' = tự co cho vừa một dòng, tối đa `maxSize`. */
  size: number | 'auto'
  maxSize: number
  bold: boolean
  align: Align
  /** Chữ đứng trước giá trị, ví dụ "ĐT: ". */
  prefix: string
  /** Kẻ một đường dưới khối. */
  rule: boolean
  /** Chỉ dùng ở phương án C. */
  box?: Box
}

/**
 * Khổ giấy / tờ tem tự đặt (mm). Ô đặt tuyệt đối theo lề + khoảng cách.
 * `rotate` xoay nội dung trong ô (tem dọc mà chữ chạy theo chiều dài).
 */
export interface Paper {
  name: string
  w: number
  h: number
  cols: number
  rows: number
  labelW: number
  labelH: number
  marginLeft: number
  marginTop: number
  gapX: number
  gapY: number
  rotate: 0 | 90 | 270
  /** In viền ô (đường cắt). Tem decal cắt sẵn thì tắt. */
  outline: boolean
}

export interface LabelTemplate {
  v: 1
  font: FontId
  /** Số nhãn / trang khi dùng A4 (paper = null). */
  perPage: PerPage
  codeType: CodeKind
  blocks: Block[]
  /** null = A4 dọc chia theo perPage (như cũ). */
  paper: Paper | null
  /** Dịch toàn bộ nội dung khi in (mm) để bù lệch máy in. */
  offsetX: number
  offsetY: number
}

/** Định nghĩa trường do từng loại nhãn khai báo. */
export interface FieldDef {
  id: string
  label: string
  kind: 'text' | 'code'
}

export const MIN_PT = 6
export const MAX_PT = 200
export const MIN_CODE_MM = 6
export const MAX_CODE_MM = 120
export const PER_PAGE: PerPage[] = [1, 2, 4, 8]

export const FONTS: Record<FontId, { label: string; family: string; stretch: string }> = {
  sans: { label: 'Thường', family: 'Arial, "Segoe UI", Roboto, "Helvetica Neue", sans-serif', stretch: 'normal' },
  narrow: { label: 'Chữ hẹp', family: '"Arial Narrow", "Roboto Condensed", "Liberation Sans Narrow", "Segoe UI", Arial, sans-serif', stretch: 'condensed' },
  mono: { label: 'Đơn cách', family: 'Consolas, "Roboto Mono", "Courier New", monospace', stretch: 'normal' },
}

/** Lưới cột × hàng trên A4 dọc theo số nhãn / trang. */
export const GRID: Record<PerPage, { cols: number; rows: number }> = {
  1: { cols: 1, rows: 1 },
  2: { cols: 1, rows: 2 },
  4: { cols: 2, rows: 2 },
  8: { cols: 2, rows: 4 },
}

/** Tem decal Tomy 109: tờ A5 148×210, 55 tem 12×37 mm (11 cột × 5 hàng, tem dựng đứng).
 *  Lề và khoảng cách là ước lượng: in thử trên giấy thường rồi chỉnh theo tờ thật. */
export const TOMY_109: Paper = {
  name: 'Tomy 109 (A5, 55 tem 12×37)', w: 148, h: 210, cols: 11, rows: 5, labelW: 12, labelH: 37,
  marginLeft: 8, marginTop: 6.5, gapX: 0, gapY: 3, rotate: 270, outline: false,
}

export const PAPER_PRESETS: Paper[] = [TOMY_109]

/** A4 dọc, lề 8 mm, chia lưới theo số nhãn / trang (cách in cũ). */
export function a4Paper(perPage: PerPage): Paper {
  const g = GRID[perPage]
  return {
    name: `A4 · ${perPage} nhãn/trang`, w: 210, h: 297, cols: g.cols, rows: g.rows,
    labelW: 194 / g.cols, labelH: 281 / g.rows, marginLeft: 8, marginTop: 8, gapX: 0, gapY: 0, rotate: 0, outline: true,
  }
}

export const paperOf = (t: LabelTemplate): Paper => t.paper ?? a4Paper(t.perPage)
export const perSheet = (p: Paper) => p.cols * p.rows

export interface Cell { x: number; y: number; w: number; h: number }
/** Vị trí các ô trên tờ (mm), đi theo hàng từ trái sang phải. */
export function cellRects(p: Paper, offsetX = 0, offsetY = 0): Cell[] {
  const out: Cell[] = []
  for (let r = 0; r < p.rows; r++)
    for (let c = 0; c < p.cols; c++)
      out.push({ x: p.marginLeft + offsetX + c * (p.labelW + p.gapX), y: p.marginTop + offsetY + r * (p.labelH + p.gapY), w: p.labelW, h: p.labelH })
  return out
}

/** Kích thước vùng chữ của ô sau khi xoay (rộng, cao). */
export const contentSize = (p: Paper) => (p.rotate === 0 ? [p.labelW, p.labelH] : [p.labelH, p.labelW])

/** Lỗi khổ giấy ('' = hợp lệ): ô phải nằm trong tờ. */
export function paperError(p: Paper): string {
  if (!(p.w > 0 && p.h > 0)) return 'Khổ giấy phải lớn hơn 0.'
  if (!(p.cols >= 1 && p.rows >= 1 && Number.isInteger(p.cols) && Number.isInteger(p.rows))) return 'Số cột/hàng phải là số nguyên ≥ 1.'
  if (p.cols * p.rows > 500) return 'Tối đa 500 tem một tờ.'
  if (!(p.labelW > 0 && p.labelH > 0)) return 'Kích thước tem phải lớn hơn 0.'
  if ([p.marginLeft, p.marginTop, p.gapX, p.gapY].some((v) => !(v >= 0))) return 'Lề và khoảng cách không được âm.'
  const right = p.marginLeft + p.cols * p.labelW + (p.cols - 1) * p.gapX
  const bottom = p.marginTop + p.rows * p.labelH + (p.rows - 1) * p.gapY
  if (right > p.w + 0.01) return `Tem tràn ngang: cần ${Math.round(right * 10) / 10} mm, tờ rộng ${p.w} mm.`
  if (bottom > p.h + 0.01) return `Tem tràn dọc: cần ${Math.round(bottom * 10) / 10} mm, tờ cao ${p.h} mm.`
  return ''
}

export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
const isAlign = (v: unknown): v is Align => v === 'left' || v === 'center' || v === 'right'
const isFont = (v: unknown): v is FontId => v === 'sans' || v === 'narrow' || v === 'mono'
const isPerPage = (v: unknown): v is PerPage => v === 1 || v === 2 || v === 4 || v === 8
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export function block(field: string, size: number | 'auto', opts: Partial<Omit<Block, 'field' | 'size'>> = {}): Block {
  return {
    field, size,
    maxSize: opts.maxSize ?? (typeof size === 'number' ? size : 40),
    show: opts.show ?? true, bold: opts.bold ?? false, align: opts.align ?? 'left',
    prefix: opts.prefix ?? '', rule: opts.rule ?? false,
    ...(opts.box ? { box: opts.box } : {}),
  }
}

function normalizeBlock(raw: unknown, def: Block): Block {
  if (!raw || typeof raw !== 'object') return { ...def }
  const r = raw as Record<string, unknown>
  const size = r.size === 'auto' ? 'auto' : num(r.size)
  const box = r.box && typeof r.box === 'object' ? (r.box as Record<string, unknown>) : null
  const out: Block = {
    field: def.field,
    show: typeof r.show === 'boolean' ? r.show : def.show,
    size: size ?? def.size,
    maxSize: num(r.maxSize) ?? def.maxSize,
    bold: typeof r.bold === 'boolean' ? r.bold : def.bold,
    align: isAlign(r.align) ? r.align : def.align,
    prefix: typeof r.prefix === 'string' ? r.prefix : def.prefix,
    rule: typeof r.rule === 'boolean' ? r.rule : def.rule,
  }
  if (box && [box.x, box.y, box.w, box.h].every((v) => num(v) !== null)) {
    out.box = { x: box.x as number, y: box.y as number, w: box.w as number, h: box.h as number }
  }
  return out
}

/**
 * Chuẩn hoá mẫu đọc từ bộ nhớ (có thể hỏng/cũ): giữ thứ tự khối đã lưu, bỏ trường không còn,
 * thêm trường mới (theo vị trí trong mặc định, ẩn để không làm đổi nhãn đang dùng).
 */
export function normalizeTemplate(raw: unknown, def: LabelTemplate): LabelTemplate {
  if (!raw || typeof raw !== 'object') return structuredClone(def)
  const r = raw as Record<string, unknown>
  const defs = new Map(def.blocks.map((b) => [b.field, b]))
  const seen = new Set<string>()
  const blocks: Block[] = []
  if (Array.isArray(r.blocks)) {
    for (const b of r.blocks) {
      const field = b && typeof b === 'object' ? (b as Record<string, unknown>).field : undefined
      if (typeof field !== 'string' || !defs.has(field) || seen.has(field)) continue
      seen.add(field)
      blocks.push(normalizeBlock(b, defs.get(field)!))
    }
  }
  const fresh = blocks.length === 0
  def.blocks.forEach((d, i) => {
    if (seen.has(d.field)) return
    const b = { ...d, show: fresh ? d.show : false }
    // chèn sau khối đứng trước nó trong mặc định (nếu có), không thì cuối
    const prev = def.blocks.slice(0, i).reverse().find((p) => seen.has(p.field) || blocks.some((x) => x.field === p.field))
    const at = prev ? blocks.findIndex((x) => x.field === prev.field) + 1 : blocks.length
    blocks.splice(at, 0, b)
  })
  return {
    v: 1,
    font: isFont(r.font) ? r.font : def.font,
    perPage: isPerPage(r.perPage) ? r.perPage : def.perPage,
    codeType: r.codeType === 'qr' || r.codeType === 'code128' ? r.codeType : def.codeType,
    blocks,
    paper: r.paper === undefined ? def.paper : normalizePaper(r.paper),
    offsetX: clamp(num(r.offsetX) ?? def.offsetX, -20, 20),
    offsetY: clamp(num(r.offsetY) ?? def.offsetY, -20, 20),
  }
}

export function normalizePaper(raw: unknown): Paper | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const n = (k: keyof Paper) => num(r[k])
  const keys = ['w', 'h', 'cols', 'rows', 'labelW', 'labelH', 'marginLeft', 'marginTop', 'gapX', 'gapY'] as const
  if (keys.some((k) => n(k) === null)) return null
  const p: Paper = {
    name: typeof r.name === 'string' && r.name.trim() ? r.name : 'Khổ tự đặt',
    w: n('w')!, h: n('h')!, cols: n('cols')!, rows: n('rows')!, labelW: n('labelW')!, labelH: n('labelH')!,
    marginLeft: n('marginLeft')!, marginTop: n('marginTop')!, gapX: n('gapX')!, gapY: n('gapY')!,
    rotate: r.rotate === 90 || r.rotate === 270 ? r.rotate : 0,
    outline: r.outline === true,
  }
  return paperError(p) ? null : p
}

export function moveBlock(blocks: Block[], index: number, dir: -1 | 1): Block[] {
  const j = index + dir
  if (index < 0 || index >= blocks.length || j < 0 || j >= blocks.length) return blocks
  const out = blocks.slice()
  ;[out[index], out[j]] = [out[j], out[index]]
  return out
}

export function patchBlock(blocks: Block[], field: string, patch: Partial<Omit<Block, 'field'>>): Block[] {
  return blocks.map((b) => (b.field === field ? { ...b, ...patch } : b))
}

const limits = (kind: FieldDef['kind']) => (kind === 'code' ? [MIN_CODE_MM, MAX_CODE_MM] : [MIN_PT, MAX_PT])

/** Tăng/giảm cỡ. Đang 'auto' thì bắt đầu từ maxSize. */
export function stepSize(b: Block, delta: number, kind: FieldDef['kind'] = 'text'): Block {
  const [lo, hi] = limits(kind)
  const base = b.size === 'auto' ? b.maxSize : b.size
  const size = clamp(Math.round(base + delta), lo, hi)
  return { ...b, size, maxSize: b.size === 'auto' ? b.maxSize : size }
}

/** Bật/tắt tự co. Bật: cỡ hiện tại thành cỡ tối đa. Tắt: dùng lại cỡ tối đa. */
export function toggleAuto(b: Block): Block {
  if (b.size === 'auto') return { ...b, size: b.maxSize }
  return { ...b, maxSize: b.size, size: 'auto' }
}

/** Nhân mọi cỡ với `factor` (khi đổi số nhãn / trang). */
export function scaleBlocks(blocks: Block[], factor: number, kindOf: (field: string) => FieldDef['kind'] = () => 'text'): Block[] {
  return blocks.map((b) => {
    const [lo, hi] = limits(kindOf(b.field))
    const s = (n: number) => clamp(Math.round(n * factor), lo, hi)
    return { ...b, size: b.size === 'auto' ? 'auto' : s(b.size), maxSize: s(b.maxSize) }
  })
}

/** Hệ số co giãn cỡ chữ khi đổi số nhãn / trang (theo kích thước ô nhãn, lấy cạnh nhỏ hơn). */
export function perPageFactor(from: PerPage, to: PerPage): number {
  return paperFactor(a4Paper(from), a4Paper(to))
}

/** Hệ số co giãn khi đổi khổ giấy: theo cạnh ngắn của vùng chữ. */
export function paperFactor(from: Paper, to: Paper): number {
  const side = (p: Paper) => Math.min(...contentSize(p))
  return side(to) / side(from)
}

/**
 * Tìm cỡ lớn nhất trong [min, max] mà `fits(size)` đúng (tìm nhị phân, bước 0.5).
 * `fits` phải đơn điệu: cỡ nhỏ hơn thì càng vừa.
 */
export function fitSize(fits: (size: number) => boolean, max: number, min = MIN_PT): number {
  if (fits(max)) return max
  let lo = min, hi = max
  for (let i = 0; i < 12 && hi - lo > 0.5; i++) {
    const mid = (lo + hi) / 2
    if (fits(mid)) lo = mid
    else hi = mid
  }
  return Math.floor(lo * 2) / 2
}

// ---------- Mẫu có tên ----------
export interface NamedTemplate { name: string; t: LabelTemplate }

export function saveNamed(list: NamedTemplate[], name: string, t: LabelTemplate): NamedTemplate[] {
  const n = name.trim()
  if (!n) return list
  const i = list.findIndex((x) => x.name.toLowerCase() === n.toLowerCase())
  const item = { name: n, t: structuredClone(t) }
  if (i < 0) return [...list, item].sort((a, b) => a.name.localeCompare(b.name, 'vi'))
  const out = list.slice()
  out[i] = item
  return out
}

export function removeNamed(list: NamedTemplate[], name: string): NamedTemplate[] {
  return list.filter((x) => x.name !== name)
}

/** Đổi tên; trả nguyên danh sách nếu tên mới rỗng hoặc trùng mẫu khác. */
export function renameNamed(list: NamedTemplate[], from: string, to: string): NamedTemplate[] {
  const n = to.trim()
  if (!n || list.some((x) => x.name !== from && x.name.toLowerCase() === n.toLowerCase())) return list
  return list.map((x) => (x.name === from ? { ...x, name: n } : x)).sort((a, b) => a.name.localeCompare(b.name, 'vi'))
}

export function normalizeNamedList(raw: unknown, def: LabelTemplate): NamedTemplate[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((x): x is { name: string; t: unknown } => !!x && typeof x === 'object' && typeof (x as { name?: unknown }).name === 'string')
    .map((x) => ({ name: x.name, t: normalizeTemplate(x.t, def) }))
}

/** Chia danh sách thành các trang `per` ô; `skip` ô đầu của trang 1 để trống (tờ tem đã dùng dở). */
export function paginate<T>(items: T[], per: number, skip = 0): (T | null)[][] {
  const s = clamp(Math.floor(skip), 0, Math.max(0, per - 1))
  const all: (T | null)[] = [...Array<null>(s).fill(null), ...items]
  const pages: (T | null)[][] = []
  if (items.length === 0) return pages
  for (let i = 0; i < all.length; i += per) pages.push(all.slice(i, i + per))
  return pages
}
