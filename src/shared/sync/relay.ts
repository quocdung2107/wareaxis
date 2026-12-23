// Đường dự phòng khi hai máy không nối thẳng được (mạng di động, Wi-Fi chặn máy nói chuyện với nhau…):
// chuyển dữ liệu qua chính kênh Supabase Realtime đã dùng để bắt tay, trên một phòng riêng của phiên.
// Mỗi mảnh được mã hoá AES-GCM bằng khoá suy từ mã bí mật trong QR + mã phiên, nên máy chủ Supabase
// (hay ai biết tên phòng) không đọc được và không chèn được tin giả.
import type { Wire } from './link.ts'
import { fromB64url, toB64url } from './pairing.ts'
import type { Room } from './signal.ts'

/** Mảnh to hơn kênh WebRTC (Supabase nhận tin tới ~256 KB; sau mã hoá + base64 mảnh 60 KB thành ~80 KB). */
export const RELAY_CHUNK = 60_000
/** Giãn nhịp gửi để không vượt giới hạn số tin mỗi giây của Supabase gói miễn phí. */
const GAP_MS = 60

/** Phòng riêng của một phiên, cạnh kênh bắt tay `wa-sync:<host_id>`. */
export const relayRoomName = (hostId: string, session: string) => `wa-sync:${hostId}:${session}`

async function relayKey(secret: string, session: string): Promise<CryptoKey> {
  const c = globalThis.crypto.subtle
  const base = await c.importKey('raw', fromB64url(secret) as Uint8Array<ArrayBuffer>, 'HKDF', false, ['deriveKey'])
  return c.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new TextEncoder().encode(session), info: new TextEncoder().encode('wareaxis-relay-1') },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  )
}

export interface RelayWire extends Wire {
  /** Phía điện thoại: chờ máy tính vào phòng. Phía máy tính: chờ vào phòng xong. */
  ready: Promise<void>
}

/**
 * Dây nối qua phòng chuyển tiếp. `me`/`peer` là tên hai đầu ('host' và mã điện thoại).
 * Máy tính (`announce`) vào phòng rồi báo "sẵn sàng"; điện thoại chờ tin đó rồi mới gửi.
 */
export function relayWire(
  secret: string, session: string, me: string, peer: string,
  opts: { announce: boolean; room: Room; readyTimeoutMs?: number },
): RelayWire {
  const room = opts.room
  const keyP = relayKey(secret, session)
  const msgFns: ((d: string) => void)[] = []
  const closeFns: (() => void)[] = []
  let closed = false
  let seq = 0
  let lastSend = 0
  let peerReady: () => void = () => {}
  const peerSeen = new Promise<void>((r) => { peerReady = r })
  const aad = (from: string, to: string, n: number) => new TextEncoder().encode(`${from}\n${to}\n${n}`)

  const seal = async (kind: 'd' | 'ready' | 'bye', data: string) => {
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12))
    const n = seq++
    const ct = new Uint8Array(await globalThis.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: aad(me, peer, n) }, await keyP, new TextEncoder().encode(kind + data)))
    return { from: me, to: peer, n, iv: toB64url(iv), ct: toB64url(ct) }
  }

  const seen = new Set<number>()
  room.onPost(async (raw) => {
    const m = raw as { from?: unknown; to?: unknown; n?: unknown; iv?: unknown; ct?: unknown }
    if (closed || !m || m.to !== me || m.from !== peer || typeof m.n !== 'number' || typeof m.iv !== 'string' || typeof m.ct !== 'string') return
    if (seen.has(m.n)) return // tin gửi lại: bỏ
    let text: string
    try {
      const pt = await globalThis.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: fromB64url(m.iv) as Uint8Array<ArrayBuffer>, additionalData: aad(peer, me, m.n) }, await keyP, fromB64url(m.ct) as Uint8Array<ArrayBuffer>)
      text = new TextDecoder().decode(pt)
    } catch { return } // sai khoá hoặc bị sửa: bỏ
    seen.add(m.n)
    const kind = text[0]
    if (kind === 'r') { peerReady(); return } // 'ready'
    if (kind === 'b') { doClose(); return }   // 'bye'
    peerReady()
    const data = text.slice(1)
    for (const f of msgFns) f(data)
  })

  const doClose = () => {
    if (closed) return
    closed = true
    for (const f of closeFns) f()
    setTimeout(() => room.close(), 200)
  }

  const ready = (async () => {
    await room.ready
    if (opts.announce) {
      const p = await seal('ready', '')
      await room.post({ ...p })
      return
    }
    await Promise.race([
      peerSeen,
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('Máy tính không vào đường dự phòng kịp.')), opts.readyTimeoutMs ?? 20_000)),
    ])
  })()
  ready.catch(() => {})

  let chain: Promise<void> = Promise.resolve()
  return {
    ready,
    chunk: RELAY_CHUNK,
    send(d) {
      chain = chain.then(async () => {
        if (closed) return
        const wait = lastSend + GAP_MS - Date.now()
        if (wait > 0) await new Promise((r) => setTimeout(r, wait))
        lastSend = Date.now()
        await room.post(await seal('d', d))
      }).catch(() => doClose())
    },
    drain: () => chain,
    onMessage: (f) => void msgFns.push(f),
    onClose: (f) => void closeFns.push(f),
    close() {
      if (closed) return
      void chain.then(async () => { try { await room.post(await seal('bye', '')) } catch { /* bỏ */ } }).finally(doClose)
    },
  }
}

/** Cặp phòng trong bộ nhớ, cho kiểm thử. */
export function memoryRoomPair(): [Room, Room, { posted: unknown[] }] {
  const log = { posted: [] as unknown[] }
  const mk = () => ({ fns: [] as ((p: unknown) => void)[] })
  const a = mk(), b = mk()
  const side = (me: typeof a, other: typeof a): Room => ({
    ready: Promise.resolve(),
    async post(p) { log.posted.push(p); const copy = JSON.parse(JSON.stringify(p)); queueMicrotask(() => other.fns.forEach((f) => f(copy))) },
    onPost: (f) => void me.fns.push(f),
    close() {},
  })
  return [side(a, b), side(b, a), log]
}
