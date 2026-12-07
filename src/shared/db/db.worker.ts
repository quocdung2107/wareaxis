/// <reference lib="webworker" />
import sqlite3InitModule, { type Database } from '@sqlite.org/sqlite-wasm'
import {
  BACKUP_APP, BACKUP_FORMAT, MSG_CORRUPT, MSG_NOT_SQLITE, SUMMARY_QUERIES, isSqliteHeader, parseMeta, validateMeta,
  type BackupMeta, type BackupSummary,
} from './backup.ts'

// Kho dữ liệu cục bộ: SQLite WASM lưu trong OPFS (VFS opfs-sahpool, không cần
// header COOP/COEP nên chạy được trên host tĩnh).
type Bind = (string | number | null)[]
export type Statement = { sql: string; bind?: Bind }
export type DbRequest = {
  id: number
  sql?: string
  bind?: Bind
  batch?: Statement[]
  /** Sao lưu: exportDb (settings = các khoá wa.* đã lọc), inspectDb / restoreDb (bytes = file backup). */
  op?: 'exportDb' | 'inspectDb' | 'restoreDb'
  settings?: Record<string, string>
  bytes?: Uint8Array
}
export type DbResponse =
  | { id: number; rows: Record<string, unknown>[] }
  | { id: number; bytes: Uint8Array; summary: BackupSummary }
  | { id: number; meta: BackupMeta; summary: BackupSummary }
  | { id: number; restored: true }
  | { id: number; error: string }
  | { ready: true; persistent: boolean; reason?: string }
  | { ready: false; error: string }

type Sqlite3 = Awaited<ReturnType<typeof sqlite3InitModule>>
type Pool = Awaited<ReturnType<Sqlite3['installOpfsSAHPoolVfs']>>
const DB_FILE = '/kho.sqlite3'

let db: Database | null = null
let reason: string | undefined
let sqlite3: Sqlite3
let pool: Pool | null = null

async function init() {
  sqlite3 = await sqlite3InitModule()
  try {
    pool = await sqlite3.installOpfsSAHPoolVfs({ directory: '/wareaxis' })
    db = new pool.OpfsSAHPoolDb(DB_FILE)
    return true
  } catch (e) {
    reason = String(e)
    db = new sqlite3.oo1.DB(':memory:')
    return false
  }
}

const ready = init()

function summarize(d: Database): BackupSummary {
  const out: BackupSummary = { sources: 0, stockRows: 0, openPeriods: 0, countEntries: 0, pickOrders: 0, picks: 0, customers: 0 }
  for (const q of SUMMARY_QUERIES) {
    const has = d.selectValue("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", [q.table])
    if (has) out[q.key] = Number(d.selectValue(q.sql)) || 0
  }
  return out
}

/** Nạp bytes vào một DB :memory: mới (bytes được sao vào bộ nhớ WASM, SQLite tự giải phóng khi đóng). */
function openMemoryFrom(bytes: Uint8Array): Database {
  const m = new sqlite3.oo1.DB(':memory:')
  try {
    const ptr = sqlite3.wasm.allocFromTypedArray(bytes)
    const flags = sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE
    const rc = sqlite3.capi.sqlite3_deserialize(m.pointer!, 'main', ptr, bytes.length, bytes.length, flags)
    if (rc) throw new Error(`sqlite3_deserialize: ${rc}`)
    return m
  } catch (e) {
    m.close()
    throw e
  }
}

function metaOf(d: Database): Record<string, string> | null {
  if (!d.selectValue("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'backup_meta'")) return null
  const out: Record<string, string> = {}
  d.exec({ sql: 'SELECT key, value FROM backup_meta', rowMode: 'array', callback: (r: unknown) => { const [k, v] = r as [string, string]; out[k] = v } })
  return out
}

function exportDb(settings: Record<string, string>) {
  const d = db!
  d.exec('CREATE TABLE IF NOT EXISTS backup_meta (key TEXT PRIMARY KEY, value TEXT)')
  const up = (k: string, v: string) => d.exec({ sql: 'INSERT INTO backup_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', bind: [k, v] })
  up('app', BACKUP_APP)
  up('format', String(BACKUP_FORMAT))
  up('created_at', new Date().toISOString())
  up('settings', JSON.stringify(settings))
  return { bytes: sqlite3.capi.sqlite3_js_db_export(d.pointer!), summary: summarize(d) }
}

/** Kiểm tra file backup trong DB tạm; không đụng tới `db`. Ném Error có thông báo tiếng Việt. */
function inspectDb(bytes: Uint8Array) {
  if (!isSqliteHeader(bytes)) throw new Error(MSG_NOT_SQLITE)
  let tmp: Database
  try { tmp = openMemoryFrom(bytes) } catch { throw new Error(MSG_NOT_SQLITE) }
  try {
    let check: unknown
    try { check = tmp.selectValue('PRAGMA quick_check') } catch { throw new Error(MSG_CORRUPT) }
    if (check !== 'ok') throw new Error(MSG_CORRUPT)
    const raw = metaOf(tmp)
    const err = validateMeta(raw)
    if (err) throw new Error(err)
    return { meta: parseMeta(raw!), summary: summarize(tmp) }
  } finally {
    tmp.close()
  }
}

async function restoreDb(bytes: Uint8Array) {
  inspectDb(bytes) // chặn file không hợp lệ trước khi đụng tới dữ liệu máy
  if (pool) {
    db!.close()
    try {
      await pool.importDb(DB_FILE, bytes)
    } catch (e) {
      db = new pool.OpfsSAHPoolDb(DB_FILE) // giữ worker dùng được với dữ liệu cũ
      throw e
    }
    db = new pool.OpfsSAHPoolDb(DB_FILE)
  } else {
    const next = openMemoryFrom(bytes) // tạo DB mới trước, đóng DB cũ sau
    db!.close()
    db = next
  }
}

self.onmessage = async (e: MessageEvent<DbRequest>) => {
  const { id, sql, bind, batch, op, settings, bytes } = e.data
  try {
    await ready
    if (op === 'exportDb') {
      const r = exportDb(settings ?? {})
      postMessage({ id, bytes: r.bytes, summary: r.summary } satisfies DbResponse, { transfer: [r.bytes.buffer] })
      return
    }
    if (op === 'inspectDb') {
      postMessage({ id, ...inspectDb(bytes!) } satisfies DbResponse)
      return
    }
    if (op === 'restoreDb') {
      await restoreDb(bytes!)
      postMessage({ id, restored: true } satisfies DbResponse)
      return
    }
    if (batch) {
      db!.exec('BEGIN')
      try {
        for (const s of batch) db!.exec({ sql: s.sql, bind: s.bind })
        db!.exec('COMMIT')
      } catch (err) {
        db!.exec('ROLLBACK')
        throw err
      }
      postMessage({ id, rows: [] } satisfies DbResponse)
      return
    }
    const rows = db!.exec({ sql: sql!, bind, rowMode: 'object', returnValue: 'resultRows' })
    postMessage({ id, rows } satisfies DbResponse)
  } catch (err) {
    postMessage({ id, error: err instanceof Error ? err.message : String(err) } satisfies DbResponse)
  }
}

ready.then(
  (persistent) => postMessage({ ready: true, persistent, reason } satisfies DbResponse),
  (err) => postMessage({ ready: false, error: String(err) } satisfies DbResponse),
)
