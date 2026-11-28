import { Card, Notice, useLoad } from '../../shared/ui/ui'
import { freightErrText, getPublicTracking } from '../../shared/supabase/freight'
import { BOOKING_STATUS_LABELS, type BookingStatus } from '../../domain/freight/booking'
import { fmtDateTime } from './shared'

/**
 * Trang theo dõi công khai cho khách nhận — route #/track/<token>,
 * KHÔNG cần đăng nhập. Dữ liệu từ RPC freight_public_tracking: chỉ mã
 * chuyến, trạng thái, tỉnh lấy/giao, cửa sổ giờ dự kiến và mốc sự
 * kiện. Không có giá, SĐT hay địa chỉ chi tiết (RPC không trả).
 */

const EVENT_LABELS: Record<string, string> = {
  ASSIGNED: 'Đã chỉ định nhà xe',
  ACCEPTED: 'Nhà xe đã nhận chuyến',
  DECLINED: 'Nhà xe từ chối chuyến',
  VEHICLE_DRIVER_ASSIGNED: 'Đã gán xe / tài xế',
  CREATED: 'Tạo chuyến',
  POD_SUBMITTED: 'Đã nộp bằng chứng giao hàng',
  POD_CONFIRMED: 'Chủ hàng đã xác nhận giao hàng',
  POD_REJECTED: 'Chủ hàng phản hồi bằng chứng giao hàng',
  ISSUE_OPENED: 'Phát sinh vấn đề cần hai bên xử lý',
  ISSUE_RESOLVED: 'Đã xử lý xong vấn đề',
  EXTRA_FEE_PROPOSED: 'Phát sinh phụ phí chờ xác nhận',
  EXTRA_FEE_CONFIRMED: 'Đã xác nhận phụ phí',
  EXTRA_FEE_REMOVED: 'Đã rút phụ phí',
  PAID_MARKED: 'Đã ghi nhận thanh toán',
  PAYMENT_CONFIRMED: 'Đã xác nhận thanh toán',
  RECORD_DISPUTED: 'Đang đối chiếu lại cước',
  NOTE: 'Ghi chú',
}

function eventLabel(t: string): string {
  if (t in BOOKING_STATUS_LABELS) return BOOKING_STATUS_LABELS[t as BookingStatus]
  return EVENT_LABELS[t] ?? t
}

export default function TrackingPage({ token }: { token: string }) {
  const data = useLoad(
    () =>
      getPublicTracking(token).catch((e) => {
        throw new Error(freightErrText(e))
      }),
    [token],
  )
  const t = data.data
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <h1 className="text-2xl font-bold">Theo dõi chuyến hàng</h1>
      {data.error && (
        <Notice kind="error">
          {data.error} Link có thể đã hết hạn (30 ngày) hoặc đã bị thu hồi — hãy liên hệ người gửi hàng để nhận
          link mới.
        </Notice>
      )}
      {!t && !data.error && <p className="text-slate-600">Đang tải thông tin chuyến…</p>}
      {t && (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-lg font-semibold">{t.code}</span>
            <span className="rounded bg-slate-100 px-2 py-0.5 text-sm">
              {BOOKING_STATUS_LABELS[t.status] ?? t.status}
            </span>
          </div>
          <p className="text-slate-600">
            Tuyến: <span className="font-medium text-slate-800">{t.pickup_province ?? '—'}</span> →{' '}
            <span className="font-medium text-slate-800">{t.delivery_province ?? '—'}</span>
          </p>
          {(t.pickup_window_from || t.pickup_window_to) && (
            <p className="text-slate-600">
              Dự kiến lấy hàng: {t.pickup_window_from ? fmtDateTime(t.pickup_window_from) : '—'}
              {t.pickup_window_to ? ` → ${fmtDateTime(t.pickup_window_to)}` : ''}
            </p>
          )}
          {t.delivery_window_to && <p className="text-slate-600">Dự kiến giao trước: {fmtDateTime(t.delivery_window_to)}</p>}
          {t.pickup_at_actual && <p className="text-slate-600">Đã lấy hàng lúc: {fmtDateTime(t.pickup_at_actual)}</p>}
          {t.delivered_at_actual && <p className="text-slate-600">Đã giao hàng lúc: {fmtDateTime(t.delivered_at_actual)}</p>}
          <div className="space-y-1 border-t border-slate-100 pt-3">
            <h2 className="font-semibold">Dòng thời gian</h2>
            {t.events.length === 0 && <p className="text-slate-500">Chưa có mốc sự kiện nào.</p>}
            {t.events.map((e, i) => (
              <p key={i} className="text-slate-600">
                <span className="font-medium text-slate-800">{eventLabel(e.event_type)}</span> ·{' '}
                {fmtDateTime(e.created_at)}
              </p>
            ))}
          </div>
          <p className="text-slate-500">
            Trang này chỉ hiển thị trạng thái và các mốc của chuyến — thông tin liên hệ và giá cước chỉ hai bên
            giao dịch mới xem được.
          </p>
        </Card>
      )}
    </div>
  )
}
