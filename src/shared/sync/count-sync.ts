// Đồng bộ kiểm kê, phần đọc/ghi DB (bước A). Định dạng gói và luật ghi nằm ở count-package.ts.
//   Máy tính: buildBoardPackage (phát bảng) → điện thoại: applyBoardPackage (nhận bảng)
//   Điện thoại: buildResultsPackage (gửi kết quả) → máy tính: applyResultsPackage (nhận kết quả)
// Mỗi hàm ghi đều gói trong MỘT giao dịch (batch): lỗi giữa chừng thì không ghi gì.
import { batch, query } from '../db/client.ts'
import { STD_FIELDS, type StdRow } from '../excel/reader.ts'
import { replaceRowsSql } from '../inventory/lot-migrate.ts'
import { initSchema } from '../inventory/repo.ts'
import {
  BOARD_FORMAT, PACKAGE_VERSION, RESULTS_FORMAT, boardCode, planResultsApply, resultsSummaryText, summarizePlan, validateBoard, validateResults,
  type ApplySummary, type BoardLine, type BoardPackage, type ExistingPart, type ResultLine, type ResultPart, type ResultsPackage,
} from './count-package.ts'
import { getCounterName, getDeviceId } from './device.ts'

type Bind = (string | number | null)[]
type Stmt = { sql: string; bind?: Bind }

const str = (v: unknown) => (v == null ? '' : String(v))
const num = (v: unknown) => Number(v) || 0
const numOrNull = (v: unknown) => (v == null || v === '' ? null : Number(v))

/** Thông tin bảng kiểm để hiện trên màn hình: tên kỳ, nguồn, giờ, số dòng, mã bảng. */
export interface BoardInfo {
  period_id: number
  period_uid: string
  name: string
  source: string
  opened_at: string
  closed_at: string | null
  lines: number
  code: string
  /** Mã máy tính đã phát bảng này (chỉ có trên điện thoại). */
  published_by: string | null
}

// ---------- máy tính: phát bảng ----------

/** Dựng bảng kiểm của một kỳ; ghi mã bảng vào kỳ để màn hình máy tính hiện cùng mã với điện thoại. */
export async function buildBoardPackage(periodId: number): Promise<BoardPackage> {
  await initSchema()
  const [p] = await query(
    'SELECT p.*, s.file_name AS file_name, s.loaded_at AS loaded_at FROM count_periods p LEFT JOIN sources s ON s.id = p.source_id WHERE p.id = ?',
    [periodId],
  )
  if (!p) throw new Error('Không tìm thấy kỳ kiểm')
  if (p.closed_at) throw new Error('Kỳ kiểm đã đóng, không phát bảng được')
  if (!p.uid) throw new Error('Kỳ kiểm chưa có mã (hãy mở lại app để nâng cấp dữ liệu)')
  const rows = await query('SELECT * FROM count_period_lines WHERE count_period_id = ? ORDER BY id', [periodId])
  const lines: BoardLine[] = rows.map((r) => ({
    uid: str(r.uid), sku: str(r.sku), description: str(r.description), uom_raw: str(r.uom_raw), warehouse: str(r.warehouse),
    category: str(r.category), location: str(r.location), batch_no: str(r.batch_no), manuf_date: str(r.manuf_date),
    receive_date: str(r.receive_date), expiry_date: str(r.expiry_date), condition: str(r.condition), qty_system: num(r.qty_system),
  }))
  if (lines.some((l) => !l.uid)) throw new Error('Dòng bảng kiểm chưa có mã (hãy mở lại app để nâng cấp dữ liệu)')
  const period = { uid: str(p.uid), name: str(p.name), opened_at: str(p.opened_at), source: str(p.source), file_name: str(p.file_name), loaded_at: str(p.loaded_at) }
  const code = boardCode(period.uid, lines)
  await query('UPDATE count_periods SET board_code = ? WHERE id = ?', [code, periodId])
  return { format: BOARD_FORMAT, version: PACKAGE_VERSION, from_device: getDeviceId(), period, lines, code }
}

// ---------- điện thoại: nhận bảng ----------

const lineToRow = (l: BoardLine): StdRow => ({
  warehouse: l.warehouse, location: l.location, sku: l.sku, description: l.description, category: l.category, uom_raw: l.uom_raw,
  qty_system: l.qty_system, qty_available: null, qty_damaged: null, qty_hold: null, condition: l.condition, batch_no: l.batch_no,
  lot_no: '', manuf_date: l.manuf_date, receive_date: l.receive_date, expiry_date: l.expiry_date,
})

/**
 * Nhận bảng kiểm trên điện thoại: nạp các dòng vào một nguồn riêng của máy tính đã phát (không đè nguồn nạp tay
 * cùng tên), mở kỳ kiểm cùng uid với máy tính, dòng bảng cùng uid. Đã có kỳ này thì không đổi gì.
 */
export async function applyBoardPackage(pkg: unknown): Promise<{ status: 'new' | 'same'; info: BoardInfo }> {
  const err = validateBoard(pkg)
  if (err) throw new Error(err)
  const b = pkg as BoardPackage
  await initSchema()
  const [had] = await query('SELECT id FROM count_periods WHERE uid = ?', [b.period.uid])
  if (had) return { status: 'same', info: (await boardInfo(had.id as number))! }

  // Nguồn: dùng lại nguồn đã nhận từ máy tính này; tên trùng nguồn nạp tay thì thêm hậu tố.
  const name = b.period.source.trim()
  let [src] = await query('SELECT id, name FROM sources WHERE name = ? AND synced_from = ?', [name, b.from_device])
  if (!src) {
    let candidate = name
    for (let i = 1; (await query('SELECT 1 FROM sources WHERE name = ?', [candidate])).length; i++) candidate = `${name} (máy tính${i > 1 ? ` ${i}` : ''})`
    await query("INSERT INTO sources (name, mapping, synced_from) VALUES (?, '{}', ?)", [candidate, b.from_device])
    ;[src] = await query('SELECT id, name FROM sources WHERE name = ?', [candidate])
  }
  const sourceId = src.id as number
  const sourceName = str(src.name)
  const n = b.lines.length
  const stmts: Stmt[] = [
    // Xoá dòng cũ, cấp lot_id mới theo thứ tự, đóng kỳ cũ của nguồn.
    ...replaceRowsSql(sourceId, STD_FIELDS, b.lines.map((l) => STD_FIELDS.map((f) => lineToRow(l)[f] as string | number | null)), {
      file_name: b.period.file_name || 'Bảng từ máy tính', skipped: '',
    }),
    {
      sql: `INSERT INTO count_periods (source_id, source, file_period, name, opened_at, uid, published_by, board_code)
            VALUES (?, ?, (SELECT period FROM sources WHERE id = ?), ?, ?, ?, ?, ?)`,
      bind: [sourceId, sourceName, sourceId, b.period.name, b.period.opened_at, b.period.uid, b.from_device, b.code],
    },
    // Dòng thứ i nhận lot_id = n_sau − (n − 1 − i): replaceRowsSql tăng lot_counter một lần trước mỗi dòng.
    ...b.lines.map((l, i): Stmt => ({
      sql: `INSERT INTO count_period_lines (count_period_id, origin_lot_id, sku, description, uom_raw, warehouse, category, location, batch_no, manuf_date, receive_date, expiry_date, condition, qty_system, uid)
            VALUES ((SELECT id FROM count_periods WHERE uid = ?), (SELECT n FROM lot_counter WHERE id = 1) - ?, ?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      bind: [b.period.uid, n - 1 - i, l.sku, l.description, l.uom_raw, l.warehouse, l.category, l.location, l.batch_no, l.manuf_date, l.receive_date, l.expiry_date, l.condition, l.qty_system, l.uid],
    })),
  ]
  await batch(stmts)
  const [p] = await query('SELECT id FROM count_periods WHERE uid = ?', [b.period.uid])
  return { status: 'new', info: (await boardInfo(p.id as number))! }
}

/** Thông tin bảng của một kỳ (cả máy tính và điện thoại). */
export async function boardInfo(periodId: number): Promise<BoardInfo | null> {
  await initSchema()
  const [p] = await query('SELECT p.*, (SELECT COUNT(*) FROM count_period_lines l WHERE l.count_period_id = p.id) AS n FROM count_periods p WHERE p.id = ?', [periodId])
  if (!p) return null
  let code = str(p.board_code)
  if (!code) {
    const lines = await query('SELECT uid, sku, location, batch_no, qty_system FROM count_period_lines WHERE count_period_id = ? ORDER BY id', [periodId])
    code = boardCode(str(p.uid), lines.map((l) => ({ uid: str(l.uid), sku: str(l.sku), location: str(l.location), batch_no: str(l.batch_no), qty_system: num(l.qty_system) })))
  }
  return {
    period_id: periodId, period_uid: str(p.uid), name: str(p.name), source: str(p.source), opened_at: str(p.opened_at),
    closed_at: p.closed_at == null ? null : str(p.closed_at), lines: num(p.n), code, published_by: p.published_by == null ? null : str(p.published_by),
  }
}

// ---------- điện thoại: gửi kết quả ----------

/** Trạng thái đầy đủ mọi phần đếm của máy này trong kỳ `periodUid`, kèm uid đã xoá. Gửi lại bao nhiêu lần cũng được. */
export async function buildResultsPackage(periodUid: string): Promise<ResultsPackage> {
  await initSchema()
  const [p] = await query('SELECT id, board_code FROM count_periods WHERE uid = ?', [periodUid])
  if (!p) throw new Error('Không tìm thấy kỳ kiểm')
  const me = getDeviceId()
  const rows = await query(
    `SELECT s.*, l.uid AS line_uid FROM count_sessions s
       LEFT JOIN count_period_lines l ON l.count_period_id = s.count_period_id AND l.origin_lot_id = s.origin_lot_id
     WHERE s.count_period_id = ? AND s.device_uid = ? AND s.uid IS NOT NULL ORDER BY s.uid`,
    [p.id as number, me],
  )
  const lineRows = rows.length
    ? await query(
        `SELECT session_id, uid, seq, expr, value, kind, gross, tare FROM count_lines
         WHERE session_id IN (SELECT id FROM count_sessions WHERE count_period_id = ? AND device_uid = ?) ORDER BY session_id, seq, id`,
        [p.id as number, me],
      )
    : []
  const bySession = new Map<number, ResultLine[]>()
  for (const l of lineRows) {
    const k = l.session_id as number
    const arr = bySession.get(k) ?? []
    arr.push({ uid: str(l.uid), seq: num(l.seq), expr: str(l.expr), value: num(l.value), kind: l.kind == null ? null : str(l.kind), gross: numOrNull(l.gross), tare: numOrNull(l.tare) })
    bySession.set(k, arr)
  }
  const parts: ResultPart[] = rows.map((r) => ({
    uid: str(r.uid), line_uid: r.line_uid == null ? null : str(r.line_uid), sku: str(r.sku), description: str(r.description),
    batch_no: str(r.batch_no), uom: str(r.uom), location: str(r.location), count_location: r.count_location == null ? null : str(r.count_location),
    qty_system: num(r.qty_system), qty_counted: num(r.qty_counted), diff: num(r.diff), counted_at: str(r.counted_at),
    updated_at: str(r.updated_at), note: str(r.note), counter: r.counter == null ? null : str(r.counter),
    pack_name: r.pack_name == null ? null : str(r.pack_name), pack_size: numOrNull(r.pack_size), pack_count: numOrNull(r.pack_count),
    tare_kg: numOrNull(r.tare_kg), loose_kg: numOrNull(r.loose_kg), lines: bySession.get(r.id as number) ?? [],
  }))
  const deleted = (await query('SELECT uid FROM sync_deleted WHERE period_uid = ? AND device_uid = ? ORDER BY uid', [periodUid, me])).map((r) => str(r.uid))
  return {
    format: RESULTS_FORMAT, version: PACKAGE_VERSION, from_device: me, counter: getCounterName() || null, period_uid: periodUid,
    board_code: str(p.board_code), sent_at: new Date().toISOString(), parts, deleted,
  }
}

// ---------- máy tính: nhận kết quả ----------

const lineInsertSql = (sessionUid: string, l: ResultLine): Stmt => ({
  sql: `INSERT INTO count_lines (session_id, seq, expr, value, kind, gross, tare, uid)
        VALUES ((SELECT id FROM count_sessions WHERE uid = ?), ?,?,?,?,?,?,?)`,
  bind: [sessionUid, l.seq, l.expr, l.value, l.kind, l.gross, l.tare, l.uid],
})

/** Ghi kết quả của một điện thoại vào kỳ tương ứng trên máy tính, theo uid. Trả về số phần thêm/cập nhật/xoá/giữ nguyên. */
export async function applyResultsPackage(pkg: unknown): Promise<ApplySummary> {
  const err = validateResults(pkg)
  if (err) throw new Error(err)
  const r = pkg as ResultsPackage
  await initSchema()
  const [p] = await query('SELECT id, source, closed_at FROM count_periods WHERE uid = ?', [r.period_uid])
  if (!p) throw new Error('Kết quả này thuộc một bảng kiểm không có trên máy tính.')
  const periodId = p.id as number
  const lineRows = await query('SELECT uid, origin_lot_id, location FROM count_period_lines WHERE count_period_id = ?', [periodId])
  const lineOf = new Map(lineRows.map((l) => [str(l.uid), { origin: (l.origin_lot_id as number | null) ?? null, location: str(l.location) }]))
  const uids = [...r.parts.map((x) => x.uid), ...r.deleted]
  const existing = new Map<string, ExistingPart>()
  if (uids.length) {
    const rows = await query('SELECT uid, updated_at, split_applied, device_uid FROM count_sessions WHERE uid IN (SELECT value FROM json_each(?))', [JSON.stringify(uids)])
    for (const e of rows) existing.set(str(e.uid), { uid: str(e.uid), updated_at: e.updated_at == null ? null : str(e.updated_at), split_applied: num(e.split_applied), device_uid: e.device_uid == null ? null : str(e.device_uid) })
  }
  const removedHere = new Set<string>()
  if (r.parts.length) {
    const gone = await query("SELECT uid FROM sync_deleted WHERE entity = 'count_sessions' AND uid IN (SELECT value FROM json_each(?))", [JSON.stringify(r.parts.map((x) => x.uid))])
    for (const g of gone) removedHere.add(str(g.uid))
  }
  const plan = planResultsApply(r, existing, removedHere)
  const stmts: Stmt[] = []
  for (const { part: x, action } of plan.parts) {
    if (action !== 'add' && action !== 'update') continue
    const line = x.line_uid ? lineOf.get(x.line_uid) : undefined
    const origin = line?.origin ?? null
    const location = line?.location ?? x.location
    const vals: Bind = [
      x.sku, x.description, str(p.source), location, x.batch_no, x.uom, x.qty_system, x.qty_counted, x.diff, x.counted_at, x.note,
      periodId, origin, x.count_location, x.pack_name, x.pack_size, x.pack_count, x.tare_kg, x.loose_kg,
      r.from_device, x.counter ?? r.counter, x.updated_at || x.counted_at,
    ]
    if (action === 'add') {
      stmts.push({
        sql: `INSERT INTO count_sessions (sku, description, source, location, batch_no, uom, qty_system, qty_counted, diff, counted_at, note,
                count_period_id, origin_lot_id, count_location, pack_name, pack_size, pack_count, tare_kg, loose_kg, device_uid, counter, updated_at, split_applied, uid)
              VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?)`,
        bind: [...vals, x.uid],
      })
    } else {
      stmts.push(
        {
          sql: `UPDATE count_sessions SET sku = ?, description = ?, source = ?, location = ?, batch_no = ?, uom = ?, qty_system = ?, qty_counted = ?, diff = ?,
                  counted_at = ?, note = ?, count_period_id = ?, origin_lot_id = ?, count_location = ?, pack_name = ?, pack_size = ?, pack_count = ?,
                  tare_kg = ?, loose_kg = ?, device_uid = ?, counter = ?, updated_at = ? WHERE uid = ? AND split_applied = 0`,
          bind: [...vals, x.uid],
        },
        { sql: 'DELETE FROM count_lines WHERE session_id = (SELECT id FROM count_sessions WHERE uid = ?)', bind: [x.uid] },
      )
    }
    for (const l of x.lines) stmts.push(lineInsertSql(x.uid, l))
  }
  for (const d of plan.deletes) {
    if (d.action !== 'delete') continue
    stmts.push(
      { sql: 'DELETE FROM count_lines WHERE session_id = (SELECT id FROM count_sessions WHERE uid = ? AND split_applied = 0)', bind: [d.uid] },
      { sql: 'DELETE FROM count_sessions WHERE uid = ? AND split_applied = 0', bind: [d.uid] },
    )
  }
  if (stmts.length) await batch(stmts)
  return summarizePlan(plan)
}

// ---------- danh sách cho màn hình ----------

export interface SyncPeriod extends BoardInfo {
  /** Số phần đếm của máy này trong kỳ (điện thoại: số phần sẽ gửi). */
  mine: number
  /** Số phần đếm từ máy khác (máy tính: số phần đã nhận). */
  received: number
}

/** Kỳ đang mở: kỳ tự mở trên máy này (phát bảng được) và kỳ nhận từ máy tính (gửi kết quả được). */
export async function listSyncPeriods(): Promise<{ local: SyncPeriod[]; received: SyncPeriod[] }> {
  await initSchema()
  const me = getDeviceId()
  const rows = await query(
    `SELECT p.id, p.published_by,
       (SELECT COUNT(*) FROM count_sessions s WHERE s.count_period_id = p.id AND s.device_uid = ?) AS mine,
       (SELECT COUNT(*) FROM count_sessions s WHERE s.count_period_id = p.id AND s.device_uid IS NOT NULL AND s.device_uid <> ?) AS other
     FROM count_periods p WHERE p.closed_at IS NULL AND p.uid IS NOT NULL ORDER BY p.id DESC`,
    [me, me],
  )
  const local: SyncPeriod[] = []
  const received: SyncPeriod[] = []
  for (const r of rows) {
    const info = await boardInfo(r.id as number)
    if (!info) continue
    const item = { ...info, mine: num(r.mine), received: num(r.other) }
    if (r.published_by == null) local.push(item)
    else received.push(item)
  }
  return { local, received }
}

/** Mở một file gói đã nhận: tự nhận ra bảng kiểm (điện thoại) hay kết quả (máy tính). Trả câu báo tiếng Việt. */
export async function applyPackageFile(text: string): Promise<string> {
  let data: unknown
  try { data = JSON.parse(text) } catch { throw new Error('File này không phải gói bảng kiểm hay kết quả của Trợ lý kho.') }
  const format = (data as { format?: unknown })?.format
  if (format === BOARD_FORMAT) {
    const r = await applyBoardPackage(data)
    const i = r.info
    return r.status === 'same'
      ? `Máy này đã có bảng này (mã ${i.code}). Không đổi gì.`
      : `Đã nhận bảng kiểm "${i.name}" · nguồn ${i.source} · ${i.lines} dòng · mã ${i.code}.`
  }
  if (format === RESULTS_FORMAT) return resultsSummaryText(await applyResultsPackage(data))
  throw new Error('File này không phải gói bảng kiểm hay kết quả của Trợ lý kho.')
}

/** uid các kỳ nhận từ một máy tính (cả kỳ đã đóng, để phần đếm trên bảng cũ vẫn gửi được). */
export async function listReceivedPeriodUids(publishedBy: string): Promise<string[]> {
  await initSchema()
  return (await query('SELECT uid FROM count_periods WHERE published_by = ? AND uid IS NOT NULL ORDER BY id', [publishedBy])).map((r) => str(r.uid))
}
