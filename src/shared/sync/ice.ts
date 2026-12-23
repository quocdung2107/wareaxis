// Máy chủ ICE cho WebRTC và chẩn đoán khi không nối được.
//   STUN: để mỗi máy biết địa chỉ internet của mình (nối thẳng qua internet khi mạng cho phép).
//   TURN: máy chủ chuyển tiếp khi nối thẳng bị chặn (khác mạng, mạng di động, Wi-Fi chặn máy nói chuyện với
//   nhau, điện thoại không đọc được địa chỉ ẩn danh .local của máy tính). Dữ liệu qua TURN vẫn mã hoá đầu cuối
//   (DTLS), máy chủ chuyển tiếp không đọc được.
// Mặc định dùng Open Relay (metered.ca, miễn phí 20 GB/tháng, mật khẩu tạm tính từ khoá chung công khai) để thử.
// Khi dùng thật: đặt VITE_TURN_CREDENTIALS_URL trỏ tới một hàm phía máy chủ trả { iceServers } (vd Cloudflare TURN).
// Tắt hẳn TURN: VITE_SYNC_TURN=off.
import { toB64url } from './pairing.ts'

const STUN: RTCIceServer = { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }
const OPEN_RELAY_HOST = 'staticauth.openrelay.metered.ca'
const OPEN_RELAY_SECRET = 'openrelayprojectsecret' // khoá chung do Open Relay công bố cho kiểu "static auth"

/** Mật khẩu TURN tạm theo chuẩn "TURN REST API" (coturn use-auth-secret): user = hạn:tên, pass = base64(HMAC-SHA1). */
export async function turnRestCredential(secret: string, name: string, ttlSec = 3600, now = Date.now()) {
  const username = `${Math.floor(now / 1000) + ttlSec}:${name}`
  const key = await globalThis.crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'])
  const sig = new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', key, new TextEncoder().encode(username)))
  const b64 = toB64url(sig).replace(/-/g, '+').replace(/_/g, '/')
  return { username, credential: b64 + '='.repeat((4 - (b64.length % 4)) % 4) }
}

export async function iceServers(): Promise<RTCIceServer[]> {
  const env = import.meta.env ?? {}
  if (env.VITE_SYNC_TURN === 'off') return [STUN]
  const url = env.VITE_TURN_CREDENTIALS_URL as string | undefined
  if (url) {
    try {
      const r = await fetch(url, { method: 'POST' })
      const j = (await r.json()) as { iceServers?: RTCIceServer[] | RTCIceServer }
      const list = Array.isArray(j.iceServers) ? j.iceServers : j.iceServers ? [j.iceServers] : []
      if (list.length) return [STUN, ...list]
    } catch { /* không lấy được: dùng Open Relay */ }
  }
  const c = await turnRestCredential(OPEN_RELAY_SECRET, 'wareaxis')
  return [STUN, {
    urls: [`turn:${OPEN_RELAY_HOST}:80`, `turn:${OPEN_RELAY_HOST}:80?transport=tcp`, `turn:${OPEN_RELAY_HOST}:443`, `turns:${OPEN_RELAY_HOST}:443?transport=tcp`],
    username: c.username, credential: c.credential,
  }]
}

export interface CandidateSummary { host: number; mdns: number; srflx: number; relay: number }

/** Đếm các đường mạng (ứng viên ICE) trong một SDP. */
export function summarizeCandidates(sdp: string | undefined | null): CandidateSummary {
  const s: CandidateSummary = { host: 0, mdns: 0, srflx: 0, relay: 0 }
  for (const line of (sdp ?? '').split(/\r?\n/)) {
    const m = /^a=candidate:\S+ \d+ \S+ \d+ (\S+) \d+ typ (\w+)/.exec(line)
    if (!m) continue
    if (m[2] === 'host') { s.host++; if (m[1].endsWith('.local')) s.mdns++ }
    else if (m[2] === 'srflx' || m[2] === 'prflx') s.srflx++
    else if (m[2] === 'relay') s.relay++
  }
  return s
}

/** "nội bộ 2 (ẩn danh 2), internet 1, chuyển tiếp 0" — để người dùng chép lại khi báo lỗi. */
export function candidateText(s: CandidateSummary): string {
  return `nội bộ ${s.host}${s.mdns ? ` (ẩn danh ${s.mdns})` : ''}, internet ${s.srflx}, chuyển tiếp ${s.relay}`
}

/** Lý do dễ hiểu nhất từ các đường mạng hai bên tìm được. */
export function diagnose(local: CandidateSummary, remote: CandidateSummary): string {
  if (!local.relay && !remote.relay) {
    if (!local.srflx || !remote.srflx) return 'Một máy không ra được internet qua cổng WebRTC (có thể tường lửa chặn).'
    return 'Mạng chặn nối thẳng giữa hai máy và chưa dùng được máy chủ chuyển tiếp.'
  }
  return 'Đã thử cả đường chuyển tiếp nhưng vẫn không nối được.'
}
