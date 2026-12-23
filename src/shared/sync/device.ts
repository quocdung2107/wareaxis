// Mã thiết bị và tên người đếm của máy này.
// Mã thiết bị: một UUID v7 tạo một lần trên mỗi máy, để máy tính biết phần đếm đến từ máy nào.
// Lưu ở localStorage với khoá KHÔNG bắt đầu bằng `wa.`, vì file sao lưu mang theo các khoá
// `wa.*` (xem pickSettings): khôi phục backup sang máy khác không được nhân bản mã thiết bị.
import { isUuidv7, uuidv7 } from './uuid7.ts'

export const DEVICE_ID_KEY = 'wms.deviceId'
export const COUNTER_NAME_KEY = 'wms.counterName'

type Store = Pick<Storage, 'getItem' | 'setItem'>

// Nơi không có localStorage (node:test): giữ trong bộ nhớ của tiến trình.
const mem = new Map<string, string>()
const memStore: Store = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) }
const defaultStore = (): Store => (globalThis as { localStorage?: Store }).localStorage ?? memStore

export function getDeviceId(storage: Store = defaultStore()): string {
  const cur = storage.getItem(DEVICE_ID_KEY)
  if (isUuidv7(cur)) return cur
  const id = uuidv7()
  storage.setItem(DEVICE_ID_KEY, id)
  return id
}

/** Tên người đếm trên máy này (nhập một lần); rỗng nếu chưa đặt. */
export function getCounterName(storage: Store = defaultStore()): string {
  return (storage.getItem(COUNTER_NAME_KEY) ?? '').trim()
}

export function setCounterName(name: string, storage: Store = defaultStore()): void {
  storage.setItem(COUNTER_NAME_KEY, name.trim().slice(0, 40))
}
