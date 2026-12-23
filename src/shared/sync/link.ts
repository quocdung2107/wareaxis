// Đường truyền tin giữa hai máy trên một kênh chuỗi (RTCDataChannel, hay cặp giả trong kiểm thử).
// Cắt mỗi tin JSON thành mảnh nhỏ (kênh WebRTC an toàn với tin ~16 KB) rồi ghép lại ở đầu kia.

export interface Wire {
  send(data: string): void
  /** Chờ bớt dữ liệu đang đợi gửi (WebRTC: bufferedAmount). Không có thì không chờ. */
  drain?(): Promise<void>
  onMessage(fn: (data: string) => void): void
  onClose(fn: () => void): void
  close(): void
  /** Cỡ mảnh tối đa (ký tự) đường này chịu được; mặc định CHUNK. */
  chunk?: number
}

export interface Link {
  send(msg: unknown): Promise<void>
  /** Tin kế tiếp (theo thứ tự đến). Kênh đóng hoặc quá giờ thì lỗi. */
  next(timeoutMs?: number): Promise<Record<string, unknown>>
  close(): void
}

export const CHUNK = 16_000

export function createLink(wire: Wire): Link {
  const queue: Record<string, unknown>[] = []
  const waiters: { resolve: (m: Record<string, unknown>) => void; reject: (e: Error) => void }[] = []
  const parts = new Map<string, string[]>()
  let closed = false
  let seq = 0

  const deliver = (m: Record<string, unknown>) => {
    const w = waiters.shift()
    if (w) w.resolve(m)
    else queue.push(m)
  }
  wire.onMessage((data) => {
    let f: { id: string; i: number; n: number; d: string }
    try { f = JSON.parse(data) } catch { return }
    if (typeof f?.id !== 'string' || typeof f.i !== 'number' || typeof f.n !== 'number' || typeof f.d !== 'string' || f.n < 1 || f.n > 100_000) return
    const arr = parts.get(f.id) ?? new Array<string>(f.n)
    arr[f.i] = f.d
    parts.set(f.id, arr)
    if (arr.filter((x) => x !== undefined).length < f.n) return
    parts.delete(f.id)
    try {
      const msg = JSON.parse(arr.join(''))
      if (msg && typeof msg === 'object' && !Array.isArray(msg)) deliver(msg)
    } catch { /* tin hỏng: bỏ */ }
  })
  wire.onClose(() => {
    closed = true
    for (const w of waiters.splice(0)) w.reject(new Error('Kết nối đã đóng.'))
  })

  return {
    async send(msg) {
      if (closed) throw new Error('Kết nối đã đóng.')
      const text = JSON.stringify(msg)
      const id = `${Date.now().toString(36)}-${(seq++).toString(36)}`
      const size = wire.chunk ?? CHUNK
      const n = Math.max(1, Math.ceil(text.length / size))
      for (let i = 0; i < n; i++) {
        if (wire.drain) await wire.drain()
        wire.send(JSON.stringify({ id, i, n, d: text.slice(i * size, (i + 1) * size) }))
      }
    },
    next(timeoutMs = 60_000) {
      const q = queue.shift()
      if (q) return Promise.resolve(q)
      if (closed) return Promise.reject(new Error('Kết nối đã đóng.'))
      return new Promise((resolve, reject) => {
        const w = {
          resolve: (m: Record<string, unknown>) => { clearTimeout(t); resolve(m) },
          reject: (e: Error) => { clearTimeout(t); reject(e) },
        }
        const t = setTimeout(() => {
          const i = waiters.indexOf(w)
          if (i >= 0) waiters.splice(i, 1)
          reject(new Error('Máy bên kia không trả lời kịp.'))
        }, timeoutMs)
        waiters.push(w)
      })
    },
    close() {
      closed = true
      wire.close()
    },
  }
}

/** Cặp dây nối trong bộ nhớ, cho kiểm thử. */
export function memoryWirePair(): [Wire, Wire] {
  const mk = () => ({ msg: [] as ((d: string) => void)[], close: [] as (() => void)[], open: true })
  const a = mk()
  const b = mk()
  const side = (me: typeof a, other: typeof a): Wire => ({
    send: (d) => { if (other.open) queueMicrotask(() => other.msg.forEach((f) => f(d))) },
    onMessage: (f) => void me.msg.push(f),
    onClose: (f) => void me.close.push(f),
    close: () => {
      if (!me.open) return
      me.open = false
      other.open = false
      queueMicrotask(() => { me.close.forEach((f) => f()); other.close.forEach((f) => f()) })
    },
  })
  return [side(a, b), side(b, a)]
}
