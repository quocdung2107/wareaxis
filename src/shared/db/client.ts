import type { DbRequest, DbResponse, Statement } from './db.worker.ts'
import type { BackupMeta, BackupSummary } from './backup.ts'

// Lớp gọi cơ sở dữ liệu của cả app. Hai nơi lưu, cùng một giao diện:
//   - Trình duyệt/PWA: SQLite WASM trong Web Worker, lưu ở OPFS (như trước).
//   - App máy tính Electron: SQLite trong tiến trình chính, lưu ở file trên ổ đĩa,
//     gọi qua cầu `window.wmsDesktop.db` do desktop/preload.cjs cung cấp.
// Các trang chỉ dùng các hàm xuất ra ở đây, nên không phải biết đang chạy ở đâu.

export type Row = Record<string, unknown>
type Pending = { resolve: (res: never) => void; reject: (e: Error) => void }
type Bind = DbRequest['bind']
type ReadyInfo = { persistent: boolean; reason?: string }

/** Cầu sang tiến trình chính của Electron (xem desktop/preload.cjs). */
export interface DesktopDbBridge {
  ready: () => Promise<ReadyInfo & { file?: string }>
  query: (sql: string, bind?: Bind) => Promise<Row[]>
  batch: (statements: Statement[]) => Promise<Row[]>
  exportDb: (settings: Record<string, string>) => Promise<{ bytes: Uint8Array; summary: BackupSummary }>
  inspectDb: (bytes: Uint8Array) => Promise<{ meta: BackupMeta; summary: BackupSummary }>
  restoreDb: (bytes: Uint8Array) => Promise<{ restored: true }>
}

const desktop: DesktopDbBridge | undefined = (globalThis as { wmsDesktop?: { db?: DesktopDbBridge } }).wmsDesktop?.db

/** Đang chạy trong app máy tính (Electron) hay không. */
export const isDesktopApp = desktop !== undefined

// Lỗi qua IPC của Electron có tiền tố "Error invoking remote method '...': Error: ".
// Bỏ tiền tố để thông báo tiếng Việt hiện ra giống trên trình duyệt.
const cleanError = (e: unknown) => new Error(String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''))
const viaDesktop = <T>(p: Promise<T>) => p.catch((e: unknown) => { throw cleanError(e) })

let worker: Worker | null = null
const pending = new Map<number, Pending>()
let nextId = 1
let workerReady: Promise<ReadyInfo> | null = null

/** Chỉ tạo Worker khi chạy trên trình duyệt (trong Electron không cần). */
function startWorker(): Promise<ReadyInfo> {
  workerReady ??= new Promise<ReadyInfo>((resolve, reject) => {
    const w = new Worker(new URL('./db.worker.ts', import.meta.url), { type: 'module' })
    worker = w
    w.addEventListener('message', (e: MessageEvent<DbResponse>) => {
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
  return workerReady
}

export const dbReady: Promise<ReadyInfo> = desktop ? viaDesktop(desktop.ready()) : startWorker()

function send<T = Row[]>(req: Omit<DbRequest, 'id'>, transfer: Transferable[] = []): Promise<T> {
  startWorker()
  return new Promise<T>((resolve, reject) => {
    const id = nextId++
    pending.set(id, { resolve: resolve as (res: never) => void, reject })
    worker!.postMessage({ ...req, id } satisfies DbRequest, transfer)
  })
}

export const query = (sql: string, bind?: Bind): Promise<Row[]> =>
  desktop ? viaDesktop(desktop.query(sql, bind)) : send({ sql, bind })
/** Nhiều câu lệnh trong một giao dịch (hoặc cả hai, hoặc không câu nào). */
export const batch = (statements: Statement[]): Promise<Row[]> =>
  desktop ? viaDesktop(desktop.batch(statements)) : send({ batch: statements })

/** Sao lưu: trả về file .sqlite (bytes) + tóm tắt nội dung. `settings` đã lọc bằng pickSettings. */
export const exportDb = (settings: Record<string, string>) =>
  desktop ? viaDesktop(desktop.exportDb(settings)) : send<{ bytes: Uint8Array; summary: BackupSummary }>({ op: 'exportDb', settings })
/** Kiểm tra file backup, không đổi dữ liệu máy. Lỗi: Error có thông báo tiếng Việt. */
export const inspectDb = (bytes: Uint8Array) =>
  desktop ? viaDesktop(desktop.inspectDb(bytes)) : send<{ meta: BackupMeta; summary: BackupSummary }>({ op: 'inspectDb', bytes })
/** Thay toàn bộ dữ liệu trên máy bằng file backup. Sau đó gọi resetSchema() + initSchema(). */
export const restoreDb = (bytes: Uint8Array) =>
  desktop ? viaDesktop(desktop.restoreDb(bytes)) : send<{ restored: true }>({ op: 'restoreDb', bytes })
