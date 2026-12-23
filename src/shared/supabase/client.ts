import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

/** null khi chưa cấu hình: công cụ kho vẫn chạy, chỉ tab Đơn hàng báo thiếu cấu hình. */
// realtime.worker: nhịp giữ kết nối chạy trong Web Worker, để trình duyệt không làm chậm nhịp khi thẻ app nằm nền
// (máy tính kho thường để app ở nền cả buổi), nếu không kênh đồng bộ dễ bị rớt.
export const supabase = url && key ? createClient(url, key, { realtime: { worker: true } }) : null
