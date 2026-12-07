// Nhãn giao hàng: trường, mẫu mặc định, dữ liệu nhập, dựng giá trị từng nhãn. Module thuần (test được).
import type { Customer } from '../../shared/inventory/customers.ts'
import { block, type FieldDef, type LabelTemplate } from './model.ts'

export const CUSTOM_COUNT = 3

export const SHIP_FIELDS: FieldDef[] = [
  { id: 'sender.name', label: 'Người gửi', kind: 'text' },
  { id: 'sender.address', label: 'Địa chỉ người gửi', kind: 'text' },
  { id: 'sender.phone', label: 'SĐT người gửi', kind: 'text' },
  { id: 'rcp.name', label: 'Người nhận', kind: 'text' },
  { id: 'rcp.address', label: 'Địa chỉ nhận', kind: 'text' },
  { id: 'rcp.contact', label: 'Người liên hệ', kind: 'text' },
  { id: 'rcp.phone', label: 'SĐT người nhận', kind: 'text' },
  { id: 'order.code', label: 'Mã đơn (chữ)', kind: 'text' },
  { id: 'order.barcode', label: 'Mã đơn (mã vạch/QR)', kind: 'code' },
  { id: 'package', label: 'Số kiện (Kiện 1/N)', kind: 'text' },
  { id: 'weight', label: 'Khối lượng', kind: 'text' },
  { id: 'date', label: 'Ngày gửi', kind: 'text' },
  { id: 'carrier', label: 'Nhà vận tải', kind: 'text' },
  { id: 'cod', label: 'Thu hộ (COD)', kind: 'text' },
  { id: 'flags', label: 'Cảnh báo (Dễ vỡ…)', kind: 'text' },
  { id: 'note', label: 'Ghi chú', kind: 'text' },
  ...Array.from({ length: CUSTOM_COUNT }, (_, i): FieldDef => ({ id: `custom${i + 1}`, label: `Trường tự đặt ${i + 1}`, kind: 'text' })),
]

/** Cỡ mặc định cho 1 nhãn / trang A4. */
export const SHIP_DEFAULT: LabelTemplate = {
  v: 1, font: 'sans', perPage: 1, codeType: 'code128', paper: null, offsetX: 0, offsetY: 0,
  blocks: [
    block('sender.name', 18, { bold: true, prefix: 'Người gửi: ' }),
    block('sender.address', 16),
    block('sender.phone', 16, { prefix: 'ĐT: ', rule: true }),
    block('rcp.name', 'auto', { maxSize: 44, bold: true, prefix: '' }),
    block('rcp.address', 28),
    block('rcp.contact', 24, { prefix: 'Liên hệ: ' }),
    block('rcp.phone', 32, { bold: true, prefix: 'ĐT: ', rule: true }),
    block('order.code', 'auto', { maxSize: 32, bold: true, prefix: 'Mã đơn: ' }),
    block('order.barcode', 18, { align: 'center' }),
    block('package', 40, { bold: true, align: 'center' }),
    block('weight', 22, { prefix: 'KL: ' }),
    block('date', 22, { prefix: 'Ngày gửi: ' }),
    block('carrier', 22, { prefix: 'NVT: ' }),
    block('cod', 26, { bold: true, prefix: 'COD: ' }),
    block('flags', 28, { bold: true, align: 'center' }),
    block('note', 22),
    ...Array.from({ length: CUSTOM_COUNT }, (_, i) => block(`custom${i + 1}`, 22)),
  ],
}

export interface Sender { name: string; address: string; phone: string }
export const EMPTY_SENDER: Sender = { name: '', address: '', phone: '' }

export interface Recipient { name: string; address: string; contact: string; phone: string }
export interface CustomField { label: string; value: string }

export interface ShipDraft {
  /** Mã khách nếu chọn từ danh bạ ('' = nhập tay). */
  customerCode: string
  rcp: Recipient
  orderCode: string
  /** YYYY-MM-DD ('' = không in). */
  date: string
  carrier: string
  weight: string
  cod: string
  packages: string
  flags: { fragile: boolean; upright: boolean; dry: boolean }
  note: string
  custom: CustomField[]
}

export const emptyDraft = (): ShipDraft => ({
  customerCode: '',
  rcp: { name: '', address: '', contact: '', phone: '' },
  orderCode: '', date: '', carrier: '', weight: '', cod: '', packages: '1',
  flags: { fragile: false, upright: false, dry: false },
  note: '',
  custom: Array.from({ length: CUSTOM_COUNT }, () => ({ label: '', value: '' })),
})

/** Chuẩn hoá bản nháp đọc từ bộ nhớ (có thể thiếu trường). */
export function normalizeDraft(raw: unknown): ShipDraft {
  const d = emptyDraft()
  if (!raw || typeof raw !== 'object') return d
  const r = raw as Record<string, unknown>
  const s = (v: unknown) => (typeof v === 'string' ? v : '')
  const rcp = (r.rcp ?? {}) as Record<string, unknown>
  const flags = (r.flags ?? {}) as Record<string, unknown>
  const custom = Array.isArray(r.custom) ? r.custom : []
  return {
    customerCode: s(r.customerCode),
    rcp: { name: s(rcp.name), address: s(rcp.address), contact: s(rcp.contact), phone: s(rcp.phone) },
    orderCode: s(r.orderCode), date: s(r.date), carrier: s(r.carrier), weight: s(r.weight), cod: s(r.cod),
    packages: s(r.packages) || '1',
    flags: { fragile: flags.fragile === true, upright: flags.upright === true, dry: flags.dry === true },
    note: s(r.note),
    custom: d.custom.map((_, i) => {
      const c = (custom[i] ?? {}) as Record<string, unknown>
      return { label: s(c.label), value: s(c.value) }
    }),
  }
}

/** Địa chỉ giao; trống thì dùng địa chỉ chung. */
export const addressOf = (c: Customer) => c.delivery_address.trim() || c.address.trim()
export const phoneOf = (c: Customer) => [c.phone1, c.phone2].map((p) => p.trim()).filter(Boolean).join(' / ')

export function recipientFromCustomer(c: Customer): Recipient {
  return { name: c.name.trim(), address: addressOf(c), contact: c.contact.trim(), phone: phoneOf(c) }
}

export const MAX_PACKAGES = 500
/** Số kiện hợp lệ 1..500; sai/trống = 1. */
export function packageCount(s: string): number {
  const n = Math.floor(Number(s.trim()))
  return Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_PACKAGES) : 1
}

/** YYYY-MM-DD → dd/mm/yyyy (sai định dạng thì giữ nguyên). */
export function fmtDay(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim())
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso.trim()
}

/** Thêm " kg" khi khối lượng là số thuần. */
export function fmtWeight(s: string): string {
  const t = s.trim()
  return /^\d+([.,]\d+)?$/.test(t) ? `${t} kg` : t
}

export function flagsText(f: ShipDraft['flags']): string {
  return [f.fragile && 'DỄ VỠ', f.upright && 'KHÔNG LẬT NGƯỢC', f.dry && 'TRÁNH ẨM'].filter(Boolean).join(' · ')
}

/** Giá trị các trường cho nhãn kiện thứ `i` (1-based) trên tổng `n`. */
export function shipValues(d: ShipDraft, sender: Sender, i: number, n: number): Record<string, string> {
  const v: Record<string, string> = {
    'sender.name': sender.name.trim(),
    'sender.address': sender.address.trim(),
    'sender.phone': sender.phone.trim(),
    'rcp.name': d.rcp.name.trim(),
    'rcp.address': d.rcp.address.trim(),
    'rcp.contact': d.rcp.contact.trim(),
    'rcp.phone': d.rcp.phone.trim(),
    'order.code': d.orderCode.trim(),
    'order.barcode': d.orderCode.trim(),
    package: `Kiện ${i}/${n}`,
    weight: fmtWeight(d.weight),
    date: fmtDay(d.date),
    carrier: d.carrier.trim(),
    cod: d.cod.trim(),
    flags: flagsText(d.flags),
    note: d.note.trim(),
  }
  d.custom.forEach((c, k) => {
    const label = c.label.trim()
    const value = c.value.trim()
    v[`custom${k + 1}`] = value ? (label ? `${label}: ${value}` : value) : ''
  })
  return v
}

/** Lý do chưa in được ('' = in được). */
export function shipBlocker(d: ShipDraft): string {
  if (!d.rcp.name.trim()) return 'Chưa có tên người nhận.'
  if (!d.rcp.address.trim()) return 'Chưa có địa chỉ người nhận.'
  return ''
}

// ---------- Chuyển tuỳ chọn cũ (tab "Địa chỉ giao hàng", khoá wa.label.address) ----------
type OldLine = 'name' | 'address' | 'contact' | 'phone' | 'note'
const OLD_MAP: Record<OldLine, string> = { name: 'rcp.name', address: 'rcp.address', contact: 'rcp.contact', phone: 'rcp.phone', note: 'note' }

/** Mẫu mới giữ cỡ chữ/đậm của 5 dòng cũ; các dòng mới theo mặc định (dòng trống không in nên không đổi nhãn cũ). */
export function migrateOldAddressPrefs(old: unknown): LabelTemplate | null {
  if (!old || typeof old !== 'object') return null
  const o = old as Record<string, unknown>
  const t = structuredClone(SHIP_DEFAULT)
  t.blocks = t.blocks.map((b) => {
    const line = (Object.keys(OLD_MAP) as OldLine[]).find((k) => OLD_MAP[k] === b.field)
    if (!line) return b
    const size = o[`${line}Size`]
    const bold = o[`${line}Bold`]
    return {
      ...b,
      size: typeof size === 'number' ? size : b.size,
      maxSize: typeof size === 'number' ? size : b.maxSize,
      bold: typeof bold === 'boolean' ? bold : b.bold,
    }
  })
  return t
}

// ---------- Mở nhãn giao từ nơi khác (Lệnh lấy hàng) ----------
export const SHIP_DRAFT_KEY = 'wa.label.ship.draft'
export const SHIP_TAB_ID = 'address'

/** Ghi bản nháp mới (giữ người gửi) rồi mở Label Maker ở tab Nhãn giao hàng. */
export function openShippingLabel(patch: Partial<ShipDraft>) {
  try {
    localStorage.setItem(SHIP_DRAFT_KEY, JSON.stringify({ ...emptyDraft(), ...patch }))
    localStorage.setItem('wa.label.tab', JSON.stringify({ id: SHIP_TAB_ID }))
  } catch {
    /* bỏ qua: vẫn mở trang */
  }
  location.hash = '#/label'
}
