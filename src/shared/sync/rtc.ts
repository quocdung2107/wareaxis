// Nối hai máy bằng WebRTC DataChannel. Máy tính chính nghe trên kênh bắt tay của mình khi app đang mở;
// điện thoại bấm Đồng bộ thì gửi lời mời, máy tính đáp, rồi hai máy nói chuyện trực tiếp (cùng Wi-Fi thì
// đi thẳng trong mạng nội bộ). Không gửi từng ứng viên ICE: chờ gom xong (tối đa vài giây) rồi gửi một lần,
// cho ít tin bắt tay.
import { createLink, type Link, type Wire } from './link.ts'
import { randomId, type HostIdentity, type PairedHost } from './pairing.ts'
import { openRoom, openSignal, type Signal, type SignalMsg } from './signal.ts'
import { runPhoneSync, serveSession, type HostEvent, type PhoneReport } from './session.ts'
import { candidateText, diagnose, iceServers, summarizeCandidates } from './ice.ts'
import { relayRoomName, relayWire } from './relay.ts'

const LOW_WATER = 256 * 1024
const HIGH_WATER = 1024 * 1024

function channelWire(dc: RTCDataChannel): Wire {
  dc.bufferedAmountLowThreshold = LOW_WATER
  return {
    send: (d) => dc.send(d),
    drain: () => (dc.bufferedAmount < HIGH_WATER ? Promise.resolve() : new Promise((r) => dc.addEventListener('bufferedamountlow', () => r(), { once: true }))),
    onMessage: (f) => dc.addEventListener('message', (e) => f(String(e.data))),
    onClose: (f) => dc.addEventListener('close', () => f()),
    close: () => dc.close(),
  }
}

/** Lời mời / lời đáp đã gom đủ ứng viên ICE (hoặc hết `ms`). */
async function gathered(pc: RTCPeerConnection, ms = 4000): Promise<string> {
  if (pc.iceGatheringState !== 'complete') {
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, ms)
      pc.addEventListener('icegatheringstatechange', () => {
        if (pc.iceGatheringState === 'complete') { clearTimeout(t); resolve() }
      })
    })
  }
  return pc.localDescription?.sdp ?? ''
}

function waitOpen(dc: RTCDataChannel, pc: RTCPeerConnection, ms: number, failText: string): Promise<void> {
  if (dc.readyState === 'open') return Promise.resolve()
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(failText)), ms)
    dc.addEventListener('open', () => { clearTimeout(t); resolve() }, { once: true })
    pc.addEventListener('connectionstatechange', () => {
      if (pc.connectionState === 'failed') { clearTimeout(t); reject(new Error(failText)) }
    })
  })
}

// ---------- máy tính chính ----------

export type HostStatus =
  | { state: 'off' }
  | { state: 'starting' }
  | { state: 'reconnecting' }
  | { state: 'listening'; busy: boolean }
  | { state: 'error'; message: string }

export interface HostHandle { stop(): void }

/** Nghe điện thoại trên kênh bắt tay. Mỗi lời mời hợp lệ (đúng chữ ký QR) mở một phiên đồng bộ. */
export function startHost(id: HostIdentity, on: { status: (s: HostStatus) => void; event: (e: HostEvent) => void }): HostHandle {
  let stopped = false
  let busy = 0
  const peers = new Set<RTCPeerConnection>()
  on.status({ state: 'starting' })
  let signal: Signal | null = null
  let downChecks = 0
  let reopenTimer: ReturnType<typeof setTimeout> | null = null
  const handlers: ((m: SignalMsg) => void)[] = []

  /** Mở (lại) kênh bắt tay. Kênh hay rớt khi máy ngủ, đổi mạng hay trình duyệt để thẻ app ở nền lâu. */
  const open = (again: boolean) => {
    if (stopped) return
    signal?.close()
    downChecks = 0
    let s: Signal
    try {
      s = openSignal(id.host_id, id.secret, 'host')
    } catch (e) {
      on.status({ state: 'error', message: e instanceof Error ? e.message : String(e) })
      return
    }
    signal = s
    on.status(again ? { state: 'reconnecting' } : { state: 'starting' })
    s.onMessage((m) => { if (signal === s) for (const f of handlers) f(m) })
    s.ready.then(
      () => {
        if (stopped || signal !== s) return
        on.status({ state: 'listening', busy: busy > 0 })
        if (again) on.event({ at: new Date().toISOString(), counter: '', text: 'Kênh kết nối bị rớt, máy đã tự nối lại.' })
      },
      (e) => {
        if (stopped || signal !== s) return
        on.status({ state: 'error', message: `${e instanceof Error ? e.message : String(e)} Máy sẽ tự thử lại.` })
        reopenTimer = setTimeout(() => open(true), 10_000)
      },
    )
  }
  const check = () => {
    if (stopped || !signal) return
    if (signal.alive()) { downChecks = 0; return }
    if (++downChecks >= 2) open(true) // rớt 2 lần kiểm liền: mở lại
  }
  const watch = setInterval(check, 10_000)
  const wake = () => { if (!stopped && signal && !signal.alive()) open(true) }
  const onVisible = () => { if (document.visibilityState === 'visible') wake() }
  globalThis.addEventListener?.('online', wake)
  globalThis.document?.addEventListener('visibilitychange', onVisible)
  open(false)
  const send = (m: SignalMsg) => {
    if (!signal) throw new Error('Kênh kết nối chưa mở.')
    return signal.send(m)
  }

  const relayed = new Set<string>() // phiên đã chuyển sang đường dự phòng
  const rtcBySession = new Map<string, RTCPeerConnection>()
  const begin = () => { busy++; on.status({ state: 'listening', busy: true }) }
  const end = () => { busy = Math.max(0, busy - 1); if (!stopped) on.status({ state: 'listening', busy: busy > 0 }) }

  const serveRelay = async (m: SignalMsg) => {
    if (relayed.has(m.session) || relayed.size > 50) return
    relayed.add(m.session)
    rtcBySession.get(m.session)?.close() // bỏ đường thẳng đang thử dở của phiên này
    begin()
    const wire = relayWire(id.secret, m.session, 'host', m.from, { announce: true, room: openRoom(relayRoomName(id.host_id, m.session)) })
    try {
      await wire.ready
      const link = createLink(wire)
      const ev = await serveSession(link)
      on.event({ ...ev, text: `${ev.text} (qua đường dự phòng)` })
      setTimeout(() => link.close(), 1000)
    } catch (e) {
      on.event({ at: new Date().toISOString(), counter: '', text: `Lỗi khi đồng bộ qua đường dự phòng: ${e instanceof Error ? e.message : String(e)}` })
      wire.close()
    } finally {
      end()
      setTimeout(() => relayed.delete(m.session), 10 * 60_000)
    }
  }

  handlers.push(async (m) => {
    if (stopped) return
    if (m.kind === 'relay') return void serveRelay(m)
    if (m.kind !== 'offer' || peers.size >= 4) return
    const pc = new RTCPeerConnection({ iceServers: await iceServers() })
    peers.add(pc)
    rtcBySession.set(m.session, pc)
    begin()
    const done = () => {
      peers.delete(pc)
      rtcBySession.delete(m.session)
      pc.close()
      end()
    }
    try {
      const opened = new Promise<RTCDataChannel>((resolve) => pc.addEventListener('datachannel', (e) => resolve(e.channel), { once: true }))
      await pc.setRemoteDescription({ type: 'offer', sdp: m.sdp })
      await pc.setLocalDescription(await pc.createAnswer())
      await send({ kind: 'answer', session: m.session, from: 'host', to: m.from, sdp: await gathered(pc) })
      const dc = await Promise.race([opened, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 30_000))])
      await waitOpen(dc, pc, 30_000, 'nối thẳng không được')
      const link = createLink(channelWire(dc))
      const ev = await serveSession(link)
      on.event({ ...ev, text: `${ev.text} (nối thẳng)` })
      setTimeout(() => link.close(), 1000)
    } catch (e) {
      if (relayed.has(m.session)) return // điện thoại đã chuyển sang đường dự phòng: không phải lỗi
      const msg = e instanceof Error ? e.message : String(e)
      const why = msg === 'timeout' || msg === 'nối thẳng không được'
        ? `Một điện thoại tìm thấy máy này nhưng không nối thẳng được. Máy tính: ${candidateText(summarizeCandidates(pc.localDescription?.sdp))}; điện thoại: ${candidateText(summarizeCandidates(m.sdp))}.`
        : `Lỗi khi đồng bộ: ${msg}`
      on.event({ at: new Date().toISOString(), counter: '', text: why })
    } finally {
      setTimeout(done, 1500)
    }
  })
  return {
    stop() {
      stopped = true
      clearInterval(watch)
      if (reopenTimer) clearTimeout(reopenTimer)
      globalThis.removeEventListener?.('online', wake)
      globalThis.document?.removeEventListener('visibilitychange', onVisible)
      signal?.close()
      for (const pc of peers) pc.close()
      peers.clear()
      on.status({ state: 'off' })
    },
  }
}

// ---------- điện thoại ----------

const NO_HOST = 'Không nối được máy tính. Kiểm tra máy tính đang mở app (thẻ Kiểm kê nhiều máy đã bật kết nối) và hai máy có internet.'

/** Chờ nối thẳng bao lâu trước khi chuyển sang đường dự phòng (cùng Wi-Fi thường nối được trong 1–2 giây). */
const DIRECT_WAIT_MS = 8_000
/** Chỉ để thử: localStorage 'wms.syncForceRelay' = '1' thì bỏ qua đường thẳng. */
const forceRelay = () => { try { return globalThis.localStorage?.getItem('wms.syncForceRelay') === '1' } catch { return false } }

/** Nối tới máy tính đã ghép, đồng bộ một lần rồi đóng. Không nối thẳng được thì đi qua đường dự phòng. */
export async function syncWithHost(host: PairedHost, onStep: (text: string) => void = () => {}): Promise<PhoneReport> {
  const session = randomId(12)
  const me = `phone-${session}`
  const signal = openSignal(host.host_id, host.secret, me)
  const pc = new RTCPeerConnection({ iceServers: await iceServers() })
  let link: Link | null = null
  let relay: ReturnType<typeof relayWire> | null = null
  try {
    onStep('Đang tìm máy tính…')
    await signal.ready
    const dc = pc.createDataChannel('sync', { ordered: true })
    const answered = new Promise<string>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(NO_HOST)), 20_000)
      signal.onMessage((m) => {
        if (m.kind === 'answer' && m.session === session) { clearTimeout(t); resolve(m.sdp) }
      })
    })
    await pc.setLocalDescription(await pc.createOffer())
    await signal.send({ kind: 'offer', session, from: me, to: 'host', sdp: await gathered(pc) })
    await pc.setRemoteDescription({ type: 'answer', sdp: await answered })
    onStep('Đang nối trực tiếp với máy tính…')
    let direct = false
    if (!forceRelay()) {
      try { await waitOpen(dc, pc, DIRECT_WAIT_MS, 'x'); direct = true } catch { /* sang đường dự phòng */ }
    }
    if (direct) {
      link = createLink(channelWire(dc))
      return { ...(await runPhoneSync(link, onStep)), via: 'direct' }
    }
    const mine = summarizeCandidates(pc.localDescription?.sdp)
    const theirs = summarizeCandidates(pc.remoteDescription?.sdp)
    pc.close()
    onStep('Không nối thẳng được, đang chuyển qua đường dự phòng…')
    relay = relayWire(host.secret, session, me, 'host', { announce: false, room: openRoom(relayRoomName(host.host_id, session)) })
    try {
      await signal.send({ kind: 'relay', session, from: me, to: 'host', sdp: '' })
      await relay.ready
    } catch (e) {
      throw new Error(`Tìm thấy máy tính nhưng không nối được, cả đường dự phòng (${e instanceof Error ? e.message : String(e)}). ${diagnose(mine, theirs)} Chi tiết: điện thoại ${candidateText(mine)}; máy tính ${candidateText(theirs)}.`)
    }
    link = createLink(relay)
    return { ...(await runPhoneSync(link, onStep)), via: 'relay' }
  } finally {
    setTimeout(() => {
      link?.close()
      relay?.close()
      pc.close()
      signal.close()
    }, 500)
  }
}
