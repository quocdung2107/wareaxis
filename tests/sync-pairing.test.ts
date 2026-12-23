import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createHostIdentity, getHostIdentity, hmac, listPairedHosts, pairCode, pairUrl, parsePairCode, removePairedHost, savePairedHost, updatePairedHost, verifyHmac,
} from '../src/shared/sync/pairing.ts'
import { createLink, memoryWirePair, CHUNK } from '../src/shared/sync/link.ts'

const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } }

test('mã QR: đường dẫn và chuỗi trần đều đọc lại được, tên có dấu giữ nguyên', () => {
  const s = store()
  const h = createHostIdentity('Máy kho Bình Dương', s)
  assert.deepEqual(getHostIdentity(s), h)
  const url = pairUrl(h, 'https://example.com/wareaxis/')
  assert.match(url, /^https:\/\/example\.com\/wareaxis\/\?ket-noi=WA1\.[^#]+#\/data$/)
  for (const text of [url, pairCode(h), `  ${pairCode(h)}\n`]) {
    assert.deepEqual(parsePairCode(text), { host_id: h.host_id, secret: h.secret, name: 'Máy kho Bình Dương' })
  }
  assert.equal(parsePairCode('https://example.com/?x=1'), null)
  assert.equal(parsePairCode('WA1.ngan.ngan.x'), null)
  assert.equal(parsePairCode('WA2.' + pairCode(h).slice(4)), null)
})

test('chữ ký HMAC: đúng secret mới khớp, sửa một ký tự là hỏng', async () => {
  const a = createHostIdentity('A', store())
  const b = createHostIdentity('B', store())
  const mac = await hmac(a.secret, 'offer\nabc')
  assert.ok(await verifyHmac(a.secret, 'offer\nabc', mac))
  assert.ok(!(await verifyHmac(a.secret, 'offer\nabd', mac)))
  assert.ok(!(await verifyHmac(b.secret, 'offer\nabc', mac)))
  assert.ok(!(await verifyHmac(a.secret, 'offer\nabc', undefined)))
  assert.ok(!(await verifyHmac(a.secret, 'offer\nabc', '!!')))
})

test('máy đã ghép: lưu, cập nhật, quét lại cùng mã giữ giờ đồng bộ, bỏ ghép', () => {
  const s = store()
  const h = createHostIdentity('PC', store())
  savePairedHost(h, s)
  updatePairedHost(h.host_id, { last_sync_at: '2026-12-23T07:00:00Z', secret: 'khong-doi-duoc' } as never, s)
  assert.equal(listPairedHosts(s)[0].secret, h.secret)
  savePairedHost(h, s)
  assert.equal(listPairedHosts(s)[0].last_sync_at, '2026-12-23T07:00:00Z')
  const h2 = { ...h, secret: createHostIdentity('x', store()).secret }
  savePairedHost(h2, s) // máy tính đổi mã: giờ cũ bỏ
  assert.equal(listPairedHosts(s).length, 1)
  assert.equal(listPairedHosts(s)[0].last_sync_at, undefined)
  removePairedHost(h.host_id, s)
  assert.deepEqual(listPairedHosts(s), [])
})

test('link: tin lớn được cắt mảnh và ghép lại đúng thứ tự', async () => {
  const [wa, wb] = memoryWirePair()
  const a = createLink(wa)
  const b = createLink(wb)
  const big = { type: 'boards', text: 'Đ'.repeat(CHUNK * 3 + 17), n: 42 }
  await a.send(big)
  await a.send({ type: 'small' })
  assert.deepEqual(await b.next(), big)
  assert.deepEqual(await b.next(), { type: 'small' })
  await assert.rejects(b.next(30), /không trả lời kịp/)
  a.close()
  await assert.rejects(b.next(), /đã đóng/)
})

test('mã QR ghép máy quét lại được bằng jsQR (cách điện thoại đọc khi không có BarcodeDetector)', async () => {
  const QRCode = (await import('qrcode')).default
  const jsQR = (await import('jsqr')).default
  const h = createHostIdentity('Máy kho Bình Dương', store())
  const url = pairUrl(h, 'https://quocdung2107.github.io/wareaxis/')
  const qr = QRCode.create(url, { errorCorrectionLevel: 'M' })
  const n = qr.modules.size, px = 6, quiet = 4, size = (n + quiet * 2) * px
  const data = new Uint8ClampedArray(size * size * 4).fill(255)
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (!qr.modules.get(y, x)) continue
    for (let dy = 0; dy < px; dy++) for (let dx = 0; dx < px; dx++) {
      const i = (((y + quiet) * px + dy) * size + (x + quiet) * px + dx) * 4
      data[i] = data[i + 1] = data[i + 2] = 0
    }
  }
  const got = jsQR(data, size, size)
  assert.equal(got?.data, url)
  assert.deepEqual(parsePairCode(got!.data), { host_id: h.host_id, secret: h.secret, name: 'Máy kho Bình Dương' })
})

test('TURN: mật khẩu tạm đúng chuẩn use-auth-secret; đếm đường mạng trong SDP', async () => {
  const { turnRestCredential, summarizeCandidates, candidateText, diagnose } = await import('../src/shared/sync/ice.ts')
  const { createHmac } = await import('node:crypto')
  const c = await turnRestCredential('openrelayprojectsecret', 'wareaxis', 3600, 1_800_000_000_000)
  assert.equal(c.username, '1800003600:wareaxis')
  assert.equal(c.credential, createHmac('sha1', 'openrelayprojectsecret').update(c.username).digest('base64'))
  const sdp = [
    'v=0',
    'a=candidate:1 1 udp 2122260223 3f1c2a6e-1111-2222-3333-444455556666.local 51234 typ host generation 0',
    'a=candidate:2 1 udp 2122260223 192.168.1.5 51235 typ host generation 0',
    'a=candidate:3 1 udp 1686052607 113.161.1.2 51234 typ srflx raddr 0.0.0.0 rport 0',
    'a=candidate:4 1 udp 41885439 34.1.2.3 3478 typ relay raddr 113.161.1.2 rport 51234',
  ].join('\r\n')
  const s = summarizeCandidates(sdp)
  assert.deepEqual(s, { host: 2, mdns: 1, srflx: 1, relay: 1 })
  assert.equal(candidateText(s), 'nội bộ 2 (ẩn danh 1), internet 1, chuyển tiếp 1')
  assert.match(diagnose({ host: 1, mdns: 1, srflx: 1, relay: 0 }, { host: 1, mdns: 1, srflx: 1, relay: 0 }), /chưa dùng được máy chủ chuyển tiếp/)
})
