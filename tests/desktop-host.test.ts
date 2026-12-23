// Kho dữ liệu của app máy tính (desktop/db-host.mjs) chạy bằng node:sqlite, cùng một
// SQLite mà Electron dùng. Phần cuối chạy CHÍNH mã initSchema/saveCount của app trên
// kho này, như khi giao diện gọi qua cầu window.wmsDesktop.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
// @ts-expect-error: file .mjs không có kiểu
import { openHost, KEEP_AUTO_BACKUPS } from '../desktop/db-host.mjs'
// @ts-expect-error: file .mjs không có kiểu
import { SHARED, render } from '../desktop/scripts/gen-shared.mjs'
import { MSG_NOT_BACKUP, MSG_NOT_SQLITE } from '../src/shared/db/backup.ts'
import { isUuidv7, uuidv7Time } from '../src/shared/sync/uuid7.ts'
import { UID_TABLES } from '../src/shared/sync/schema.ts'

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'wms-host-'))
const hostIn = (dir: string) => openHost({ file: path.join(dir, 'data', 'kho.sqlite3'), backupDir: path.join(dir, 'backups') })

test('bản sao quy tắc sao lưu cho desktop khớp với src (chạy node desktop/scripts/gen-shared.mjs nếu lệch)', () => {
  for (const { from, to } of SHARED as { from: string; to: string }[]) {
    assert.equal(fs.readFileSync(to, 'utf8'), render(from), `${to} cũ so với ${from}`)
  }
})

test('query: nhiều câu một lần, tham số, chuỗi có dấu chấm phẩy', () => {
  const h = hostIn(tmpDir())
  assert.deepEqual(h.query("CREATE TABLE a (x TEXT); INSERT INTO a VALUES ('p;q'); -- chú thích\n"), [])
  assert.deepEqual(h.query('INSERT INTO a VALUES (?)', ['r']), [])
  assert.deepEqual(h.query('SELECT x FROM a ORDER BY x'), [{ x: 'p;q' }, { x: 'r' }])
  assert.deepEqual(Object.getPrototypeOf(h.query('SELECT 1 AS n')[0]), Object.prototype) // qua IPC được
  assert.throws(() => h.query('SELECT * FROM khong_co'), /no such table/)
  h.close()
})

test('batch: lỗi giữa chừng thì không câu nào được ghi', () => {
  const h = hostIn(tmpDir())
  h.query('CREATE TABLE a (x INTEGER UNIQUE)')
  assert.throws(() => h.batch([{ sql: 'INSERT INTO a VALUES (?)', bind: [1] }, { sql: 'INSERT INTO a VALUES (?)', bind: [1] }]))
  assert.deepEqual(h.query('SELECT COUNT(*) AS n FROM a'), [{ n: 0 }])
  h.batch([{ sql: 'INSERT INTO a VALUES (?)', bind: [1] }, { sql: 'INSERT INTO a VALUES (2)' }])
  assert.deepEqual(h.query('SELECT COUNT(*) AS n FROM a'), [{ n: 2 }])
  h.close()
})

test('sao lưu → kiểm tra → khôi phục, có bản tự động trước khi khôi phục', () => {
  const dir = tmpDir()
  const h = hostIn(dir)
  h.query("CREATE TABLE sources (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO sources (name) VALUES ('MISA')")
  const { bytes, summary } = h.exportDb({ 'wa.theme': 'dark' })
  assert.equal(summary.sources, 1)
  const info = h.inspectDb(bytes)
  assert.equal(info.meta.app, 'warehouse-assistant')
  assert.deepEqual(info.meta.settings, { 'wa.theme': 'dark' })
  h.query("INSERT INTO sources (name) VALUES ('Khác')")
  assert.deepEqual(h.restoreDb(bytes), { restored: true })
  assert.deepEqual(h.query('SELECT name FROM sources'), [{ name: 'MISA' }])
  const autos = fs.readdirSync(path.join(dir, 'backups'))
  assert.equal(autos.length, 1)
  assert.match(autos[0], /truoc-khoi-phuc\.sqlite$/)
  // Bản tự động khôi phục được (có 2 nguồn trước khi khôi phục).
  const back = new Uint8Array(fs.readFileSync(path.join(dir, 'backups', autos[0])))
  assert.equal(h.inspectDb(back).summary.sources, 2)
  h.close()
})

test('kiểm tra: từ chối file không phải SQLite và SQLite không phải backup', () => {
  const dir = tmpDir()
  const h = hostIn(dir)
  assert.throws(() => h.inspectDb(new TextEncoder().encode('xin chào')), { message: MSG_NOT_SQLITE })
  const other = openHost({ file: path.join(dir, 'khac.sqlite3') })
  other.query('CREATE TABLE t (x)')
  other.close()
  assert.throws(() => h.inspectDb(new Uint8Array(fs.readFileSync(path.join(dir, 'khac.sqlite3')))), { message: MSG_NOT_BACKUP })
  h.close()
})

test('sao lưu tự động: mỗi ngày một bản khi mở, chỉ giữ số bản giới hạn', () => {
  const dir = tmpDir()
  const h = hostIn(dir)
  assert.equal(h.dailyBackup(), null) // DB trống: không sao lưu
  h.query('CREATE TABLE sources (id INTEGER PRIMARY KEY)')
  assert.ok(h.dailyBackup())
  assert.equal(h.dailyBackup(), null) // đã có bản hôm nay
  const bdir = path.join(dir, 'backups')
  for (let i = 0; i < KEEP_AUTO_BACKUPS + 5; i++) fs.writeFileSync(path.join(bdir, `kho-backup-2000-01-${String(i).padStart(2, '0')}-0000.sqlite`), '')
  h.autoBackup()
  assert.equal(fs.readdirSync(bdir).length, KEEP_AUTO_BACKUPS)
  h.close()
})

test('mã của app chạy trên kho máy tính: nâng cấp DB cũ, điền uid theo thời gian, lưu lần đếm', async () => {
  const dir = tmpDir()
  const h = hostIn(dir)
  const g = globalThis as { wmsDesktop?: unknown }
  g.wmsDesktop = {
    db: {
      ready: async () => h.ready(),
      query: async (sql: string, bind?: unknown[]) => h.query(sql, bind),
      batch: async (s: unknown[]) => h.batch(s),
      exportDb: async (s: Record<string, string>) => h.exportDb(s),
      inspectDb: async (b: Uint8Array) => h.inspectDb(b),
      restoreDb: async (b: Uint8Array) => h.restoreDb(b),
    },
  }
  const client = await import('../src/shared/db/client.ts')
  const repo = await import('../src/shared/inventory/repo.ts')
  const history = await import('../src/shared/inventory/history.ts')
  assert.equal(client.isDesktopApp, true)

  // 1) Tạo schema đầy đủ, rồi bỏ phần của bước 0 để có đúng DB của bản đang chạy (main).
  await repo.initSchema()
  for (const { table } of UID_TABLES) h.query(`DROP INDEX idx_${table}_uid; ALTER TABLE ${table} DROP COLUMN uid`)
  h.query('DROP TABLE schema_version; DROP TABLE sync_deleted')
  const ins = 'INSERT INTO count_sessions (sku, qty_counted, counted_at) VALUES (?, ?, ?)'
  h.query(ins, ['B', 2, '2026-12-02 10:00:00']) // id 1, đếm sau
  h.query(ins, ['A', 1, '2026-12-01 09:00:00']) // id 2, đếm trước
  h.query(ins, ['C', 3, null]) // id 3, thiếu giờ
  h.query('INSERT INTO count_lines (session_id, seq, expr, value) VALUES (1, 1, ?, 2), (2, 1, ?, 1)', ['2', '1'])

  // 2) Mở lại app: nâng cấp + điền uid.
  repo.resetSchema()
  await repo.initSchema()
  const sessions = h.query('SELECT id, uid FROM count_sessions ORDER BY uid') as { id: number; uid: string }[]
  assert.deepEqual(sessions.map((s) => s.id), [2, 1, 3]) // thứ tự uid = thứ tự giờ đếm, dòng thiếu giờ ở cuối
  for (const s of sessions) assert.ok(isUuidv7(s.uid))
  assert.equal(uuidv7Time(sessions[0].uid), new Date(2026, 11, 1, 9).getTime())
  const lines = h.query('SELECT session_id, uid FROM count_lines ORDER BY uid') as { session_id: number; uid: string }[]
  assert.deepEqual(lines.map((l) => l.session_id), [2, 1])
  assert.deepEqual(h.query('SELECT version FROM schema_version'), [{ version: 2 }])

  // 3) Chạy lại không đổi uid đã cấp.
  repo.resetSchema()
  await repo.initSchema()
  assert.deepEqual(h.query('SELECT id, uid FROM count_sessions ORDER BY uid'), sessions)

  // 4) Lưu lần đếm mới: một giao dịch, uid mới lớn hơn mọi uid cũ.
  const id = await history.saveCount({
    sku: 'D', description: 'd', source: 'MISA', location: 'K1', batch_no: '', uom: 'PCS', qty_system: 10, qty_counted: 9, diff: -1,
    counted_at: '', note: '', lines: [{ expr: '4+5', value: 9 }, { expr: '0', value: 0 }],
  } as Parameters<typeof history.saveCount>[0])
  const [row] = h.query('SELECT uid FROM count_sessions WHERE id = ?', [id]) as { uid: string }[]
  assert.ok(row.uid > sessions[2].uid)
  const newLines = h.query('SELECT seq, uid FROM count_lines WHERE session_id = ? ORDER BY seq', [id]) as { seq: number; uid: string }[]
  assert.equal(newLines.length, 2)
  assert.ok(newLines[0].uid < newLines[1].uid)
  assert.ok(row.uid < newLines[0].uid)

  // 5) Lần đếm lỗi giữa chừng không để lại phần đếm thiếu phép tính.
  const before = h.query('SELECT COUNT(*) AS n FROM count_sessions')
  await assert.rejects(history.saveCount({
    sku: null, description: '', source: '', location: '', batch_no: '', uom: '', qty_system: 0, qty_counted: 0, diff: 0,
    counted_at: '', note: '', lines: [{ expr: '1', value: 1 }],
  } as unknown as Parameters<typeof history.saveCount>[0]))
  assert.deepEqual(h.query('SELECT COUNT(*) AS n FROM count_sessions'), before)
  h.close()
})
