// Máy chủ ICE cho WebRTC và chẩn đoán khi không nối được.
//   STUN: để mỗi máy biết địa chỉ internet của mình (nối thẳng qua internet khi mạng cho phép).
//   TURN (tuỳ chọn): máy chủ chuyển tiếp riêng, vd Cloudflare TURN. Đặt VITE_TURN_CREDENTIALS_URL trỏ tới một
//   hàm phía máy chủ trả { iceServers } (khoá TURN phải nằm phía máy chủ). Không đặt thì không dùng TURN: khi
//   nối thẳng bị chặn, app đi đường dự phòng qua Supabase (relay.ts).
// Thử Open Relay (metered.ca) ngày 23/12/2026: không cấp được đường chuyển tiếp nào trên máy thật, đã bỏ.

const STUN: RTCIceServer = { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }

export async function iceServers(): Promise<RTCIceServer[]> {
  const url = import.meta.env?.VITE_TURN_CREDENTIALS_URL as string | undefined
  if (!url) return [STUN]
  try {
    const r = await fetch(url, { method: 'POST' })
    const j = (await r.json()) as { iceServers?: RTCIceServer[] | RTCIceServer }
    const list = Array.isArray(j.iceServers) ? j.iceServers : j.iceServers ? [j.iceServers] : []
    return [STUN, ...list]
  } catch {
    return [STUN]
  }
}

export interface CandidateSummary { host: number; mdns: number; srflx: number; relay: number; publicIps: string[] }

/** Đếm các đường mạng (ứng viên ICE) trong một SDP. */
export function summarizeCandidates(sdp: string | undefined | null): CandidateSummary {
  const s: CandidateSummary = { host: 0, mdns: 0, srflx: 0, relay: 0, publicIps: [] }
  for (const line of (sdp ?? '').split(/\r?\n/)) {
    const m = /^a=candidate:\S+ \d+ \S+ \d+ (\S+) \d+ typ (\w+)/.exec(line)
    if (!m) continue
    if (m[2] === 'host') { s.host++; if (m[1].endsWith('.local')) s.mdns++ }
    else if (m[2] === 'srflx' || m[2] === 'prflx') { s.srflx++; if (!s.publicIps.includes(m[1])) s.publicIps.push(m[1]) }
    else if (m[2] === 'relay') s.relay++
  }
  return s
}

/** Hai máy ra internet cùng một địa chỉ: gần như chắc chắn cùng một mạng (cùng Wi-Fi/modem). */
export function sameNetwork(a: CandidateSummary, b: CandidateSummary): boolean | null {
  if (!a.publicIps.length || !b.publicIps.length) return null
  return a.publicIps.some((ip) => b.publicIps.includes(ip))
}

/** "nội bộ 2 (ẩn danh 2), internet 1, chuyển tiếp 0" — để người dùng chép lại khi báo lỗi. Không ghi địa chỉ IP. */
export function candidateText(s: CandidateSummary): string {
  return `nội bộ ${s.host}${s.mdns ? ` (ẩn danh ${s.mdns})` : ''}, internet ${s.srflx}, chuyển tiếp ${s.relay}`
}

/** Lý do dễ hiểu nhất từ các đường mạng hai bên tìm được. */
export function diagnose(local: CandidateSummary, remote: CandidateSummary): string {
  const same = sameNetwork(local, remote)
  if (!local.srflx || !remote.srflx) return 'Một máy không ra được internet qua cổng WebRTC (có thể tường lửa chặn).'
  if (same === true) return 'Hai máy cùng một mạng nhưng Wi-Fi/modem chặn các máy nói chuyện với nhau.'
  if (same === false) return 'Hai máy ở hai mạng khác nhau (vd điện thoại dùng 4G) và mạng chặn nối thẳng.'
  return 'Mạng chặn nối thẳng giữa hai máy.'
}
