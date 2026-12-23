// Đồng bộ qua kết nối (bước QR): máy tính và điện thoại chạy CÙNG LÚC hai đầu của một phiên, nối bằng dây giả
// trong bộ nhớ thay cho WebRTC. Mỗi máy một kho SQLite riêng; AsyncLocalStorage chọn kho theo "máy đang chạy".
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
// @ts-expect-error: file .mjs không có kiểu
import { openHost } from '../desktop/db-host.mjs'
import type { StdRow } from '../src/shared/excel/reader.ts'

type Host = ReturnType<typeof openHost>
type Machine = { host: Host; store: Map<string, string> }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-session-'))
const mk = (n: string): Machine => ({ host: openHost({ file: path.join(dir, `${n}.sqlite3`) }), store: new Map() })
const pc = mk('pc'), an = mk('an'), binh = mk('binh')
const als = new AsyncLocalStorage<Machine>()
const cur = () => als.getStore() ?? pc
const g = globalThis as { wmsDesktop?: unknown; localStorage?: unknown }
g.localStorage = {
  getItem: (k: string) => cur().store.get(k) ?? null,
  setItem: (k: string, v: string) => void cur().store.set(k, v),
  removeItem: (k: string) => void cur().store.delete(k),
}
g.wmsDesktop = {
  db: {
    ready: async () => cur().host.ready(),
    query: async (sql: string, bind?: unknown[]) => cur().host.query(sql, bind),
    batch: async (s: unknown[]) => cur().host.batch(s),
    exportDb: async (s: Record<string, string>) => cur().host.exportDb(s),
    inspectDb: async (b: Uint8Array) => cur().host.inspectDb(b),
    restoreDb: async (b: Uint8Array) => cur().host.restoreDb(b),
  },
}
const repo = await import('../src/shared/inventory/repo.ts')
const history = await import('../src/shared/inventory/history.ts')
const device = await import('../src/shared/sync/device.ts')
const { createLink, memoryWirePair } = await import('../src/shared/sync/link.ts')
const { serveSession, runPhoneSync, phoneReportText } = await import('../src/shared/sync/session.ts')
const on = <T>(m: Machine, fn: () => Promise<T>) => als.run(m, fn)
const q = (m: Machine, sql: string, bind?: unknown[]) => m.host.query(sql, bind) as Record<string, unknown>[]

// Mỗi kho tạo schema một lần (initSchema nhớ kết quả trong module).
for (const m of [pc, an, binh]) await on(m, async () => { repo.resetSchema(); await repo.initSchema() })
repo.resetSchema()
await on(pc, () => repo.initSchema())

const row = (sku: string, qty: number): StdRow => ({
  warehouse: 'K1', location: '', sku, description: `Hàng ${sku}`, category: '', uom_raw: 'PCS', qty_system: qty, qty_available: null, qty_damaged: null,
  qty_hold: null, condition: '', batch_no: '', lot_no: '', manuf_date: '', receive_date: '', expiry_date: '',
})

/** Một lần đồng bộ: hai đầu chạy song song trên dây giả. */
async function syncOnce(phone: Machine) {
  const [w1, w2] = memoryWirePair()
  const [host, ph] = await Promise.all([on(pc, () => serveSession(createLink(w1))), on(phone, () => runPhoneSync(createLink(w2)))])
  return { host, phone: ph }
}

async function count(m: Machine, sku: string, where: string, qty: number) {
  return on(m, async () => {
    const [r] = q(m, `SELECT r.lot_id, r.qty_system, s.name AS source, p.id AS pid FROM inventory_rows r JOIN sources s ON s.id = r.source_id
                      JOIN count_periods p ON p.source_id = s.id AND p.closed_at IS NULL WHERE s.synced_from IS NOT NULL AND r.sku = ?`, [sku])
    return history.saveCount({
      sku, description: '', source: String(r.source), location: '', batch_no: '', uom: 'PCS', qty_system: Number(r.qty_system), qty_counted: qty,
      diff: qty - Number(r.qty_system), counted_at: '', note: '', count_period_id: Number(r.pid), origin_lot_id: Number(r.lot_id), count_location: where,
      lines: [{ expr: String(qty), value: qty }],
    } as Parameters<typeof history.saveCount>[0])
  })
}

test('đồng bộ qua kết nối: nhận bảng, gửi kết quả, đồng bộ lại không trùng, bảng mới khi nạp file mới', async () => {
  // Chưa có kỳ: điện thoại nhận 0 bảng.
  const r0 = await syncOnce(an)
  assert.equal(r0.phone.boards.length, 0)
  assert.match(phoneReportText(r0.phone), /chưa mở kỳ kiểm/)

  await on(pc, async () => {
    const id = await repo.saveSource({ name: 'MISA', sheet: 'S', header_row: 0, header_rows: 1, mapping: {} })
    await repo.replaceRows(id, [row('A', 10), row('B', 5)], { file_name: 'ton.xlsx', skipped: '' })
    await repo.openCountPeriod((await repo.listSources()).find((s) => s.name === 'MISA')!, 'Kiểm kê sáng')
  })
  await on(an, async () => device.setCounterName('An'))
  await on(binh, async () => device.setCounterName('Bình'))

  const r1 = await syncOnce(an)
  assert.equal(r1.phone.boards.length, 1)
  assert.equal(r1.phone.boards[0].status, 'new')
  assert.match(phoneReportText(r1.phone), /Đã nhận bảng mới: Kiểm kê sáng \(mã [0-9A-Z]{6}\)/)

  await count(an, 'A', 'A-01', 6)
  await count(an, 'B', 'B-01', 5)
  const r2 = await syncOnce(an)
  assert.equal(r2.phone.boards[0].status, 'same')
  assert.equal(r2.phone.sent, 2)
  assert.match(r2.phone.lines.join(' '), /thêm 2/)
  assert.equal(r2.host.counter, 'An')

  await syncOnce(binh)
  await count(binh, 'A', 'a-01', 7)
  const r3 = await syncOnce(binh)
  assert.match(r3.phone.lines.join(' '), /thêm 1/)
  const r4 = await syncOnce(an) // đồng bộ lại: không thêm gì
  assert.match(r4.phone.lines.join(' '), /thêm 0.*2 đã có/)
  assert.equal(q(pc, 'SELECT COUNT(*) AS n FROM count_sessions')[0].n, 3)

  // Máy tính nạp file mới (kỳ mới). An còn một phần đếm trên bảng cũ chưa gửi: vẫn về đúng kỳ cũ.
  await count(an, 'B', 'B-02', 1)
  await on(pc, async () => {
    const s = (await repo.listSources()).find((x) => x.name === 'MISA')!
    await repo.replaceRows(s.id, [row('A', 9), row('C', 3)], { file_name: 'ton-2.xlsx', skipped: '' })
    await repo.openCountPeriod((await repo.listSources()).find((x) => x.name === 'MISA')!, 'Kiểm kê chiều')
  })
  const r5 = await syncOnce(an)
  assert.deepEqual(r5.phone.boards.map((b) => [b.status, b.info.name]), [['new', 'Kiểm kê chiều']])
  assert.match(r5.phone.lines.join(' '), /thêm 1/)
  const oldPeriod = q(pc, "SELECT id FROM count_periods WHERE name = 'Kiểm kê sáng'")[0].id
  assert.equal(q(pc, 'SELECT COUNT(*) AS n FROM count_sessions WHERE count_period_id = ?', [oldPeriod])[0].n, 4)
  // Điện thoại chỉ còn bảng mới đang mở.
  assert.deepEqual(q(an, 'SELECT name FROM count_periods WHERE closed_at IS NULL'), [{ name: 'Kiểm kê chiều' }])
})

test('phiên lỗi: bản app khác nhau thì báo rõ', async () => {
  const [w1, w2] = memoryWirePair()
  const phone = createLink(w2)
  const served = on(pc, () => serveSession(createLink(w1)))
  await phone.send({ type: 'hello', protocol: 'ban-cu' })
  await assert.rejects(served, /bản app khác/)
  const m = await phone.next()
  assert.equal(m.type, 'error')
  assert.match(String(m.message), /hai bản app khác nhau/)
})
