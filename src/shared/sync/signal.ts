// Kênh bắt tay: chỉ để hai máy trao lời mời / lời đáp WebRTC (vài tin, lúc bấm Đồng bộ). Dữ liệu kho không đi qua đây.
//   - Supabase Realtime Broadcast, kênh `wa-sync:<host_id>` (cần internet vài giây).
//   - WebSocket tới một trạm chuyển tin (chỉ khi đặt VITE_SYNC_SIGNAL_WS, dùng để thử không cần Supabase).
// Mọi tin đều ký HMAC bằng secret trong mã QR; tin không có chữ ký đúng bị bỏ.
import { supabase } from '../supabase/client.ts'
import { hmac, verifyHmac } from './pairing.ts'

export interface SignalMsg { kind: 'offer' | 'answer' | 'relay'; session: string; from: string; to: string; sdp: string }

export interface Signal {
  ready: Promise<void>
  send(msg: SignalMsg): Promise<void>
  onMessage(fn: (msg: SignalMsg) => void): void
  /** Kênh còn nối với máy chủ bắt tay (false: rớt, cần mở lại). */
  alive(): boolean
  close(): void
}

const EVENT = 'signal'
export const channelName = (hostId: string) => `wa-sync:${hostId}`
const signingText = (m: SignalMsg) => [m.kind, m.session, m.from, m.to, m.sdp].join('\n')

/** Có cách bắt tay nào dùng được trên bản app này không. */
export function signalAvailable(): boolean {
  return !!(import.meta.env?.VITE_SYNC_SIGNAL_WS || supabase)
}

/** Một "phòng" tin nhắn (Supabase Broadcast hoặc trạm WebSocket thử nghiệm). Tin đi tới mọi máy khác trong phòng. */
export interface Room {
  ready: Promise<void>
  post(payload: unknown): Promise<void>
  onPost(fn: (payload: unknown) => void): void
  alive?(): boolean
  close(): void
}

export function openRoom(name: string): Room {
  const handlers: ((p: unknown) => void)[] = []
  const emit = (p: unknown) => { for (const f of handlers) f(p) }
  const wsUrl = import.meta.env?.VITE_SYNC_SIGNAL_WS as string | undefined
  if (wsUrl) {
    const u = new URL(wsUrl)
    u.searchParams.set('room', name)
    const ws = new WebSocket(u.toString())
    ws.onmessage = (ev) => { try { emit(JSON.parse(String(ev.data))) } catch { /* bỏ tin hỏng */ } }
    const ready = new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve()
      ws.onerror = () => reject(new Error('Không mở được trạm chuyển tin bắt tay.'))
    })
    ready.catch(() => {})
    return {
      ready,
      async post(p) { await ready; ws.send(JSON.stringify(p)) },
      onPost: (f) => void handlers.push(f),
      alive: () => ws.readyState === WebSocket.OPEN,
      close: () => ws.close(),
    }
  }
  if (!supabase) throw new Error('Bản app này chưa cấu hình kết nối (Supabase), chưa ghép máy được.')
  const client = supabase
  const ch = client.channel(name, { config: { broadcast: { self: false, ack: true } } })
  ch.on('broadcast', { event: EVENT }, ({ payload }) => emit(payload))
  const ready = new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Không kết nối được máy chủ bắt tay. Kiểm tra internet.')), 15_000)
    ch.subscribe((status, err) => {
      if (status === 'SUBSCRIBED') { clearTimeout(t); resolve() }
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') { clearTimeout(t); reject(err ?? new Error(`Không mở được kênh bắt tay (${status}).`)) }
    })
  })
  ready.catch(() => {})
  return {
    ready,
    async post(p) {
      await ready
      const r = await ch.send({ type: 'broadcast', event: EVENT, payload: p })
      if (r !== 'ok') throw new Error(`Gửi qua máy chủ bắt tay không được (${r}).`)
    },
    onPost: (f) => void handlers.push(f),
    alive: () => ch.state === 'joined' && client.realtime.isConnected(),
    close: () => void client.removeChannel(ch),
  }
}

/** Mở kênh bắt tay của máy tính `hostId`; `me` là tên của mình trên kênh ('host' hoặc mã phiên của điện thoại). */
export function openSignal(hostId: string, secret: string, me: string): Signal {
  const handlers: ((m: SignalMsg) => void)[] = []
  const room = openRoom(channelName(hostId))
  room.onPost(async (raw) => {
    const m = raw as SignalMsg & { mac?: string }
    if (!m || typeof m !== 'object' || m.to !== me || typeof m.sdp !== 'string' || m.sdp.length > 200_000) return
    if (!(await verifyHmac(secret, signingText(m), m.mac))) return // không có secret của mã QR: bỏ
    for (const f of handlers) f({ kind: m.kind, session: m.session, from: m.from, to: m.to, sdp: m.sdp })
  })
  return {
    ready: room.ready,
    async send(m) { await room.post({ ...m, mac: await hmac(secret, signingText(m)) }) },
    onMessage: (f) => void handlers.push(f),
    alive: () => room.alive?.() ?? true,
    close: () => room.close(),
  }
}
