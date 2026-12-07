// Danh sách nhãn vị trí từ file Excel/CSV ngoài (hàng mới về, hàng dự kiến nhập). Module thuần (test được).
import { asDate, asText, normKey, type Cell } from '../../shared/excel/reader.ts'

export type ListField = 'location' | 'sku' | 'batch' | 'description' | 'expiry'
export type ListMapping = Partial<Record<ListField, number>>
export interface ListItem { key: string; location: string; sku: string; batch: string; description: string; expiry: string }

export const LIST_FIELDS: { k: ListField; label: string }[] = [
  { k: 'location', label: 'Vị trí' },
  { k: 'sku', label: 'SKU / Mã hàng' },
  { k: 'batch', label: 'Lô (Batch)' },
  { k: 'description', label: 'Tên hàng' },
  { k: 'expiry', label: 'Hạn dùng' },
]

const ALIASES: Record<ListField, string[]> = {
  location: ['vi tri', 'location', 'bin', 'ma vi tri', 'vi tri du kien', 'vi tri nhap', 'ke', 'o ke'],
  sku: ['sku', 'ma hang', 'ma hang hoa', 'item code', 'item', 'material', 'ma vt', 'ma sp', 'ma san pham'],
  batch: ['batch no', 'batch', 'so lo', 'lo hang', 'lo', 'lot no', 'lot'],
  description: ['ten hang', 'description', 'ten hang hoa', 'mo ta', 'item description', 'ten san pham', 'ten sp'],
  expiry: ['han dung', 'hsd', 'expiry date', 'expire date', 'han su dung'],
}

/** Đoán cột theo tên tiêu đề (không phân biệt dấu, hoa thường). */
export function guessListMapping(headers: string[]): ListMapping {
  const out: ListMapping = {}
  const used = new Set<number>()
  for (const { k } of LIST_FIELDS) {
    for (const alias of ALIASES[k]) {
      const i = headers.findIndex((h, idx) => !used.has(idx) && normKey(h) === alias)
      if (i >= 0) { out[k] = i; used.add(i); break }
    }
  }
  return out
}

export const MAX_LIST_ROWS = 3000

/** Dòng → nhãn. Bỏ dòng không có cả vị trí lẫn SKU. */
export function rowsToItems(rows: Cell[][], m: ListMapping): { items: ListItem[]; skipped: number; capped: boolean } {
  const get = (r: Cell[], k: ListField) => (m[k] === undefined ? '' : k === 'expiry' ? asDate(r[m[k]!] ?? null) : asText(r[m[k]!] ?? null))
  const items: ListItem[] = []
  let skipped = 0
  for (const r of rows) {
    const it = { location: get(r, 'location'), sku: get(r, 'sku'), batch: get(r, 'batch'), description: get(r, 'description'), expiry: get(r, 'expiry') }
    if (!it.location && !it.sku) { skipped++; continue }
    if (items.length >= MAX_LIST_ROWS) return { items, skipped, capped: true }
    items.push({ key: `f${items.length}`, ...it })
  }
  return { items, skipped, capped: false }
}

/** Mỗi vị trí một nhãn (giữ thứ tự xuất hiện đầu tiên). */
export function uniqueLocations<T extends { location: string }>(items: T[]): T[] {
  const seen = new Set<string>()
  return items.filter((i) => i.location && !seen.has(i.location) && !!seen.add(i.location))
}

/** File mẫu CSV (UTF-8 có BOM để Excel đọc đúng dấu). */
export const SAMPLE_CSV = '﻿Vị trí,SKU,Lô,Tên hàng,Hạn dùng\r\nA-01-01,550076339,12653988,Dầu nhớt 4L,2027-05-14\r\nA-01-02,,,,\r\n'
