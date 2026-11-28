import { useEffect, useState } from 'react'
import { Button, Card, Notice, useLoad } from '../../shared/ui/ui'
import { freightStatus } from '../../shared/supabase/freight'
import {
  freightAcctErrText,
  getMyAccountProfile,
  listBookingsAsCarrierAcct,
  listBookingsAsDriverAcct,
  listBookingsAsShipperAcct,
  listMyDriverCarrierIds,
  listPods,
  type PodRecord,
} from '../../shared/supabase/freightAccount'
import { LoginForm } from '../orders/LoginForm'
import { useSession } from '../orders/useSession'
import { ProfileDialog } from './ProfileDialog'
import { ENTITY_LABELS, type FreightCtx, type FreightEntity } from './shared'
import { accountActorSide } from '../../domain/freight/account'
import { bookingFilterGroup } from '../../domain/freight/booking'
import { latestPod, type PodStatus } from '../../domain/freight/pod'
import AccountTab from './AccountTab'
import LoadsTab, { VehiclePostsTab } from './LoadsTab'
import BookingsTab from './BookingsTab'
import LinksTab from './LinksTab'

type MainView = 'san' | 'chuyen' | 'profile'
type SanTab = 'timxe' | 'timhang'
type ProfileTab = 'hoso' | 'ketnoi'

const ENTITY_KEY = 'wareaxis-entity'

function loadEntityPref(): FreightEntity | null {
  try {
    const v = localStorage.getItem(ENTITY_KEY)
    return v === 'SHIPPER' || v === 'CARRIER' ? v : null
  } catch {
    return null
  }
}

export interface FreightAccountInfo {
  name: string | null
  entityLabel: string | null
}

export default function FreightPage({
  profileSignal = 0,
  onAccountInfo,
}: {
  profileSignal?: number
  /** UI-7: báo tên đơn vị + vai đang chọn lên header Vận tải của App. */
  onAccountInfo?: (info: FreightAccountInfo) => void
}) {
  if (freightStatus() === 'unconfigured') {
    return (
      <div className="space-y-3">
        <Notice kind="warn">
          Chưa cấu hình Supabase (thiếu VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY) nên Sàn vận tải chưa hoạt động.
          Tài khoản Kho vẫn chạy bình thường.
        </Notice>
        <Notice>
          Để bật lớp trung gian giao tiếp: (1) cấu hình hai biến môi trường Supabase như tab Đơn &amp; chat; (2) trong
          Supabase Dashboard → SQL Editor, chạy <code>supabase/reset_freight.sql</code> rồi áp migration gộp bản sạch{' '}
          <code>supabase/migrations/20261128020000_freight_account_model_fresh.sql</code> (xem tài liệu hướng dẫn reset
          &amp; cài lại freight đi kèm dự án); (3) đăng nhập và đăng ký hồ sơ của tài khoản bạn tại đây.
        </Notice>
      </div>
    )
  }
  return <FreightInner profileSignal={profileSignal} onAccountInfo={onAccountInfo} />
}

function FreightInner({
  profileSignal,
  onAccountInfo,
}: {
  profileSignal: number
  onAccountInfo?: (info: FreightAccountInfo) => void
}) {
  const session = useSession()
  if (session === undefined) return <p className="text-slate-600">Đang kiểm tra đăng nhập…</p>
  if (!session) return <LoginForm />
  return (
    <AccountGate
      me={session.user.id}
      displayName={session.user.email ?? ''}
      profileSignal={profileSignal}
      onAccountInfo={onAccountInfo}
    />
  )
}

/**
 * Cổng vào theo TÀI KHOẢN: chưa có hồ sơ đăng ký thì hiện màn hình chào
 * + nút mở dialog đăng ký; đã có thì vào Sàn. Điều hướng UI v2: 2 mục
 * chính "Sàn" / "Chuyến của tôi" + công tắc THỰC THỂ (Chủ hàng / Nhà
 * xe); "Hồ sơ & Kết nối" mở từ menu Avatar (profileSignal) hoặc nút
 * trong trang. Hồ sơ nạp một lần ở đây và truyền xuống qua FreightCtx.
 */
function AccountGate({
  me,
  displayName,
  profileSignal,
  onAccountInfo,
}: {
  me: string
  displayName: string
  profileSignal: number
  onAccountInfo?: (info: FreightAccountInfo) => void
}) {
  const [view, setView] = useState<MainView>('san')
  const [sanTab, setSanTab] = useState<SanTab>('timxe')
  const [profileTab, setProfileTab] = useState<ProfileTab>('hoso')
  const [entitySel, setEntitySel] = useState<FreightEntity | null>(loadEntityPref)
  const [badgeKey, setBadgeKey] = useState(0)
  const [registerOpen, setRegisterOpen] = useState(false)
  // UI-7: số tin/xe trên 2 thẻ chọn bảng tin (feed báo lên khi tải xong)
  // + tín hiệu mở dialog đăng từ nút "+ Đăng tin mới" ở đầu mục Sàn.
  const [counts, setCounts] = useState<{ loads?: number; posts?: number }>({})
  const [loadPostSignal, setLoadPostSignal] = useState(0)
  const [postPostSignal, setPostPostSignal] = useState(0)
  const profile = useLoad(
    () =>
      getMyAccountProfile(me).catch((e) => {
        throw new Error(freightAcctErrText(e))
      }),
    [me],
  )

  // Menu Avatar -> "Hồ sơ & Kết nối": mỗi lần tín hiệu tăng thì mở view hồ sơ.
  useEffect(() => {
    if (profileSignal > 0) setView('profile')
  }, [profileSignal])

  const account = profile.data
  // Thực thể hiệu lực: tài khoản có cả hai vai trò -> theo lựa chọn đã
  // lưu (mặc định Chủ hàng); chỉ một vai trò -> cố định vai trò đó.
  const entity: FreightEntity | null = !account
    ? null
    : account.is_shipper && account.is_carrier
      ? (entitySel ?? 'SHIPPER')
      : account.is_shipper
        ? 'SHIPPER'
        : account.is_carrier
          ? 'CARRIER'
          : null

  // UI-7: báo tên đơn vị + vai đang chọn lên khối thực thể ở header
  // Vận tải của App (chỉ khi hai giá trị này đổi).
  const infoName = account?.display_name ?? null
  const infoEntityLabel = entity ? ENTITY_LABELS[entity] : null
  useEffect(() => {
    onAccountInfo?.({ name: infoName, entityLabel: infoEntityLabel })
  }, [infoName, infoEntityLabel, onAccountInfo])

  // Badge đỏ trên "Chuyến của tôi": số chuyến thuộc nhóm "Cần xử lý"
  // của THỰC THỂ đang chọn (cùng quy tắc bookingFilterGroup với danh
  // sách chuyến; POD chỉ cần tải cho chuyến DELIVERED).
  const badge = useLoad(async () => {
    if (!account || !entity) return 0
    try {
      const driverCarrierIds = entity === 'CARRIER' ? await listMyDriverCarrierIds(me).catch(() => [] as string[]) : []
      const rows =
        entity === 'SHIPPER'
          ? await listBookingsAsShipperAcct(me)
          : [...(await listBookingsAsCarrierAcct(me)), ...(await listBookingsAsDriverAcct(driverCarrierIds))]
      const byId = new Map(rows.map((b) => [b.id, b]))
      let n = 0
      for (const b of byId.values()) {
        const side = accountActorSide(me, b.shipper_account_id, b.carrier_account_id, driverCarrierIds) ?? entity
        let podStatus: PodStatus | null = null
        if (b.status === 'DELIVERED') {
          const pods = await listPods(b.id).catch(() => [] as PodRecord[])
          podStatus = latestPod(pods)?.status ?? null
        }
        if (bookingFilterGroup(b.status, side, podStatus) === 'canxuly') n += 1
      }
      return n
    } catch {
      return 0
    }
  }, [me, entity, badgeKey, account?.updated_at])

  if (profile.error) {
    return (
      <div className="space-y-3">
        <Notice kind="error">Không tải được hồ sơ tài khoản: {profile.error}</Notice>
        <Notice>
          Nếu lỗi nhắc tới bảng <code>freight_account_profiles</code> chưa tồn tại, migration gộp bản sạch (
          <code>20261128020000_freight_account_model_fresh.sql</code>) chưa được áp trên Supabase — chạy{' '}
          <code>supabase/reset_freight.sql</code> rồi áp migration đó theo tài liệu hướng dẫn reset &amp; cài lại
          freight đi kèm dự án.
        </Notice>
      </div>
    )
  }
  if (profile.loading && !profile.data) return <p className="text-slate-600">Đang tải hồ sơ của bạn…</p>

  if (!account) {
    return (
      <div className="space-y-4">
        <Card className="space-y-3">
          <h3 className="text-lg font-semibold">Chào mừng tới Sàn vận tải</h3>
          <p className="text-slate-600">
            Tài khoản của bạn chưa có thông tin đăng ký cho Sàn vận tải. Mỗi tài khoản có một thông tin đăng ký
            riêng của mình: xác định bạn là <strong>chủ hàng</strong> (và tạo nội dung chủ hàng: các kho của bạn),
            đăng ký <strong>nhà xe</strong> (đội xe của bạn), hoặc cả hai — không thông qua group. Group chỉ là nơi
            trao đổi giữa chủ hàng và nhà xe.
          </p>
          <p className="text-slate-600">
            Thông tin đăng ký là thông tin do bạn tự khai — các bên tự xác minh khi giao dịch; hệ thống không duyệt
            hồ sơ.
          </p>
          <Button onClick={() => setRegisterOpen(true)}>Đăng ký hồ sơ của tôi</Button>
        </Card>
        {registerOpen && (
          <ProfileDialog
            initial={null}
            defaultDisplayName={displayName}
            onClose={() => setRegisterOpen(false)}
            onSaved={() => {
              setRegisterOpen(false)
              profile.reload()
            }}
          />
        )}
      </div>
    )
  }

  const ctx: FreightCtx = { me, account }
  const bothRoles = account.is_shipper && account.is_carrier
  const pickEntity = (e: FreightEntity) => {
    setEntitySel(e)
    try {
      localStorage.setItem(ENTITY_KEY, e)
    } catch {
      /* bỏ qua */
    }
  }
  const actionNeeded = badge.data ?? 0

  // Tab chính dạng underline: chữ slate-500, tab đang chọn XANH LÁ
  // #367858 + gạch chân 2px (UI-7 — trước là blue-600 của UI-5). Dùng
  // cho tab chính và tab con Hồ sơ (tab con của Sàn đã thành 2 thẻ
  // chọn bảng tin bên dưới).
  const mainTabClass = (active: boolean) =>
    `-mb-[2px] border-b-2 px-3.5 py-2.5 text-[15px] ${
      active ? 'border-[#367858] font-semibold text-[#367858]' : 'border-transparent text-slate-500 hover:text-slate-700'
    }`
  const subTabClass = (active: boolean) =>
    `-mb-[2px] border-b-2 px-3 py-2 text-[15px] ${
      active ? 'border-[#367858] font-semibold text-[#367858]' : 'border-transparent text-slate-500 hover:text-slate-700'
    }`

  // UI-7: nút "+ Đăng tin mới" ở đầu mục Sàn chỉ hiện khi thực thể
  // đăng được ở bảng tin đang mở (Chủ hàng ở Tìm xe / Nhà xe ở Tìm hàng).
  const canPostHere =
    view === 'san' &&
    ((sanTab === 'timxe' && entity === 'SHIPPER') || (sanTab === 'timhang' && entity === 'CARRIER'))
  const boardCard = (
    tab: SanTab,
    icon: string,
    title: string,
    count: number | undefined,
    countUnit: string,
    desc: string,
  ) => {
    const active = sanTab === tab
    return (
      <button
        type="button"
        onClick={() => setSanTab(tab)}
        aria-pressed={active}
        className={`flex items-start gap-3 rounded-xl p-3.5 text-left ${
          active
            ? 'border-[1.5px] border-[#367858] bg-[#E5F1EA]/40'
            : 'border border-[#DCE5DE] bg-white hover:bg-slate-50'
        }`}
      >
        <span
          aria-hidden
          className={`flex h-11 w-11 flex-none items-center justify-center rounded-lg text-xl ${
            active ? 'bg-[#367858] text-white' : 'bg-[#E5F1EA]'
          }`}
        >
          {icon}
        </span>
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-[15px] font-bold text-[#1A2B21]">{title}</span>
            {count != null && (
              <span className="rounded-full bg-[#E5F1EA] px-2 py-0.5 text-xs font-bold text-[#2C6247]">
                {count} {countUnit}
              </span>
            )}
          </span>
          <span className="mt-0.5 block text-[12.5px] leading-snug text-[#5B6B60]">{desc}</span>
        </span>
      </button>
    )
  }

  return (
    <div className="space-y-4">
      {/* Banner không gian (UI-7 theo mockup): nhắc đang ở không gian
          Vận tải độc lập với Kho. KHÁC SelfDeclaredNote ở các tab con. */}
      <div className="rounded-xl bg-[#E5F1EA] px-4 py-3 text-[13px] leading-relaxed text-[#1A2B21]">
        🔒 Bạn đang ở không gian <strong>Vận tải</strong>
        {account.display_name && (
          <>
            {' '}
            với hồ sơ <strong>“{account.display_name}”</strong>
          </>
        )}
        . Kho hàng của bạn nằm ở không gian riêng bên cạnh — hai thực thể độc lập,{' '}
        <strong>không nhìn thấy dữ liệu của nhau</strong>, kể cả khi cùng thuộc một công ty.
      </div>
      {/* Hàng điều hướng chính: 2 mục lớn + công tắc thực thể (UI v2 A1, visual UI-5) */}
      <div className="flex flex-wrap items-end gap-2 border-b-2 border-slate-200">
        <button type="button" className={mainTabClass(view === 'san')} onClick={() => setView('san')} aria-pressed={view === 'san'}>
          Sàn
        </button>
        <span className="relative inline-flex">
          <button
            type="button"
            className={mainTabClass(view === 'chuyen')}
            onClick={() => setView('chuyen')}
            aria-pressed={view === 'chuyen'}
          >
            Chuyến của tôi
          </button>
          {actionNeeded > 0 && (
            <span
              className="absolute -top-1.5 -right-1.5 rounded-full bg-red-600 px-1.5 text-xs font-bold text-white"
              aria-label={`${actionNeeded} chuyến cần xử lý`}
            >
              {actionNeeded}
            </span>
          )}
        </span>
        {view === 'profile' && (
          <span className="-mb-[2px] border-b-2 border-[#367858] px-3.5 py-2.5 text-[15px] font-semibold text-[#367858]">
            Hồ sơ &amp; Kết nối
          </span>
        )}
        <span className="ml-auto flex items-center gap-2 pb-1.5">
          {entity && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#DCE5DE] bg-white px-3 py-1 text-xs text-slate-600">
              Vai trò: <strong className="font-semibold text-slate-800">{ENTITY_LABELS[entity]}</strong>
              {account.display_name && <span>· {account.display_name}</span>}
              {!bothRoles && <span className="text-slate-400">(vai trò duy nhất)</span>}
            </span>
          )}
          {bothRoles && entity && (
            <span className="inline-flex rounded-[10px] bg-slate-200 p-[3px]" role="group" aria-label="Chuyển thực thể">
              {(['SHIPPER', 'CARRIER'] as FreightEntity[]).map((e) => (
                <button
                  key={e}
                  type="button"
                  onClick={() => pickEntity(e)}
                  aria-pressed={entity === e}
                  className={`rounded-lg px-3 py-1.5 text-sm ${
                    entity === e ? 'bg-[#367858] font-semibold text-white shadow-sm' : 'text-slate-600 hover:text-slate-800'
                  }`}
                >
                  {ENTITY_LABELS[e]}
                </button>
              ))}
            </span>
          )}
        </span>
      </div>

      {view === 'san' && entity && (
        <div className="space-y-4">
          {/* Đầu mục Sàn (UI-7 theo mockup): tiêu đề + phụ đề + nút
              đăng tin mở đúng dialog của bảng tin/thực thể đang chọn. */}
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1">
              <h2 className="text-[20px] font-extrabold text-[#1A2B21]">Sàn trao đổi</h2>
              <p className="text-sm text-[#5B6B60]">
                Bảng tin nhu cầu vận tải — đăng tin, chào giá và nhắn tin trực tiếp, không qua trung gian điều phối.
              </p>
            </div>
            {canPostHere && (
              <Button
                kind="primary"
                onClick={() => {
                  if (sanTab === 'timxe') setLoadPostSignal((s) => s + 1)
                  else setPostPostSignal((s) => s + 1)
                }}
              >
                + Đăng tin mới
              </Button>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2" role="tablist" aria-label="Bảng tin của Sàn">
            {boardCard('timxe', '🔍', 'Người tìm xe', counts.loads, 'tin', 'Chủ hàng đăng chuyến cần xe — nhà xe vào xem và chào giá.')}
            {boardCard('timhang', '🚚', 'Xe tìm hàng', counts.posts, 'xe', 'Nhà xe đăng xe đang trống — chủ hàng chủ động liên hệ ghép chuyến.')}
          </div>
          {sanTab === 'timxe' && (
            <LoadsTab
              key={`l-${entity}`}
              ctx={ctx}
              entity={entity}
              onGoBookings={() => setView('chuyen')}
              postSignal={loadPostSignal}
              onCounts={(n) => setCounts((c) => (c.loads === n ? c : { ...c, loads: n }))}
            />
          )}
          {sanTab === 'timhang' && (
            <VehiclePostsTab
              key={`v-${entity}`}
              ctx={ctx}
              entity={entity}
              onGoBookings={() => setView('chuyen')}
              postSignal={postPostSignal}
              onCounts={(n) => setCounts((c) => (c.posts === n ? c : { ...c, posts: n }))}
            />
          )}
        </div>
      )}

      {view === 'chuyen' && entity && (
        <BookingsTab
          key={`b-${entity}`}
          ctx={ctx}
          entity={entity}
          onAnyChange={() => setBadgeKey((k) => k + 1)}
        />
      )}

      {view === 'profile' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-1 border-b-2 border-slate-200" role="tablist" aria-label="Hồ sơ và kết nối">
            <button type="button" className={subTabClass(profileTab === 'hoso')} onClick={() => setProfileTab('hoso')} aria-pressed={profileTab === 'hoso'}>
              Hồ sơ của tôi
            </button>
            <button type="button" className={subTabClass(profileTab === 'ketnoi')} onClick={() => setProfileTab('ketnoi')} aria-pressed={profileTab === 'ketnoi'}>
              Kết nối &amp; đối tác
            </button>
          </div>
          {profileTab === 'hoso' && (
            <AccountTab key={`a-${account.updated_at}`} ctx={ctx} onAccountChanged={profile.reload} />
          )}
          {profileTab === 'ketnoi' && <LinksTab key="k" ctx={ctx} />}
        </div>
      )}
    </div>
  )
}
