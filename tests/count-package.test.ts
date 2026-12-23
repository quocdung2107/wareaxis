import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BOARD_FORMAT, MSG_BAD_CODE, MSG_NEWER, MSG_NOT_BOARD, PACKAGE_VERSION, RESULTS_FORMAT, boardCode,
  planResultsApply, resultsSummaryText, summarizePlan, validateBoard, validateResults, type BoardLine, type ResultPart,
} from '../src/shared/sync/count-package.ts'

const line = (uid: string, sku: string, qty: number, location = ''): BoardLine => ({
  uid, sku, description: '', uom_raw: '', warehouse: '', category: '', location, batch_no: '', manuf_date: '', receive_date: '', expiry_date: '', condition: '', qty_system: qty,
})
const board = (lines: BoardLine[]) => ({
  format: BOARD_FORMAT, version: PACKAGE_VERSION, from_device: 'dev-pc', code: boardCode('p1', lines), lines,
  period: { uid: 'p1', name: 'Kiểm kê', opened_at: '', source: 'MISA', file_name: '', loaded_at: '' },
})
const part = (uid: string, updated_at = '2026-12-22T08:00:00.000Z'): ResultPart => ({
  uid, line_uid: 'l1', sku: 'A', description: '', batch_no: '', uom: '', location: '', count_location: 'A-01', qty_system: 0, qty_counted: 1, diff: 1,
  counted_at: '2026-12-22 15:00:00', updated_at, note: '', counter: 'An', pack_name: null, pack_size: null, pack_count: null, tare_kg: null, loose_kg: null, lines: [],
})

test('boardCode: 6 ký tự dễ đọc, đổi khi bảng đổi', () => {
  const ls = [line('l1', 'A', 10), line('l2', 'B', 5)]
  const c = boardCode('p1', ls)
  assert.match(c, /^[0-9A-HJKMNP-TV-Z]{6}$/)
  assert.equal(boardCode('p1', ls), c)
  assert.notEqual(boardCode('p1', [line('l1', 'A', 11), line('l2', 'B', 5)]), c)
  assert.notEqual(boardCode('p2', ls), c)
  assert.notEqual(boardCode('p1', [ls[0]]), c)
})

test('validateBoard: nhận gói đúng, từ chối gói lạ, gói mới hơn, gói bị sửa', () => {
  const b = board([line('l1', 'A', 10)])
  assert.equal(validateBoard(b), null)
  assert.equal(validateBoard({ ...b, format: 'khac' }), MSG_NOT_BOARD)
  assert.equal(validateBoard(null), MSG_NOT_BOARD)
  assert.equal(validateBoard({ ...b, version: PACKAGE_VERSION + 1 }), MSG_NEWER)
  assert.equal(validateBoard({ ...b, lines: [line('l1', 'A', 99)] }), MSG_BAD_CODE)
  assert.equal(validateBoard({ ...b, period: { ...b.period, source: ' ' } }), MSG_NOT_BOARD)
})

test('validateResults', () => {
  const r = { format: RESULTS_FORMAT, version: 1, from_device: 'd', period_uid: 'p1', parts: [part('u1')], deleted: [], counter: null, board_code: '', sent_at: '' }
  assert.equal(validateResults(r), null)
  assert.notEqual(validateResults({ ...r, parts: [{ uid: 'x' }] }), null)
  assert.notEqual(validateResults({ ...r, deleted: [1] }), null)
})

test('planResultsApply: thêm, cập nhật khi mới hơn, gửi lại không đổi, đã chốt, của máy khác, xoá', () => {
  const ex = new Map([
    ['u2', { uid: 'u2', updated_at: '2026-12-22T07:00:00.000Z', split_applied: 0, device_uid: 'dA' }],
    ['u3', { uid: 'u3', updated_at: '2026-12-22T08:00:00.000Z', split_applied: 0, device_uid: 'dA' }],
    ['u4', { uid: 'u4', updated_at: '2026-12-22T07:00:00.000Z', split_applied: 1, device_uid: 'dA' }],
    ['u5', { uid: 'u5', updated_at: '2026-12-22T07:00:00.000Z', split_applied: 0, device_uid: 'dB' }],
    ['u6', { uid: 'u6', updated_at: null, split_applied: 0, device_uid: 'dA' }],
    ['u7', { uid: 'u7', updated_at: null, split_applied: 1, device_uid: 'dA' }],
  ])
  const plan = planResultsApply({ from_device: 'dA', parts: ['u1', 'u2', 'u3', 'u4', 'u5', 'u8'].map((u) => part(u)), deleted: ['u6', 'u7', 'u9', 'u1'] }, ex, new Set(['u8']))
  assert.deepEqual(plan.parts.map((p) => p.action), ['add', 'update', 'same', 'locked', 'foreign', 'removed'])
  assert.deepEqual(plan.deletes, [{ uid: 'u6', action: 'delete' }, { uid: 'u7', action: 'locked' }, { uid: 'u9', action: 'missing' }])
  const s = summarizePlan(plan)
  assert.deepEqual(s, { added: 1, updated: 1, unchanged: 1, deleted: 1, locked: 2, foreign: 1, removed: 1, outside: 0 })
  assert.match(resultsSummaryText(s), /thêm 1, cập nhật 1, xoá 1/)
})
