import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planUidBackfill, syncUpgradeSql, UID_TABLES } from '../src/shared/sync/schema.ts'
import { uuidv7Time } from '../src/shared/sync/uuid7.ts'

test('syncUpgradeSql: chỉ thêm cột uid cho bảng đang có và chưa có uid', () => {
  const sql = syncUpgradeSql({ count_sessions: ['id', 'sku'], picks: ['id', 'uid'], count_lines: [] })
  assert.ok(sql.includes('ALTER TABLE count_sessions ADD COLUMN uid TEXT'))
  assert.ok(!sql.some((s) => s.startsWith('ALTER TABLE picks')))
  assert.ok(sql.includes('CREATE UNIQUE INDEX IF NOT EXISTS idx_picks_uid ON picks(uid)'))
  assert.ok(!sql.some((s) => s.includes('count_lines')))
  assert.ok(sql.some((s) => s.includes('CREATE TABLE IF NOT EXISTS sync_deleted')))
  assert.ok(sql.some((s) => s.includes('CREATE TABLE IF NOT EXISTS schema_version')))
})

test('syncUpgradeSql: thêm cột người đếm, mã máy, giờ sửa; không thêm lại cột đã có', () => {
  const sql = syncUpgradeSql({ count_sessions: ['id', 'uid', 'device_uid'], sources: ['id', 'name'], count_periods: ['id', 'uid', 'published_by', 'board_code'] })
  assert.ok(sql.includes('ALTER TABLE count_sessions ADD COLUMN counter TEXT'))
  assert.ok(sql.includes('ALTER TABLE count_sessions ADD COLUMN updated_at TEXT'))
  assert.ok(!sql.includes('ALTER TABLE count_sessions ADD COLUMN device_uid TEXT'))
  assert.ok(sql.includes('ALTER TABLE sources ADD COLUMN synced_from TEXT'))
  assert.ok(!sql.some((s) => s.startsWith('ALTER TABLE count_periods')))
})

test('UID_TABLES: mọi truy vấn điền mã đặt dòng thiếu giờ ở cuối', () => {
  for (const t of UID_TABLES) assert.match(t.rowsSql, /ORDER BY \S+ IS NULL/)
})

test('planUidBackfill: mốc theo giờ tạo thật, không lùi, cùng giờ thì tăng bộ đếm', () => {
  const rows = [
    { id: 3, at: '2026-12-01 08:00:00' },
    { id: 7, at: '2026-12-01 08:00:00' },
    { id: 1, at: '2026-12-02 09:30:00' },
    { id: 9, at: 'giờ sai' },
    { id: 4, at: null },
  ]
  const plan = planUidBackfill('count_sessions', rows, 0)
  assert.deepEqual(plan.map((p) => p.bind[1]), [3, 7, 1, 9, 4])
  const uids = plan.map((p) => String(p.bind[0]))
  for (let i = 1; i < uids.length; i++) assert.ok(uids[i - 1] < uids[i])
  assert.equal(uuidv7Time(uids[0]), new Date(2026, 11, 1, 8).getTime())
  assert.equal(uuidv7Time(uids[2]), new Date(2026, 11, 2, 9, 30).getTime())
  // Dòng thiếu giờ lấy mốc của dòng trước.
  assert.equal(uuidv7Time(uids[4]), uuidv7Time(uids[2]))
  assert.match(plan[0].sql, /^UPDATE count_sessions SET uid = \? WHERE id = \?$/)
})

test('planUidBackfill: bảng toàn dòng thiếu giờ dùng mốc dự phòng', () => {
  const plan = planUidBackfill('picks', [{ id: 1, at: null }, { id: 2, at: '' }], 1_700_000_000_000)
  assert.equal(uuidv7Time(String(plan[0].bind[0])), 1_700_000_000_000)
  assert.ok(String(plan[0].bind[0]) < String(plan[1].bind[0]))
})
