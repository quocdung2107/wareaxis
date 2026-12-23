// Kho dữ liệu của app máy tính: SQLite (node:sqlite có sẵn trong Electron) lưu ở một
// file trên ổ đĩa. Làm đúng những việc db.worker.ts làm trên trình duyệt (query, batch,
// sao lưu, kiểm tra, khôi phục), để giao diện React dùng chung mà không phải sửa.
//
// File này không import Electron, nên chạy được dưới node:test.
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import {
  BACKUP_APP, BACKUP_FORMAT, MSG_CORRUPT, MSG_NOT_SQLITE, SUMMARY_QUERIES,
  backupFileName, isSqliteHeader, parseMeta, validateMeta,
} from './shared/backup.mjs'

/** Số file sao lưu tự động giữ lại trong thư mục backups (cũ nhất bị xoá trước). */
export const KEEP_AUTO_BACKUPS = 20

const plain = (row) => ({ ...row })

/**
 * Chạy lần lượt từng câu trong `sql` (có thể nhiều câu cách nhau bằng dấu chấm phẩy),
 * gom kết quả của mọi câu SELECT như db.exec của SQLite WASM. `bind` chỉ áp cho câu đầu.
 * node:sqlite chỉ dịch câu đầu tiên, nên tách bằng `sourceSQL` của từng câu.
 */
function execAll(db, sql, bind = []) {
  const rows = []
  let rest = sql
  let first = true
  while (rest.trim()) {
    const st = db.prepare(rest)
    let src
    try { src = st.sourceSQL } catch { break } // chỉ còn chú thích/khoảng trắng
    if (!src || !rest.startsWith(src)) break
    const args = first && bind ? bind : []
    if (st.columns().length) for (const r of st.all(...args)) rows.push(plain(r))
    else st.run(...args)
    first = false
    rest = rest.slice(src.length)
  }
  return rows
}

function hasTable(db, name) {
  return !!db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
}

function summarize(db) {
  const out = { sources: 0, stockRows: 0, openPeriods: 0, countEntries: 0, pickOrders: 0, picks: 0, customers: 0 }
  for (const q of SUMMARY_QUERIES) if (hasTable(db, q.table)) out[q.key] = Number(db.prepare(q.sql).get()?.n) || 0
  return out
}

function metaOf(db) {
  if (!hasTable(db, 'backup_meta')) return null
  const out = {}
  for (const r of db.prepare('SELECT key, value FROM backup_meta').all()) out[r.key] = r.value
  return out
}

function writeMeta(db, settings) {
  db.exec('CREATE TABLE IF NOT EXISTS backup_meta (key TEXT PRIMARY KEY, value TEXT)')
  const up = db.prepare('INSERT INTO backup_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
  up.run('app', BACKUP_APP)
  up.run('format', String(BACKUP_FORMAT))
  up.run('created_at', new Date().toISOString())
  up.run('settings', JSON.stringify(settings ?? {}))
}

const sqlQuote = (s) => `'${String(s).replace(/'/g, "''")}'`

function removeQuiet(file) {
  try { fs.rmSync(file, { force: true }) } catch { /* bỏ qua */ }
}

/**
 * Mở (hoặc tạo) kho dữ liệu ở `file`. `backupDir`: nơi để bản sao lưu tự động
 * (trước khi khôi phục, và mỗi lần mở app nếu chưa có bản nào trong ngày).
 */
export function openHost({ file, backupDir }) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  if (backupDir) fs.mkdirSync(backupDir, { recursive: true })
  let db = null
  let lastSettings = {}

  function open() {
    db = new DatabaseSync(file)
    db.exec('PRAGMA journal_mode = WAL')
    db.exec('PRAGMA busy_timeout = 5000')
    db.exec('PRAGMA foreign_keys = OFF') // giống trình duyệt: app tự giữ ràng buộc
  }
  open()

  /** Ghi một bản sao nhất quán của DB đang mở ra `dest` (VACUUM INTO, an toàn khi đang dùng). */
  function snapshotTo(dest, settings) {
    writeMeta(db, settings)
    removeQuiet(dest)
    db.exec(`VACUUM INTO ${sqlQuote(dest)}`)
  }

  function pruneBackups() {
    if (!backupDir) return
    const files = fs.readdirSync(backupDir).filter((f) => f.endsWith('.sqlite')).sort()
    for (const f of files.slice(0, Math.max(0, files.length - KEEP_AUTO_BACKUPS))) removeQuiet(path.join(backupDir, f))
  }

  /** Sao lưu tự động vào backupDir. `tag` thêm vào tên file (vd. 'truoc-khoi-phuc'). Trả đường dẫn hoặc null. */
  function autoBackup(tag = 'tu-dong') {
    if (!backupDir) return null
    const name = backupFileName().replace(/\.sqlite$/, `-${tag}.sqlite`)
    const dest = path.join(backupDir, name)
    snapshotTo(dest, lastSettings)
    pruneBackups()
    return dest
  }

  /** Mỗi ngày một bản tự động khi mở app (nếu DB đã có dữ liệu). */
  function dailyBackup() {
    if (!backupDir || !hasTable(db, 'sources')) return null
    const today = backupFileName().slice(0, 'kho-backup-YYYY-MM-DD'.length)
    if (fs.readdirSync(backupDir).some((f) => f.startsWith(today))) return null
    return autoBackup()
  }

  function inspectBytes(bytes) {
    if (!isSqliteHeader(bytes)) throw new Error(MSG_NOT_SQLITE)
    const tmp = `${file}.kiem-tra-${process.pid}-${Date.now()}`
    fs.writeFileSync(tmp, bytes)
    let t
    try {
      try { t = new DatabaseSync(tmp, { readOnly: true }) } catch { throw new Error(MSG_NOT_SQLITE) }
      let check
      try { check = t.prepare('PRAGMA quick_check').get()?.quick_check } catch { throw new Error(MSG_CORRUPT) }
      if (check !== 'ok') throw new Error(MSG_CORRUPT)
      const raw = metaOf(t)
      const err = validateMeta(raw)
      if (err) throw new Error(err)
      return { meta: parseMeta(raw), summary: summarize(t) }
    } finally {
      try { t?.close() } catch { /* bỏ qua */ }
      removeQuiet(tmp)
    }
  }

  return {
    file,
    ready: () => ({ persistent: true, file }),
    query: (sql, bind) => execAll(db, sql, bind ?? []),
    batch(statements) {
      db.exec('BEGIN')
      try {
        for (const s of statements) execAll(db, s.sql, s.bind ?? [])
        db.exec('COMMIT')
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
      return []
    },
    exportDb(settings) {
      lastSettings = settings ?? {}
      const tmp = `${file}.xuat-${process.pid}-${Date.now()}`
      try {
        snapshotTo(tmp, lastSettings)
        return { bytes: new Uint8Array(fs.readFileSync(tmp)), summary: summarize(db) }
      } finally {
        removeQuiet(tmp)
      }
    },
    inspectDb: (bytes) => inspectBytes(bytes),
    restoreDb(bytes) {
      inspectBytes(bytes) // chặn file sai trước khi đụng dữ liệu
      autoBackup('truoc-khoi-phuc') // luôn còn đường quay lại
      const tmp = `${file}.moi-${process.pid}-${Date.now()}`
      fs.writeFileSync(tmp, bytes)
      db.close()
      try {
        removeQuiet(`${file}-wal`)
        removeQuiet(`${file}-shm`)
        fs.renameSync(tmp, file)
      } finally {
        removeQuiet(tmp)
        open()
      }
      return { restored: true }
    },
    autoBackup,
    dailyBackup,
    close() {
      try { db.close() } catch { /* đã đóng */ }
    },
  }
}
