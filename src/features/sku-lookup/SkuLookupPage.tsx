import { useEffect, useMemo, useState } from 'react'
import { NoDataNotice } from '../../shared/inventory/hooks.tsx'
import { applyCountSplit, getPeriodLines, getRowsBySku, getUomMap, listCountPeriods, listSources, searchSkus, type CountPeriod, type SkuHit, type SkuRow } from '../../shared/inventory/repo.ts'
import { flagOf, FLAG_TEXT, fmtDate, fmtQty } from '../../shared/inventory/sheet.ts'
import { makeUomLabeler } from '../../shared/inventory/uom.ts'
import { getPickedByLot, listPeriodParts, resetUnappliedParts, type CountSession } from '../../shared/inventory/history.ts'
import { aggregatePacks, fmtAgg } from '../../shared/inventory/pack.ts'
import { lineStatus, originOf, partLocation } from '../../shared/inventory/count-period.ts'
import { Button, Card, inputClass, Notice, useLoad } from '../../shared/ui/ui.tsx'
import { confirmDialog } from '../../shared/ui/Dialog.tsx'

import CountDrawer, { type PeriodCtx } from './CountDrawer.tsx'
import HistoryPage from './HistoryPage.tsx'
import { lotRemaining } from './calc.ts'
import PeriodBar, { openPeriodFor, type StatusFilter } from './PeriodBar.tsx'
import PickForm, { type LocTarget } from './PickForm.tsx'
import { ClearableInput } from '../../shared/ui/ClearableInput.tsx'

const round4 = (v: number) => Math.round(v * 1e4) / 1e4
const LIST_MAX = 100

export default function SkuLookupPage() {
  const sources = useLoad(listSources, [])
  const uomMap = useLoad(getUomMap, [])
  const uomOf = useMemo(() => makeUomLabeler(uomMap.data ?? {}), [uomMap.data])
  const [term, setTerm] = useState('')
  const [hits, setHits] = useState<SkuHit[]>([])
  const [sku, setSku] = useState('')
  const [rows, setRows] = useState<SkuRow[] | null>(null)
  const [picked, setPicked] = useState<Map<number, number>>(new Map())
  const [showHistory, setShowHistory] = useState(false)
  const [panel, setPanel] = useState<{ kind: 'count' | 'pick'; target: LocTarget; period?: PeriodCtx } | null>(null)
  const periods = useLoad(listCountPeriods, [])
  const [periodId, setPeriodId] = useState<number | null>(null)
  const [pickedPeriod, setPickedPeriod] = useState(false) // người dùng đã tự chọn (kể cả "không chọn")
  const [filter, setFilter] = useState<StatusFilter>('all')
  const [barOpen, setBarOpen] = useState(false)
  const [snap, setSnap] = useState<Awaited<ReturnType<typeof getPeriodLines>>>([])
  const [parts, setParts] = useState<CountSession[]>([])
  const [msg, setMsg] = useState<{ kind: 'info' | 'error'; text: string } | null>(null)
  const periodList = periods.data ?? []
  // Mặc định: kỳ mở mới nhất (danh sách đã sắp id giảm dần).
  const effId = pickedPeriod ? periodId : (periodList.find((p) => !p.closed_at)?.id ?? null)
  const period = periodList.find((p) => p.id === effId) ?? null

  async function loadPeriod() {
    if (!period) return
    const [l, p] = await Promise.all([getPeriodLines(period.id), listPeriodParts(period.id)])
    setSnap(l)
    setParts(p)
  }
  useEffect(() => { if (period) loadPeriod().catch(() => {}) }, [period?.id, periods.data]) // eslint-disable-line react-hooks/exhaustive-deps

  const partsOf = useMemo(() => {
    const m = new Map<number, CountSession[]>()
    for (const p of parts) if (p.origin_lot_id != null) m.set(p.origin_lot_id, [...(m.get(p.origin_lot_id) ?? []), p])
    return m
  }, [parts])
  const snapOf = useMemo(() => new Map(snap.filter((l) => l.origin_lot_id != null).map((l) => [l.origin_lot_id as number, l])), [snap])
  const listed = useMemo(() => {
    if (!period) return []
    return snap.filter((l) => {
      const st = lineStatus(l.qty_system, partsOf.get(l.origin_lot_id ?? -1) ?? [])
      return filter === 'all' || st === filter
    })
  }, [snap, partsOf, filter, period])

  async function refreshAll() {
    periods.reload()
    if (sku) await show(sku)
  }

  /** Kỳ áp cho một dòng tồn: kỳ đang chọn nếu cùng nguồn, ngược lại kỳ mở của nguồn đó. */
  function periodFor(source: string): CountPeriod | null {
    if (period && period.source === source) return period
    return periodList.find((p) => p.source === source && !p.closed_at) ?? null
  }

  async function startCount(r: SkuRow, target: LocTarget, edit?: CountSession) {
    setMsg(null)
    let p = periodFor(r.source)
    const origin = originOf(r)
    if (!p && sources.data) {
      const src = sources.data.find((s) => s.name === r.source)
      if (src && (await confirmDialog(`Nguồn "${src.name}" chưa có kỳ kiểm mở.
Mở kỳ kiểm mới để cộng dồn số đếm theo vị trí?`, { okText: 'Mở kỳ kiểm' }))) {
        try {
          const id = await openPeriodFor(src, periodList)
          if (id != null) {
            setPeriodId(id)
            setPickedPeriod(true)
            p = (await listCountPeriods()).find((x) => x.id === id) ?? null
            periods.reload()
          }
        } catch (e) {
          return setMsg({ kind: 'error', text: e instanceof Error ? e.message : String(e) })
        }
      }
    }
    if (!p || origin == null) return setPanel({ kind: 'count', target })
    const lines = p.id === period?.id ? snap : await getPeriodLines(p.id)
    const line = lines.find((l) => l.origin_lot_id === origin)
    const all = p.id === period?.id ? parts : await listPeriodParts(p.id)
    const mine = all.filter((x) => x.origin_lot_id === origin)
    const ctx: PeriodCtx = {
      periodId: p.id, origin, snapQty: line?.qty_system ?? 0,
      otherTotal: mine.filter((x) => x.id !== edit?.id).reduce((a, x) => a + x.qty_counted, 0),
      usedLocations: [...new Set(all.map(partLocation).filter(Boolean))],
      editing: edit,
    }
    setPanel({ kind: 'count', target, period: ctx })
  }

  async function lock(p: CountPeriod, origin: number) {
    setMsg(null)
    try {
      const r = await applyCountSplit(p.id, origin)
      setMsg({
        kind: 'info',
        text: !r.applied ? 'Không có phần mới để chốt.'
          : r.over > 0 ? `Đã chốt vị trí. Đếm dư ${fmtQty(r.over)} so với tồn: tồn không tăng.`
          : r.remainder > 0 ? `Đã chốt vị trí. Còn ${fmtQty(r.remainder)} ở vị trí cũ (chưa tìm thấy).`
          : 'Đã chốt vị trí.',
      })
      await refreshAll()
    } catch (e) {
      setMsg({ kind: 'error', text: e instanceof Error ? e.message : String(e) })
    }
  }

  async function reset(p: CountPeriod, origin: number) {
    if (!(await confirmDialog('Kiểm lại từ đầu: xoá các phần đếm chưa chốt của dòng này (phần đã chốt giữ nguyên). Tiếp tục?', { okText: 'Kiểm lại', danger: true }))) return
    await resetUnappliedParts(p.id, origin)
    await loadPeriod()
  }

  useEffect(() => {
    let alive = true
    const t = setTimeout(() => searchSkus(term).then((h) => alive && setHits(h), () => {}), 120)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [term])

  async function show(code: string) {
    setBarOpen(false)
    setSku(code)
    setTerm(code)
    setHits([])
    setPicked(await getPickedByLot(code).catch(() => new Map()))
    setRows(await getRowsBySku(code))
  }

  if (showHistory) return <HistoryPage onBack={() => { setShowHistory(false); if (sku) show(sku) }} />

  if (!sources.loading && (sources.data?.length ?? 0) === 0) return <NoDataNotice />

  const exact = hits.find((h) => h.sku.toLowerCase() === term.trim().toLowerCase())
  const total = (rows ?? []).reduce((s, r) => s + (r.qty_system ?? 0), 0)

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        {sources.data && sources.data.length > 0 && (
          <PeriodBar
            sources={sources.data}
            periods={periodList}
            selectedId={effId}
            filter={filter}
            expanded={barOpen}
            onToggle={() => setBarOpen((v) => !v)}
            trailing={<Button className="shrink-0" onClick={() => setShowHistory(true)}>Lịch sử</Button>}
            onSelect={(id) => { setPeriodId(id); setPickedPeriod(true) }}
            onFilter={(f) => { setFilter(f); setTerm(''); setSku(''); setRows(null); setHits([]) }}
            onChanged={(id) => { setPeriodId(id); setPickedPeriod(true); periods.reload() }}
          />
        )}
        {(sources.data?.length ?? 0) === 0 && <Button onClick={() => setShowHistory(true)}>Lịch sử</Button>}
        <ClearableInput wrapClass="block"
          className={`${inputClass} text-lg`}
          value={term}
          autoFocus
          autoComplete="off"
          inputMode="text"
          placeholder="Gõ SKU hoặc tên hàng"
          aria-label="SKU"
          onChange={(e) => {
            setTerm(e.target.value)
            setRows(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (exact || hits[0])) show((exact ?? hits[0]).sku)
          }}
        />
        {hits.length > 0 && !rows && (
          <ul className="overflow-hidden rounded-xl bg-white shadow-sm">
            {hits.map((h) => (
              <li key={h.sku}>
                <button type="button" className="block min-h-12 w-full border-b border-slate-100 px-3 py-2 text-left" onClick={() => show(h.sku)}>
                  <span className="font-semibold">{h.sku}</span>
                  <span className="block text-sm text-slate-600">{h.description}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {term.trim() && hits.length === 0 && !rows && <p className="text-slate-600">Không thấy SKU nào khớp.</p>}
      </div>

      {msg && <Notice kind={msg.kind === 'error' ? 'error' : 'info'}>{msg.text}</Notice>}

      {!rows && !term.trim() && period && (
        <div className="space-y-2">
          <p className="text-slate-600">{listed.length} dòng · {period.name}{period.closed_at ? ' (đã đóng)' : ''}</p>
          <ul className="overflow-hidden rounded-xl bg-white shadow-sm">
            {listed.slice(0, LIST_MAX).map((l) => {
              const ps = partsOf.get(l.origin_lot_id ?? -1) ?? []
              const tot = ps.reduce((a, x) => a + x.qty_counted, 0)
              return (
                <li key={l.id}>
                  <button type="button" className="block min-h-12 w-full border-b border-slate-100 px-3 py-2 text-left" onClick={() => show(l.sku)}>
                    <span className="font-semibold">{l.sku}</span>
                    <span className="block break-words text-sm text-slate-600">{l.description}</span>
                    <span className="block text-sm">
                      File <b>{fmtQty(l.qty_system)}</b> · Đếm <b>{ps.length ? fmtQty(round4(tot)) : '—'}</b>
                      {ps.length > 0 && <> · Lệch <b className={round4(tot - l.qty_system) === 0 ? 'text-green-700' : 'text-red-700'}>{fmtQty(round4(tot - l.qty_system))}</b></>}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
          {listed.length > LIST_MAX && <p className="text-slate-600">còn {listed.length - LIST_MAX} dòng</p>}
        </div>
      )}

      {rows && (
        <div className="space-y-3">
          {rows.length === 0 ? (
            <Notice kind="warn">Không có dòng nào cho SKU {sku}.</Notice>
          ) : (
            <>
              <div>
                <h2 className="text-xl font-bold">{sku}</h2>
                <p className="text-slate-700">{rows[0].description}</p>
                <p className="text-slate-600">{rows.length} dòng · tổng SL hệ thống: <b>{fmtQty(total)}</b></p>
              </div>
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {rows.map((r) => {
                  const f = flagOf(r.qty_system)
                  const bad = r.condition && r.condition.toUpperCase() !== 'GOOD'
                  const pk = (r.lot_id != null ? picked.get(r.lot_id) : undefined) ?? 0
                  const target: LocTarget = {
                    sku, description: rows[0].description ?? '', source: r.source ?? '', location: r.location ?? '',
                    batch_no: r.batch_no ?? '', uom: uomOf(r.uom_raw), qtySystem: r.qty_system, picked: pk,
                    lot_id: r.lot_id ?? null, manuf_date: r.manuf_date ?? '',
                  }
                  const rp = periodFor(r.source ?? '')
                  const origin = originOf(r)
                  const myParts = rp && rp.id === period?.id && origin != null ? (partsOf.get(origin) ?? []) : []
                  const sl = origin != null ? snapOf.get(origin) : undefined
                  const gone = rp?.closed_at != null
                  const unapplied = myParts.some((x) => !x.split_applied)
                  const cnt = myParts.reduce((a, x) => a + x.qty_counted, 0)
                  const sys = sl?.qty_system ?? 0
                  const splitFrom = r.origin_lot_id != null && r.origin_lot_id !== r.lot_id
                  return (
                    <Card key={r.id} className="space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-2xl font-bold">{r.location || '—'}</p>
                        <p className="text-right text-2xl font-bold">
                          {fmtQty(r.qty_system)} <span className="text-base font-normal">{uomOf(r.uom_raw)}</span>
                          {f && <span className="ml-1 rounded bg-amber-200 px-1 text-xs font-bold text-amber-900">{FLAG_TEXT[f]}</span>}
                        </p>
                      </div>
                      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-base">
                        {([
                          ['Batch', r.batch_no],
                          ['Ngày SX', fmtDate(r.manuf_date)],
                          ['Ngày nhập', fmtDate(r.receive_date)],
                          ['Hạn dùng', fmtDate(r.expiry_date)],
                          ['Tình trạng', r.condition],
                          ['Lot', r.lot_no],
                          ['Lô #', r.lot_id != null ? String(r.lot_id) : ''],
                          ['Kho', r.warehouse],
                          ['Nguồn', r.source],
                        ] as const).map(([k, v]) =>
                          v ? (
                            <div key={k} className="contents">
                              <dt className="text-slate-500">{k}</dt>
                              <dd className={k === 'Tình trạng' && bad ? 'font-bold text-red-700' : 'font-medium'}>{v}</dd>
                            </div>
                          ) : null,
                        )}
                      </dl>
                      <p className="text-base">
                        Đã lấy: <b>{fmtQty(pk)}</b> · Tồn ước tính: <b>{fmtQty(lotRemaining(r.qty_system, pk))}</b>
                      </p>
                      {splitFrom && <p className="text-sm text-slate-600">tách từ Lô #{r.origin_lot_id}</p>}
                      {rp && origin != null && myParts.length > 0 && (
                        <div className="space-y-1 rounded-lg bg-slate-50 p-2">
                          <p className="font-semibold">Đã đếm</p>
                          <ul className="divide-y divide-slate-200">
                            {myParts.map((x) => (
                              <li key={x.id} className="flex items-center justify-between gap-2 py-1">
                                <span className="min-w-0 break-words">
                                  {partLocation(x) || '(không vị trí)'} · <b>{fmtQty(x.qty_counted)}</b>
                                  {x.pack_size != null && <span className="text-sm text-slate-600"> ({fmtAgg(aggregatePacks([x]))})</span>}
                                  {x.split_applied ? <span className="ml-1 rounded bg-green-100 px-1 text-xs font-semibold text-green-800">đã chốt</span> : null}
                                </span>
                                {!gone && <Button className="px-3" onClick={() => startCount(r, target, x)}>Sửa</Button>}
                              </li>
                            ))}
                          </ul>
                          <p className={`font-bold ${round4(cnt - sys) === 0 ? 'text-green-700' : 'text-red-700'}`}>
                            Tổng đếm {fmtQty(round4(cnt))} / hệ thống {fmtQty(sys)} · Lệch {fmtQty(round4(cnt - sys))} · {new Set(myParts.map(partLocation)).size} vị trí
                          </p>
                          {!gone && unapplied && (
                            <div className="flex flex-wrap gap-2 pt-1">
                              <Button kind="primary" className="flex-1" onClick={() => lock(rp, origin)}>Chốt vị trí</Button>
                              <Button kind="danger" className="flex-1" onClick={() => reset(rp, origin)}>Kiểm lại từ đầu</Button>
                            </div>
                          )}
                        </div>
                      )}
                      <div className="flex gap-2 pt-1">
                        <Button className="flex-1" disabled={gone} onClick={() => startCount(r, target)}>{gone ? 'Kỳ đã đóng' : myParts.length ? 'Ghi thêm' : 'Kiểm'}</Button>
                        <Button className="flex-1" onClick={() => setPanel({ kind: 'pick', target })}>Lấy hàng</Button>
                      </div>
                    </Card>
                  )
                })}
              </div>
            </>
          )}
        </div>
      )}
      {panel?.kind === 'count' && <CountDrawer target={panel.target} period={panel.period} onClose={() => setPanel(null)} onSaved={() => { loadPeriod().catch(() => {}) }} />}
      {panel?.kind === 'pick' && (
        <PickForm target={panel.target} onClose={() => setPanel(null)} onSaved={() => getPickedByLot(sku).then(setPicked, () => {})} />
      )}
    </div>
  )
}
