// Lõi của app con (kiểm kê). Chạy được trên trình duyệt và trên Node (test dùng
// RTCPeerConnection của node-datachannel/polyfill), không phụ thuộc giao diện.
//
// Luồng kết nối:
//   1. Xin danh sách máy chủ ICE (STUN/TURN) từ server qua kênh bắt tay.
//   2. Tạo lời mời WebRTC, gom đủ ứng viên rồi gửi một lần (không trickle,
//      để mỗi lần kết nối chỉ tốn vài tin bắt tay).
//   3. Nhận lời đáp, KIỂM CHỮ KÝ bằng khoá công khai trong mã ghép, rồi mới dùng.
//   4. Mở DataChannel, xác thực bằng token thiết bị (hoặc mã ghép lần đầu).
//   5. Gửi các lệnh đang chờ (outbox), xin các thay đổi sau seq cuối đã nhận.

import { answerSigningInput, randomId, verifyText } from './crypto.js'
import { CHANNEL_LABEL, SERVER_PEER, newCommand, routeFromStats, validateCommand } from './protocol.js'
import { waitForSignal } from './signaling.js'

const DEFAULT_ICE = [{ urls: 'stun:stun.cloudflare.com:3478' }]

function waitIceGathering(pc, ms) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms) // hết giờ: gửi với các ứng viên đã có
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState === 'complete') {
        clearTimeout(timer)
        resolve()
      }
    })
  })
}

function waitOpen(dc, ms) {
  if (dc.readyState === 'open') return Promise.resolve()
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Không mở được kênh dữ liệu tới server (hết giờ)')), ms)
    dc.addEventListener('open', () => { clearTimeout(timer); resolve() })
    dc.addEventListener('close', () => { clearTimeout(timer); reject(new Error('Kênh dữ liệu bị đóng khi đang mở')) })
  })
}

/**
 * @param {object} o
 * @param {object} o.pairing        kết quả decodePairing()
 * @param {object} o.signal         kết quả createSignal() với peerId = deviceId
 * @param {string} o.deviceId
 * @param {Function} o.RTCPeerConnection
 * @param {{get(k:string):any, set(k:string, v:any):void}} o.store
 * @param {string} [o.deviceName]
 * @param {(type:string, data?:any) => void} [o.onEvent]
 * @param {number} [o.timeoutMs]
 */
export function createWmsClient(o) {
  const { pairing, signal, deviceId, store } = o
  const wh = pairing.wh
  const emit = (type, data) => { try { o.onEvent?.(type, data) } catch { /* giao diện lỗi không làm hỏng lõi */ } }
  const timeoutMs = o.timeoutMs ?? 15000
  const k = (name) => `${wh}:${name}`

  let pc = null
  let dc = null
  let authed = false
  let welcome = null

  const outbox = () => store.get(k('outbox')) ?? []
  const saveOutbox = (list) => { store.set(k('outbox'), list); emit('outbox', list.length) }
  const lastSeq = () => store.get(k('lastSeq')) ?? 0

  function sendRaw(msg) {
    if (!dc || dc.readyState !== 'open') return false
    dc.send(JSON.stringify(msg))
    return true
  }

  function applyChanges(items) {
    if (!items?.length) return
    const fresh = items.filter((it) => it.seq > lastSeq())
    if (!fresh.length) return
    store.set(k('lastSeq'), fresh[fresh.length - 1].seq)
    emit('changes', fresh)
  }

  function onMessage(raw) {
    let m
    try { m = JSON.parse(typeof raw === 'string' ? raw : String(raw)) } catch { return }
    switch (m.t) {
      case 'welcome':
        authed = true
        welcome = m
        if (m.token) store.set(k('token'), m.token)
        emit('welcome', m)
        break
      case 'ack':
        saveOutbox(outbox().filter((c) => c.id !== m.id))
        emit('ack', m)
        break
      case 'reject':
        saveOutbox(outbox().filter((c) => c.id !== m.id))
        emit('reject', m)
        break
      case 'changes':
        applyChanges(m.items)
        if (m.more) sendRaw({ t: 'pull', since: lastSeq() })
        break
      case 'change':
        if (m.item.seq === lastSeq() + 1) applyChanges([m.item])
        else sendRaw({ t: 'pull', since: lastSeq() }) // hụt thứ tự: xin lại cho đủ
        break
      case 'error':
        emit('server-error', m)
        break
      case 'pong':
        emit('pong', { rttMs: Date.now() - m.at })
        break
    }
  }

  async function iceServers() {
    try {
      const wait = waitForSignal(signal, (m) => m.kind === 'ice-servers', 4000, 'danh sách STUN/TURN')
      await signal.send({ kind: 'ice-request', to: SERVER_PEER, wh })
      const m = await wait
      return Array.isArray(m.iceServers) ? m.iceServers : DEFAULT_ICE
    } catch {
      return DEFAULT_ICE
    }
  }

  async function connect() {
    try {
      return await connectOnce()
    } catch (e) {
      close() // không để lại kết nối dở dang khi thất bại
      throw e
    }
  }

  async function connectOnce() {
    close()
    emit('status', 'Đang nối kênh bắt tay')
    await signal.ready
    const ice = o.iceServers ?? (await iceServers())
    emit('status', 'Đang tạo kết nối WebRTC')
    const myPc = new o.RTCPeerConnection({ iceServers: ice })
    const myDc = myPc.createDataChannel(CHANNEL_LABEL, { ordered: true })
    pc = myPc
    dc = myDc
    // Các sự kiện của kết nối cũ (đã đóng) không được đụng tới kết nối mới.
    myDc.addEventListener('message', (ev) => { if (dc === myDc) onMessage(ev.data) })
    myDc.addEventListener('close', () => { if (dc === myDc) { authed = false; emit('disconnected') } })
    myPc.addEventListener('connectionstatechange', () => { if (pc === myPc) emit('connection', myPc.connectionState) })

    const offer = await pc.createOffer()
    await pc.setLocalDescription(offer)
    await waitIceGathering(pc, 4000)
    const offerSdp = pc.localDescription.sdp
    const sessionId = randomId()
    const nonce = randomId()

    emit('status', 'Đang chờ server trả lời')
    const answerWait = waitForSignal(
      signal,
      (m) => (m.kind === 'answer' || m.kind === 'error') && m.sessionId === sessionId,
      timeoutMs,
      'lời đáp của server',
    )
    await signal.send({ kind: 'offer', to: SERVER_PEER, wh, sessionId, nonce, sdp: offerSdp })
    const answer = await answerWait
    if (answer.kind === 'error') throw new Error(`Server từ chối: ${answer.message ?? answer.code}`)

    const input = await answerSigningInput({ warehouseId: wh, sessionId, nonce, offerSdp, answerSdp: answer.sdp })
    const ok = typeof answer.sig === 'string' && (await verifyText(pairing.pk, input, answer.sig).catch(() => false))
    if (!ok) {
      close()
      throw new Error('Lời đáp không có chữ ký đúng của server kho. Đã ngắt để tránh kết nối tới máy giả.')
    }

    await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp })
    await waitOpen(dc, timeoutMs)

    emit('status', 'Đang xác thực thiết bị')
    const authWait = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Server không trả lời xác thực')), timeoutMs)
      const listener = (ev) => {
        let m
        try { m = JSON.parse(ev.data) } catch { return }
        if (m.t === 'welcome') { clearTimeout(timer); dc.removeEventListener('message', listener); resolve(m) }
        if (m.t === 'error' && m.scope === 'auth') {
          clearTimeout(timer); dc.removeEventListener('message', listener)
          reject(new Error(m.message ?? m.code))
        }
      }
      dc.addEventListener('message', listener)
    })
    const token = store.get(k('token'))
    if (token) sendRaw({ t: 'hello', deviceId, token })
    else if (pairing.code) sendRaw({ t: 'pair', deviceId, deviceName: o.deviceName ?? 'Thiết bị kiểm kê', code: pairing.code })
    else throw new Error('Thiết bị chưa ghép và mã ghép không còn. Quét lại mã QR trên server.')
    await authWait

    for (const cmd of outbox()) sendRaw({ t: 'cmd', ...cmd })
    sendRaw({ t: 'pull', since: lastSeq() })
    emit('status', 'Đã kết nối')
    return welcome
  }

  function record(name, payload) {
    const cmd = newCommand(name, payload)
    const err = validateCommand(cmd)
    if (err) throw new Error(err)
    saveOutbox([...outbox(), cmd])
    if (authed) sendRaw({ t: 'cmd', ...cmd })
    return cmd.id
  }

  /** Gửi lại đúng một lệnh (giả lập mạng chập chờn). Dùng trong test. */
  function resend(cmd) {
    return authed && sendRaw({ t: 'cmd', ...cmd })
  }

  async function route() {
    if (!pc?.getStats) return null
    try { return routeFromStats(await pc.getStats()) } catch { return null }
  }

  function ping() {
    return sendRaw({ t: 'ping', at: Date.now() })
  }

  function close() {
    authed = false
    try { dc?.close() } catch { /* đã đóng */ }
    try { pc?.close() } catch { /* đã đóng */ }
    dc = null
    pc = null
  }

  return {
    connect, record, resend, route, ping, close,
    get connected() { return authed },
    get pending() { return outbox() },
    get lastSeq() { return lastSeq() },
  }
}
