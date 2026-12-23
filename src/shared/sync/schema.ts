// Bước 0 của lộ trình đồng bộ (xem Doc đánh giá): thêm mã định danh toàn cục `uid`
// (UUID v7) cho các bản ghi mà điện thoại tạo ra và sau này sẽ gửi lên máy tính.
// Chỉ THÊM cột, bảng và chỉ mục; không đổi hay xoá cột cũ, nên app cũ vẫn đọc được DB.
//
// Hàm thuần: nhận danh sách cột hiện có (PRAGMA table_info) và trả câu SQL, để test
// được dưới node mà không cần worker.
import { parseLocalStamp, uuidv7At } from './uuid7.ts'

/**
 * Phiên bản schema đồng bộ. Tăng khi thêm bước nâng cấp mới (không bao giờ giảm).
 *   1: cột uid, bảng schema_version
 *   2: uid cho dòng bảng kiểm; người đếm, mã máy, giờ sửa của phần đếm; đánh dấu bảng nhận từ máy tính; sync_deleted;
 *      count_cell_decisions (đối chiếu ô nhiều người đếm)
 */
export const SYNC_SCHEMA_VERSION = 2

/** Bảng nhận cột uid, và cách lấy giờ tạo của từng dòng để uid giữ đúng thứ tự thời gian. */
export const UID_TABLES = [
  { table: 'count_periods', rowsSql: 'SELECT id, opened_at AS at FROM count_periods WHERE uid IS NULL ORDER BY opened_at IS NULL, opened_at, id' },
  {
    table: 'count_period_lines',
    rowsSql: `SELECT l.id, p.opened_at AS at FROM count_period_lines l LEFT JOIN count_periods p ON p.id = l.count_period_id
              WHERE l.uid IS NULL ORDER BY p.opened_at IS NULL, p.opened_at, l.count_period_id, l.id`,
  },
  { table: 'count_sessions', rowsSql: 'SELECT id, counted_at AS at FROM count_sessions WHERE uid IS NULL ORDER BY counted_at IS NULL, counted_at, id' },
  {
    table: 'count_lines',
    rowsSql: `SELECT l.id, s.counted_at AS at FROM count_lines l LEFT JOIN count_sessions s ON s.id = l.session_id
              WHERE l.uid IS NULL ORDER BY s.counted_at IS NULL, s.counted_at, l.session_id, l.seq, l.id`,
  },
  { table: 'picks', rowsSql: 'SELECT id, picked_at AS at FROM picks WHERE uid IS NULL ORDER BY picked_at IS NULL, picked_at, id' },
  { table: 'pick_orders', rowsSql: 'SELECT id, created_at AS at FROM pick_orders WHERE uid IS NULL ORDER BY created_at IS NULL, created_at, id' },
  {
    table: 'pick_order_lines',
    rowsSql: `SELECT l.id, o.created_at AS at FROM pick_order_lines l LEFT JOIN pick_orders o ON o.id = l.pick_order_id
              WHERE l.uid IS NULL ORDER BY o.created_at IS NULL, o.created_at, l.pick_order_id, l.id`,
  },
  { table: 'inventory_edits', rowsSql: 'SELECT id, at FROM inventory_edits WHERE uid IS NULL ORDER BY at IS NULL, at, id' },
] as const

export type UidTable = (typeof UID_TABLES)[number]['table']

/** Cột thêm cho đồng bộ bảng kiểm (bước A). Chỉ thêm, giá trị cũ để NULL. */
export const EXTRA_COLUMNS = {
  // Ai đếm: mã máy (getDeviceId) + tên người đếm; giờ sửa cuối (ISO, UTC) để biết bản nào mới hơn.
  count_sessions: [['device_uid', 'TEXT'], ['counter', 'TEXT'], ['updated_at', 'TEXT']],
  // Kỳ nhận từ máy tính: mã máy tính phát bảng + mã bảng ngắn để so hai màn hình.
  count_periods: [['published_by', 'TEXT'], ['board_code', 'TEXT']],
  // Nguồn do máy tính phát xuống (không phải nạp tay trên máy này).
  sources: [['synced_from', 'TEXT']],
} as const

export type SyncTable = UidTable | keyof typeof EXTRA_COLUMNS

/**
 * Câu SQL nâng cấp. `cols[table]` = tên cột hiện có của bảng (rỗng nếu bảng chưa có;
 * khi đó bỏ qua bảng đó). Chạy lại nhiều lần không đổi gì.
 */
export function syncUpgradeSql(cols: Partial<Record<SyncTable, string[]>>): string[] {
  const out: string[] = [
    'CREATE TABLE IF NOT EXISTS schema_version (id INTEGER PRIMARY KEY CHECK (id = 1), version INTEGER NOT NULL, updated_at TEXT)',
    // Phần đếm đã xoá trên máy này, để lần gửi kết quả sau báo máy tính xoá theo (gửi lại nhiều lần vẫn đúng).
    `CREATE TABLE IF NOT EXISTS sync_deleted (uid TEXT PRIMARY KEY, entity TEXT NOT NULL, period_uid TEXT,
      device_uid TEXT, deleted_at TEXT NOT NULL)`,
    'CREATE INDEX IF NOT EXISTS idx_sync_deleted_period ON sync_deleted(period_uid)',
    // Lựa chọn của thủ kho cho ô (kỳ, dòng gốc, vị trí) có nhiều người đếm: giữ số một máy, hoặc cộng.
    `CREATE TABLE IF NOT EXISTS count_cell_decisions (count_period_id INTEGER NOT NULL, origin_lot_id INTEGER NOT NULL, location TEXT NOT NULL,
      decision TEXT NOT NULL CHECK (decision IN ('keep', 'sum')), keep_device TEXT, devices TEXT NOT NULL, decided_at TEXT,
      PRIMARY KEY (count_period_id, origin_lot_id, location))`,
  ]
  for (const { table } of UID_TABLES) {
    const c = cols[table]
    if (!c?.length) continue
    if (!c.includes('uid')) out.push(`ALTER TABLE ${table} ADD COLUMN uid TEXT`)
    out.push(`CREATE UNIQUE INDEX IF NOT EXISTS idx_${table}_uid ON ${table}(uid)`)
  }
  for (const [table, extra] of Object.entries(EXTRA_COLUMNS) as [keyof typeof EXTRA_COLUMNS, readonly (readonly [string, string])[]][]) {
    const c = cols[table]
    if (!c?.length) continue
    for (const [name, type] of extra) if (!c.includes(name)) out.push(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`)
  }
  return out
}

export const setSchemaVersionSql = (version: number, at: string) => ({
  sql: `INSERT INTO schema_version (id, version, updated_at) VALUES (1, ?, ?)
        ON CONFLICT(id) DO UPDATE SET version = MAX(version, excluded.version), updated_at = excluded.updated_at`,
  bind: [version, at] as (string | number | null)[],
})

export interface BackfillRow { id: number; at: unknown }

/**
 * Cấp uid cho các dòng chưa có. Dòng phải đã sắp theo (giờ tạo, id), dòng thiếu giờ ở cuối. Mốc thời gian của
 * uid lấy từ giờ tạo thật của dòng; dòng thiếu giờ dùng mốc của dòng trước (hoặc `fallbackMs`).
 * Mốc không bao giờ lùi, nên thứ tự uid khớp thứ tự dòng; trong cùng mốc dùng bộ đếm.
 */
export function planUidBackfill(table: UidTable, rows: BackfillRow[], fallbackMs: number): { sql: string; bind: (string | number)[] }[] {
  let prev = -1
  let seq = 0
  const out: { sql: string; bind: (string | number)[] }[] = []
  for (const r of rows) {
    let ms = parseLocalStamp(r.at) ?? (prev >= 0 ? prev : fallbackMs)
    if (ms < prev) ms = prev
    if (ms === prev) {
      seq++
      if (seq > 0xfff) { ms++; seq = 0 }
    } else {
      seq = 0
    }
    prev = ms
    out.push({ sql: `UPDATE ${table} SET uid = ? WHERE id = ?`, bind: [uuidv7At(ms, seq), r.id] })
  }
  return out
}
