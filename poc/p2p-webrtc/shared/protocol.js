// Giao thức của bản thử, dùng chung cho server, app con trên trình duyệt và test.
//
// Có HAI tầng tin nhắn:
//   1. Tin bắt tay (signaling) đi qua Supabase Realtime hoặc WebSocket trong LAN.
//      Chỉ chứa lời mời/lời đáp WebRTC, KHÔNG chứa dữ liệu kho, KHÔNG chứa mã ghép
//      hay token thiết bị.
//   2. Tin nghiệp vụ đi trong DataChannel đã mã hoá DTLS giữa app con và server.
//
// Mọi thay đổi dữ liệu đi dưới dạng LỆNH có id (UUID) do app con tạo. Server ghi
// mỗi id đúng một lần, nên app con gửi lại bao nhiêu lần (mất mạng, kết nối lại)
// cũng không ghi trùng. Server đánh số thứ tự (seq) cho mọi thay đổi; app con nhớ
// seq cuối đã nhận và xin phần sau đó.

import { fromB64url, toB64url } from './crypto.js'

export const PROTOCOL_VERSION = 1
export const CHANNEL_LABEL = 'wms'
export const SERVER_PEER = 'server'

// ---------- Liên kết ghép máy (nằm trong mã QR) ----------

/**
 * pairing = { v, wh, pk, code, exp, sig }
 *   wh   mã kho ngẫu nhiên (cũng là tên kênh bắt tay)
 *   pk   khoá công khai ECDSA của server, dạng x.y
 *   code mã ghép dùng một lần
 *   exp  hạn của mã ghép (ms từ epoch)
 *   sig  cách bắt tay: { type: 'supabase', url, key } hoặc { type: 'ws', url }
 */
export function encodePairing(pairing) {
  return toB64url(new TextEncoder().encode(JSON.stringify(pairing)))
}

export function decodePairing(text) {
  const raw = String(text).replace(/^.*#pair=/, '')
  let p
  try {
    p = JSON.parse(new TextDecoder().decode(fromB64url(raw)))
  } catch {
    throw new Error('Mã ghép không đọc được')
  }
  if (p?.v !== PROTOCOL_VERSION) throw new Error('Mã ghép thuộc phiên bản khác')
  if (typeof p.wh !== 'string' || p.wh.length < 16) throw new Error('Mã ghép thiếu mã kho')
  if (typeof p.pk !== 'string' || !p.pk.includes('.')) throw new Error('Mã ghép thiếu khoá server')
  if (!p.sig || !['supabase', 'ws'].includes(p.sig.type)) throw new Error('Mã ghép thiếu cách bắt tay')
  return p
}

export function pairingUrl(clientBaseUrl, pairing) {
  return `${clientBaseUrl.replace(/#.*$/, '')}#pair=${encodePairing(pairing)}`
}

// ---------- Lệnh nghiệp vụ ----------

/** Kiểm lệnh ở cả hai phía. Trả về thông báo lỗi tiếng Việt, hoặc null nếu hợp lệ. */
export function validateCommand(cmd) {
  if (!cmd || typeof cmd !== 'object') return 'Lệnh rỗng'
  if (typeof cmd.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(cmd.id)) return 'Lệnh thiếu id dạng UUID'
  if (cmd.name === 'count.record') {
    const p = cmd.payload ?? {}
    if (typeof p.sku !== 'string' || !p.sku.trim()) return 'Thiếu SKU'
    if (typeof p.location !== 'string' || !p.location.trim()) return 'Thiếu vị trí'
    if (typeof p.qty !== 'number' || !Number.isFinite(p.qty) || p.qty < 0) return 'Số lượng phải là số không âm'
    if (p.sku.length > 64 || p.location.length > 64) return 'SKU hoặc vị trí quá dài'
    if (p.note != null && (typeof p.note !== 'string' || p.note.length > 500)) return 'Ghi chú quá dài'
    return null
  }
  return `Lệnh không hỗ trợ: ${String(cmd.name)}`
}

export function newCommand(name, payload) {
  return { id: globalThis.crypto.randomUUID(), name, payload, createdAt: new Date().toISOString() }
}

// ---------- Kiểu đường đi của kết nối (đọc từ getStats) ----------

/** host = đi thẳng trong mạng nội bộ; srflx/prflx = đi thẳng qua internet; relay = qua TURN. */
export function describeRoute(localType, remoteType) {
  const types = [localType, remoteType]
  if (types.includes('relay')) return { kind: 'relay', label: 'Qua máy chuyển tiếp TURN (vẫn mã hoá đầu cuối)' }
  if (types.every((t) => t === 'host')) return { kind: 'host', label: 'Đi thẳng trong mạng nội bộ' }
  if (types.some((t) => t === 'srflx' || t === 'prflx')) return { kind: 'direct', label: 'Đi thẳng qua internet (P2P)' }
  return { kind: 'unknown', label: 'Chưa xác định' }
}

/** Lấy loại ứng viên của cặp đang dùng từ RTCStatsReport (trình duyệt). */
export function routeFromStats(report) {
  let pair = null
  const byId = new Map()
  report.forEach((s) => {
    byId.set(s.id, s)
    if (s.type === 'candidate-pair' && (s.selected || (s.nominated && s.state === 'succeeded'))) pair ??= s
  })
  if (!pair) {
    report.forEach((s) => {
      if (s.type === 'transport' && s.selectedCandidatePairId) pair = byId.get(s.selectedCandidatePairId) ?? pair
    })
  }
  if (!pair) return null
  const local = byId.get(pair.localCandidateId)
  const remote = byId.get(pair.remoteCandidateId)
  return {
    ...describeRoute(local?.candidateType, remote?.candidateType),
    rttMs: pair.currentRoundTripTime != null ? Math.round(pair.currentRoundTripTime * 1000) : null,
  }
}
