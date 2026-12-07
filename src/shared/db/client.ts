import type { DbRequest, DbResponse, Statement } from './db.worker.ts'
import type { BackupMeta, BackupSummary } from './backup.ts'

export type Row = Record<string, unknown>
type Pending = { resolve: (res: never) => void; reject: (e: Error) => void }
type Bind = DbRequest['bind']

const worker = new Worker(new URL('./db.worker.ts', import.meta.url), { type: 'module' })
const pending = new Map<number, Pending>()
let nextId = 1

export const dbReady = new Promise<{ persistent: boolean; reason?: string }>((resolve, reject) => {
  worker.addEventListener('message', (e: MessageEvent<DbResponse>) => {
    const m = e.data
    if ('ready' in m) {
      if (m.ready) resolve({ persistent: m.persistent, reason: m.reason })
      else reject(new Error(m.error))
      return
    }
    const p = pending.get(m.id)
    if (!p) return
    pending.delete(m.id)
    if ('error' in m) p.reject(new Error(m.error))
    else p.resolve(('rows' in m ? m.rows : m) as never)
  })
})

function send<T = Row[]>(req: Omit<DbRequest, 'id'>, transfer: Transferable[] = []): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = nextId++
    pending.set(id, { resolve: resolve as (res: never) => void, reject })
    worker.postMessage({ ...req, id } satisfies DbRequest, transfer)
  })
}

export const query = (sql: string, bind?: Bind) => send({ sql, bind })
/** Nhiều câu lệnh trong một giao dịch (hoặc cả hai, hoặc không câu nào). */
export const batch = (statements: Statement[]) => send({ batch: statements })

/** Sao lưu: trả về file .sqlite (bytes) + tóm tắt nội dung. `settings` đã lọc bằng pickSettings. */
export const exportDb = (settings: Record<string, string>) => send<{ bytes: Uint8Array; summary: BackupSummary }>({ op: 'exportDb', settings })
/** Kiểm tra file backup, không đổi dữ liệu máy. Lỗi: Error có thông báo tiếng Việt. */
export const inspectDb = (bytes: Uint8Array) => send<{ meta: BackupMeta; summary: BackupSummary }>({ op: 'inspectDb', bytes })
/** Thay toàn bộ dữ liệu trên máy bằng file backup. Sau đó gọi resetSchema() + initSchema(). */
export const restoreDb = (bytes: Uint8Array) => send<{ restored: true }>({ op: 'restoreDb', bytes })
