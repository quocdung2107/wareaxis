// Bước A từ đầu đến cuối: một máy tính và hai điện thoại, mỗi máy một kho SQLite riêng (desktop/db-host.mjs),
// chạy CHÍNH mã của app (repo, history, count-sync). Đổi "máy đang dùng" bằng cách đổi kho và localStorage.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
// @ts-expect-error: file .mjs không có kiểu
import { openHost } from '../desktop/db-host.mjs'
import type { StdRow } from '../src/shared/excel/reader.ts'

type Host = ReturnType<typeof openHost>
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wms-sync-'))
const mkStore = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) } }
const machines = {
  pc: { host: openHost({ file: path.join(dir, 'pc.sqlite3') }) as Host, store: mkStore() },
  an: { host: openHost({ file: path.join(dir, 'an.sqlite3') }) as Host, store: mkStore() },
  binh: { host: openHost({ file: path.join(dir, 'binh.sqlite3') }) as Host, store: mkStore() },
}
let cur: Host = machines.pc.host
const g = globalThis as { wmsDesktop?: unknown; localStorage?: unknown }
g.wmsDesktop = {
  db: {
    ready: async () => cur.ready(),
    query: async (sql: string, bind?: unknown[]) => cur.query(sql, bind),
    batch: async (s: unknown[]) => cur.batch(s),
    exportDb: async (s: Record<string, string>) => cur.exportDb(s),
    inspectDb: async (b: Uint8Array) => cur.inspectDb(b),
    restoreDb: async (b: Uint8Array) => cur.restoreDb(b),
  },
}
const repo = await import('../src/shared/inventory/repo.ts')
const history = await import('../src/shared/inventory/history.ts')
const sync = await import('../src/shared/sync/count-sync.ts')
const pkgs = await import('../src/shared/sync/count-package.ts')
const device = await import('../src/shared/sync/device.ts')
const reconcile = await import('../src/shared/inventory/reconcile.ts')

/** Chuyển sang máy `m`: kho của máy đó, localStorage của máy đó; gói đi qua JSON như khi truyền thật. */
async function on<T>(m: keyof typeof machines, fn: () => Promise<T>): Promise<T> {
  cur = machines[m].host
  g.localStorage = machines[m].store
  repo.resetSchema()
  const out = await fn()
  return JSON.parse(JSON.stringify(out ?? null)) as T
}
const q = (m: keyof typeof machines, sql: string, bind?: unknown[]) => machines[m].host.query(sql, bind) as Record<string, unknown>[]

const row = (sku: string, qty: number, location = ''): StdRow => ({
  warehouse: 'K1', location, sku, description: `Hàng ${sku}`, category: '', uom_raw: 'PCS', qty_system: qty, qty_available: null, qty_damaged: null,
  qty_hold: null, condition: '', batch_no: '', lot_no: '', manuf_date: '', receive_date: '', expiry_date: '',
})

/** Đếm một dòng trên điện thoại như CountDrawer: kỳ đang mở của nguồn nhận từ máy tính, gốc = lot của dòng. */
async function countOn(m: 'an' | 'binh', sku: string, where: string, qty: number) {
  return on(m, async () => {
    const [r] = q(m, `SELECT r.lot_id, r.qty_system, s.name AS source, p.id AS period_id FROM inventory_rows r JOIN sources s ON s.id = r.source_id
                      JOIN count_periods p ON p.source_id = s.id AND p.closed_at IS NULL WHERE s.synced_from IS NOT NULL AND r.sku = ?`, [sku])
    return history.saveCount({
      sku, description: '', source: String(r.source), location: '', batch_no: '', uom: 'PCS', qty_system: Number(r.qty_system), qty_counted: qty,
      diff: qty - Number(r.qty_system), counted_at: '', note: '', count_period_id: Number(r.period_id), origin_lot_id: Number(r.lot_id),
      count_location: where, lines: [{ expr: String(qty), value: qty }],
    } as Parameters<typeof history.saveCount>[0])
  })
}

test('máy tính phát bảng, hai điện thoại đếm, kết quả về máy tính không trùng, trùng vị trí được đánh dấu', async () => {
  // Máy tính: nạp file, mở kỳ, phát bảng.
  const board = await on('pc', async () => {
    const src = await repo.saveSource({ name: 'MISA', sheet: 'S', header_row: 0, header_rows: 1, mapping: {} })
    await repo.replaceRows(src, [row('A', 10), row('B', 5, 'K-02'), row('C', 0)], { file_name: 'ton-kho.xlsx', skipped: '' })
    const [s] = (await repo.listSources()).filter((x) => x.name === 'MISA')
    const pid = await repo.openCountPeriod(s, 'Kiểm kê 22/12/2026')
    return sync.buildBoardPackage(pid)
  })
  assert.equal(board.lines.length, 3)
  assert.equal(pkgs.validateBoard(board), null)

  // Điện thoại An đã có nguồn tự nạp tên "MISA": giữ nguyên, bảng từ máy tính vào nguồn riêng.
  await on('an', async () => {
    const src = await repo.saveSource({ name: 'MISA', sheet: 'S', header_row: 0, header_rows: 1, mapping: {} })
    await repo.replaceRows(src, [row('Z', 1)], { file_name: 'tu-nap.xlsx', skipped: '' })
    device.setCounterName('An')
  })
  const got = await on('an', () => sync.applyBoardPackage(board))
  assert.equal(got.status, 'new')
  assert.equal(got.info.code, board.code) // cùng mã bảng với máy tính
  assert.equal(got.info.lines, 3)
  assert.equal(got.info.source, 'MISA (máy tính)')
  assert.deepEqual(q('an', "SELECT sku FROM inventory_rows r JOIN sources s ON s.id = r.source_id WHERE s.name = 'MISA'"), [{ sku: 'Z' }])
  // Dòng bảng trên điện thoại trỏ đúng dòng tồn cùng SKU.
  const map = q('an', 'SELECT l.sku AS a, r.sku AS b FROM count_period_lines l JOIN inventory_rows r ON r.lot_id = l.origin_lot_id')
  assert.equal(map.length, 3)
  for (const x of map) assert.equal(x.a, x.b)
  assert.equal((await on('an', () => sync.applyBoardPackage(board))).status, 'same') // nhận lại không đổi gì
  // Mã bảng trên máy tính hiện giống điện thoại.
  const pcInfo = await on('pc', async () => sync.boardInfo(Number(q('pc', 'SELECT id FROM count_periods')[0].id)))
  assert.equal(pcInfo!.code, board.code)

  await on('binh', async () => { device.setCounterName('Bình') })
  assert.equal((await on('binh', () => sync.applyBoardPackage(board))).status, 'new')

  // An đếm A ở hai vị trí; Bình đếm A trùng một vị trí của An.
  const a1 = await countOn('an', 'A', 'A-01', 6)
  await countOn('an', 'A', 'B-02', 3)
  await countOn('binh', 'A', 'a-01', 7)
  const periodUid = board.period.uid
  const fromAn = await on('an', () => sync.buildResultsPackage(periodUid))
  assert.equal(fromAn.parts.length, 2)
  assert.ok(fromAn.parts.every((p) => p.line_uid && p.counter === 'An' && p.lines.length === 1))

  const s1 = await on('pc', () => sync.applyResultsPackage(fromAn))
  assert.deepEqual([s1.added, s1.updated, s1.unchanged], [2, 0, 0])
  const again = await on('pc', () => sync.applyResultsPackage(fromAn))
  assert.deepEqual([again.added, again.unchanged], [0, 2]) // gửi lại: không trùng
  const fromBinh = await on('binh', () => sync.buildResultsPackage(periodUid))
  const s2 = await on('pc', () => sync.applyResultsPackage(fromBinh))
  assert.equal(s2.added, 1)

  // Trên máy tính: ba phần đếm gắn đúng dòng gốc A, tổng 16; ô A-01 cần đối chiếu (An 6, Bình 7).
  const [lineA] = q('pc', "SELECT origin_lot_id FROM count_period_lines WHERE sku = 'A'")
  const partsPc = q('pc', 'SELECT origin_lot_id, location, count_location, device_uid, counter, qty_counted FROM count_sessions ORDER BY uid') as never[]
  assert.equal(partsPc.length, 3)
  assert.ok((partsPc as { origin_lot_id: number }[]).every((p) => p.origin_lot_id === lineA.origin_lot_id))
  const conflicts = reconcile.findLocationConflicts(partsPc)
  assert.equal(conflicts.length, 1)
  assert.equal(conflicts[0].location, 'A-01')
  assert.deepEqual(conflicts[0].counters.map((c) => [c.counter, c.qty]).sort(), [['An', 6], ['Bình', 7]])
  assert.equal(q('pc', 'SELECT COUNT(*) AS n FROM count_lines')[0].n, 3)

  // Chưa đối chiếu thì chưa chốt vị trí được; chọn giữ số của Bình thì tổng bỏ phần An ở ô A-01.
  const pidPc = Number(q('pc', 'SELECT id FROM count_periods')[0].id)
  await assert.rejects(on('pc', () => repo.applyCountSplit(pidPc, Number(lineA.origin_lot_id))), /nhiều người đếm/)
  const devB = String(q('pc', "SELECT device_uid FROM count_sessions WHERE counter = 'Bình'")[0].device_uid)
  const devA = String(q('pc', "SELECT device_uid FROM count_sessions WHERE counter = 'An' LIMIT 1")[0].device_uid)
  await on('pc', () => history.setCellDecision(pidPc, Number(lineA.origin_lot_id), 'a-01', devB, [devA, devB]))
  const eff = await on('pc', () => history.listPeriodParts(pidPc))
  assert.deepEqual(eff.map((p) => [p.counter, p.count_location, p.qty_counted]).sort(), [['An', 'B-02', 3], ['Bình', 'a-01', 7]])
  assert.equal((await on('pc', () => history.listPeriodParts(pidPc, null, { raw: true }))).length, 3)
  await on('pc', () => history.clearCellDecision(pidPc, Number(lineA.origin_lot_id), 'A-01'))
  assert.equal((await on('pc', () => history.listPeriodParts(pidPc))).length, 3)

  // An sửa phần A-01 thành 5 và xoá phần B-02; gửi lại: máy tính cập nhật và xoá theo.
  await on('an', async () => {
    await history.updateCount(a1, { qty_system: 10, qty_counted: 5, diff: -5, count_location: 'A-01', note: '', lines: [{ expr: '2+3', value: 5 }] })
    const [b] = q('an', "SELECT id FROM count_sessions WHERE count_location = 'B-02'")
    await history.deleteCount(Number(b.id))
  })
  const an2 = await on('an', () => sync.buildResultsPackage(periodUid))
  const s3 = await on('pc', () => sync.applyResultsPackage(an2))
  assert.deepEqual([s3.updated, s3.deleted], [1, 1])
  assert.deepEqual(q('pc', "SELECT qty_counted FROM count_sessions WHERE counter = 'An'"), [{ qty_counted: 5 }])
  assert.deepEqual(q('pc', "SELECT l.expr FROM count_lines l JOIN count_sessions s ON s.id = l.session_id WHERE s.counter = 'An'"), [{ expr: '2+3' }])

  // Thủ kho chốt vị trí phần của An trên máy tính; An sửa tiếp thì máy tính giữ nguyên và báo lại.
  q('pc', "UPDATE count_sessions SET split_applied = 1 WHERE counter = 'An'")
  await new Promise((r) => setTimeout(r, 5)) // giờ sửa phải mới hơn
  await on('an', () => history.updateCount(a1, { qty_system: 10, qty_counted: 9, diff: -1, count_location: 'A-01', note: '', lines: [{ expr: '9', value: 9 }] }))
  const an3 = await on('an', () => sync.buildResultsPackage(periodUid))
  const s4 = await on('pc', () => sync.applyResultsPackage(an3))
  assert.equal(s4.locked, 1)
  assert.deepEqual(q('pc', "SELECT qty_counted FROM count_sessions WHERE counter = 'An'"), [{ qty_counted: 5 }])

  // Thủ kho xoá phần của Bình trên máy tính; Bình gửi lại thì không bị thêm lại.
  await on('pc', async () => history.deleteCount(Number(q('pc', "SELECT id FROM count_sessions WHERE counter = 'Bình'")[0].id)))
  const s5 = await on('pc', () => sync.applyResultsPackage(fromBinh))
  assert.deepEqual([s5.added, s5.removed], [0, 1])

  // File gói: tự nhận ra bảng hay kết quả.
  assert.match(await on('binh', () => sync.applyPackageFile(JSON.stringify(board))), /đã có bảng này/)
  assert.match(await on('pc', () => sync.applyPackageFile(JSON.stringify(an3))), /Đã nhận kết quả/)
  await assert.rejects(on('pc', () => sync.applyPackageFile('{"x":1}')), /không phải gói/)
  const lists = await on('an', () => sync.listSyncPeriods())
  assert.equal(lists.received.length, 1)
  assert.equal(lists.received[0].code, board.code)

  // Gói của bảng không có trên máy tính bị từ chối, không ghi gì.
  await assert.rejects(on('pc', () => sync.applyResultsPackage({ ...fromAn, period_uid: 'khong-co' })), /không có trên máy tính/)
})
