import { useEffect, useRef, useState } from 'react'
import { Button, Field, Notice, inputClass, useLoad } from '../../shared/ui/ui'
import { FormDialog } from '../../shared/ui/FormDialog'
import { confirmDialog, promptText } from '../../shared/ui/Dialog'
import {
  advanceBookingAcct,
  assignMyVehicleDriver,
  cancelBookingAcct,
  completeBooking,
  confirmExtraFee,
  confirmPayment,
  confirmPod,
  createReview,
  createTrackingLink,
  disputeRecord,
  freightAcctErrText,
  getFreightRecord,
  getOrCreateFreightRecord,
  listAccountDirectory,
  listBookingLocations,
  listBookingsAsCarrierAcct,
  listBookingsAsDriverAcct,
  listBookingsAsShipperAcct,
  listDriversByIds,
  listMyDriverCarrierIds,
  listMyDrivers,
  listMyVehicles,
  listPods,
  listReviewsForBooking,
  listVehiclesByIds,
  markPaid,
  pingLocation,
  podPhotoUrls,
  proposeExtraFee,
  rejectPod,
  removeExtraFee,
  respondBookingAcct,
  revokeTrackingLink,
  submitPod,
  trackingUrl,
  uploadPodPhoto,
  type AccountProfile,
  type AcctBooking,
  type FreightRecordRow,
  type MyDriver,
  type MyVehicle,
  type PodRecord,
} from '../../shared/supabase/freightAccount'
import { getLoadById, listBookingEvents, type BookingEvent, type FreightLoad } from '../../shared/supabase/freight'
import {
  BOOKING_STATUS_LABELS,
  bookingActionsFor,
  bookingFilterGroup,
  canCompleteBooking,
  completionBlockReason,
  type BookingFilterGroup,
  type BookingSide,
  type BookingStatus,
  type CompletionBlock,
} from '../../domain/freight/booking'
import { accountActorSide } from '../../domain/freight/account'
import { formatRouteLine } from '../../domain/freight/load'
import {
  POD_STATUS_LABELS,
  canRespondPod,
  canSubmitPod,
  latestPod,
  validatePodInput,
  type PodStatus,
} from '../../domain/freight/pod'
import {
  PAYMENT_STATUS_LABELS,
  canConfirmFee,
  canRemoveFee,
  computeFinalAmount,
  type PaymentStatus,
} from '../../domain/freight/record'
import { starsText, validateReviewInput } from '../../domain/freight/review'
import {
  formatCoords,
  isTripRunningForLocation,
  isValidCoords,
  mapUrl,
  shouldSendPing,
  type LatLng,
} from '../../domain/freight/location'
import { compressImage } from '../orders/imageUtils'
import {
  BookingProgress,
  BookingStatusChip,
  CARD_CLASS,
  FeedAvatar,
  GREEN_BTN,
  SelfDeclaredNote,
  TONE_CLASSES,
  fmtDate,
  fmtDateTime,
  fmtMoney,
  strOrNull,
  type FreightCtx,
  type FreightEntity,
} from './shared'

const wrap = <T,>(p: Promise<T>): Promise<T> =>
  p.catch((e) => {
    throw new Error(freightAcctErrText(e))
  })

interface BookingBundle {
  booking: AcctBooking
  load: FreightLoad | null
}

/** Dữ liệu POD + ghi nhận cước của một chuyến (tải tại trang chi tiết, panel dùng chung). */
interface TripDocsData {
  pods: PodRecord[]
  record: FreightRecordRow | null
  latest: PodRecord | null
  urls: Map<string, string>
}

type DetailTab = 'events' | 'docs' | 'location' | 'review'

const FILTER_TABS: { id: BookingFilterGroup | 'all'; label: string }[] = [
  { id: 'canxuly', label: 'Cần xử lý' },
  { id: 'dangchay', label: 'Đang chạy' },
  { id: 'hoanthanh', label: 'Hoàn thành' },
  { id: 'dahuy', label: 'Đã huỷ' },
  { id: 'all', label: 'Tất cả' },
]

const EMPTY_GROUP_TEXT: Record<BookingFilterGroup | 'all', string> = {
  canxuly: 'Không có chuyến nào đang chờ bạn xử lý.',
  dangchay: 'Không có chuyến nào đang chạy.',
  hoanthanh: 'Chưa có chuyến nào hoàn thành.',
  dahuy: 'Không có chuyến nào đã huỷ / bị từ chối.',
  all: 'Chưa có chuyến nào.',
}

/**
 * Tab "Chuyến của tôi" (UI v2): danh sách CHỈ chứa chuyến của THỰC THỂ
 * đang chọn (Chủ hàng hoặc Nhà xe — phía còn lại không hiện ở đây), lọc
 * theo nhóm trạng thái, thẻ gọn một hành động chính; mọi khối nặng
 * (POD/cước/GPS/đánh giá) nằm trong trang chi tiết 4 tab con.
 */
export default function BookingsTab({
  ctx,
  entity,
  onAnyChange,
}: {
  ctx: FreightCtx
  entity: FreightEntity
  onAnyChange?: () => void
}) {
  const [groupSel, setGroupSel] = useState<BookingFilterGroup | 'all' | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detailTab, setDetailTab] = useState<DetailTab>('events')
  const data = useLoad(
    () =>
      wrap(
        (async () => {
          const driverCarrierIds = await listMyDriverCarrierIds(ctx.me).catch(() => [] as string[])
          const [asShipper, asCarrier, asDriver, directory, myVehicles, myDrivers] = await Promise.all([
            listBookingsAsShipperAcct(ctx.me),
            listBookingsAsCarrierAcct(ctx.me),
            listBookingsAsDriverAcct(driverCarrierIds),
            listAccountDirectory(),
            listMyVehicles(ctx.me),
            listMyDrivers(ctx.me),
          ])
          const byId = new Map<string, AcctBooking>()
          for (const b of [...asShipper, ...asCarrier, ...asDriver]) byId.set(b.id, b)
          const all = [...byId.values()]
          // Xe/tài xế ĐÃ GÁN vào chuyến có thể thuộc ĐỐI TÁC (nhà xe khi
          // tôi là chủ hàng) — không có trong danh sách của tôi. Gom các
          // id còn thiếu rồi đọc một lần theo id (RLS cho phép: xe/tài
          // xế đã gán vào booking của mình thì đọc được).
          const haveV = new Set(myVehicles.map((v) => v.id))
          const haveD = new Set(myDrivers.map((d) => d.id))
          const missV = [...new Set(all.map((b) => b.my_vehicle_id).filter((x): x is string => !!x && !haveV.has(x)))]
          const missD = [...new Set(all.map((b) => b.my_driver_id).filter((x): x is string => !!x && !haveD.has(x)))]
          const [extraVehicles, extraDrivers] = await Promise.all([
            listVehiclesByIds(missV).catch(() => [] as MyVehicle[]),
            listDriversByIds(missD).catch(() => [] as MyDriver[]),
          ])
          const vehicles = [...myVehicles, ...extraVehicles]
          const drivers = [...myDrivers, ...extraDrivers]
          const loadIds = [...new Set(all.map((b) => b.load_id))]
          const loads = new Map<string, FreightLoad | null>()
          await Promise.all(
            loadIds.map(async (id) => {
              loads.set(id, await getLoadById(id).catch(() => null))
            }),
          )
          // POD gần nhất + trạng thái cước cho các chuyến ở nhóm trạng
          // thái đóng chuyến: cần cho nhóm lọc "Cần xử lý" (DELIVERED chờ
          // xác nhận POD) và cho gate nút Hoàn thành ngay trên thẻ gọn.
          const podStatusById = new Map<string, PodStatus | null>()
          const recordPaymentById = new Map<string, PaymentStatus | null>()
          await Promise.all(
            all
              .filter((b) => b.status === 'DELIVERED' || b.status === 'POD_CONFIRMED' || b.status === 'DISPUTED')
              .map(async (b) => {
                const [pods, rec] = await Promise.all([
                  listPods(b.id).catch(() => [] as PodRecord[]),
                  getFreightRecord(b.id).catch(() => null),
                ])
                podStatusById.set(b.id, latestPod(pods)?.status ?? null)
                recordPaymentById.set(b.id, rec?.payment_status ?? null)
              }),
          )
          const bundles: BookingBundle[] = all.map((booking) => ({ booking, load: loads.get(booking.load_id) ?? null }))
          return { bundles, directory, myVehicles, myDrivers, vehicles, drivers, driverCarrierIds, podStatusById, recordPaymentById }
        })(),
      ),
    [ctx.me],
  )
  if (data.error) return <Notice kind="error">{data.error}</Notice>
  if (!data.data) return <p className="text-slate-600">Đang tải chuyến…</p>
  const { bundles, directory, myVehicles, myDrivers, vehicles, drivers, driverCarrierIds, podStatusById, recordPaymentById } = data.data
  const profileOf = (accountId: string | null) =>
    (accountId && directory.find((p) => p.account_id === accountId)) || null
  const sideOf = (b: AcctBooking): BookingSide | null =>
    accountActorSide(ctx.me, b.shipper_account_id, b.carrier_account_id, driverCarrierIds)
  const reloadAll = () => {
    data.reload()
    onAnyChange?.()
  }

  // Chỉ chuyến của THỰC THỂ đang chọn: Chủ hàng -> chuyến mình là chủ
  // hàng; Nhà xe -> chuyến mình là nhà xe / tài xế liên kết.
  const mine =
    entity === 'SHIPPER'
      ? bundles.filter((x) => x.booking.shipper_account_id === ctx.me)
      : bundles.filter((x) => x.booking.shipper_account_id !== ctx.me)
  const fallbackSide: BookingSide = entity === 'SHIPPER' ? 'SHIPPER' : 'CARRIER'
  const groupOf = (x: BookingBundle): BookingFilterGroup =>
    bookingFilterGroup(x.booking.status, sideOf(x.booking) ?? fallbackSide, podStatusById.get(x.booking.id) ?? null)
  const counts: Record<BookingFilterGroup, number> = { canxuly: 0, dangchay: 0, hoanthanh: 0, dahuy: 0 }
  for (const x of mine) counts[groupOf(x)] += 1
  const activeGroup: BookingFilterGroup | 'all' = groupSel ?? (counts.canxuly > 0 ? 'canxuly' : 'dangchay')
  const visible = activeGroup === 'all' ? mine : mine.filter((x) => groupOf(x) === activeGroup)

  const selected = selectedId ? mine.find((x) => x.booking.id === selectedId) : undefined
  if (selected) {
    const b = selected.booking
    const asShipper = b.shipper_account_id === ctx.me
    return (
      <BookingDetail
        ctx={ctx}
        bundle={selected}
        side={sideOf(b) ?? fallbackSide}
        counterparty={profileOf(asShipper ? b.carrier_account_id : b.shipper_account_id)}
        counterpartyFallbackId={asShipper ? b.carrier_account_id : b.shipper_account_id}
        counterpartyLabel={asShipper ? 'Nhà xe' : 'Chủ hàng'}
        vehicles={vehicles}
        drivers={drivers}
        myVehicles={myVehicles}
        myDrivers={myDrivers}
        onChanged={reloadAll}
        onBack={() => setSelectedId(null)}
        initialTab={detailTab}
      />
    )
  }

  return (
    <div className="space-y-4">
      <SelfDeclaredNote />
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Lọc chuyến theo trạng thái">
        {FILTER_TABS.map((t) => {
          const n = t.id === 'all' ? mine.length : counts[t.id]
          const active = activeGroup === t.id
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setGroupSel(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm ${
                active
                  ? 'border-slate-900 bg-slate-900 font-semibold text-white'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {t.label}
              {t.id === 'canxuly' && n > 0 ? (
                <span className="rounded-full bg-red-600 px-1.5 text-[11px] font-bold text-white">{n}</span>
              ) : (
                <span className={active ? 'font-semibold text-white/75' : 'font-semibold text-slate-400'}>· {n}</span>
              )}
            </button>
          )
        })}
      </div>
      {visible.length === 0 && <p className="text-slate-600">{EMPTY_GROUP_TEXT[activeGroup]}</p>}
      <div className="space-y-3">
        {visible.map((x) => {
          const b = x.booking
          const asShipper = b.shipper_account_id === ctx.me
          return (
            <BookingCompactCard
              key={b.id}
              bundle={x}
              side={sideOf(b) ?? fallbackSide}
              counterparty={profileOf(asShipper ? b.carrier_account_id : b.shipper_account_id)}
              counterpartyFallbackId={asShipper ? b.carrier_account_id : b.shipper_account_id}
              counterpartyLabel={asShipper ? 'Nhà xe' : 'Chủ hàng'}
              vehicles={vehicles}
              drivers={drivers}
              podStatus={podStatusById.get(b.id) ?? null}
              recordPaymentStatus={recordPaymentById.get(b.id) ?? null}
              onChanged={reloadAll}
              onOpenDetail={(tab) => {
                setDetailTab(tab)
                setSelectedId(b.id)
              }}
            />
          )
        })}
      </div>
    </div>
  )
}

/**
 * Dòng "bước tiếp theo" ngắn trên thẻ gọn — suy từ trạng thái + phía +
 * POD. Với các trạng thái đã kết thúc (UI-6), kèm mốc thời gian gần
 * nhất của chuyến (`stamp`, đã định dạng sẵn) thay cho câu cụt lủn:
 * "✓ Đã hoàn thành · {giờ}", "Đã huỷ · {giờ}", "Đã từ chối · {giờ}".
 */
function nextStepText(
  status: BookingStatus,
  side: BookingSide,
  podStatus: PodStatus | null,
  stamp?: string | null,
): string {
  switch (status) {
    case 'PENDING_CONFIRM':
      return side === 'CARRIER' ? 'Chờ bạn xác nhận chỉ định này.' : 'Đang chờ nhà xe xác nhận chỉ định.'
    case 'BOOKED':
      return side === 'SHIPPER' ? 'Đã chốt — chờ nhà xe đến lấy hàng.' : 'Bước tiếp: báo đã đến điểm lấy hàng.'
    case 'ARRIVED_PICKUP':
      return 'Xe đã đến điểm lấy — chờ xác nhận đã lấy hàng.'
    case 'PICKED_UP':
      return side === 'SHIPPER' ? 'Đã lấy hàng — chờ nhà xe bắt đầu giao.' : 'Bước tiếp: bắt đầu giao hàng.'
    case 'IN_TRANSIT':
      return side === 'SHIPPER' ? 'Đang giao — chờ nhà xe cập nhật.' : 'Bước tiếp: báo đã đến điểm giao.'
    case 'ARRIVED_DELIVERY':
      return side === 'SHIPPER' ? 'Xe đã đến điểm giao — chờ giao hàng.' : 'Bước tiếp: xác nhận đã giao hàng.'
    case 'DELIVERED':
      if (podStatus === 'SUBMITTED')
        return side === 'SHIPPER' ? 'Nhà xe đã nộp POD — chờ bạn xác nhận.' : 'Đã nộp POD — chờ chủ hàng xác nhận.'
      return side === 'SHIPPER' ? 'Đã giao hàng — bạn có thể hoàn thành chuyến.' : 'Đã giao hàng — chờ chủ hàng hoàn thành chuyến.'
    case 'POD_CONFIRMED':
      return side === 'SHIPPER' ? 'POD đã xác nhận — bấm Hoàn thành để đóng chuyến.' : 'POD đã được xác nhận — chờ chủ hàng hoàn thành.'
    case 'DISPUTED':
      return 'Hai bên tự trao đổi để xử lý điểm chưa khớp.'
    case 'COMPLETED':
      return stamp ? `✓ Đã hoàn thành · ${stamp}` : 'Chuyến đã hoàn thành.'
    case 'CANCELLED':
      return stamp ? `Đã huỷ · ${stamp}` : 'Chuyến đã huỷ.'
    case 'DECLINED':
      return stamp ? `Đã từ chối · ${stamp}` : 'Nhà xe đã từ chối chỉ định.'
  }
}

/** Pill SĐT bấm gọi (tel:) trên thẻ gọn (UI-6) — dùng cho cả đối tác và tài xế. */
const TEL_PILL_CLASS =
  'inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-700'

const COMPLETE_BLOCK_TEXT: Record<CompletionBlock, string> = {
  pod_not_confirmed: 'Cần xác nhận POD trong tab “POD & Cước” của chi tiết chuyến trước khi hoàn thành.',
  record_disputed: 'Ghi nhận cước đang tranh chấp — hai bên cần chốt lại trước khi hoàn thành.',
}

/**
 * Thẻ chuyến GỌN trong danh sách (UI v2): tối đa ~4 dòng — mã + chip
 * trạng thái có màu + giá; tuyến; đối tác/xe/tài xế; dòng bước tiếp theo
 * + đúng MỘT nút hành động chính + nút Chi tiết. Hành động nhanh chạy
 * không ghi chú (ghi chú nhập ở trang chi tiết).
 */
function BookingCompactCard({
  bundle,
  side,
  counterparty,
  counterpartyFallbackId,
  counterpartyLabel,
  vehicles,
  drivers,
  podStatus,
  recordPaymentStatus,
  onChanged,
  onOpenDetail,
}: {
  bundle: BookingBundle
  side: BookingSide
  counterparty: AccountProfile | null
  counterpartyFallbackId: string | null
  counterpartyLabel: string
  vehicles: MyVehicle[]
  drivers: MyDriver[]
  podStatus: PodStatus | null
  recordPaymentStatus: PaymentStatus | null
  onChanged: () => void
  onOpenDetail: (tab: DetailTab) => void
}) {
  const b = bundle.booking
  const load = bundle.load
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const selfHaul = !!b.shipper_account_id && b.shipper_account_id === b.carrier_account_id
  const vehicle = vehicles.find((v) => v.id === b.my_vehicle_id)
  const driver = drivers.find((d) => d.id === b.my_driver_id)
  const counterpartyName = counterparty?.display_name || (counterpartyFallbackId ? counterpartyFallbackId.slice(0, 8) : '—')
  const actions = bookingActionsFor(b.status, side)
  const podPendingConfirm = b.status === 'DELIVERED' && side === 'SHIPPER' && podStatus === 'SUBMITTED'
  const firstAction = actions[0] ?? null
  const completeBlock: CompletionBlock | null =
    firstAction?.to === 'COMPLETED' ? completionBlockReason(podStatus, recordPaymentStatus) : null
  // Mốc thời gian gần nhất của chuyến cho dòng trạng thái kết thúc
  // (UI-6): ưu tiên updated_at, rồi giờ giao thực tế, rồi giờ tạo.
  const stamp = fmtDateTime(b.updated_at || b.delivered_at_actual || b.created_at)

  async function act(to: BookingStatus) {
    setErr('')
    if (to === 'CANCELLED') {
      const reason = await promptText('Huỷ chuyến bắt buộc ghi lý do:')
      if (reason === null) return
      if (!reason.trim()) {
        setErr('Huỷ chuyến bắt buộc ghi lý do.')
        return
      }
      setBusy(true)
      try {
        await cancelBookingAcct(b.id, reason.trim())
        onChanged()
      } catch (e) {
        setErr(freightAcctErrText(e))
      } finally {
        setBusy(false)
      }
      return
    }
    setBusy(true)
    try {
      if (b.status === 'PENDING_CONFIRM' && to === 'BOOKED') await respondBookingAcct(b.id, true, null)
      else if (b.status === 'PENDING_CONFIRM' && to === 'DECLINED') await respondBookingAcct(b.id, false, null)
      else if (to === 'COMPLETED') await completeBooking(b.id, null)
      else await advanceBookingAcct(b.id, to, null)
      onChanged()
    } catch (e) {
      setErr(freightAcctErrText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={`space-y-1.5 ${CARD_CLASS}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{b.code}</span>
        <BookingStatusChip status={b.status} />
        {selfHaul && <span className="text-slate-500">(tự vận chuyển)</span>}
        {b.price_agreed != null && (
          <span className="ml-auto font-bold text-green-700">Giá chốt {fmtMoney(b.price_agreed)}</span>
        )}
      </div>
      {load ? (
        <p className="text-[15.5px] font-semibold text-slate-800">
          {formatRouteLine(load.pickup_province, load.pickup_address, load.delivery_province, load.delivery_address)}
          <span className="font-normal text-slate-600"> · {load.goods_desc}</span>
        </p>
      ) : (
        <p className="text-slate-500">Không đọc được thông tin tải của chuyến này.</p>
      )}
      <BookingProgress status={b.status} />
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-600">
        <FeedAvatar name={counterpartyName} small />
        <span>
          {counterpartyLabel}: <span className="font-medium text-slate-800">{counterpartyName}</span>
        </span>
        {counterparty?.contact_phone && (
          <a className={TEL_PILL_CLASS} href={`tel:${counterparty.contact_phone.replace(/\s/g, '')}`}>
            ☎ {counterparty.contact_phone}
          </a>
        )}
      </div>
      {selfHaul ? (
        <p className="text-slate-400">Tự vận chuyển bằng xe của đơn vị</p>
      ) : b.my_vehicle_id || b.my_driver_id ? (
        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-slate-600">
          <span>
            🚚 {vehicle?.plate ?? '—'} · 👤 {driver?.full_name ?? '—'}
          </span>
          {driver?.phone && (
            <a className={TEL_PILL_CLASS} href={`tel:${driver.phone.replace(/\s/g, '')}`}>
              ☎ {driver.phone}
            </a>
          )}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <span className="text-slate-500">{nextStepText(b.status, side, podStatus, stamp)}</span>
        <span className="ml-auto flex flex-wrap gap-2">
          {podPendingConfirm ? (
            <Button kind="primary" className={GREEN_BTN} onClick={() => onOpenDetail('docs')}>
              Xem &amp; xác nhận POD
            </Button>
          ) : firstAction ? (
            firstAction.to === 'COMPLETED' && completeBlock ? (
              <Button kind="primary" className={GREEN_BTN} disabled>
                Hoàn thành chuyến
              </Button>
            ) : (
              <Button
                kind={firstAction.to === 'CANCELLED' || firstAction.to === 'DECLINED' ? 'danger' : 'primary'}
                className={firstAction.to === 'CANCELLED' || firstAction.to === 'DECLINED' ? '' : GREEN_BTN}
                disabled={busy}
                onClick={() => act(firstAction.to)}
              >
                {firstAction.label}
              </Button>
            )
          ) : null}
          <Button kind="secondary" onClick={() => onOpenDetail('events')}>
            Chi tiết
          </Button>
        </span>
      </div>
      {firstAction?.to === 'COMPLETED' && completeBlock && <p className="text-amber-700">{COMPLETE_BLOCK_TEXT[completeBlock]}</p>}
      {b.status === 'CANCELLED' && b.cancel_reason && <p className="text-slate-600">Lý do huỷ: {b.cancel_reason}</p>}
      {err && <Notice kind="error">{err}</Notice>}
    </div>
  )
}

const EVENT_LABELS: Record<string, string> = {
  ASSIGNED: 'Chủ hàng chỉ định nhà xe',
  ACCEPTED: 'Nhà xe chấp nhận chuyến',
  DECLINED: 'Nhà xe từ chối chuyến',
  VEHICLE_DRIVER_ASSIGNED: 'Đã gán xe / tài xế',
  CREATED: 'Tạo chuyến',
  NOTE: 'Ghi chú',
  POD_SUBMITTED: 'Đã nộp POD',
  POD_CONFIRMED: 'Chủ hàng xác nhận POD',
  POD_REJECTED: 'Chủ hàng phản hồi POD',
  ISSUE_OPENED: 'Mở tranh chấp (hai bên tự xử lý)',
  EXTRA_FEE_PROPOSED: 'Đề xuất phụ phí',
  EXTRA_FEE_CONFIRMED: 'Xác nhận phụ phí',
  EXTRA_FEE_REMOVED: 'Rút phụ phí',
  PAID_MARKED: 'Đánh dấu đã thanh toán ngoài app',
  PAYMENT_CONFIRMED: 'Xác nhận thanh toán ngoài app',
  RECORD_DISPUTED: 'Gắn cờ tranh chấp cước',
}

function eventLabel(e: BookingEvent): string {
  if (e.event_type in BOOKING_STATUS_LABELS) return BOOKING_STATUS_LABELS[e.event_type as BookingStatus]
  return EVENT_LABELS[e.event_type] ?? e.event_type
}

/**
 * Trang CHI TIẾT chuyến (UI v2): header đầy đủ + hàng nút hành động
 * trạng thái + 4 tab con — Diễn biến (timeline sự kiện thật từ
 * freight_booking_events qua listBookingEvents), POD & Cước (nguyên
 * TripDocsPanel T3), Vị trí (nguyên TripLocationPanel T4), Đánh giá
 * (nguyên BookingReviewBlock T4, chỉ có nội dung khi COMPLETED).
 */
function BookingDetail({
  ctx,
  bundle,
  side,
  counterparty,
  counterpartyFallbackId,
  counterpartyLabel,
  vehicles,
  drivers,
  myVehicles,
  myDrivers,
  onChanged,
  onBack,
  initialTab,
}: {
  ctx: FreightCtx
  bundle: BookingBundle
  side: BookingSide
  counterparty: AccountProfile | null
  counterpartyFallbackId: string | null
  counterpartyLabel: string
  /** Xe/tài xế tra được cho chuyến này: của tôi + của đối tác đã gán vào chuyến. */
  vehicles: MyVehicle[]
  drivers: MyDriver[]
  myVehicles: MyVehicle[]
  myDrivers: MyDriver[]
  onChanged: () => void
  onBack: () => void
  initialTab: DetailTab
}) {
  const b = bundle.booking
  const load = bundle.load
  const [note, setNote] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [tab, setTab] = useState<DetailTab>(initialTab)
  const [vdOpen, setVdOpen] = useState(false)
  const events = useLoad(
    async () => (tab === 'events' ? wrap(listBookingEvents(b.id)) : ([] as BookingEvent[])),
    [tab, b.id],
  )

  const actions = bookingActionsFor(b.status, side)
  const selfHaul = !!b.shipper_account_id && b.shipper_account_id === b.carrier_account_id

  // POD + ghi nhận cước tải ngay tại thẻ (panel bên dưới dùng chung dữ
  // liệu này) để gate nút "Hoàn thành chuyến": bị chặn thì disable nút
  // và hiện lý do tiếng Việt ngay cạnh, thay vì bấm rồi mới nhận lỗi
  // pod_not_confirmed / record_disputed từ RPC.
  const [docsKey, setDocsKey] = useState(0)
  const docs = useLoad(
    () =>
      wrap(
        (async () => {
          const pods = await listPods(b.id)
          const record = await getFreightRecord(b.id).catch(() => null)
          const latest = latestPod(pods)
          const urls = latest ? await podPhotoUrls(latest.photos).catch(() => new Map<string, string>()) : new Map<string, string>()
          return { pods, record, latest, urls }
        })(),
      ),
    [b.id, docsKey],
  )
  const refreshDocs = () => {
    setDocsKey((k) => k + 1)
    onChanged()
  }
  const completeBlock: CompletionBlock | null = docs.data
    ? completionBlockReason(docs.data.latest?.status ?? null, docs.data.record?.payment_status ?? null)
    : null
  const canComplete =
    !!docs.data &&
    canCompleteBooking(b.status, side, docs.data.latest?.status ?? null, docs.data.record?.payment_status ?? null)
  // Gán xe/tài xế CỦA TÔI: chỉ phía nhà xe (tài khoản carrier là tôi,
  // gồm cả tự vận chuyển) — phía tài xế liên kết không gán thay được.
  const canAssignVD = (b.status === 'BOOKED' || b.status === 'ARRIVED_PICKUP') && (side === 'CARRIER' || selfHaul)
  const vehicle = vehicles.find((v) => v.id === b.my_vehicle_id)
  const driver = drivers.find((d) => d.id === b.my_driver_id)
  const counterpartyName = counterparty?.display_name || (counterpartyFallbackId ? counterpartyFallbackId.slice(0, 8) : '—')

  async function act(to: BookingStatus) {
    setErr('')
    if (to === 'CANCELLED') {
      const reason = await promptText('Huỷ chuyến bắt buộc ghi lý do:')
      if (reason === null) return
      if (!reason.trim()) {
        setErr('Huỷ chuyến bắt buộc ghi lý do.')
        return
      }
      setBusy(true)
      try {
        await cancelBookingAcct(b.id, reason.trim())
        onChanged()
      } catch (e) {
        setErr(freightAcctErrText(e))
      } finally {
        setBusy(false)
      }
      return
    }
    setBusy(true)
    try {
      if (b.status === 'PENDING_CONFIRM' && to === 'BOOKED') await respondBookingAcct(b.id, true, strOrNull(note))
      else if (b.status === 'PENDING_CONFIRM' && to === 'DECLINED') await respondBookingAcct(b.id, false, strOrNull(note))
      // Hoàn thành đi qua cổng T3 (guard POD/cước trong RPC).
      else if (to === 'COMPLETED') await completeBooking(b.id, strOrNull(note))
      else await advanceBookingAcct(b.id, to, strOrNull(note))
      setNote('')
      onChanged()
    } catch (e) {
      setErr(freightAcctErrText(e))
    } finally {
      setBusy(false)
    }
  }

  const DETAIL_TABS: { id: DetailTab; label: string }[] = [
    { id: 'events', label: 'Diễn biến' },
    { id: 'docs', label: 'POD & Cước' },
    { id: 'location', label: 'Vị trí' },
    { id: 'review', label: 'Đánh giá' },
  ]

  return (
    <div className="space-y-3">
      <div>
        <Button kind="secondary" onClick={onBack}>← Quay lại danh sách</Button>
      </div>
      <div className={`${CARD_CLASS} space-y-2`}>
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="text-lg font-semibold">{b.code}</span>
        <BookingStatusChip status={b.status} />
        {b.price_agreed != null && <span className="font-bold text-green-700">Giá chốt {fmtMoney(b.price_agreed)}</span>}
        <span className="text-slate-600">
          {counterpartyLabel}: <span className="font-medium text-slate-800">{counterpartyName}</span>
          {counterparty?.contact_phone && (
            <>
              {' · '}
              <a className="underline" href={`tel:${counterparty.contact_phone.replace(/\s/g, '')}`}>
                {counterparty.contact_phone}
              </a>
            </>
          )}
        </span>
        {selfHaul && <span className="text-slate-500">(tự vận chuyển)</span>}
        {side === 'DRIVER' && <span className="text-slate-500">(bạn là tài xế của chuyến này)</span>}
      </div>
      {load && (
        <p className="text-[15.5px] font-semibold text-slate-800">
          {formatRouteLine(load.pickup_province, load.pickup_address, load.delivery_province, load.delivery_address)}
        </p>
      )}
      {load ? (
        <p className="text-slate-600">
          {load.goods_desc} · Lấy: {load.pickup_address ?? load.pickup_province ?? '—'} → Giao: {load.delivery_address ?? load.delivery_province ?? '—'}
          {load.delivery_contact_phone ? ` · Người nhận: ${load.delivery_contact_name ?? ''} ${load.delivery_contact_phone}` : ''}
          {load.pickup_window_from ? ` · Lấy từ ${fmtDateTime(load.pickup_window_from)}` : ''}
        </p>
      ) : (
        <p className="text-slate-500">Không đọc được thông tin tải của chuyến này.</p>
      )}
      {(b.my_vehicle_id || b.my_driver_id || b.vehicle_id || b.driver_id) && (
        <p className="text-slate-600">
          Xe: {vehicle?.plate ?? (b.my_vehicle_id || b.vehicle_id ? '—' : 'chưa gán')}
          {vehicle ? ` · ${vehicle.vehicle_type}` : ''}
          {vehicle?.payload_kg != null ? ` · Tải trọng ${new Intl.NumberFormat('vi-VN').format(vehicle.payload_kg)} kg` : ''}
          {vehicle ? ` · Đăng kiểm đến ${fmtDate(vehicle.inspection_expires_at)}` : ''} · Tài xế:{' '}
          {driver?.full_name ?? (b.my_driver_id || b.driver_id ? '—' : 'chưa gán')}
          {driver?.phone && (
            <>
              {' · '}
              <a className="underline" href={`tel:${driver.phone.replace(/\s/g, '')}`}>
                {driver.phone}
              </a>
            </>
          )}
        </p>
      )}
      {b.status === 'CANCELLED' && b.cancel_reason && <p className="text-slate-600">Lý do huỷ: {b.cancel_reason}</p>}
      <BookingProgress status={b.status} full />
      {err && <Notice kind="error">{err}</Notice>}

      {canAssignVD && (
        <div>
          <Button kind="secondary" onClick={() => setVdOpen(true)}>Gán xe / tài xế</Button>
        </div>
      )}
      {vdOpen && (
        <AssignVehicleDriverDialog
          booking={b}
          vehicles={myVehicles}
          drivers={myDrivers}
          onClose={() => setVdOpen(false)}
          onSaved={() => {
            setVdOpen(false)
            onChanged()
          }}
        />
      )}

      {actions.length > 0 && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-52 flex-1">
            <Field label="Ghi chú cho mốc này">
              <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </div>
          {actions.map((a) => (
            <Button
              key={a.to}
              kind={a.to === 'CANCELLED' || a.to === 'DECLINED' ? 'danger' : 'primary'}
              className={a.to === 'CANCELLED' || a.to === 'DECLINED' ? '' : GREEN_BTN}
              onClick={() => act(a.to)}
              disabled={busy || (a.to === 'COMPLETED' && !canComplete)}
            >
              {a.label}
            </Button>
          ))}
        </div>
      )}
      {actions.some((a) => a.to === 'COMPLETED') && completeBlock && (
        <p className="text-amber-700">{COMPLETE_BLOCK_TEXT[completeBlock]}</p>
      )}
      {actions.some((a) => a.to === 'COMPLETED') && !completeBlock && !docs.data && (
        <p className="text-slate-500">Đang kiểm tra POD / ghi nhận cước trước khi cho hoàn thành…</p>
      )}
      {b.status === 'PENDING_CONFIRM' && side === 'SHIPPER' && (
        <p className="text-slate-500">Đang chờ nhà xe xác nhận. Muốn rút chỉ định: huỷ tải ở mục “Sàn”.</p>
      )}
      </div>

      <div className="flex flex-wrap gap-1 border-b-2 border-slate-200" role="tablist" aria-label="Chi tiết chuyến">
        {DETAIL_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            aria-pressed={tab === t.id}
            className={`-mb-[2px] border-b-2 px-3 py-2 text-[15px] ${
              tab === t.id
                ? 'border-[#367858] font-semibold text-[#367858]'
                : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'events' && (
        <div className={`${CARD_CLASS} space-y-1`}>
          {events.loading && <p className="text-slate-500">Đang tải sự kiện…</p>}
          {events.error && <Notice kind="error">{events.error}</Notice>}
          {events.data?.length === 0 && <p className="text-slate-500">Chưa có sự kiện nào.</p>}
          {events.data?.map((e) => (
            <p key={e.id} className="text-slate-600">
              <span className="font-medium text-slate-800">{eventLabel(e)}</span> · {fmtDateTime(e.created_at)}
              {e.actor_side ? ` · phía ${e.actor_side === 'SHIPPER' ? 'chủ hàng' : e.actor_side === 'DRIVER' ? 'tài xế' : 'nhà xe'}` : ''}
              {e.note ? ` · ${e.note}` : ''}
            </p>
          ))}
        </div>
      )}

      {tab === 'docs' && (
        <TripDocsPanel ctx={ctx} booking={b} side={side} selfHaul={selfHaul} docs={docs} onDocsChanged={refreshDocs} />
      )}

      {tab === 'location' && (
        <div className="space-y-2">
          {!isTripRunningForLocation(b.status) && (
            <p className="text-slate-500">
              Chia sẻ vị trí chỉ bật được khi chuyến đang chạy (đã lấy hàng / đang giao). Nếu nhà xe / tài xế đã
              từng chia sẻ, các điểm vị trí đã ghi sẽ hiện ở panel bên dưới.
            </p>
          )}
          <TripLocationPanel booking={b} side={side} selfHaul={selfHaul} />
        </div>
      )}

      {tab === 'review' &&
        (b.status === 'COMPLETED' && (side === 'SHIPPER' || side === 'CARRIER') ? (
          <BookingReviewBlock ctx={ctx} booking={b} counterpartyName={counterpartyName} />
        ) : (
          <p className="text-slate-600">
            Đánh giá chỉ mở sau khi chuyến hoàn thành — khi đó hai phía đánh giá lẫn nhau, hiển thị tham khảo trên
            hồ sơ đối tác.
          </p>
        ))}
    </div>
  )
}

function AssignVehicleDriverDialog({
  booking,
  vehicles,
  drivers,
  onClose,
  onSaved,
}: {
  booking: AcctBooking
  vehicles: MyVehicle[]
  drivers: MyDriver[]
  onClose: () => void
  onSaved: () => void
}) {
  const [vehicleId, setVehicleId] = useState(booking.my_vehicle_id ?? '')
  const [driverId, setDriverId] = useState(booking.my_driver_id ?? '')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit() {
    setBusy(true)
    setErr('')
    try {
      await assignMyVehicleDriver(booking.id, vehicleId || null, driverId || null)
      onSaved()
    } catch (e) {
      setErr(freightAcctErrText(e))
      setBusy(false)
    }
  }

  return (
    <FormDialog title={`Gán xe / tài xế — chuyến ${booking.code}`} onClose={onClose} onSubmit={submit} submitText="Lưu gán" busy={busy} error={err}>
      <Field label="Xe của tôi chạy chuyến này">
        <select className={inputClass} value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
          <option value="">— Chưa gán —</option>
          {vehicles.filter((v) => v.active).map((v) => (
            <option key={v.id} value={v.id}>
              {v.plate} · {v.vehicle_type} · Đăng kiểm đến {fmtDate(v.inspection_expires_at)}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Tài xế của tôi">
        <select className={inputClass} value={driverId} onChange={(e) => setDriverId(e.target.value)}>
          <option value="">— Chưa gán —</option>
          {drivers.filter((d) => d.active).map((d) => (
            <option key={d.id} value={d.id}>
              {d.full_name} · Hạn bằng đến {fmtDate(d.license_expires_at)}
            </option>
          ))}
        </select>
      </Field>
      <p className="text-slate-500">
        Các mốc hạn giấy tờ chỉ để hiển thị cho hai bên tự đánh giá — hệ thống không chặn việc gán hay chạy chuyến
        theo các mốc này.
      </p>
    </FormDialog>
  )
}

// ----- T3: POD + ghi nhận cước + link tracking (ba căn cứ cùng một chỗ) -----

function TripDocsPanel({
  ctx,
  booking,
  side,
  selfHaul,
  docs,
  onDocsChanged,
}: {
  ctx: FreightCtx
  booking: AcctBooking
  side: BookingSide
  selfHaul: boolean
  /** POD + cước do trang chi tiết tải (dùng chung với gate nút Hoàn thành). */
  docs: { data?: TripDocsData; error?: string; loading: boolean }
  onDocsChanged: () => void
}) {
  const b = booking
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [podOpen, setPodOpen] = useState(false)
  const [feeLabel, setFeeLabel] = useState('')
  const [feeAmount, setFeeAmount] = useState('')
  const [copied, setCopied] = useState(false)

  async function run(fn: () => Promise<unknown>) {
    setBusy(true)
    setErr('')
    try {
      await fn()
      onDocsChanged()
    } catch (e) {
      setErr(freightAcctErrText(e))
    } finally {
      setBusy(false)
    }
  }

  const latest = docs.data?.latest ?? null
  const record = docs.data?.record ?? null
  const canSubmit = canSubmitPod(b.status, latest?.status ?? null) && (side === 'CARRIER' || side === 'DRIVER' || selfHaul)
  const canRespond = canRespondPod(b.status, latest?.status ?? null) && side === 'SHIPPER'
  const link = b.tracking_token ? trackingUrl(b.tracking_token) : null

  async function doConfirmPod() {
    if (!(await confirmDialog('Xác nhận POD này? Chuyến sẽ sang trạng thái "Đã xác nhận POD" và có thể hoàn thành.', { okText: 'Xác nhận POD' }))) return
    void run(() => confirmPod(b.id))
  }

  async function doRejectPod() {
    const note = await promptText('Phản hồi POD — ghi rõ vấn đề (bắt buộc, để nhà xe biết và nộp lại):')
    if (note === null) return
    if (!note.trim()) {
      setErr('Phản hồi POD bắt buộc ghi lý do.')
      return
    }
    void run(() => rejectPod(b.id, note.trim()))
  }

  async function doDisputeRecord() {
    const note = await promptText('Gắn cờ tranh chấp cước — ghi rõ điểm chưa khớp (bắt buộc):')
    if (note === null) return
    if (!note.trim()) {
      setErr('Gắn cờ tranh chấp cước bắt buộc ghi lý do.')
      return
    }
    void run(() => disputeRecord(b.id, note.trim()))
  }

  async function copyLink() {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className={`${CARD_CLASS} space-y-3`}>
      {err && <Notice kind="error">{err}</Notice>}
      {docs.error && <Notice kind="error">{docs.error}</Notice>}
      {!docs.data && !docs.error && <p className="text-slate-500">Đang tải POD & cước…</p>}

      {/* Link tracking công khai cho khách nhận */}
      <div className="space-y-1">
        <h4 className="font-semibold">Link theo dõi cho khách nhận</h4>
        {link ? (
          <>
            <p className="break-all text-slate-600">{link}</p>
            <p className="text-slate-500">
              Hết hạn: {fmtDateTime(b.tracking_expires_at)} — khách mở link không cần đăng nhập, chỉ thấy trạng
              thái và các mốc, không thấy giá hay số điện thoại.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button kind="secondary" onClick={copyLink}>{copied ? 'Đã sao chép' : 'Sao chép link'}</Button>
              <Button
                kind="secondary"
                disabled={busy}
                onClick={() => void run(() => createTrackingLink(b.id))}
              >
                Tạo lại link (link cũ hết hiệu lực)
              </Button>
              <Button kind="danger" disabled={busy} onClick={() => void run(() => revokeTrackingLink(b.id))}>
                Thu hồi link
              </Button>
            </div>
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-slate-600">Chưa có link — tạo link để gửi khách nhận theo dõi chuyến (hạn 30 ngày).</p>
            <Button kind="secondary" disabled={busy} onClick={() => void run(() => createTrackingLink(b.id))}>
              Tạo link theo dõi
            </Button>
          </div>
        )}
      </div>

      {/* POD */}
      <div className="space-y-1 border-t border-slate-200 pt-3">
        <h4 className="font-semibold">Bằng chứng giao hàng (POD)</h4>
        {docs.data && !latest && <p className="text-slate-600">Chưa có POD nào cho chuyến này.</p>}
        {latest && (
          <div className="space-y-1">
            <p className="text-slate-600">
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${TONE_CLASSES[latest.status === 'CONFIRMED' ? 'green' : latest.status === 'REJECTED' ? 'red' : 'amber']}`}
              >
                {POD_STATUS_LABELS[latest.status]}
              </span>{' '}
              Người nhận: <span className="font-medium text-slate-800">{latest.receiver_name}</span> · Nộp lúc{' '}
              {fmtDateTime(latest.submitted_at)}
              {latest.packages_delivered != null ? ` · Số kiện đã giao: ${latest.packages_delivered}` : ''}
              {docs.data && docs.data.pods.length > 1 ? ` · (đã nộp ${docs.data.pods.length} lần)` : ''}
            </p>
            {latest.damage_note && <p className="text-slate-600">Ghi chú hư hỏng/thiếu: {latest.damage_note}</p>}
            {latest.status === 'REJECTED' && latest.response_note && (
              <p className="text-slate-600">Phản hồi của chủ hàng: {latest.response_note}</p>
            )}
            <div className="flex flex-wrap gap-2">
              {latest.photos.map((p) => {
                const url = docs.data?.urls.get(p)
                return url ? (
                  <a key={p} href={url} target="_blank" rel="noreferrer">
                    <img src={url} alt="Ảnh POD" className="h-20 w-20 rounded object-cover" />
                  </a>
                ) : (
                  <span key={p} className="text-slate-500">Ảnh không tải được</span>
                )
              })}
            </div>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {canSubmit && (
            <Button disabled={busy} onClick={() => setPodOpen(true)}>
              {latest ? 'Nộp lại POD' : 'Nộp POD'}
            </Button>
          )}
          {canRespond && (
            <>
              <Button disabled={busy} onClick={doConfirmPod}>Xác nhận POD</Button>
              <Button kind="danger" disabled={busy} onClick={doRejectPod}>Phản hồi POD</Button>
            </>
          )}
        </div>
        {podOpen && (
          <PodSubmitDialog
            booking={b}
            onClose={() => setPodOpen(false)}
            onSaved={() => {
              setPodOpen(false)
              onDocsChanged()
            }}
          />
        )}
      </div>

      {/* Ghi nhận cước */}
      <div className="space-y-2 border-t border-slate-200 pt-3">
        <h4 className="font-semibold">Ghi nhận cước</h4>
        <p className="text-slate-500">
          Ba căn cứ đối chiếu cùng một chỗ: giá chốt {fmtMoney(b.price_agreed)} (đầu thẻ chuyến) ↔ dòng sự kiện ↔
          POD ở trên. Hệ thống chỉ ghi nhận — phụ phí chỉ vào tổng khi phía còn lại xác nhận, thanh toán diễn ra
          ngoài app.
        </p>
        {docs.data && !record && (
          <Button kind="secondary" disabled={busy} onClick={() => void run(() => getOrCreateFreightRecord(b.id))}>
            Mở ghi nhận cước
          </Button>
        )}
        {record && (
          <div className="space-y-2">
            <p className="text-slate-600">
              Giá chốt (snapshot): {fmtMoney(record.price_agreed)} · Tổng cuối ghi nhận:{' '}
              <span className="font-semibold text-slate-800">{fmtMoney(record.final_amount)}</span>
              {computeFinalAmount(record.price_agreed, record.extra_fees) !== Number(record.final_amount) &&
                ' (đang đồng bộ lại…)'}
            </p>
            {record.extra_fees.length === 0 && <p className="text-slate-500">Chưa có khoản phụ phí nào.</p>}
            {record.extra_fees.map((f, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2 text-slate-600">
                <span>
                  {f.label}: <span className="font-medium text-slate-800">{fmtMoney(f.amount)}</span> · đề xuất bởi{' '}
                  {f.proposed_by === ctx.me ? 'tôi' : 'đối tác'} ·{' '}
                  {f.confirmed_by ? `đã xác nhận bởi ${f.confirmed_by === ctx.me ? 'tôi' : 'đối tác'}` : 'chờ xác nhận'}
                </span>
                {canConfirmFee(f, ctx.me) && (
                  <Button kind="secondary" disabled={busy} onClick={() => void run(() => confirmExtraFee(b.id, i))}>
                    Xác nhận khoản này
                  </Button>
                )}
                {canRemoveFee(f, ctx.me) && (
                  <Button kind="secondary" disabled={busy} onClick={() => void run(() => removeExtraFee(b.id, i))}>
                    Rút khoản này
                  </Button>
                )}
              </div>
            ))}
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-40 flex-1">
                <Field label="Tên khoản phụ phí (vd: chờ hàng, bốc xếp)">
                  <input className={inputClass} value={feeLabel} onChange={(e) => setFeeLabel(e.target.value)} />
                </Field>
              </div>
              <div className="w-36">
                <Field label="Số tiền (đ)">
                  <input
                    className={inputClass}
                    inputMode="numeric"
                    value={feeAmount}
                    onChange={(e) => setFeeAmount(e.target.value)}
                  />
                </Field>
              </div>
              <Button
                disabled={busy || !feeLabel.trim() || !(Number(feeAmount) > 0)}
                onClick={() =>
                  void run(async () => {
                    await proposeExtraFee(b.id, feeLabel.trim(), Number(feeAmount))
                    setFeeLabel('')
                    setFeeAmount('')
                  })
                }
              >
                Đề xuất phụ phí
              </Button>
            </div>
            <p className="text-slate-600">
              Thanh toán: <span className="font-medium text-slate-800">{PAYMENT_STATUS_LABELS[record.payment_status]}</span>
              {record.marked_paid_by
                ? ` · ${record.marked_paid_by === ctx.me ? 'Tôi' : 'Đối tác'} đã đánh dấu lúc ${fmtDateTime(record.marked_paid_at)}`
                : ''}
              {record.confirmed_by
                ? ` · ${record.confirmed_by === ctx.me ? 'Tôi' : 'Đối tác'} đã xác nhận lúc ${fmtDateTime(record.confirmed_at)}`
                : record.marked_paid_by
                  ? ' · Chờ phía còn lại xác nhận'
                  : ''}
            </p>
            {record.payment_status === 'DISPUTED_BY_SIDE' && record.note && (
              <p className="text-slate-600">Điểm chưa khớp: {record.note}</p>
            )}
            <div className="flex flex-wrap gap-2">
              {!(record.payment_status === 'PAID_OUTSIDE' && record.confirmed_by) && (
                <Button kind="secondary" disabled={busy} onClick={() => void run(() => markPaid(b.id))}>
                  {record.payment_status === 'DISPUTED_BY_SIDE' ? 'Đánh dấu lại: đã thanh toán ngoài app' : 'Đánh dấu đã thanh toán ngoài app'}
                </Button>
              )}
              {record.marked_paid_by && record.marked_paid_by !== ctx.me && !record.confirmed_by && (
                <Button disabled={busy} onClick={() => void run(() => confirmPayment(b.id))}>
                  Xác nhận đã thanh toán
                </Button>
              )}
              {record.payment_status !== 'DISPUTED_BY_SIDE' && (
                <Button kind="danger" disabled={busy} onClick={doDisputeRecord}>
                  Gắn cờ tranh chấp cước
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function PodSubmitDialog({
  booking,
  onClose,
  onSaved,
}: {
  booking: AcctBooking
  onClose: () => void
  onSaved: () => void
}) {
  const [receiver, setReceiver] = useState('')
  const [packages, setPackages] = useState('')
  const [damage, setDamage] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit() {
    const errs = validatePodInput({ receiverName: receiver, photoCount: files.length })
    if (errs.length > 0) {
      setErr(errs[0])
      return
    }
    setBusy(true)
    setErr('')
    try {
      const paths: string[] = []
      for (const f of files) {
        const compressed = await compressImage(f)
        paths.push(await uploadPodPhoto(booking.id, compressed.blob))
      }
      await submitPod({
        bookingId: booking.id,
        receiverName: receiver.trim(),
        photos: paths,
        packagesDelivered: packages.trim() === '' ? null : Number(packages),
        damageNote: strOrNull(damage),
      })
      onSaved()
    } catch (e) {
      setErr(freightAcctErrText(e))
      setBusy(false)
    }
  }

  return (
    <FormDialog title={`Nộp POD — chuyến ${booking.code}`} onClose={onClose} onSubmit={submit} submitText="Nộp POD" busy={busy} error={err}>
      <Field label="Tên người nhận hàng (bắt buộc)">
        <input className={inputClass} value={receiver} onChange={(e) => setReceiver(e.target.value)} />
      </Field>
      <Field label="Số kiện đã giao (không bắt buộc)">
        <input className={inputClass} inputMode="numeric" value={packages} onChange={(e) => setPackages(e.target.value)} />
      </Field>
      <Field label="Ghi chú hư hỏng / thiếu hàng (nếu có)">
        <input className={inputClass} value={damage} onChange={(e) => setDamage(e.target.value)} />
      </Field>
      <Field label="Ảnh bằng chứng giao hàng (ít nhất 1 ảnh, chọn nhiều được)">
        <input
          className={inputClass}
          type="file"
          accept="image/*"
          multiple
          onChange={(e) => setFiles([...(e.target.files ?? [])])}
        />
      </Field>
      {files.length > 0 && <p className="text-slate-500">Đã chọn {files.length} ảnh — ảnh được nén trước khi tải lên.</p>}
      <p className="text-slate-500">
        Nộp POD sẽ chuyển chuyến sang trạng thái “Đã giao hàng” và chờ chủ hàng xác nhận. Ảnh chỉ hai phía của
        chuyến xem được.
      </p>
    </FormDialog>
  )
}

// ----- T4: GPS mức 2 — vị trí tài xế trong chuyến -----

/**
 * Vị trí chuyến: phía nhà xe/tài xế chủ động BẬT chia sẻ (geolocation
 * watch, throttle phía client theo domain location.ts), cả hai phía
 * xem điểm mới nhất + các mốc gần nhất. Tắt/chuyến hết chạy là dừng
 * ngay. Chỉ hiển thị khi chuyến đang chạy hoặc đã có điểm vị trí.
 */
function TripLocationPanel({
  booking,
  side,
  selfHaul,
}: {
  booking: AcctBooking
  side: BookingSide
  selfHaul: boolean
}) {
  const b = booking
  const running = isTripRunningForLocation(b.status)
  const canShare = side === 'CARRIER' || side === 'DRIVER' || selfHaul
  const [reloadKey, setReloadKey] = useState(0)
  const locs = useLoad(() => wrap(listBookingLocations(b.id, 100)), [b.id, reloadKey])
  const [sharing, setSharing] = useState(false)
  const [shareErr, setShareErr] = useState('')
  const [shareNote, setShareNote] = useState('')
  const watchRef = useRef<number | null>(null)
  const lastSentRef = useRef<{ at: number; pos: LatLng } | null>(null)
  const sharingRef = useRef(false)

  function stopShare(note?: string) {
    if (watchRef.current !== null && 'geolocation' in navigator) navigator.geolocation.clearWatch(watchRef.current)
    watchRef.current = null
    sharingRef.current = false
    setSharing(false)
    if (note) setShareNote(note)
  }

  // Chuyến không còn đang chạy -> tự dừng chia sẻ.
  useEffect(() => {
    if (sharingRef.current && !running) stopShare('Chuyến không còn đang chạy — đã tự dừng chia sẻ vị trí.')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running])
  // Rời thẻ -> dừng watch.
  useEffect(
    () => () => {
      if (watchRef.current !== null && 'geolocation' in navigator) navigator.geolocation.clearWatch(watchRef.current)
    },
    [],
  )

  function startShare() {
    setShareErr('')
    setShareNote('')
    if (!('geolocation' in navigator)) {
      setShareErr('Thiết bị / trình duyệt này không hỗ trợ định vị.')
      return
    }
    lastSentRef.current = null
    sharingRef.current = true
    setSharing(true)
    watchRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const next: LatLng = { lat: pos.coords.latitude, lng: pos.coords.longitude }
        if (!isValidCoords(next)) return
        const last = lastSentRef.current
        if (!shouldSendPing(last?.at ?? null, last?.pos ?? null, Date.now(), next)) return
        void pingLocation(b.id, next.lat, next.lng, pos.coords.accuracy ?? null)
          .then(() => {
            lastSentRef.current = { at: Date.now(), pos: next }
            setReloadKey((k) => k + 1)
          })
          .catch((e) => {
            stopShare()
            setShareErr(freightAcctErrText(e))
          })
      },
      (err) => {
        stopShare()
        setShareErr(
          err.code === err.PERMISSION_DENIED
            ? 'Bạn đã từ chối quyền truy cập vị trí — hãy bật quyền vị trí cho trình duyệt rồi thử lại.'
            : 'Không lấy được vị trí từ thiết bị. Kiểm tra GPS / kết nối rồi thử lại.',
        )
      },
      { enableHighAccuracy: true, maximumAge: 10_000 },
    )
  }

  const locations = locs.data ?? []
  const latest = locations[0] ?? null
  if (!running && locations.length === 0) return null

  return (
    <div className={`${CARD_CLASS} space-y-2`}>
      <h4 className="font-semibold">Vị trí chuyến (GPS)</h4>
      {locs.error && <Notice kind="error">{locs.error}</Notice>}
      {canShare && running && (
        <div className="flex flex-wrap items-center gap-2">
          {!sharing ? (
            <Button onClick={startShare}>Bật chia sẻ vị trí của tôi</Button>
          ) : (
            <>
              <span className="flex items-center gap-1.5 font-medium text-emerald-700">
                <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" />
                Đang chia sẻ vị trí
              </span>
              <Button kind="secondary" onClick={() => stopShare('Đã tắt chia sẻ vị trí.')}>
                Tắt chia sẻ
              </Button>
            </>
          )}
          <span className="text-slate-500">Chỉ chủ hàng của chuyến này xem được vị trí của bạn.</span>
        </div>
      )}
      {canShare && !running && locations.length > 0 && (
        <p className="text-slate-500">Chuyến không còn đang chạy — chia sẻ vị trí đã đóng; các điểm dưới đây là lịch sử.</p>
      )}
      {shareErr && <Notice kind="error">{shareErr}</Notice>}
      {shareNote && <p className="text-slate-500">{shareNote}</p>}
      {latest ? (
        <p className="text-slate-600">
          Vị trí mới nhất: <span className="font-medium text-slate-800">{formatCoords(latest)}</span> ·{' '}
          {fmtDateTime(latest.created_at)}
          {latest.accuracy_m != null ? ` · độ chính xác ±${Math.round(latest.accuracy_m)} m` : ''} ·{' '}
          <a className="underline" href={mapUrl(latest)} target="_blank" rel="noreferrer">
            Xem trên bản đồ
          </a>{' '}
          <Button kind="secondary" onClick={() => setReloadKey((k) => k + 1)}>
            Làm mới
          </Button>
        </p>
      ) : (
        <p className="text-slate-500">
          Chưa có điểm vị trí nào — khi nhà xe / tài xế bật chia sẻ, vị trí sẽ hiện ở đây.
        </p>
      )}
      {locations.length > 1 && (
        <div className="space-y-0.5">
          {locations.slice(1, 21).map((l) => (
            <p key={l.id} className="text-slate-500">
              {fmtDateTime(l.created_at)} · {formatCoords(l)} ·{' '}
              <a className="underline" href={mapUrl(l)} target="_blank" rel="noreferrer">
                bản đồ
              </a>
            </p>
          ))}
        </div>
      )}
    </div>
  )
}

// ----- T4: đánh giá tham khảo hai phía -----

/** Khối đánh giá trong thẻ chuyến COMPLETED: đánh giá của tôi + đánh giá đối tác về tôi. */
function BookingReviewBlock({
  ctx,
  booking,
  counterpartyName,
}: {
  ctx: FreightCtx
  booking: AcctBooking
  counterpartyName: string
}) {
  const [reloadKey, setReloadKey] = useState(0)
  const [open, setOpen] = useState(false)
  const reviews = useLoad(() => wrap(listReviewsForBooking(booking.id)), [booking.id, reloadKey])
  const mine = reviews.data?.find((r) => r.reviewer_account_id === ctx.me) ?? null
  const theirs = reviews.data?.find((r) => r.reviewee_account_id === ctx.me) ?? null

  return (
    <div className={`${CARD_CLASS} space-y-1`}>
      <h4 className="font-semibold">Đánh giá đối tác (tham khảo)</h4>
      {reviews.error && <Notice kind="error">{reviews.error}</Notice>}
      {!reviews.data && !reviews.error && <p className="text-slate-500">Đang tải đánh giá…</p>}
      {reviews.data &&
        (mine ? (
          <p className="text-slate-600">
            Đánh giá của bạn về {counterpartyName}: <span className="text-amber-600">{starsText(mine.stars)}</span>
            {mine.comment ? ` — “${mine.comment}”` : ''}
          </p>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-slate-600">Bạn chưa đánh giá {counterpartyName} cho chuyến này.</p>
            <Button kind="secondary" onClick={() => setOpen(true)}>
              Đánh giá đối tác
            </Button>
          </div>
        ))}
      {theirs && (
        <p className="text-slate-600">
          {counterpartyName} đánh giá bạn: <span className="text-amber-600">{starsText(theirs.stars)}</span>
          {theirs.comment ? ` — “${theirs.comment}”` : ''}
        </p>
      )}
      <p className="text-slate-500">
        Đánh giá chỉ để tham khảo trên hồ sơ đối tác — mỗi phía đánh giá một lần cho mỗi chuyến, không sửa được
        sau khi gửi.
      </p>
      {open && (
        <ReviewDialog
          booking={booking}
          counterpartyName={counterpartyName}
          onClose={() => setOpen(false)}
          onSaved={() => {
            setOpen(false)
            setReloadKey((k) => k + 1)
          }}
        />
      )}
    </div>
  )
}

function ReviewDialog({
  booking,
  counterpartyName,
  onClose,
  onSaved,
}: {
  booking: AcctBooking
  counterpartyName: string
  onClose: () => void
  onSaved: () => void
}) {
  const [stars, setStars] = useState(5)
  const [comment, setComment] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit() {
    const errs = validateReviewInput({ stars })
    if (errs.length > 0) {
      setErr(errs[0])
      return
    }
    setBusy(true)
    setErr('')
    try {
      await createReview(booking.id, stars, strOrNull(comment))
      onSaved()
    } catch (e) {
      setErr(freightAcctErrText(e))
      setBusy(false)
    }
  }

  return (
    <FormDialog
      title={`Đánh giá ${counterpartyName} — chuyến ${booking.code}`}
      onClose={onClose}
      onSubmit={submit}
      submitText="Gửi đánh giá"
      busy={busy}
      error={err}
    >
      <Field label="Số sao">
        <div className="flex gap-1">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              aria-label={`${n} sao`}
              className={`text-3xl leading-none ${n <= stars ? 'text-amber-600' : 'text-slate-300'}`}
              onClick={() => setStars(n)}
            >
              ★
            </button>
          ))}
        </div>
      </Field>
      <Field label="Nhận xét (không bắt buộc)">
        <input
          className={inputClass}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder="Ví dụ: giao đúng hẹn, hàng nguyên vẹn…"
        />
      </Field>
      <p className="text-slate-500">
        Đánh giá hiển thị trên hồ sơ của đối tác để các tài khoản đã đăng nhập tham khảo. Không sửa / xoá được
        sau khi gửi.
      </p>
    </FormDialog>
  )
}
