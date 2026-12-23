// Ghép máy bằng mã QR. Máy tính chính có một "danh tính kết nối" (host_id + secret) lưu trên chính máy đó;
// mã QR chứa cả hai. Điện thoại quét một lần thì nhớ máy tính, lần sau bấm Đồng bộ là được.
// secret dùng để ký mọi tin bắt tay (HMAC-SHA256): người khác trên kênh Supabase không đọc được QR thì không
// giả được lời mời / lời đáp, nên không chen vào giữa được. Dữ liệu đi qua WebRTC đã được mã hoá (DTLS).
//
// Lưu ở localStorage với khoá `wms.*` (không theo file sao lưu `wa.*`), để khôi phục backup sang máy khác
// không nhân bản danh tính kết nối.

export const HOST_KEY = 'wms.syncHost'
export const PAIRED_KEY = 'wms.pairedHosts'
export const PAIR_PARAM = 'ket-noi'
const PREFIX = 'WA1'

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const mem = new Map<string, string>()
const memStore: Store = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v), removeItem: (k) => void mem.delete(k) }
const defaultStore = (): Store => (globalThis as { localStorage?: Store }).localStorage ?? memStore

export interface HostIdentity { host_id: string; secret: string; name: string; created_at: string }
export interface PairedHost { host_id: string; secret: string; name: string; paired_at: string; last_sync_at?: string; last_result?: string }

// ---------- base64url, ngẫu nhiên, HMAC ----------

export function toB64url(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromB64url(str: string): Uint8Array {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4))
  const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/') + pad)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export const randomId = (bytes = 16) => toB64url(globalThis.crypto.getRandomValues(new Uint8Array(bytes)))

const enc = new TextEncoder()
const keyCache = new Map<string, Promise<CryptoKey>>()
function hmacKey(secret: string): Promise<CryptoKey> {
  let k = keyCache.get(secret)
  if (!k) {
    k = globalThis.crypto.subtle.importKey('raw', fromB64url(secret) as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
    keyCache.set(secret, k)
  }
  return k
}

export async function hmac(secret: string, text: string): Promise<string> {
  const sig = await globalThis.crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(text))
  return toB64url(new Uint8Array(sig))
}

export async function verifyHmac(secret: string, text: string, mac: unknown): Promise<boolean> {
  if (typeof mac !== 'string' || !mac) return false
  try {
    return await globalThis.crypto.subtle.verify('HMAC', await hmacKey(secret), fromB64url(mac) as BufferSource, enc.encode(text))
  } catch {
    return false
  }
}

// ---------- nội dung mã QR ----------

const ID_RE = /^[A-Za-z0-9_-]{16,64}$/

/** Chuỗi ghép máy: WA1.<host_id>.<secret>.<tên máy base64url>. */
export function pairCode(h: Pick<HostIdentity, 'host_id' | 'secret' | 'name'>): string {
  return [PREFIX, h.host_id, h.secret, toB64url(enc.encode(h.name.slice(0, 40)))].join('.')
}

/** Mã QR là một đường dẫn mở app (quét bằng camera trên Android cũng mở đúng app); trong app thì đọc chuỗi ghép máy. */
export function pairUrl(h: Pick<HostIdentity, 'host_id' | 'secret' | 'name'>, appUrl: string): string {
  const u = new URL(appUrl)
  u.search = `?${PAIR_PARAM}=${pairCode(h)}`
  u.hash = '#/data'
  return u.toString()
}

/** Đọc chuỗi ghép máy từ nội dung QR (đường dẫn hoặc chuỗi WA1 trần). Sai dạng trả null. */
export function parsePairCode(text: string): Pick<HostIdentity, 'host_id' | 'secret' | 'name'> | null {
  let code = text.trim()
  const m = /[?&]ket-noi=([^&#\s]+)/.exec(code)
  if (m) code = decodeURIComponent(m[1])
  const [p, host_id, secret, nameB64] = code.split('.')
  if (p !== PREFIX || !ID_RE.test(host_id ?? '') || !ID_RE.test(secret ?? '')) return null
  let name = ''
  try { name = new TextDecoder().decode(fromB64url(nameB64 ?? '')).slice(0, 40) } catch { /* tên hỏng: để trống */ }
  return { host_id, secret, name: name || 'Máy tính kho' }
}

// ---------- lưu trên máy ----------

function readJson<T>(store: Store, key: string, fallback: T): T {
  try {
    const v = store.getItem(key)
    return v ? (JSON.parse(v) as T) : fallback
  } catch {
    return fallback
  }
}

/** Danh tính máy tính chính của máy này (null nếu chưa bật). */
export function getHostIdentity(store: Store = defaultStore()): HostIdentity | null {
  const h = readJson<HostIdentity | null>(store, HOST_KEY, null)
  return h && ID_RE.test(h.host_id) && ID_RE.test(h.secret) ? h : null
}

/** Bật (hoặc đổi) danh tính: mã QR cũ hết hiệu lực, điện thoại phải quét lại. */
export function createHostIdentity(name: string, store: Store = defaultStore()): HostIdentity {
  const h: HostIdentity = { host_id: randomId(16), secret: randomId(32), name: name.trim().slice(0, 40) || 'Máy tính kho', created_at: new Date().toISOString() }
  store.setItem(HOST_KEY, JSON.stringify(h))
  return h
}

export function renameHost(name: string, store: Store = defaultStore()): HostIdentity | null {
  const h = getHostIdentity(store)
  if (!h) return null
  const next = { ...h, name: name.trim().slice(0, 40) || h.name }
  store.setItem(HOST_KEY, JSON.stringify(next))
  return next
}

export function clearHostIdentity(store: Store = defaultStore()): void {
  store.removeItem(HOST_KEY)
}

export function listPairedHosts(store: Store = defaultStore()): PairedHost[] {
  const list = readJson<PairedHost[]>(store, PAIRED_KEY, [])
  return Array.isArray(list) ? list.filter((h) => h && ID_RE.test(h.host_id) && ID_RE.test(h.secret)) : []
}

/** Lưu máy tính đã quét (trùng host_id thì thay, giữ giờ đồng bộ cũ nếu cùng secret). */
export function savePairedHost(p: Pick<HostIdentity, 'host_id' | 'secret' | 'name'>, store: Store = defaultStore()): PairedHost {
  const list = listPairedHosts(store)
  const old = list.find((h) => h.host_id === p.host_id)
  const next: PairedHost = { host_id: p.host_id, secret: p.secret, name: p.name, paired_at: new Date().toISOString(), ...(old && old.secret === p.secret ? { last_sync_at: old.last_sync_at, last_result: old.last_result } : {}) }
  store.setItem(PAIRED_KEY, JSON.stringify([next, ...list.filter((h) => h.host_id !== p.host_id)]))
  return next
}

export function updatePairedHost(host_id: string, patch: Partial<PairedHost>, store: Store = defaultStore()): void {
  store.setItem(PAIRED_KEY, JSON.stringify(listPairedHosts(store).map((h) => (h.host_id === host_id ? { ...h, ...patch, host_id, secret: h.secret } : h))))
}

export function removePairedHost(host_id: string, store: Store = defaultStore()): void {
  store.setItem(PAIRED_KEY, JSON.stringify(listPairedHosts(store).filter((h) => h.host_id !== host_id)))
}
