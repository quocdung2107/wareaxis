// Hàm dùng chung cho bàn phím số trong app (tách khỏi NumPad.tsx để fast refresh và test dưới node).
import { useSyncExternalStore } from 'react'

/** Màn hình cảm ứng (ngón tay): dùng bàn phím số trong app thay bàn phím hệ thống. */
const coarse = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches
const subscribe = (cb: () => void) => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {}
  const mq = window.matchMedia('(pointer: coarse)')
  mq.addEventListener('change', cb)
  return () => mq.removeEventListener('change', cb)
}
export const useTouchKeypad = () => useSyncExternalStore(subscribe, coarse, () => false)

/** Áp một phím lên chuỗi phép tính. Phím "⌫" xoá ký tự cuối; × ÷ − đổi về * / -. */
export function applyKey(value: string, key: string): string {
  if (key === '⌫') return value.slice(0, -1)
  if (key === 'C') return ''
  const ch = key === '×' ? '*' : key === '÷' ? '/' : key === '−' ? '-' : key
  return value + ch
}

