// Đọc/ghi mẫu nhãn trong localStorage (chuẩn hoá khi đọc để dữ liệu cũ/hỏng không làm chết trang).
import { useCallback, useState } from 'react'
import { normalizeTemplate, type LabelTemplate } from './model.ts'

// ---------- Lưu trữ (localStorage, chuẩn hoá khi đọc) ----------
export function readJson(key: string): unknown {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : undefined
  } catch {
    return undefined
  }
}
export function writeJson(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v))
  } catch {
    /* bỏ qua */
  }
}

/** Mẫu đang dùng của một loại nhãn. `legacy` chuyển tuỳ chọn cũ khi chưa có mẫu v2. */
export function useStoredTemplate(key: string, def: LabelTemplate, legacy?: () => LabelTemplate | null) {
  const [t, setT] = useState<LabelTemplate>(() => {
    const raw = readJson(key)
    if (raw !== undefined) return normalizeTemplate(raw, def)
    return legacy?.() ?? structuredClone(def)
  })
  const set = useCallback((next: LabelTemplate | ((p: LabelTemplate) => LabelTemplate)) => {
    setT((prev) => {
      const v = typeof next === 'function' ? next(prev) : next
      writeJson(key, v)
      return v
    })
  }, [key])
  return [t, set] as const
}

