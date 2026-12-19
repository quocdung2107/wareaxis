// Kênh bắt tay: chỉ để hai bên trao lời mời/lời đáp WebRTC. Hai cách, cùng giao diện:
//   - supabase: Supabase Realtime Broadcast, kênh `wms-signal:<mã kho>` (cần internet).
//   - ws:       WebSocket tới chính server trong LAN (dùng khi kho mất internet,
//               hoặc để thử nghiệm không cần Supabase).
//
// Giao diện trả về: { ready, send(msg), onMessage(fn), close() }.
// Mỗi tin có `to` (người nhận) và `from` (người gửi); bên nhận tự lọc tin không phải của mình.

const SIGNAL_EVENT = 'signal'

export function signalChannelName(warehouseId) {
  return `wms-signal:${warehouseId}`
}

/**
 * @param {object} opts
 * @param {'supabase'|'ws'} opts.type
 * @param {string} opts.warehouseId
 * @param {string} opts.peerId         id của chính mình ('server' hoặc id thiết bị)
 * @param {string} [opts.url]          supabase: URL project; ws: ws://host:port/signal
 * @param {string} [opts.key]          supabase: anon/publishable key
 * @param {Function} [opts.createSupabaseClient]  hàm createClient của @supabase/supabase-js
 * @param {Function} [opts.WebSocketImpl]          lớp WebSocket (Node: từ gói ws)
 */
export function createSignal(opts) {
  if (opts.type === 'supabase') return supabaseSignal(opts)
  if (opts.type === 'ws') return wsSignal(opts)
  throw new Error(`Không hỗ trợ cách bắt tay: ${opts.type}`)
}

function makeDispatcher(peerId) {
  const handlers = new Set()
  return {
    add(fn) { handlers.add(fn); return () => handlers.delete(fn) },
    deliver(msg) {
      if (!msg || typeof msg !== 'object') return
      if (msg.to !== peerId) return // tin của người khác trên cùng kênh
      for (const fn of handlers) fn(msg)
    },
  }
}

function supabaseSignal({ url, key, warehouseId, peerId, createSupabaseClient }) {
  if (!createSupabaseClient) throw new Error('Thiếu createSupabaseClient')
  if (!url || !key) throw new Error('Thiếu URL hoặc key của Supabase')
  const client = createSupabaseClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  const dispatch = makeDispatcher(peerId)
  const channel = client.channel(signalChannelName(warehouseId), { config: { broadcast: { self: false, ack: false } } })
  channel.on('broadcast', { event: SIGNAL_EVENT }, ({ payload }) => dispatch.deliver(payload))
  const ready = new Promise((resolve, reject) => {
    channel.subscribe((status, err) => {
      if (status === 'SUBSCRIBED') resolve()
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') reject(err ?? new Error(`Supabase Realtime: ${status}`))
    })
  })
  return {
    ready,
    async send(msg) {
      await ready
      await channel.send({ type: 'broadcast', event: SIGNAL_EVENT, payload: { ...msg, from: peerId } })
    },
    onMessage: (fn) => dispatch.add(fn),
    async close() {
      await client.removeChannel(channel)
    },
  }
}

function wsSignal({ url, warehouseId, peerId, WebSocketImpl }) {
  const WS = WebSocketImpl ?? globalThis.WebSocket
  if (!WS) throw new Error('Môi trường này không có WebSocket')
  const u = new URL(url)
  u.searchParams.set('wh', warehouseId)
  const ws = new WS(u.toString())
  const dispatch = makeDispatcher(peerId)
  const ready = new Promise((resolve, reject) => {
    ws.onopen = () => resolve()
    ws.onerror = () => reject(new Error(`Không mở được WebSocket bắt tay: ${u.origin}`))
  })
  ws.onmessage = (ev) => {
    try { dispatch.deliver(JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data))) } catch { /* bỏ tin hỏng */ }
  }
  return {
    ready,
    async send(msg) {
      await ready
      ws.send(JSON.stringify({ ...msg, from: peerId }))
    },
    onMessage: (fn) => dispatch.add(fn),
    async close() {
      ws.close()
    },
  }
}

/** Chờ một tin bắt tay thoả điều kiện, có hạn giờ. */
export function waitForSignal(signal, match, timeoutMs, what) {
  return new Promise((resolve, reject) => {
    const off = signal.onMessage((msg) => {
      if (!match(msg)) return
      clearTimeout(timer)
      off()
      resolve(msg)
    })
    const timer = setTimeout(() => {
      off()
      reject(new Error(`Hết giờ chờ ${what}. Server có đang chạy và nối được kênh bắt tay không?`))
    }, timeoutMs)
  })
}
