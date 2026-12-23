// TỰ SINH từ src/shared/db/backup.ts bởi desktop/scripts/gen-shared.mjs. Đừng sửa tay.
// Sao lưu / khôi phục: phần thuần (không import worker/client) để node:test nạp được.
export const BACKUP_FORMAT = 1
export const BACKUP_APP = 'warehouse-assistant'

                                
                 
                   
                     
                      
                    
               
                   
 

                             
             
                
                   
                                  
 

/** Mỗi số đếm chỉ chạy khi bảng tồn tại (file backup cũ có thể thiếu bảng). */
export const SUMMARY_QUERIES                                                             = [
  { key: 'sources', table: 'sources', sql: 'SELECT COUNT(*) AS n FROM sources' },
  { key: 'stockRows', table: 'inventory_rows', sql: 'SELECT COUNT(*) AS n FROM inventory_rows' },
  { key: 'openPeriods', table: 'count_periods', sql: 'SELECT COUNT(*) AS n FROM count_periods WHERE closed_at IS NULL' },
  { key: 'countEntries', table: 'count_sessions', sql: 'SELECT COUNT(*) AS n FROM count_sessions' },
  { key: 'pickOrders', table: 'pick_orders', sql: "SELECT COUNT(*) AS n FROM pick_orders WHERE status = 'open'" },
  { key: 'picks', table: 'picks', sql: 'SELECT COUNT(*) AS n FROM picks' },
  { key: 'customers', table: 'customers', sql: 'SELECT COUNT(*) AS n FROM customers' },
]

const pad = (n        ) => String(n).padStart(2, '0')

/** kho-backup-YYYY-MM-DD-HHmm.sqlite (giờ máy). */
export function backupFileName(d       = new Date())         {
  return `kho-backup-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.sqlite`
}

/** Giữ khoá `wa.*` trừ `wa.group` (nhóm chat gắn với tài khoản); bỏ khoá khác (vd. sb-* của Supabase). */
export function pickSettings(entries                                     )                         {
  const out                         = {}
  for (const [k, v] of entries) if (k.startsWith('wa.') && k !== 'wa.group') out[k] = v
  return out
}

const HEADER = 'SQLite format 3\u0000'
export function isSqliteHeader(bytes            )          {
  if (bytes.length < HEADER.length) return false
  for (let i = 0; i < HEADER.length; i++) if (bytes[i] !== HEADER.charCodeAt(i)) return false
  return true
}

export const MSG_NOT_SQLITE = 'File này không phải file backup (không phải cơ sở dữ liệu SQLite).'
export const MSG_NOT_BACKUP = 'File này không phải file backup của Trợ lý kho.'
export const MSG_CORRUPT = 'File backup bị hỏng, không thể khôi phục.'

/** `meta`: các cặp key/value đọc từ bảng backup_meta (null = không có bảng). Trả về lỗi tiếng Việt hoặc null. */
export function validateMeta(meta                                           )                {
  if (!meta || meta.app !== BACKUP_APP) return MSG_NOT_BACKUP
  const format = Number(meta.format)
  if (!Number.isInteger(format) || format < 1) return MSG_NOT_BACKUP
  if (format > BACKUP_FORMAT) return 'File backup được tạo bởi phiên bản app mới hơn, bản này chưa mở được. Hãy cập nhật app.'
  return null
}

/** Chuyển các cặp key/value của backup_meta thành BackupMeta (đã qua validateMeta). */
export function parseMeta(meta                        )             {
  let settings                         = {}
  try {
    const s = JSON.parse(meta.settings ?? '{}')
    if (s && typeof s === 'object') settings = pickSettings(Object.entries(s).filter((e)                        => typeof e[1] === 'string'))
  } catch { /* settings hỏng: bỏ qua */ }
  return { app: meta.app, format: Number(meta.format), createdAt: meta.created_at ?? '', settings }
}

export function summaryText(s               )         {
  return [
    `${s.sources} nguồn`,
    `${s.stockRows} dòng tồn`,
    `${s.openPeriods} kỳ kiểm đang mở`,
    `${s.countEntries} lần kiểm`,
    `${s.pickOrders} đơn PK đang mở`,
    `${s.picks} lần lấy hàng`,
    `${s.customers} khách hàng`,
  ].join(', ')
}
