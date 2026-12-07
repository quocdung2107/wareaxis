// Nhãn vị trí / SKU: trường, mẫu mặc định theo số nhãn/trang, chuyển tuỳ chọn cũ. Module thuần (test được).
import { block, type FieldDef, type LabelTemplate, type PerPage } from './model.ts'

export type CodeSource = 'location' | 'sku' | 'batch'

export const LOC_FIELDS: FieldDef[] = [
  { id: 'location', label: 'Vị trí', kind: 'text' },
  { id: 'sku', label: 'SKU', kind: 'text' },
  { id: 'batch', label: 'Lô (Batch)', kind: 'text' },
  { id: 'description', label: 'Tên hàng', kind: 'text' },
  { id: 'expiry', label: 'Hạn dùng', kind: 'text' },
  { id: 'code', label: 'Mã vạch / QR', kind: 'code' },
]

// Cỡ (pt) theo số nhãn / trang, giữ đúng như bản cũ. code = chiều cao mã vạch / cạnh QR (mm).
const SIZES: Record<PerPage, { loc: number; sku: number; batch: number; desc: number; bar: number; qr: number }> = {
  1: { loc: 90, sku: 50, batch: 40, desc: 24, bar: 30, qr: 40 },
  2: { loc: 80, sku: 42, batch: 34, desc: 20, bar: 22, qr: 30 },
  4: { loc: 40, sku: 26, batch: 22, desc: 14, bar: 12, qr: 28 },
  8: { loc: 30, sku: 18, batch: 16, desc: 11, bar: 10, qr: 18 },
}

export function locDefault(perPage: PerPage = 4, codeType: 'code128' | 'qr' = 'code128'): LabelTemplate {
  const s = SIZES[perPage]
  return {
    v: 1, font: 'sans', perPage, codeType, paper: null, offsetX: 0, offsetY: 0,
    blocks: [
      block('location', 'auto', { maxSize: s.loc, bold: true, align: 'center' }),
      block('sku', 'auto', { maxSize: s.sku, bold: true, align: 'center' }),
      block('batch', s.batch, { bold: true, align: 'center', prefix: 'Lô ' }),
      block('description', s.desc, { align: 'center' }),
      block('expiry', s.desc, { align: 'center', prefix: 'HSD ', show: false }),
      block('code', codeType === 'qr' ? s.qr : s.bar, { align: 'center', show: false }),
    ],
  }
}

export const LOC_DEFAULT = locDefault()

/** Tuỳ chọn cũ (khoá wa.label.prefs): perPage, show{...}, code, codeType. */
export function migrateOldLocPrefs(old: unknown): LabelTemplate | null {
  if (!old || typeof old !== 'object') return null
  const o = old as Record<string, unknown>
  const perPage = ([1, 2, 4, 8] as const).find((p) => p === o.perPage) ?? 4
  const codeType = o.codeType === 'qr' ? 'qr' : 'code128'
  const t = locDefault(perPage, codeType)
  const show = (o.show && typeof o.show === 'object' ? o.show : {}) as Record<string, unknown>
  t.blocks = t.blocks.map((b) => {
    if (b.field === 'code') return { ...b, show: typeof o.code === 'string' && o.code !== 'none' }
    const v = show[b.field]
    return typeof v === 'boolean' ? { ...b, show: v } : b
  })
  return t
}

/** Nguồn giá trị mã từ tuỳ chọn cũ ('none' → vị trí). */
export function oldCodeSource(old: unknown): CodeSource {
  const c = old && typeof old === 'object' ? (old as Record<string, unknown>).code : undefined
  return c === 'sku' || c === 'batch' ? c : 'location'
}
