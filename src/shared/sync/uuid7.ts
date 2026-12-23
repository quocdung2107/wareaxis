// UUID phiên bản 7 (RFC 9562): 48 bit đầu là thời điểm tạo (ms từ 1970, UTC), nên
// sắp xếp chuỗi UUID theo thứ tự chữ cũng là sắp theo thời gian tạo. Dùng làm mã
// định danh toàn cục cho bản ghi (uid) để nhiều máy cùng tạo dữ liệu mà không trùng,
// và để đồng bộ giữa điện thoại và máy tính về sau.
//
// Bố cục 128 bit:
//   unix_ts_ms (48) | ver=0111 (4) | rand_a (12) | var=10 (2) | rand_b (62)
// rand_a dùng làm bộ đếm trong cùng một mili giây (RFC 9562 mục 6.2, cách 1), nên
// các mã sinh liên tiếp trên CÙNG một máy luôn tăng dần, kể cả khi đồng hồ không đổi
// hoặc lùi nhẹ. Mã của các máy khác nhau chỉ có thứ tự theo thời gian (độ chính xác ms).
//
// Hàm thuần, không import gì: chạy được trên trình duyệt, Electron và node:test.

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'))

let lastMs = -1
let lastSeq = 0

function randomBytes(n: number): Uint8Array {
  return globalThis.crypto.getRandomValues(new Uint8Array(n))
}

function format(b: Uint8Array): string {
  let s = ''
  for (let i = 0; i < 16; i++) {
    s += HEX[b[i]]
    if (i === 3 || i === 5 || i === 7 || i === 9) s += '-'
  }
  return s
}

/** Ghép mã từ thời điểm (ms) và bộ đếm 12 bit; phần còn lại ngẫu nhiên. */
function build(ms: number, seq: number): string {
  const b = randomBytes(16)
  // 48 bit thời gian, big-endian. Dùng phép chia vì ms vượt 32 bit.
  let t = ms
  for (let i = 5; i >= 0; i--) {
    b[i] = t % 256
    t = Math.floor(t / 256)
  }
  b[6] = 0x70 | ((seq >> 8) & 0x0f) // version 7 + 4 bit cao của bộ đếm
  b[7] = seq & 0xff
  b[8] = 0x80 | (b[8] & 0x3f) // variant 10xx
  return format(b)
}

/**
 * Sinh UUID v7 tăng dần trên máy này. `now` chỉ để test.
 * Nếu đồng hồ lùi (đổi giờ máy), giữ mốc cũ và tăng bộ đếm để không phá thứ tự.
 */
export function uuidv7(now: number = Date.now()): string {
  let ms = Math.floor(now)
  if (ms <= lastMs) {
    ms = lastMs
    lastSeq++
    if (lastSeq > 0xfff) {
      // Hết 4096 mã trong một ms: mượn ms kế tiếp (vẫn giữ thứ tự tăng).
      ms = lastMs + 1
      lastSeq = 0
    }
  } else {
    // Bắt đầu ms mới ở nửa dưới của bộ đếm, chừa chỗ để tăng.
    lastSeq = randomBytes(1)[0] & 0x3f
  }
  lastMs = ms
  return build(ms, lastSeq)
}

/**
 * UUID v7 cho một thời điểm cho trước, dùng khi điền uid cho dữ liệu cũ theo giờ tạo
 * thật của bản ghi. `seq` (0..4095) giữ thứ tự giữa các bản ghi cùng một giây.
 * Không đụng tới bộ đếm của uuidv7().
 */
export function uuidv7At(ms: number, seq = 0): string {
  return build(Math.max(0, Math.floor(ms)), Math.max(0, Math.min(0xfff, Math.floor(seq))))
}

const RE = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

export function isUuidv7(s: unknown): s is string {
  return typeof s === 'string' && RE.test(s)
}

/** Thời điểm tạo (ms) đọc ngược từ UUID v7; null nếu không phải v7. */
export function uuidv7Time(s: string): number | null {
  if (!isUuidv7(s)) return null
  return parseInt(s.slice(0, 8) + s.slice(9, 13), 16)
}

/** Đọc giờ máy dạng 'YYYY-MM-DD HH:MM:SS' (hoặc 'YYYY-MM-DD') của app thành ms; sai dạng trả null. */
export function parseLocalStamp(s: unknown): number | null {
  if (typeof s !== 'string') return null
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(s.trim())
  if (!m) return null
  const [, y, mo, d, h = '0', mi = '0', se = '0'] = m
  const t = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(se)).getTime()
  return Number.isFinite(t) ? t : null
}
