// Tem khách hàng (mẫu cố định): 2 dòng canh giữa, tên + mã khách, sẵn khổ Tomy 109. Module thuần.
import { customerKey, type Customer } from '../../shared/inventory/customers.ts'
import { block, TOMY_109, type FieldDef, type LabelTemplate } from './model.ts'

export const CUST_FIELDS: FieldDef[] = [
  { id: 'name', label: 'Tên khách', kind: 'text' },
  { id: 'code', label: 'Mã khách', kind: 'text' },
  { id: 'short', label: 'Tên viết tắt', kind: 'text' },
]

export const CUST_DEFAULT: LabelTemplate = {
  v: 1, font: 'narrow', perPage: 8, codeType: 'code128', paper: structuredClone(TOMY_109), offsetX: 0, offsetY: 0,
  blocks: [
    block('name', 'auto', { maxSize: 11, bold: true, align: 'center' }),
    block('code', 'auto', { maxSize: 10, align: 'center' }),
    block('short', 'auto', { maxSize: 9, align: 'center', show: false }),
  ],
}

export interface CustPick { code: string; qty: number }
export const MAX_QTY = 2000

/** Tem theo thứ tự chọn, mỗi khách lặp `qty` lần. Khách đã xoá khỏi danh bạ thì bỏ qua. */
export function custItems(picks: CustPick[], customers: Customer[]) {
  const byKey = new Map(customers.map((c) => [customerKey(c.code), c]))
  const out: { key: string; values: Record<string, string> }[] = []
  for (const p of picks) {
    const c = byKey.get(customerKey(p.code))
    if (!c) continue
    const n = Math.min(MAX_QTY, Math.max(0, Math.floor(p.qty)))
    for (let i = 0; i < n; i++) out.push({ key: `${c.code}#${i}`, values: { name: c.name, code: c.code, short: c.short_name } })
  }
  return out
}

export function normalizePicks(raw: unknown): CustPick[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((p): p is { code: string; qty: unknown } => !!p && typeof p === 'object' && typeof (p as { code?: unknown }).code === 'string')
    .map((p) => ({ code: p.code, qty: typeof p.qty === 'number' && Number.isFinite(p.qty) ? p.qty : 1 }))
}
