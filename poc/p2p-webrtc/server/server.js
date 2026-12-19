// Warehouse Server bản thử P2P: giữ dữ liệu chính trên máy tính tại kho, nhận app
// con (kiểm kê) qua WebRTC DataChannel. Không mở cổng ra internet, không cần VPN.
//
// Chạy:  node server/server.js       (xem README.md để đặt biến môi trường)
//
// Bắt tay (chỉ để hai bên trao lời mời/lời đáp WebRTC):
//   WMS_P2P_SIGNAL=ws        (mặc định) WebSocket ngay trên server này, đường /signal.
//   WMS_P2P_SIGNAL=supabase  Supabase Realtime Broadcast; cần SUPABASE_URL, SUPABASE_ANON_KEY.
// Dữ liệu kho KHÔNG đi qua kênh bắt tay; nó đi trong DataChannel mã hoá DTLS.

import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath, pathToFileURL } from 'node:url'
import nodeDataChannel from 'node-datachannel'
import { WebSocketServer } from 'ws'
import QRCode from 'qrcode'
import { answerSigningInput, compactPublicKey, generateServerKey, randomId, signText } from '../shared/crypto.js'
import { CHANNEL_LABEL, PROTOCOL_VERSION, SERVER_PEER, describeRoute, pairingUrl, validateCommand } from '../shared/protocol.js'
import { createSignal } from '../shared/signaling.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const PAIRING_TTL_MS = 15 * 60 * 1000
const MAX_PEERS = 50
const PULL_LIMIT = 500
const STUN_ONLY = [{ urls: ['stun:stun.cloudflare.com:3478'] }]

// ---------------------------------------------------------------- lưu trữ

function openDb(file) {
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec(`
    CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, name TEXT, token_hash TEXT NOT NULL,
      created_at TEXT NOT NULL, last_seen_at TEXT, revoked_at TEXT);
    CREATE TABLE IF NOT EXISTS pairing_codes (code_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL,
      used_at TEXT, used_by TEXT);
    CREATE TABLE IF NOT EXISTS commands (id TEXT PRIMARY KEY, device_id TEXT NOT NULL, name TEXT NOT NULL,
      payload TEXT NOT NULL, seq INTEGER NOT NULL, received_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS changes (seq INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL,
      data TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS counts (id TEXT PRIMARY KEY, sku TEXT NOT NULL, location TEXT NOT NULL,
      qty REAL NOT NULL, note TEXT, device_id TEXT NOT NULL, created_at TEXT NOT NULL);
  `)
  return db
}

async function loadIdentity(dataDir) {
  const file = path.join(dataDir, 'identity.json')
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'))
  const key = await generateServerKey()
  const identity = { warehouseId: randomId(16), ...key, createdAt: new Date().toISOString() }
  fs.writeFileSync(file, JSON.stringify(identity, null, 2), { mode: 0o600 })
  return identity
}

const now = () => new Date().toISOString()
const tokenHash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex')
function sameHash(a, b) {
  const x = Buffer.from(String(a), 'hex')
  const y = Buffer.from(String(b), 'hex')
  return x.length === y.length && crypto.timingSafeEqual(x, y)
}

// ---------------------------------------------------------------- STUN/TURN

/** Xin thông tin TURN ngắn hạn của Cloudflare nếu có khoá; không có thì chỉ dùng STUN. */
function makeIceProvider(env, log) {
  const keyId = env.CF_TURN_KEY_ID
  const token = env.CF_TURN_KEY_API_TOKEN
  let cache = null
  return async function iceServers() {
    if (!keyId || !token) return STUN_ONLY
    if (cache && cache.expiresAt > Date.now() + 60_000) return cache.iceServers
    try {
      const res = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl: 6 * 3600 }),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const body = await res.json()
      cache = { iceServers: body.iceServers, expiresAt: Date.now() + 6 * 3600 * 1000 }
      return cache.iceServers
    } catch (e) {
      log(`Không lấy được TURN của Cloudflare (${e.message}); dùng STUN.`)
      return STUN_ONLY
    }
  }
}

/** Đổi danh sách iceServers kiểu trình duyệt sang cấu hình của libdatachannel. */
export function toNativeIce(iceServers) {
  const out = []
  for (const s of iceServers ?? []) {
    for (const raw of [].concat(s.urls ?? [])) {
      const m = /^(stuns?|turns?):([^:?]+)(?::(\d+))?(?:\?transport=(udp|tcp))?$/.exec(raw)
      if (!m) continue
      const [, scheme, hostname, port, transport] = m
      if (scheme.startsWith('stun')) {
        out.push(`stun:${hostname}:${port ?? 3478}`)
        continue
      }
      const relayType = scheme === 'turns' ? 'TurnTls' : transport === 'tcp' ? 'TurnTcp' : 'TurnUdp'
      out.push({ hostname, port: Number(port ?? (scheme === 'turns' ? 5349 : 3478)), username: s.username, password: s.credential, relayType })
    }
  }
  return out
}

// ---------------------------------------------------------------- bắt tay trong LAN

/** Chợ tin bắt tay trong tiến trình: socket WebSocket và chính server cùng tham gia theo mã kho. */
function createHub() {
  const rooms = new Map() // wh -> Set<{peer:string|null, deliver(msg)}>
  return {
    join(wh, member) {
      if (!rooms.has(wh)) rooms.set(wh, new Set())
      rooms.get(wh).add(member)
      return () => rooms.get(wh)?.delete(member)
    },
    publish(wh, msg, sender) {
      for (const m of rooms.get(wh) ?? []) if (m !== sender) m.deliver(msg)
    },
  }
}

function hubSignal(hub, warehouseId) {
  const handlers = new Set()
  const member = { deliver: (msg) => { if (msg?.to === SERVER_PEER) for (const fn of handlers) fn(msg) } }
  const leave = hub.join(warehouseId, member)
  return {
    ready: Promise.resolve(),
    async send(msg) { hub.publish(warehouseId, { ...msg, from: SERVER_PEER }, member) },
    onMessage(fn) { handlers.add(fn); return () => handlers.delete(fn) },
    async close() { leave() },
  }
}

function attachWsRelay(httpServer, hub) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 })
  httpServer.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://local')
    if (url.pathname !== '/signal') return socket.destroy()
    const wh = url.searchParams.get('wh') ?? ''
    if (wh.length < 16) return socket.destroy()
    wss.handleUpgrade(req, socket, head, (ws) => {
      const member = { deliver: (msg) => ws.readyState === 1 && ws.send(JSON.stringify(msg)) }
      const leave = hub.join(wh, member)
      ws.on('message', (data) => {
        let msg
        try { msg = JSON.parse(String(data)) } catch { return }
        hub.publish(wh, msg, member)
      })
      ws.on('close', leave)
    })
  })
  return wss
}

// ---------------------------------------------------------------- tệp tĩnh cho app con

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml' }

function serveStatic(req, res) {
  const url = new URL(req.url, 'http://local')
  if (url.pathname === '/') { res.writeHead(302, { Location: '/client/' }); return res.end() }
  const rel = url.pathname.endsWith('/') ? `${url.pathname}index.html` : url.pathname
  if (!/^\/(client|shared)\//.test(rel)) return false
  const file = path.resolve(ROOT, `.${decodeURIComponent(rel)}`)
  if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return false
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' })
  fs.createReadStream(file).pipe(res)
  return true
}

function lanAddress() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) return a.address
  }
  return 'localhost'
}

// ---------------------------------------------------------------- server

/**
 * Khởi động server. Trả về các hàm điều khiển (dùng trong test).
 * @param {object} [opts]
 * @param {string} [opts.dataDir]
 * @param {number} [opts.port]          0 = cổng ngẫu nhiên
 * @param {'ws'|'supabase'} [opts.signal]
 * @param {Array} [opts.iceServers]     ép danh sách ICE (test dùng [])
 * @param {(line:string)=>void} [opts.log]
 * @param {object} [opts.env]
 */
export async function startServer(opts = {}) {
  const env = opts.env ?? process.env
  const log = opts.log ?? ((line) => console.log(`[${new Date().toLocaleTimeString('vi-VN')}] ${line}`))
  const dataDir = path.resolve(opts.dataDir ?? env.WMS_P2P_DATA_DIR ?? path.join(ROOT, 'data'))
  fs.mkdirSync(dataDir, { recursive: true })
  const identity = await loadIdentity(dataDir)
  const db = openDb(path.join(dataDir, 'p2p.db'))
  const iceProvider = opts.iceServers ? async () => opts.iceServers : makeIceProvider(env, log)
  const signalType = opts.signal ?? env.WMS_P2P_SIGNAL ?? 'ws'

  const hub = createHub()
  const httpServer = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://local')
    if (url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ ok: true, protocol: PROTOCOL_VERSION, peers: peers.size }))
    }
    if (url.pathname === '/pair') return pairPage(req, res)
    if (serveStatic(req, res) !== false) return
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Không có trang này')
  })
  attachWsRelay(httpServer, hub)
  await new Promise((resolve) => httpServer.listen(opts.port ?? Number(env.WMS_P2P_PORT ?? 8790), resolve))
  const port = httpServer.address().port
  const lan = lanAddress()
  const clientUrl = env.WMS_P2P_CLIENT_URL ?? `http://${lan}:${port}/client/`

  let signal
  let sigForPairing
  if (signalType === 'supabase') {
    const { createClient } = await import('@supabase/supabase-js')
    const url = env.SUPABASE_URL
    const key = env.SUPABASE_ANON_KEY
    if (!url || !key) throw new Error('Chế độ supabase cần SUPABASE_URL và SUPABASE_ANON_KEY (anon/publishable key, KHÔNG dùng service_role)')
    signal = createSignal({ type: 'supabase', url, key, warehouseId: identity.warehouseId, peerId: SERVER_PEER, createSupabaseClient: createClient })
    sigForPairing = { type: 'supabase', url, key }
  } else {
    signal = hubSignal(hub, identity.warehouseId)
    sigForPairing = { type: 'ws', url: env.WMS_P2P_SIGNAL_URL ?? 'same-origin' }
  }
  await signal.ready

  // ---------- ghép máy ----------
  function issuePairing() {
    const code = randomId(12)
    const exp = Date.now() + PAIRING_TTL_MS
    db.prepare('INSERT INTO pairing_codes (code_hash, expires_at) VALUES (?, ?)').run(tokenHash(code), exp)
    const pairing = { v: PROTOCOL_VERSION, wh: identity.warehouseId, pk: compactPublicKey(identity.publicJwk), code, exp, sig: sigForPairing }
    return { pairing, url: pairingUrl(clientUrl, pairing) }
  }

  async function pairPage(req, res) {
    // Chỉ cho mở trên chính máy server. Nếu server đứng sau Cloudflare Tunnel hay proxy khác,
    // yêu cầu cũng tới từ 127.0.0.1, nên kiểm thêm Host và các header của proxy.
    const ip = req.socket.remoteAddress ?? ''
    const host = String(req.headers.host ?? '').replace(/:\d+$/, '')
    const viaProxy = ['cf-connecting-ip', 'x-forwarded-for', 'forwarded', 'cf-ray'].some((h) => h in req.headers)
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip) || !['localhost', '127.0.0.1', '[::1]'].includes(host) || viaProxy) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
      return res.end('Chỉ mở được trang ghép máy trên chính máy server')
    }
    const { url } = issuePairing()
    const svg = await QRCode.toString(url, { type: 'svg', margin: 1, width: 320 })
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Ghép thiết bị kiểm kê</title><body style="font-family:system-ui;max-width:420px;margin:24px auto;padding:0 16px">
<h2>Ghép thiết bị kiểm kê</h2><p>Quét mã này bằng camera điện thoại. Mã dùng một lần, hết hạn sau 15 phút. Tải lại trang để lấy mã mới cho thiết bị khác.</p>
${svg}<p style="word-break:break-all;font-size:12px"><a href="${url}">${url}</a></p></body>`)
  }

  // ---------- nghiệp vụ ----------
  function applyCommand(deviceId, cmd) {
    const existing = db.prepare('SELECT seq FROM commands WHERE id = ?').get(cmd.id)
    if (existing) return { duplicate: true, seq: existing.seq }
    const err = validateCommand(cmd)
    if (err) return { error: err }
    const at = now()
    db.exec('BEGIN IMMEDIATE')
    try {
      const again = db.prepare('SELECT seq FROM commands WHERE id = ?').get(cmd.id)
      if (again) { db.exec('ROLLBACK'); return { duplicate: true, seq: again.seq } }
      const p = cmd.payload
      const data = { id: cmd.id, sku: p.sku.trim(), location: p.location.trim(), qty: p.qty, note: p.note ?? null, deviceId, at }
      db.prepare('INSERT INTO counts (id, sku, location, qty, note, device_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(data.id, data.sku, data.location, data.qty, data.note, deviceId, at)
      const { lastInsertRowid: seq } = db.prepare('INSERT INTO changes (kind, data, created_at) VALUES (?, ?, ?)').run('count.recorded', JSON.stringify(data), at)
      db.prepare('INSERT INTO commands (id, device_id, name, payload, seq, received_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(cmd.id, deviceId, cmd.name, JSON.stringify(p), Number(seq), at)
      db.exec('COMMIT')
      return { seq: Number(seq), item: { seq: Number(seq), kind: 'count.recorded', data } }
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }

  function changesSince(since) {
    const rows = db.prepare('SELECT seq, kind, data FROM changes WHERE seq > ? ORDER BY seq LIMIT ?').all(Number(since) || 0, PULL_LIMIT + 1)
    const more = rows.length > PULL_LIMIT
    return { items: rows.slice(0, PULL_LIMIT).map((r) => ({ seq: r.seq, kind: r.kind, data: JSON.parse(r.data) })), more }
  }

  // ---------- WebRTC ----------
  const peers = new Map() // sessionId -> { pc, dc, deviceId }

  function broadcastChange(item) {
    for (const p of peers.values()) {
      if (p.deviceId && p.dc?.isOpen()) p.dc.sendMessage(JSON.stringify({ t: 'change', item }))
    }
  }

  function routeOf(pc) {
    try {
      const pair = pc.getSelectedCandidatePair()
      if (!pair) return null
      return { ...describeRoute(pair.local.type, pair.remote.type), local: pair.local.type, remote: pair.remote.type, transport: pair.local.transportType }
    } catch {
      return null
    }
  }

  function handleDcMessage(sessionId, raw) {
    const peer = peers.get(sessionId)
    if (!peer) return
    const send = (m) => peer.dc.isOpen() && peer.dc.sendMessage(JSON.stringify(m))
    let m
    try { m = JSON.parse(String(raw)) } catch { return send({ t: 'error', code: 'bad_json', message: 'Tin nhắn không phải JSON' }) }

    if (m.t === 'pair') {
      const row = db.prepare('SELECT expires_at, used_at FROM pairing_codes WHERE code_hash = ?').get(tokenHash(m.code))
      if (!row || row.used_at || row.expires_at < Date.now()) {
        return send({ t: 'error', scope: 'auth', code: 'bad_pairing_code', message: 'Mã ghép sai, đã dùng hoặc đã hết hạn. Lấy mã mới trên server.' })
      }
      if (typeof m.deviceId !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(m.deviceId)) {
        return send({ t: 'error', scope: 'auth', code: 'bad_device', message: 'Mã thiết bị không hợp lệ' })
      }
      if (db.prepare('SELECT 1 FROM devices WHERE id = ?').get(m.deviceId)) {
        return send({ t: 'error', scope: 'auth', code: 'device_exists', message: 'Thiết bị này đã được ghép; hãy dùng token cũ hoặc xoá dữ liệu app để ghép lại' })
      }
      const token = randomId(32)
      db.exec('BEGIN IMMEDIATE')
      db.prepare('UPDATE pairing_codes SET used_at = ?, used_by = ? WHERE code_hash = ?').run(now(), m.deviceId, tokenHash(m.code))
      db.prepare('INSERT INTO devices (id, name, token_hash, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)')
        .run(m.deviceId, String(m.deviceName ?? '').slice(0, 80), tokenHash(token), now(), now())
      db.exec('COMMIT')
      peer.deviceId = m.deviceId
      log(`Ghép thiết bị mới: ${m.deviceName ?? m.deviceId}`)
      return send({ t: 'welcome', deviceId: m.deviceId, token, route: routeOf(peer.pc), serverTime: now() })
    }

    if (m.t === 'hello') {
      const row = db.prepare('SELECT token_hash, revoked_at, name FROM devices WHERE id = ?').get(String(m.deviceId))
      if (!row || row.revoked_at || !sameHash(row.token_hash, tokenHash(m.token))) {
        return send({ t: 'error', scope: 'auth', code: 'bad_token', message: 'Thiết bị chưa được ghép hoặc đã bị thu hồi' })
      }
      db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?').run(now(), m.deviceId)
      peer.deviceId = m.deviceId
      log(`Thiết bị kết nối lại: ${row.name || m.deviceId} (${routeOf(peer.pc)?.label ?? 'chưa rõ đường đi'})`)
      return send({ t: 'welcome', deviceId: m.deviceId, route: routeOf(peer.pc), serverTime: now() })
    }

    if (!peer.deviceId) return send({ t: 'error', scope: 'auth', code: 'not_authenticated', message: 'Cần xác thực thiết bị trước' })

    if (m.t === 'cmd') {
      const cmd = { id: m.id, name: m.name, payload: m.payload }
      try {
        const r = applyCommand(peer.deviceId, cmd)
        if (r.error) return send({ t: 'reject', id: cmd.id, code: 'invalid', message: r.error })
        send({ t: 'ack', id: cmd.id, seq: r.seq, duplicate: !!r.duplicate })
        if (r.item) broadcastChange(r.item) // gửi cho mọi thiết bị, kể cả máy vừa ghi, để danh sách hiện ngay
      } catch (e) {
        log(`Lỗi ghi lệnh ${cmd.id}: ${e.message}`)
        send({ t: 'error', code: 'server_error', message: 'Server ghi lệnh lỗi, sẽ thử lại khi kết nối lại' })
      }
      return
    }
    if (m.t === 'pull') return send({ t: 'changes', ...changesSince(m.since) })
    if (m.t === 'ping') return send({ t: 'pong', at: m.at, route: routeOf(peer.pc) })
  }

  async function handleOffer(msg) {
    const reply = (extra) => signal.send({ to: msg.from, sessionId: msg.sessionId, ...extra })
    if (typeof msg.sessionId !== 'string' || typeof msg.sdp !== 'string' || typeof msg.nonce !== 'string') return
    if (peers.has(msg.sessionId)) return
    if (peers.size >= MAX_PEERS) return reply({ kind: 'error', code: 'busy', message: 'Server đang có quá nhiều kết nối' })

    const ice = toNativeIce(await iceProvider())
    const pc = new nodeDataChannel.PeerConnection(`wms-${msg.sessionId.slice(0, 8)}`, { iceServers: ice })
    const peer = { pc, dc: null, deviceId: null, createdAt: Date.now() }
    peers.set(msg.sessionId, peer)

    const cleanup = () => {
      if (!peers.has(msg.sessionId)) return
      peers.delete(msg.sessionId)
      try { pc.close() } catch { /* đã đóng */ }
    }
    pc.onStateChange((state) => {
      if (state === 'failed' || state === 'closed') cleanup()
    })
    pc.onDataChannel((dc) => {
      if (dc.getLabel() !== CHANNEL_LABEL) return dc.close()
      peer.dc = dc
      dc.onMessage((raw) => handleDcMessage(msg.sessionId, raw))
      dc.onClosed(cleanup)
    })
    setTimeout(() => { if (!peer.dc) cleanup() }, 30_000).unref() // không mở được kênh trong 30 giây thì dọn

    const answered = new Promise((resolve) => {
      const timer = setTimeout(resolve, 4000)
      pc.onGatheringStateChange((state) => { if (state === 'complete') { clearTimeout(timer); resolve() } })
    })
    pc.setRemoteDescription(msg.sdp, 'offer')
    await answered
    const answerSdp = pc.localDescription()?.sdp
    if (!answerSdp) { cleanup(); return reply({ kind: 'error', code: 'no_answer', message: 'Server không tạo được lời đáp' }) }
    const input = await answerSigningInput({ warehouseId: identity.warehouseId, sessionId: msg.sessionId, nonce: msg.nonce, offerSdp: msg.sdp, answerSdp })
    await reply({ kind: 'answer', sdp: answerSdp, sig: await signText(identity.privateJwk, input) })
  }

  const offSignal = signal.onMessage((msg) => {
    if (msg.wh && msg.wh !== identity.warehouseId) return
    if (msg.kind === 'ice-request') {
      iceProvider().then((iceServers) => signal.send({ kind: 'ice-servers', to: msg.from, iceServers }))
    } else if (msg.kind === 'offer') {
      handleOffer(msg).catch((e) => log(`Lỗi xử lý lời mời: ${e.message}`))
    }
  })

  const first = issuePairing()
  log(`Server bản thử P2P đang chạy. Kho: ${identity.warehouseId}. Bắt tay: ${signalType}.`)
  log(`Trang ghép máy (mở trên chính máy này): http://localhost:${port}/pair`)

  return {
    port,
    clientUrl,
    warehouseId: identity.warehouseId,
    publicKey: compactPublicKey(identity.publicJwk),
    firstPairing: first,
    issuePairing,
    peerCount: () => peers.size,
    countRows: () => db.prepare('SELECT * FROM counts ORDER BY created_at').all(),
    revokeDevice: (id) => db.prepare('UPDATE devices SET revoked_at = ? WHERE id = ?').run(now(), id),
    async stop() {
      offSignal()
      for (const p of peers.values()) { try { p.pc.close() } catch { /* đã đóng */ } }
      peers.clear()
      await signal.close()
      await new Promise((resolve) => httpServer.close(resolve))
      httpServer.closeAllConnections?.()
      db.close()
    },
  }
}

// ---------------------------------------------------------------- chạy trực tiếp

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const srv = await startServer()
  const { url } = srv.firstPairing
  console.log('\nQuét mã này bằng điện thoại để ghép (dùng một lần, hết hạn sau 15 phút):\n')
  console.log(await QRCode.toString(url, { type: 'terminal', small: true }))
  console.log(url, '\n')
  const shutdown = async () => { await srv.stop(); nodeDataChannel.cleanup(); process.exit(0) }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

