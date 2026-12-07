import { useEffect, useRef, useState } from 'react'
import { getStockAlerts, type StockAlerts } from '../../shared/inventory/repo.ts'
import { fmtN } from '../../shared/inventory/pack.ts'
import { fmtPct, LEVEL_LABEL, WAREHOUSE_LABEL, type SkuAlert, type SkuLevel, type StockAlertReport } from '../../shared/inventory/threshold.ts'
import { Card, Notice, useLoad } from '../../shared/ui/ui.tsx'
import { Icon } from '../../shared/ui/icons.tsx'

type Filter = Exclude<SkuLevel, 'ok'> | 'alerts' | 'all'

const TONE: Record<Exclude<SkuLevel, 'ok'>, { tile: string; chip: string }> = {
  out: { tile: 'border-red-300 bg-red-50 text-red-800', chip: 'bg-red-100 text-red-800' },
  low: { tile: 'border-amber-300 bg-amber-50 text-amber-900', chip: 'bg-amber-100 text-amber-900' },
  max: { tile: 'border-orange-300 bg-orange-50 text-orange-900', chip: 'bg-orange-100 text-orange-900' },
}

/** Thanh 3 đoạn: dưới Tối thiểu (vàng) · trong ngưỡng (xanh) · từ Tối đa (cam); chấm = tồn hiện tại. */
function RangeBar({ a }: { a: SkuAlert }) {
  const top = Math.max(a.max_qty ?? 0, (a.min_qty ?? 0) * 2, a.avail, 1) * 1.15
  const pct = (v: number) => Math.min(100, Math.max(0, (v / top) * 100))
  const lo = a.min_qty != null ? pct(a.min_qty) : 0
  const hi = a.max_qty != null ? pct(a.max_qty) : 100
  return (
    <div className="relative h-2.5 w-full" aria-hidden="true">
      <div className="flex h-2.5 w-full overflow-hidden rounded-full">
        <span className="h-full bg-amber-300" style={{ width: `${lo}%` }} />
        <span className="h-full bg-emerald-400" style={{ width: `${hi - lo}%` }} />
        <span className="h-full bg-orange-400" style={{ width: `${100 - hi}%` }} />
      </div>
      <span className="absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-slate-900 shadow" style={{ left: `${pct(Math.max(0, a.avail))}%` }} />
    </div>
  )
}

function AlertRow({ a }: { a: SkuAlert }) {
  const limits = [a.min_qty != null ? `Tối thiểu ${fmtN(a.min_qty)}` : '', a.max_qty != null ? `Tối đa ${fmtN(a.max_qty)}` : ''].filter(Boolean).join(' · ')
  return (
    <li className="min-w-0 space-y-1.5 py-2.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate"><b>{a.sku}</b>{a.description && <span className="text-slate-600"> · {a.description}</span>}</p>
          <p className="text-sm text-slate-600">
            {a.missing ? 'Không có trong file tồn' : `Tồn file ${fmtN(a.total)} − đã lấy ${fmtN(a.picked)}`}
            {a.open > 0 && ` · lệnh mở còn ${fmtN(a.open)}`}
            {a.overPicked && ' · lấy vượt tồn file'}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-xl font-bold tabular-nums">{fmtN(a.avail)}</p>
          {a.level !== 'ok' && <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${TONE[a.level].chip}`}>{LEVEL_LABEL[a.level]}</span>}
        </div>
      </div>
      <RangeBar a={a} />
      <p className="text-xs text-slate-500">{limits}</p>
    </li>
  )
}

/** Biểu đồ tròn: tỷ lệ SKU (có Tối đa) đang chạm Tối đa; vạch = mức cam / đỏ. */
function WarehouseGauge({ r, warnPct, critPct }: { r: StockAlertReport; warnPct: number; critPct: number }) {
  if (r.warehouse === 'none' || r.ratioPct == null) return null
  const R = 40
  const C = 2 * Math.PI * R
  const color = r.warehouse === 'crit' ? '#dc2626' : r.warehouse === 'warn' ? '#f97316' : '#10b981'
  const label = r.warehouse === 'crit' || r.warehouse === 'warn' ? WAREHOUSE_LABEL[r.warehouse] : 'Kho trong ngưỡng'
  const tick = (p: number, c: string) => {
    const a = (p / 100) * 2 * Math.PI - Math.PI / 2
    const x1 = 50 + (R - 9) * Math.cos(a), y1 = 50 + (R - 9) * Math.sin(a)
    const x2 = 50 + (R + 9) * Math.cos(a), y2 = 50 + (R + 9) * Math.sin(a)
    return <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={c} strokeWidth={2.5} strokeLinecap="round" />
  }
  return (
    <div className="flex items-center gap-4 rounded-lg bg-slate-50 p-3" role={r.warehouse === 'ok' ? undefined : 'alert'}>
      <svg viewBox="0 0 100 100" className="size-28 shrink-0" aria-label={`${fmtPct(r.ratioPct)} SKU chạm Tối đa`} role="img">
        <circle cx="50" cy="50" r={R} fill="none" stroke="#e2e8f0" strokeWidth="12" />
        <circle cx="50" cy="50" r={R} fill="none" stroke={color} strokeWidth="12" strokeDasharray={`${(Math.min(100, r.ratioPct) / 100) * C} ${C}`} transform="rotate(-90 50 50)" />
        {tick(warnPct, '#f97316')}
        {tick(critPct, '#dc2626')}
        <text x="50" y="55" textAnchor="middle" fontSize="18" fontWeight="700" fill="#0f172a">{fmtPct(Math.round(r.ratioPct))}</text>
      </svg>
      <div className="min-w-0 space-y-1">
        <p className="flex items-center gap-1.5 text-lg font-semibold" style={{ color }}>
          {r.warehouse !== 'ok' && <Icon name="alert" size={20} />}{label}
        </p>
        <p className="text-base text-slate-700">Có {r.atMax}/{r.withMax} SKU đạt ngưỡng tối đa</p>
        <p className="flex flex-wrap gap-x-3 text-sm text-slate-500">
          <span><span className="mr-1 inline-block h-2.5 w-1 rounded bg-orange-500 align-middle" />cam từ {warnPct}%</span>
          <span><span className="mr-1 inline-block h-2.5 w-1 rounded bg-red-600 align-middle" />đỏ từ {critPct}%</span>
        </p>
      </div>
    </div>
  )
}

/** Khối cảnh báo tồn. limit: số dòng tối đa (Tổng quan); không có = toàn bộ (trang Ngưỡng tồn). */
export function AlertsView({ data, limit }: { data: StockAlerts; limit?: number }) {
  // Danh sách chỉ hiện khi bấm một thẻ; bấm ra ngoài khối hoặc Esc thì ẩn.
  const [filter, setFilter] = useState<Filter | null>(null)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!filter) return
    const out = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) setFilter(null) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setFilter(null) }
    document.addEventListener('pointerdown', out)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('keydown', esc) }
  }, [filter])
  if (data.status === 'no-thresholds') {
    return <Notice>Chưa có ngưỡng tồn. Vào <a className="font-medium underline" href="#/nguong-ton">Ngưỡng tồn</a> để tải file mẫu và nạp ngưỡng theo SKU.</Notice>
  }
  if (data.status === 'no-source') {
    return (
      <Notice kind="warn">
        {data.sources.length ? 'Có nhiều nguồn tồn: chọn nguồn dùng để so ngưỡng ở ' : 'Chưa nạp file tồn. Nạp ở trang Nạp dữ liệu, rồi xem lại '}
        <a className="font-medium underline" href={data.sources.length ? '#/nguong-ton' : '#/data'}>{data.sources.length ? 'Ngưỡng tồn' : 'Nạp dữ liệu'}</a>.
      </Notice>
    )
  }
  const r = data.report
  const shown = filter ? r.items.filter((a) => (filter === 'all' ? true : filter === 'alerts' ? a.level !== 'ok' : a.level === filter)) : []
  const list = limit ? shown.slice(0, limit) : shown
  const tile = (lv: Exclude<SkuLevel, 'ok'>) => (
    <button
      key={lv}
      type="button"
      aria-pressed={filter === lv}
      onClick={() => setFilter(filter === lv ? null : lv)}
      className={`min-h-20 rounded-xl border p-3 text-left ${r.counts[lv] ? TONE[lv].tile : 'border-slate-200 bg-white text-slate-500'} ${filter === lv ? 'ring-2 ring-brand-600' : ''}`}
    >
      <span className="block text-3xl font-bold tabular-nums">{r.counts[lv]}</span>
      <span className="block text-base">{LEVEL_LABEL[lv]}</span>
    </button>
  )
  return (
    <div className="min-w-0 space-y-3">
      <WarehouseGauge r={r} warnPct={data.settings.warnPct} critPct={data.settings.critPct} />
      <div ref={box} className="min-w-0 space-y-3">
      <div className="grid grid-cols-3 gap-3">{(['out', 'low', 'max'] as const).map(tile)}</div>
      {!limit && (
        <div className="flex flex-wrap gap-2 text-sm">
          {([['alerts', 'Có cảnh báo'], ['all', `Tất cả ${r.withThreshold} SKU`]] as const).map(([f, label]) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(filter === f ? null : f)}
              className={`min-h-9 rounded-full px-3 ${filter === f ? 'bg-brand-600 text-white' : 'border border-slate-300 bg-white'}`}>{label}</button>
          ))}
        </div>
      )}
      {limit && shown.length > limit && (
        <p className="text-sm text-slate-600">Đang hiện {limit}/{shown.length} SKU. Bấm <b>Ngưỡng tồn</b> ở góc trên để xem đủ danh sách.</p>
      )}
      {!filter ? (
        <p className="text-sm text-slate-500">Bấm một thẻ để xem danh sách SKU.</p>
      ) : list.length === 0 ? (
        <Notice>{filter === 'alerts' ? `Tất cả ${r.withThreshold} SKU có ngưỡng đều trong ngưỡng.` : 'Không có SKU nào ở mức này.'}</Notice>
      ) : (
        <ul className="min-w-0 divide-y divide-slate-100">{list.map((a) => <AlertRow key={a.sku_key} a={a} />)}</ul>
      )}
      </div>
      <p className="text-sm text-slate-500">
        Theo nguồn <b>{data.source}</b>, nạp {data.loadedAt || '–'} · {r.withThreshold} SKU có ngưỡng
        {r.missing ? ` · ${r.missing} SKU không có trong file tồn` : ''}
        {data.settings.subtractOpen ? ' · đã trừ lệnh lấy hàng đang mở' : ''}
        
      </p>
    </div>
  )
}

/** Khối trên trang Tổng quan: tự tính lại mỗi lần mở trang. */
export default function AlertsCard({ limit = 10 }: { limit?: number }) {
  const s = useLoad(getStockAlerts, [])
  return (
    <Card className="min-w-0 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Cảnh báo tồn kho</h2>
        <a href="#/nguong-ton" className="text-sm font-medium text-brand-700 underline">Ngưỡng tồn</a>
      </div>
      {s.loading && !s.data && <p className="text-slate-500">Đang tính…</p>}
      {s.error && <Notice kind="warn">Chưa tính được cảnh báo: {s.error}</Notice>}
      {s.data && <AlertsView data={s.data} limit={limit} />}
    </Card>
  )
}
