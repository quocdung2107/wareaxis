// Test đầu-cuối trên một máy: server thật + app con chạy cùng lõi với trình duyệt
// (RTCPeerConnection của node-datachannel/polyfill), bắt tay qua WebSocket trong LAN.
// Không cần internet: ICE chỉ dùng ứng viên host (iceServers = []).
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import WebSocket from 'ws'
import nodeDataChannel from 'node-datachannel'
import { RTCPeerConnection } from 'node-datachannel/polyfill'
import { startServer } from '../server/server.js'
import { createWmsClient } from '../shared/client-core.js'
import { createSignal } from '../shared/signaling.js'
import { decodePairing, encodePairing } from '../shared/protocol.js'
import { generateServerKey, compactPublicKey, randomId } from '../shared/crypto.js'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wms-p2p-'))
const srv = await startServer({ dataDir: tmp, port: 0, signal: 'ws', iceServers: [], log: () => {} })
const sigUrl = `ws://127.0.0.1:${srv.port}/signal`
const opened = []

after(async () => {
  for (const c of opened) c.close()
  await srv.stop()
  nodeDataChannel.cleanup()
  fs.rmSync(tmp, { recursive: true, force: true })
})

function memoryStore() {
  const m = new Map()
  return { get: (k) => (m.has(k) ? structuredClone(m.get(k)) : undefined), set: (k, v) => m.set(k, structuredClone(v)) }
}

function makeClient(pairing, { store = memoryStore(), deviceId = randomId(16), events = [] } = {}) {
  const signal = createSignal({ type: 'ws', url: sigUrl, warehouseId: pairing.wh, peerId: deviceId, WebSocketImpl: WebSocket })
  const client = createWmsClient({
    pairing, signal, deviceId, store, RTCPeerConnection, iceServers: [], deviceName: 'test', timeoutMs: 8000,
    onEvent: (type, data) => events.push({ type, data }),
  })
  opened.push({ close: () => { client.close(); signal.close() } })
  return { client, signal, store, deviceId, events }
}

const waitFor = async (fn, what, ms = 5000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (fn()) return
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error(`Hết giờ chờ: ${what}`)
}

test('mã ghép mã hoá và giải mã được, từ chối mã hỏng', () => {
  const p = srv.firstPairing.pairing
  assert.deepEqual(decodePairing(srv.firstPairing.url), p)
  assert.throws(() => decodePairing('#pair=abc'), /không đọc được/)
})

test('ghép máy lần đầu, ghi lệnh, server nhận đúng một lần dù gửi lại', async () => {
  const { pairing } = srv.issuePairing()
  const a = makeClient(pairing)
  await a.client.connect()
  assert.equal(a.client.connected, true)
  assert.ok(a.store.get(`${pairing.wh}:token`), 'đã nhận token thiết bị')

  const id = a.client.record('count.record', { sku: 'SKU-1', location: 'A01-01', qty: 12 })
  await waitFor(() => a.client.pending.length === 0, 'server xác nhận lệnh')
  a.client.resend({ id, name: 'count.record', payload: { sku: 'SKU-1', location: 'A01-01', qty: 12 } })
  await waitFor(() => a.events.filter((e) => e.type === 'ack').length === 2, 'xác nhận lần gửi lại')
  const acks = a.events.filter((e) => e.type === 'ack').map((e) => e.data)
  assert.equal(acks[0].duplicate, false)
  assert.equal(acks[1].duplicate, true)
  assert.equal(acks[0].seq, acks[1].seq)
  assert.equal(srv.countRows().filter((r) => r.id === id).length, 1)
})

test('lệnh sai bị từ chối ngay ở app con', async () => {
  const { pairing } = srv.issuePairing()
  const a = makeClient(pairing)
  assert.throws(() => a.client.record('count.record', { sku: '', location: 'A', qty: 1 }), /Thiếu SKU/)
  assert.throws(() => a.client.record('count.record', { sku: 'X', location: 'A', qty: -1 }), /không âm/)
})

test('lệnh ghi khi mất kết nối được giữ lại và gửi khi kết nối lại bằng token', async () => {
  const { pairing } = srv.issuePairing()
  const store = memoryStore()
  const deviceId = randomId(16)
  const a = makeClient(pairing, { store, deviceId })
  await a.client.connect()
  a.client.close()

  a.client.record('count.record', { sku: 'SKU-OFF', location: 'B02-03', qty: 5 })
  assert.equal(a.client.pending.length, 1, 'lệnh nằm trong hàng đợi khi offline')

  // Kết nối lại: mã ghép đã dùng, phải dựa vào token
  const again = makeClient({ ...pairing, code: undefined }, { store, deviceId })
  await again.client.connect()
  await waitFor(() => again.client.pending.length === 0, 'gửi hàng đợi sau khi kết nối lại')
  assert.ok(srv.countRows().some((r) => r.sku === 'SKU-OFF'))
})

test('mã ghép chỉ dùng một lần', async () => {
  const { pairing } = srv.issuePairing()
  const a = makeClient(pairing)
  await a.client.connect()
  const b = makeClient(pairing)
  await assert.rejects(b.client.connect(), /Mã ghép sai, đã dùng/)
})

test('thiết bị B nhận thay đổi do thiết bị A ghi, theo thứ tự seq', async () => {
  const a = makeClient(srv.issuePairing().pairing)
  const b = makeClient(srv.issuePairing().pairing)
  await a.client.connect()
  await b.client.connect()
  await waitFor(() => b.events.some((e) => e.type === 'changes'), 'B nhận lịch sử ban đầu')
  const before = b.client.lastSeq
  a.client.record('count.record', { sku: 'SKU-AB', location: 'C01', qty: 3 })
  await waitFor(() => b.client.lastSeq > before, 'B nhận thay đổi mới')
  const seen = b.events.filter((e) => e.type === 'changes').flatMap((e) => e.data)
  assert.ok(seen.some((it) => it.data.sku === 'SKU-AB'))
  const seqs = seen.map((it) => it.seq)
  assert.deepEqual(seqs, [...seqs].sort((x, y) => x - y))
})

test('từ chối server giả: chữ ký không khớp khoá trong mã ghép', async () => {
  const { pairing } = srv.issuePairing()
  const fake = await generateServerKey()
  const tampered = decodePairing(`#pair=${encodePairing({ ...pairing, pk: compactPublicKey(fake.publicJwk) })}`)
  const a = makeClient(tampered)
  await assert.rejects(a.client.connect(), /không có chữ ký đúng/)
})

test('thiết bị bị thu hồi không kết nối lại được', async () => {
  const { pairing } = srv.issuePairing()
  const store = memoryStore()
  const deviceId = randomId(16)
  const a = makeClient(pairing, { store, deviceId })
  await a.client.connect()
  a.client.close()
  srv.revokeDevice(deviceId)
  const again = makeClient({ ...pairing, code: undefined }, { store, deviceId })
  await assert.rejects(again.client.connect(), /đã bị thu hồi/)
})

test('server báo đường đi của kết nối (trong test là host: cùng máy)', async () => {
  const a = makeClient(srv.issuePairing().pairing)
  const welcome = await a.client.connect()
  assert.equal(welcome.route?.kind, 'host')
})

test('trang ghép máy chỉ mở được trên chính máy server, kể cả khi đứng sau tunnel', async () => {
  const http = await import('node:http')
  const get = (headers) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: srv.port, path: '/pair', headers }, (res) => { res.resume(); resolve(res.statusCode) }).on('error', reject)
  })
  assert.equal(await get({ Host: `localhost:${srv.port}` }), 200)
  assert.equal(await get({ Host: 'kho-abc.trycloudflare.com' }), 403)
  assert.equal(await get({ Host: `localhost:${srv.port}`, 'cf-connecting-ip': '203.0.113.5' }), 403)
})
