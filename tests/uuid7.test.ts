import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isUuidv7, parseLocalStamp, uuidv7, uuidv7At, uuidv7Time } from '../src/shared/sync/uuid7.ts'

test('uuidv7: đúng định dạng RFC 9562 (version 7, variant 10)', () => {
  for (let i = 0; i < 200; i++) {
    const u = uuidv7()
    assert.ok(isUuidv7(u), u)
    assert.equal(u[14], '7')
    assert.ok('89ab'.includes(u[19]))
  }
})

test('uuidv7: thời điểm đọc ngược đúng mili giây đã sinh', () => {
  const t = Date.UTC(2031, 11, 20, 8, 30, 15, 123) // tương lai: bộ đếm của uuidv7() không bao giờ lùi
  assert.equal(uuidv7Time(uuidv7At(t)), t)
  assert.equal(uuidv7Time(uuidv7(t + 5000)), t + 5000)
  assert.equal(uuidv7Time('not-a-uuid'), null)
})

test('uuidv7: sinh liên tiếp luôn tăng dần, kể cả cùng ms, đồng hồ lùi và tràn bộ đếm', () => {
  const t = Date.UTC(2032, 0, 1) // sau mốc của test trên
  const out: string[] = []
  for (let i = 0; i < 5000; i++) out.push(uuidv7(t)) // cùng một ms: dùng bộ đếm, tràn sang ms sau
  out.push(uuidv7(t - 60_000)) // đồng hồ lùi 1 phút
  out.push(uuidv7(t + 10))
  for (let i = 1; i < out.length; i++) assert.ok(out[i - 1] < out[i], `#${i}: ${out[i - 1]} !< ${out[i]}`)
  assert.equal(new Set(out).size, out.length)
  // Khi đồng hồ lùi, mốc không lùi theo.
  assert.ok(uuidv7Time(out[5000])! >= t)
})

test('uuidv7At: thứ tự theo (thời điểm, bộ đếm) và giới hạn bộ đếm', () => {
  const t = Date.UTC(2026, 0, 1)
  assert.ok(uuidv7At(t, 0) < uuidv7At(t, 1))
  assert.ok(uuidv7At(t, 4095) < uuidv7At(t + 1, 0))
  assert.ok(isUuidv7(uuidv7At(t, 99999)))
  assert.ok(isUuidv7(uuidv7At(-5)))
})

test('parseLocalStamp: giờ máy dạng của app', () => {
  assert.equal(parseLocalStamp('2026-12-20 08:05:09'), new Date(2026, 11, 20, 8, 5, 9).getTime())
  assert.equal(parseLocalStamp('2026-12-20 08:05'), new Date(2026, 11, 20, 8, 5, 0).getTime())
  assert.equal(parseLocalStamp('2026-12-20'), new Date(2026, 11, 20).getTime())
  assert.equal(parseLocalStamp('2026-12-20T08:05:09'), new Date(2026, 11, 20, 8, 5, 9).getTime())
  assert.equal(parseLocalStamp(''), null)
  assert.equal(parseLocalStamp(null), null)
  assert.equal(parseLocalStamp('20/12/2026'), null)
})
