// Nối hai máy bằng WebRTC DataChannel. Máy tính chính nghe trên kênh bắt tay của mình khi app đang mở;
// điện thoại bấm Đồng bộ thì gửi lời mời, máy tính đáp, rồi hai máy nói chuyện trực tiếp (cùng Wi-Fi thì
// đi thẳng trong mạng nội bộ). Không gửi từng ứng viên ICE: chờ gom xong (tối đa vài giây) rồi gửi một lần,
// cho ít tin bắt tay.
import { createLink, type Link, type Wire } from './link.ts'
import { randomId, type HostIdentity, type PairedHost } from './pairing.ts'
import { openSignal, type Signal } from './signal.ts'
import { runPhoneSync, serveSession, type HostEvent, type PhoneReport } from './session.ts'

const ICE: RTCIceServer[] = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }]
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
  | { state: 'listening'; busy: boolean }
  | { state: 'error'; message: string }

export interface HostHandle { stop(): void }

/** Nghe điện thoại trên kênh bắt tay. Mỗi lời mời hợp lệ (đúng chữ ký QR) mở một phiên đồng bộ. */
export function startHost(id: HostIdentity, on: { status: (s: HostStatus) => void; event: (e: HostEvent) => void }): HostHandle {
  let stopped = false
  let busy = 0
  const peers = new Set<RTCPeerConnection>()
  on.status({ state: 'starting' })
  let signal: Signal
  try {
    signal = openSignal(id.host_id, id.secret, 'host')
  } catch (e) {
    on.status({ state: 'error', message: e instanceof Error ? e.message : String(e) })
    return { stop() {} }
  }
  signal.ready.then(
    () => !stopped && on.status({ state: 'listening', busy: false }),
    (e) => !stopped && on.status({ state: 'error', message: e instanceof Error ? e.message : String(e) }),
  )
  signal.onMessage(async (m) => {
    if (stopped || m.kind !== 'offer' || peers.size >= 4) return
    const pc = new RTCPeerConnection({ iceServers: ICE })
    peers.add(pc)
    busy++
    on.status({ state: 'listening', busy: true })
    const done = () => {
      peers.delete(pc)
      pc.close()
      busy = Math.max(0, busy - 1)
      if (!stopped) on.status({ state: 'listening', busy: busy > 0 })
    }
    try {
      const opened = new Promise<RTCDataChannel>((resolve) => pc.addEventListener('datachannel', (e) => resolve(e.channel), { once: true }))
      await pc.setRemoteDescription({ type: 'offer', sdp: m.sdp })
      await pc.setLocalDescription(await pc.createAnswer())
      await signal.send({ kind: 'answer', session: m.session, from: 'host', to: m.from, sdp: await gathered(pc) })
      const dc = await Promise.race([opened, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 30_000))])
      await waitOpen(dc, pc, 30_000, 'timeout')
      const link = createLink(channelWire(dc))
      on.event(await serveSession(link))
      setTimeout(() => link.close(), 1000)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (msg !== 'timeout') on.event({ at: new Date().toISOString(), counter: '', text: `Lỗi khi đồng bộ: ${msg}` })
    } finally {
      setTimeout(done, 1500)
    }
  })
  return {
    stop() {
      stopped = true
      signal.close()
      for (const pc of peers) pc.close()
      peers.clear()
      on.status({ state: 'off' })
    },
  }
}

// ---------- điện thoại ----------

const NO_HOST = 'Không nối được máy tính. Kiểm tra máy tính đang mở app (thẻ Kiểm kê nhiều máy đã bật kết nối) và hai máy có internet.'

/** Nối tới máy tính đã ghép, đồng bộ một lần rồi đóng. */
export async function syncWithHost(host: PairedHost, onStep: (text: string) => void = () => {}): Promise<PhoneReport> {
  const session = randomId(12)
  const me = `phone-${session}`
  const signal = openSignal(host.host_id, host.secret, me)
  const pc = new RTCPeerConnection({ iceServers: ICE })
  let link: Link | null = null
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
    await waitOpen(dc, pc, 20_000, 'Tìm thấy máy tính nhưng không nối trực tiếp được. Hãy để điện thoại và máy tính cùng một Wi-Fi rồi thử lại.')
    link = createLink(channelWire(dc))
    return await runPhoneSync(link, onStep)
  } finally {
    setTimeout(() => {
      link?.close()
      pc.close()
      signal.close()
    }, 500)
  }
}
