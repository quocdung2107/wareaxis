// Máy tính chính nghe điện thoại suốt lúc app đang mở (mọi trang), không chỉ khi đang ở thẻ Kiểm kê nhiều máy.
// Một bản duy nhất cho cả app; giao diện đăng ký nhận trạng thái và nhật ký.
import { getHostIdentity, type HostIdentity } from './pairing.ts'
import type { HostHandle, HostStatus } from './rtc.ts'
import type { HostEvent } from './session.ts'

const ON_KEY = 'wms.syncHostOn'

let handle: HostHandle | null = null
let status: HostStatus = { state: 'off' }
let events: HostEvent[] = []
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())

export function hostState() { return { status, events } }
export function subscribeHost(f: () => void) { subs.add(f); return () => void subs.delete(f) }

export const hostEnabled = () => globalThis.localStorage?.getItem(ON_KEY) === '1' && !!getHostIdentity()

/** Bật nghe với danh tính `id` (thay phiên đang nghe nếu có). */
export async function startHostService(id: HostIdentity): Promise<void> {
  handle?.stop()
  globalThis.localStorage?.setItem(ON_KEY, '1')
  const { startHost } = await import('./rtc.ts')
  handle = startHost(id, {
    status: (s) => { status = s; emit() },
    event: (e) => { events = [e, ...events].slice(0, 20); emit() },
  })
}

export function stopHostService(): void {
  globalThis.localStorage?.setItem(ON_KEY, '0')
  handle?.stop()
  handle = null
  status = { state: 'off' }
  emit()
}

/** Gọi một lần khi app mở: máy đã bật làm máy chính thì nghe tiếp. */
export function autoStartHost(): void {
  if (handle || typeof RTCPeerConnection === 'undefined' || !hostEnabled()) return
  const id = getHostIdentity()
  if (id) void startHostService(id)
}
