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
import LoadsTab from './LoadsTab'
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

export default function FreightPage({ profileSignal = 0 }: { profileSignal?: number }) {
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
  return <FreightInner profileSignal={profileSignal} />
}

function FreightInner({ profileSignal }: { profileSignal: number }) {
  const session = useSession()
  if (session === undefined) return <p className="text-slate-600">Đang kiểm tra đăng nhập…</p>
  if (!session) return <LoginForm />
  return <AccountGate me={session.user.id} displayName={session.user.email ?? ''} profileSignal={profileSignal} />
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
}: {
  me: string
  displayName: string
  profileSignal: number
}) {
  const [view, setView] = useState<MainView>('san')
  const [sanTab, setSanTab] = useState<SanTab>('timxe')
  const [profileTab, setProfileTab] = useState<ProfileTab>('hoso')
  const [entitySel, setEntitySel] = useState<FreightEntity | null>(loadEntityPref)
  const [badgeKey, setBadgeKey] = useState(0)
  const [registerOpen, setRegisterOpen] = useState(false)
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

  return (
    <div className="space-y-4">
      {/* Hàng điều hướng chính: 2 mục lớn + công tắc thực thể (UI v2 A1) */}
      <div className="flex flex-wrap items-center gap-2">
        <Button kind={view === 'san' ? 'primary' : 'secondary'} onClick={() => setView('san')} aria-pressed={view === 'san'}>
          Sàn
        </Button>
        <span className="relative inline-flex">
          <Button
            kind={view === 'chuyen' ? 'primary' : 'secondary'}
            onClick={() => setView('chuyen')}
            aria-pressed={view === 'chuyen'}
          >
            Chuyến của tôi
          </Button>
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
          <span className="font-semibold text-slate-700">Hồ sơ &amp; Kết nối</span>
        )}
        <span className="ml-auto flex items-center gap-2">
          {entity && (
            <span className="text-sm text-slate-500">
              Đang thao tác với vai <strong className="text-slate-700">{ENTITY_LABELS[entity]}</strong>
              {bothRoles ? '' : ' (vai trò duy nhất)'}
            </span>
          )}
          {bothRoles && entity && (
            <span className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5" role="group" aria-label="Chuyển thực thể">
              {(['SHIPPER', 'CARRIER'] as FreightEntity[]).map((e) => (
                <button
                  key={e}
                  type="button"
                  onClick={() => pickEntity(e)}
                  aria-pressed={entity === e}
                  className={`min-h-9 rounded-md px-3 text-sm font-medium ${
                    entity === e ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-50'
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
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Bảng tin của Sàn">
            <Button kind={sanTab === 'timxe' ? 'primary' : 'secondary'} onClick={() => setSanTab('timxe')} aria-pressed={sanTab === 'timxe'}>
              🔍 Tìm xe
            </Button>
            <Button kind={sanTab === 'timhang' ? 'primary' : 'secondary'} onClick={() => setSanTab('timhang')} aria-pressed={sanTab === 'timhang'}>
              🚚 Tìm hàng
            </Button>
          </div>
          {sanTab === 'timxe' && (
            <LoadsTab key={`l-${entity}`} ctx={ctx} entity={entity} onGoBookings={() => setView('chuyen')} />
          )}
          {sanTab === 'timhang' && (
            <Card className="space-y-2 py-6 text-center">
              <p className="text-4xl" aria-hidden>
                🚚
              </p>
              <h3 className="text-lg font-semibold">Bảng tin xe trống</h3>
              <p className="text-slate-600">Bảng tin xe trống — nhà xe đăng xe đang chờ hàng tại đây.</p>
              <p className="text-slate-500">
                Sắp ra mắt ở đợt tiếp theo: nhà xe sẽ đăng được xe trống theo tuyến và khung giờ, chủ hàng bấm “Mời
                chở” để chỉ định thẳng nhà xe đó.
              </p>
            </Card>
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
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Hồ sơ và kết nối">
            <Button kind={profileTab === 'hoso' ? 'primary' : 'secondary'} onClick={() => setProfileTab('hoso')} aria-pressed={profileTab === 'hoso'}>
              Hồ sơ của tôi
            </Button>
            <Button kind={profileTab === 'ketnoi' ? 'primary' : 'secondary'} onClick={() => setProfileTab('ketnoi')} aria-pressed={profileTab === 'ketnoi'}>
              Kết nối &amp; đối tác
            </Button>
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
