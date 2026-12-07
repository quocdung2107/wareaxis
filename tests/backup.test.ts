import { test } from 'node:test'
import assert from 'node:assert/strict'
import { backupFileName, isSqliteHeader, pickSettings, validateMeta, summaryText, parseMeta, BACKUP_FORMAT } from '../src/shared/db/backup.ts'

test('backupFileName: giờ máy, đệm số 0', () => {
  assert.equal(backupFileName(new Date(2026, 0, 5, 7, 3)), 'kho-backup-2026-01-05-0703.sqlite')
})

test('pickSettings: giữ wa.*, bỏ wa.group và khoá khác', () => {
  const out = pickSettings([
    ['wa.label', '1'], ['wa.check.source', '3'], ['wa.group', 'g1'],
    ['sb-abc-auth-token', 'x'], ['other', 'y'], ['wax', 'z'],
  ])
  assert.deepEqual(out, { 'wa.label': '1', 'wa.check.source': '3' })
})

test('isSqliteHeader', () => {
  const ok = new Uint8Array([...'SQLite format 3\u0000'].map((c) => c.charCodeAt(0)).concat([0, 0]))
  assert.equal(isSqliteHeader(ok), true)
  assert.equal(isSqliteHeader(new Uint8Array([1, 2, 3])), false)
  assert.equal(isSqliteHeader(new TextEncoder().encode('PK\u0003\u0004 not sqlite at all')), false)
  assert.equal(isSqliteHeader(new Uint8Array()), false)
})

test('validateMeta', () => {
  assert.equal(validateMeta({ app: 'warehouse-assistant', format: '1', created_at: 'x' }), null)
  assert.ok(validateMeta(null))
  assert.ok(validateMeta({}))
  assert.ok(validateMeta({ app: 'other', format: '1' }))
  assert.ok(validateMeta({ app: 'warehouse-assistant', format: 'abc' }))
  assert.match(validateMeta({ app: 'warehouse-assistant', format: String(BACKUP_FORMAT + 1) })!, /mới hơn/)
})

test('parseMeta: lọc lại settings', () => {
  const m = parseMeta({ app: 'warehouse-assistant', format: '1', created_at: 't', settings: JSON.stringify({ 'wa.a': '1', 'wa.group': 'g', 'sb-x': 'y' }) })
  assert.deepEqual(m.settings, { 'wa.a': '1' })
  assert.equal(parseMeta({ app: 'a', format: '1', settings: '{bad' }).createdAt, '')
})

test('summaryText', () => {
  const t = summaryText({ sources: 2, stockRows: 100, openPeriods: 1, countEntries: 5, pickOrders: 3, picks: 7, customers: 4 })
  assert.match(t, /2 nguồn/)
  assert.match(t, /7 lần lấy hàng/)
})
