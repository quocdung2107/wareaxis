// Kênh bắt tay: chỉ để hai máy trao lời mời / lời đáp WebRTC (vài tin, lúc bấm Đồng bộ). Dữ liệu kho không đi qua đây.
//   - Supabase Realtime Broadcast, kênh `wa-sync:<host_id>` (cần internet vài giây).
//   - WebSocket tới một trạm chuyển tin (chỉ khi đặt VITE_SYNC_SIGNAL_WS, dùng để thử không cần Supabase).
// Mọi tin đều ký HMAC bằng secret trong mã QR; tin không có chữ ký đúng bị bỏ.
import { supabase } from '../supabase/client.ts'
import { hmac, verifyHmac } from './pairing.ts'

export interface SignalMsg { kind: 'offer' | 'answer'; session: string; from: string; to: string; sdp: string }

export interface Signal {
  ready: Promise<void>
  send(msg: SignalMsg): Promise<void>
  onMessage(fn: (msg: SignalMsg) => void): void
  close(): void
}

const EVENT = 'signal'
export const channelName = (hostId: string) => `wa-sync:${hostId}`
const signingText = (m: SignalMsg) => [m.kind, m.session, m.from, m.to, m.sdp].join('\n')

/** Có cách bắt tay nào dùng được trên bản app này không. */
export function signalAvailable(): boolean {
  return !!(import.meta.env?.VITE_SYNC_SIGNAL_WS || supabase)
}

/** Mở kênh bắt tay của máy tính `hostId`; `me` là tên của mình trên kênh ('host' hoặc mã phiên của điện thoại). */
export function openSignal(hostId: string, secret: string, me: string): Signal {
  const handlers: ((m: SignalMsg) => void)[] = []
  const receive = async (raw: unknown) => {
    const m = raw as SignalMsg & { mac?: string }
    if (!m || typeof m !== 'object' || m.to !== me || typeof m.sdp !== 'string' || m.sdp.length > 200_000) return
    if (!(await verifyHmac(secret, signingText(m), m.mac))) return // không có secret của mã QR: bỏ
    for (const f of handlers) f({ kind: m.kind, session: m.session, from: m.from, to: m.to, sdp: m.sdp })
  }
  const sign = async (m: SignalMsg) => ({ ...m, mac: await hmac(secret, signingText(m)) })
  const wsUrl = import.meta.env?.VITE_SYNC_SIGNAL_WS as string | undefined
  if (wsUrl) return wsSignal(wsUrl, channelName(hostId), receive, sign, handlers)
  if (!supabase) throw new Error('Bản app này chưa cấu hình kết nối (Supabase), chưa ghép máy được.')
  const client = supabase
  const ch = client.channel(channelName(hostId), { config: { broadcast: { self: false, ack: false } } })
  ch.on('broadcast', { event: EVENT }, ({ payload }) => void receive(payload))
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
    async send(m) {
      await ready
      await ch.send({ type: 'broadcast', event: EVENT, payload: await sign(m) })
    },
    onMessage: (f) => void handlers.push(f),
    close: () => void client.removeChannel(ch),
  }
}

function wsSignal(
  url: string, room: string, receive: (raw: unknown) => Promise<void>, sign: (m: SignalMsg) => Promise<SignalMsg & { mac: string }>,
  handlers: ((m: SignalMsg) => void)[],
): Signal {
  const u = new URL(url)
  u.searchParams.set('room', room)
  const ws = new WebSocket(u.toString())
  ws.onmessage = (ev) => {
    try { void receive(JSON.parse(String(ev.data))) } catch { /* bỏ tin hỏng */ }
  }
  const ready = new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve()
    ws.onerror = () => reject(new Error('Không mở được trạm chuyển tin bắt tay.'))
  })
  ready.catch(() => {})
  return {
    ready,
    async send(m) {
      await ready
      ws.send(JSON.stringify(await sign(m)))
    },
    onMessage: (f) => void handlers.push(f),
    close: () => ws.close(),
  }
}
