import { lazy, Suspense, useEffect, useState, type ComponentType } from 'react'
import { dbReady } from '../shared/db/client.ts'
import { Icon, type IconName } from '../shared/ui/icons.tsx'
import { useAppMode } from './appMode'
import UserMenu from './UserMenu'
// UI-7: font Be Vietnam Pro + hệ design riêng của Sàn vận tải — chỉ ÁP
// trong vùng .vantai-scope (nhánh mode Vận tải bên dưới), mode Kho
// không đổi. Xem vantai.css.
import '@fontsource/be-vietnam-pro/400.css'
import '@fontsource/be-vietnam-pro/500.css'
import '@fontsource/be-vietnam-pro/600.css'
import '@fontsource/be-vietnam-pro/700.css'
import '@fontsource/be-vietnam-pro/800.css'
import './vantai.css'

const OverviewPage = lazy(() => import('../features/overview/OverviewPage.tsx'))
const OrdersPage = lazy(() => import('../features/orders/OrdersPage.tsx'))
const CarriersPage = lazy(() => import('../features/carriers/CarriersPage.tsx'))
const AccountPage = lazy(() => import('../features/orders/AccountPage.tsx'))
const TrackingPage = lazy(() => import('../features/freight/TrackingPage.tsx'))
const FreightPage = lazy(() => import('../features/freight/FreightPage.tsx'))
const TermsPage = lazy(() => import('../features/legal/TermsPage.tsx'))

type TabId = 'overview' | 'tools' | 'orders' | 'carriers' | 'me'

const TABS: { id: TabId; label: string; icon: IconName }[] = [
  { id: 'overview', label: 'Tổng quan', icon: 'chart' },
  { id: 'tools', label: 'Kho', icon: 'tools' },
  { id: 'orders', label: 'Đơn & chat', icon: 'chat' },
  { id: 'carriers', label: 'Vận tải', icon: 'truck' },
]

const TOOLS: { group: string; path: string; title: string; hint: string; icon: IconName; page: ComponentType }[] = [
  { group: 'Dữ liệu', path: 'data', title: 'Nạp dữ liệu', hint: 'Nạp file Excel/CSV từ WMS, MISA; quản lý nguồn', icon: 'download', page: lazy(() => import('../features/data/DataPage.tsx')) },
  { group: 'Kiểm đếm', path: 'kiem-kho', title: 'Kiểm kho', hint: 'Phiếu kiểm A4 theo dãy kệ, xem trên điện thoại', icon: 'clipboard', page: lazy(() => import('../features/inventory-check/InventoryCheckPage.tsx')) },
  { group: 'Kiểm đếm', path: 'quy-cach', title: 'Quy cách kiểm', hint: 'Kg/bao, vỏ phi, ngưỡng lệch: kiểm theo bao nguyên + cân lẻ', icon: 'scale', page: lazy(() => import('../features/pack-settings/PackSettingsPage.tsx')) },
  { group: 'Kiểm đếm', path: 'tra-sku', title: 'Tra SKU', hint: 'Gõ SKU, xem mọi vị trí, lô, ngày, tình trạng', icon: 'search', page: lazy(() => import('../features/sku-lookup/SkuLookupPage.tsx')) },
  { group: 'Lấy hàng', path: 'don-picking', title: 'Lệnh lấy hàng', hint: 'Tạo lệnh PK, lấy hàng theo đơn, theo dõi tiến độ', icon: 'receipt', page: lazy(() => import('../features/pick-orders/PickOrdersPage.tsx')) },
  { group: 'Lấy hàng', path: 'outbound', title: 'Xuất kho', hint: 'Đơn xuất -> phân bổ FEFO -> wave lấy hàng -> đóng gói -> giao -> trả hàng (hàng theo lô)', icon: 'truck', page: lazy(() => import('../features/outbound/OutboundPage.tsx')) },
  { group: 'Kiểm đếm', path: 'operations', title: 'Vận hành kho', hint: 'Kiểm kê quay vòng -> đóng băng -> chuyển kho -> gợi ý đặt hàng -> cảnh báo hạn dùng/tồn thấp', icon: 'tools', page: lazy(() => import('../features/operations/OperationsPage.tsx')) },
  { group: 'In ấn & file', path: 'barcode', title: 'Barcode / QR', hint: 'Mã Code128 và QR, in hàng loạt', icon: 'barcode', page: lazy(() => import('../features/barcode/BarcodePage.tsx')) },
  { group: 'In ấn & file', path: 'label', title: 'Label Maker', hint: 'Giấy đánh dấu pallet, vị trí, lô trên A4', icon: 'tag', page: lazy(() => import('../features/label-maker/LabelMakerPage.tsx')) },
  { group: 'In ấn & file', path: 'excel', title: 'Excel Formatter', hint: 'Lọc, sắp xếp, đổi tên, nhóm, tách, gộp cột', icon: 'chart', page: lazy(() => import('../features/excel-formatter/ExcelFormatterPage.tsx')) },
  { group: 'Dữ liệu', path: 'nhap-hang', title: 'Nhập hàng', hint: 'Nhập tay hàng về: cộng vào dòng có sẵn hoặc thêm dòng mới', icon: 'box', page: lazy(() => import('../features/receive/ReceivePage.tsx')) },
  { group: 'Dữ liệu', path: 'purchase-orders', title: 'Đơn mua hàng', hint: 'PO -> nhận hàng -> QC -> cất lên kệ (sổ cái theo lô)', icon: 'receipt', page: lazy(() => import('../features/purchase-orders/PurchaseOrdersPage.tsx')) },
  { group: 'Dữ liệu', path: 'kho-vi-tri', title: 'Kho & vị trí', hint: 'Kho, khu, vị trí lưu trữ: loại vị trí, thứ tự lấy hàng', icon: 'box', page: lazy(() => import('../features/locations/LocationsPage.tsx')) },
  { group: 'Dữ liệu', path: 'nguong-ton', title: 'Ngưỡng tồn', hint: 'Tối thiểu / Tối đa theo SKU, cảnh báo hết, sắp hết, tồn nhiều', icon: 'alert', page: lazy(() => import('../features/stock-alert/ThresholdPage.tsx')) },
  { group: 'Dữ liệu', path: 'khach-hang', title: 'Khách hàng', hint: 'Danh sách khách: mã, địa chỉ giao, Sup, SĐT', icon: 'users', page: lazy(() => import('../features/customers/CustomersPage.tsx')) },
  { group: 'Dữ liệu', path: 'dvt', title: 'Đơn vị tính', hint: 'Gom CAI / CÁI / Cái về một tên', icon: 'scale', page: lazy(() => import('../features/settings/UomPage.tsx')) },
  { group: 'Hệ thống', path: 'federation', title: 'Liên kho', hint: 'Khoá liên kho + chính sách chia sẻ + cổng tra tồn của nhiều kho (chỉ đọc, qua VPN)', icon: 'users', page: lazy(() => import('../features/federation/FederationPage.tsx')) },
  { group: 'Kiểm đếm', path: 'reports', title: 'Báo cáo', hint: 'Thẻ kho theo lô, nhập–xuất–tồn, định giá tồn, đối chiếu MISA, nhật ký biến động (cần quyền reports_view)', icon: 'chart', page: lazy(() => import('../features/reports/ReportsPage.tsx')) },
  // UI v2: "Tìm xe & chuyến" KHÔNG còn là công cụ trong sidebar Kho —
  // Sàn vận tải là một "tài khoản" riêng, vào bằng Avatar -> "Chuyển
  // sang tài khoản Vận tải" (xem appMode.ts / UserMenu.tsx). Hash cũ
  // #/freight được App chuyển hướng sang mode vantai.
  { group: 'Hệ thống', path: 'dieu-khoan', title: 'Điều khoản sử dụng', hint: 'Điều khoản tối thiểu của lớp trung gian giao tiếp Kho ↔ Vận tải (tự khai — tự xác minh — tự chịu trách nhiệm)', icon: 'clipboard', page: TermsPage },
]

const GROUPS = ['Dữ liệu', 'Kiểm đếm', 'Lấy hàng', 'In ấn & file', 'Hệ thống']

const routeOf = () => location.hash.replace(/^#\/?/, '')

function useRoute() {
  const [route, setRoute] = useState(routeOf)
  useEffect(() => {
    const on = () => setRoute(routeOf())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return route
}

function useOnline() {
  const [on, setOn] = useState(navigator.onLine)
  useEffect(() => {
    const up = () => setOn(true)
    const down = () => setOn(false)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    return () => {
      window.removeEventListener('online', up)
      window.removeEventListener('offline', down)
    }
  }, [])
  return on
}

export default function App() {
  const route = useRoute()
  // Link đăng nhập từ email quay về với token trong URL → mở thẳng tab Đơn & chat.
  const [tab, setTab] = useState<TabId>(() =>
    /access_token=|[?&#]code=|error_code=/.test(location.hash + location.search) ? 'orders' : 'overview',
  )
  const tool = TOOLS.find((t) => t.path === route)
  const active: TabId = tool ? 'tools' : tab
  const title = tool?.title ?? (active === 'me' ? 'Tài khoản' : TABS.find((t) => t.id === active)!.label)
  const online = useOnline()
  // Hai "tài khoản" Kho ↔ Vận tải (UI v2 A2): chỉ một mode active.
  const [mode, setMode] = useAppMode()
  const [tempOnly, setTempOnly] = useState(false)
  // Máy đã bật làm máy tính chính (kiểm kê nhiều máy): nghe điện thoại suốt lúc app mở.
  useEffect(() => {
    void import('../shared/sync/host-service.ts').then((m) => m.autoStartHost())
  }, [])
  useEffect(() => {
    dbReady.then((r) => setTempOnly(!r.persistent), () => {})
  }, [])
  const [profileSignal, setProfileSignal] = useState(0)
  // UI-7: khối thực thể ở header Vận tải (tên đơn vị + vai đang chọn) —
  // FreightPage báo lên mỗi khi hồ sơ/thực thể đổi (cùng cơ chế
  // profileSignal chiều ngược).
  const [accountInfo, setAccountInfo] = useState<{ name: string | null; entityLabel: string | null } | null>(null)

  // Hash cũ #/freight (bookmark/bản đã cài trước UI v2) -> chuyển sang
  // tài khoản Vận tải thay vì mở công cụ trong Kho như trước.
  useEffect(() => {
    if (route === 'freight') {
      setMode('vantai')
      location.hash = ''
    }
  }, [route, setMode])

  // Link tracking công khai cho khách nhận (#/track/<token>): trang độc
  // lập, KHÔNG qua khung điều hướng và KHÔNG yêu cầu đăng nhập. Return
  // đặt sau mọi hook để không đổi thứ tự hook khi route thay đổi.
  const trackToken = route.startsWith('track/') ? decodeURIComponent(route.slice('track/'.length)) : null
  if (trackToken) {
    return (
      <main className="min-h-dvh bg-slate-50 p-4">
        <Suspense fallback={<p className="text-slate-600">Đang tải…</p>}>
          <TrackingPage token={trackToken} />
        </Suspense>
      </main>
    )
  }

  function go(id: TabId) {
    setTab(id)
    if (location.hash) location.hash = ''
  }

  // ----- Mode VẬN TẢI: ẩn toàn bộ khung Kho, Sàn chiếm toàn bộ nội dung.
  // Header SÁNG theo mockup (UI-7): trái = logo + tên; giữa = pill
  // chuyển không gian Kho ↔ Vận tải (cùng state appMode với mục chuyển
  // tài khoản trong menu Avatar); phải = khối thực thể + Avatar (nơi
  // mở Hồ sơ & Kết nối / Điều khoản / Đăng xuất).
  if (mode === 'vantai') {
    return (
      <div className="vantai-scope flex min-h-dvh flex-col bg-[#F2F5F2]">
        <header className="no-print border-b border-[#DCE5DE] bg-[#F5F6F5] px-4 py-2.5 md:px-6">
          <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-3 gap-y-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                aria-hidden
                className="flex h-10 w-10 flex-none items-center justify-center rounded-lg bg-[#367858] text-xl text-white"
              >
                🚚
              </span>
              <span className="leading-tight">
                <span className="block text-[17px] font-extrabold tracking-[0.2px] text-[#1A2B21]">WareAxis</span>
                <span className="block text-[11px] text-[#5B6B60]">Sàn kết nối kho &amp; vận tải</span>
              </span>
            </div>
            <div className="mx-auto inline-flex rounded-full bg-slate-200/70 p-1" role="group" aria-label="Chuyển không gian">
              <button
                type="button"
                onClick={() => setMode('kho')}
                className="rounded-full px-3.5 py-1.5 text-sm text-slate-600 hover:text-slate-800"
              >
                🏠 Kho hàng
              </button>
              <button
                type="button"
                aria-pressed="true"
                className="rounded-full bg-white px-3.5 py-1.5 text-sm font-semibold text-[#1A2B21] shadow"
              >
                🚚 Vận tải
              </button>
            </div>
            <div className="ml-auto flex items-center gap-3">
              <span
                role="status"
                className={`hidden min-h-8 items-center gap-1.5 rounded-full px-3 text-sm font-medium md:inline-flex ${
                  online ? 'bg-[#E5F1EA] text-[#2C6247]' : 'bg-amber-100 text-amber-900'
                }`}
              >
                <Icon name="dot" size={10} />
                {online ? 'Trực tuyến' : 'Ngoại tuyến'}
              </span>
              {accountInfo && (accountInfo.name || accountInfo.entityLabel) && (
                <span className="hidden leading-tight sm:block">
                  <span className="block max-w-60 truncate text-right text-[15px] font-bold text-[#1A2B21]">
                    {accountInfo.name ?? 'Tài khoản của bạn'}
                  </span>
                  <span className="block text-right text-[11px] text-[#5B6B60]">
                    Thực thể vận tải{accountInfo.entityLabel ? ` · ${accountInfo.entityLabel}` : ''}
                  </span>
                </span>
              )}
              <UserMenu
                mode={mode}
                onSwitchMode={setMode}
                onOpenFreightProfile={() => setProfileSignal((s) => s + 1)}
                onOpenTerms={() => {
                  location.hash = '#/dieu-khoan'
                }}
              />
            </div>
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 space-y-4 p-4 md:p-6">
          {route === 'dieu-khoan' ? (
            <div className="space-y-4">
              <a
                href="#/"
                className="inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-3"
              >
                ← Về Sàn vận tải
              </a>
              <Suspense fallback={<p className="text-slate-600">Đang tải…</p>}>
                <TermsPage />
              </Suspense>
            </div>
          ) : (
            <Suspense fallback={<p className="text-slate-600">Đang tải…</p>}>
              <FreightPage profileSignal={profileSignal} onAccountInfo={setAccountInfo} />
            </Suspense>
          )}
        </main>
      </div>
    )
  }

  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      {/* Điện thoại: tab dưới đáy; tablet: thanh bên icon; laptop: thanh bên đầy đủ */}
      <nav
        className="fixed inset-x-0 bottom-0 z-10 flex border-t border-slate-200 bg-white md:static md:w-20 md:flex-col md:border-t-0 md:border-r lg:w-56"
        aria-label="Điều hướng chính"
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => go(t.id)}
            aria-current={active === t.id ? 'page' : undefined}
            className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-sm md:flex-none md:py-4 lg:flex-row lg:justify-start lg:gap-3 lg:px-5 lg:text-base ${
              active === t.id ? 'font-semibold text-brand-700' : 'text-slate-600'
            }`}
          >
            <Icon name={t.icon} size={22} />
            {t.label}
          </button>
        ))}
      </nav>

      <main className="min-w-0 flex-1 space-y-4 p-4 pb-24 md:p-6 md:pb-6">
        <div className="no-print flex items-center gap-3">
          {tool && (
            <a href="#/" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-lg" aria-label="Về trang Kho">
              ←
            </a>
          )}
          <h1 className="min-w-0 flex-1 text-2xl font-bold">{title}</h1>
          <span
            role="status"
            className={`inline-flex min-h-8 items-center gap-1.5 rounded-full px-3 text-sm font-medium ${online ? 'bg-brand-50 text-brand-800' : 'bg-amber-100 text-amber-900'}`}
          >
            <Icon name="dot" size={10} />
            {online ? 'Trực tuyến' : 'Ngoại tuyến'}
          </span>
          {tempOnly && (
            <a href="#/data" className="inline-flex min-h-8 items-center rounded-full bg-amber-100 px-3 text-sm font-medium text-amber-900">
              Lưu tạm
            </a>
          )}
                    <UserMenu
            mode={mode}
            onSwitchMode={setMode}
            onOpenTerms={() => {
              location.hash = '#/dieu-khoan'
            }}
            onGoAccount={() => go('me')}
          />
        </div>

        {tool ? (
          <Suspense fallback={<p className="text-slate-600">Đang tải…</p>}>
            <tool.page />
          </Suspense>
        ) : active === 'overview' ? (
          <Suspense fallback={<p className="text-slate-600">Đang tải…</p>}>
            <OverviewPage />
          </Suspense>
        ) : active === 'tools' ? (
          <div className="space-y-6">
            {GROUPS.map((g) => (
              <section key={g} aria-labelledby={`grp-${g}`} className="space-y-2">
                <h2 id={`grp-${g}`} className="text-sm font-semibold uppercase tracking-wide text-slate-600">{g}</h2>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {TOOLS.filter((t) => t.group === g).map((t) => (
                    <a key={t.path} href={`#/${t.path}`} className="flex min-h-20 items-center gap-4 rounded-xl bg-white p-4 shadow-sm hover:bg-slate-50">
                      <Icon name={t.icon} size={32} className="text-brand-700" />
                      <span>
                        <span className="block text-lg font-semibold">{t.title}</span>
                        <span className="block text-sm text-slate-600">{t.hint}</span>
                      </span>
                    </a>
                  ))}
                </div>
              </section>
            ))}
          </div>
        ) : active === 'orders' ? (
          <Suspense fallback={<p className="text-slate-600">Đang tải…</p>}>
            <OrdersPage />
          </Suspense>
        ) : active === 'me' ? (
          <Suspense fallback={<p className="text-slate-600">Đang tải…</p>}>
            <AccountPage />
          </Suspense>
        ) : (
          <Suspense fallback={<p className="text-slate-600">Đang tải…</p>}>
            <CarriersPage />
          </Suspense>
        )}
      </main>
    </div>
  )
}
