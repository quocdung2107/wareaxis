import { useMemo, useState } from 'react'
import { buildPeriodSheetRows, periodCounts, periodCurrentRows, periodPacks } from '../../shared/inventory/count-period.ts'
import { listCellDecisions, listPeriodParts } from '../../shared/inventory/history.ts'
import { findLocationConflicts } from '../../shared/inventory/reconcile.ts'
import ReconcilePanel, { type ConflictRow } from './ReconcilePanel.tsx'
import { NoDataNotice, useSourceRows } from '../../shared/inventory/hooks.tsx'
import { getCountSettings, getPeriodLines, listCountPeriods, listSkuPacks, listSkuTolerances } from '../../shared/inventory/repo.ts'
import {
  defaultSpec, diffLevel, fmtAgg, fmtBook, fmtN, groupSpecs, PACK_EXPORT_HEADER, packExportCells, packKey, resolveTolerance,
  type DiffLevel, type PackAgg, type PackSpec, type Tolerance,
} from '../../shared/inventory/pack.ts'
import {
  buildSheet, countLines, DEFAULT_OPTIONS, distinct, FLAG_TEXT, fmtDate, fmtQty, rackGroup, sheetKey,
  type SheetGroup, type SheetLine, type SheetOptions,
} from '../../shared/inventory/sheet.ts'
import { Button, Card, downloadBlob, Field, inputClass, Notice, printPage, useLoad, usePersisted } from '../../shared/ui/ui.tsx'
import { ClearableInput } from '../../shared/ui/ClearableInput.tsx'

type Prefs = {
  merge: boolean
  blind: boolean
  cols: { batch: boolean; manuf: boolean; receive: boolean; expiry: boolean; condition: boolean; note: boolean }
}
const DEFAULT_PREFS: Prefs = {
  merge: true,
  blind: false,
  cols: { batch: true, manuf: true, receive: true, expiry: true, condition: true, note: true },
}
const COL_LABELS: Record<keyof Prefs['cols'], string> = {
  batch: 'Batch No',
  manuf: 'Ngày SX',
  receive: 'Ngày nhập',
  expiry: 'Hạn dùng',
  condition: 'Tình trạng',
  note: 'Ghi chú',
}

type Counts = Map<string, number>
type Notes = Map<string, string>

/** Kiểm theo quy cách: quy cách mặc định theo SKU, tổng hợp bao + lẻ theo khoá dòng, ngưỡng lệch. */
interface PackView {
  enabled: boolean
  specOf: (sku: string) => PackSpec | null
  packs: Map<string, PackAgg>
  tolOf: (sku: string) => Tolerance
}
const NO_PACK: PackView = { enabled: false, specOf: () => null, packs: new Map(), tolOf: () => ({ tol_pct: null, tol_kg: null }) }
const LEVEL_CLASS: Record<DiffLevel, string> = { match: 'text-green-700', within: 'text-amber-600 print:text-black', over: 'text-red-700 print:text-black' }
const levelOf = (l: SheetLine, counts: Counts, pv: PackView): DiffLevel | null => {
  const d = diffOf(l, counts)
  return d === null ? null : diffLevel(d, l.qty_system, pv.tolOf(l.sku))
}
const specText = (s: PackSpec | null) => (s ? `${s.pack_name} ${fmtN(s.pack_size)}${s.tare_kg ? ` · vỏ ${fmtN(s.tare_kg)}` : ''}` : '')
/** Chênh lệch = đếm - SL hệ thống (null coi như 0); chỉ khi có số đếm. */
const diffOf = (l: SheetLine, counts: Counts): number | null => {
  const c = counts.get(l.key)
  return c === undefined ? null : c - (l.qty_system ?? 0)
}
const fmtDiff = (d: number | null) => (d === null ? '' : `${d > 0 ? '+' : ''}${fmtQty(d)}`)

const today = () => new Date().toISOString().slice(0, 10)

function Flag({ line }: { line: SheetLine }) {
  if (!line.flag) return null
  return <span className="ml-1 rounded bg-amber-200 px-1 text-xs font-bold text-amber-900 print:border print:border-black print:bg-white print:text-black">{FLAG_TEXT[line.flag]}</span>
}

function SheetTable({ group, title, prefs, counts, notes, pv }: { group: SheetGroup; title: string; prefs: Prefs; counts: Counts; notes: Notes; pv: PackView }) {
  const { cols, blind } = prefs
  const th = 'border border-slate-400 px-1.5 py-1 text-left font-semibold'
  const td = 'border border-slate-400 px-1.5 py-1 align-top'
  const small = 'text-[8pt] leading-tight'
  const span = 7 - (blind ? 1 : 0) + (pv.enabled ? 3 : 0) + Object.values(cols).filter(Boolean).length
  return (
    <section className="hidden overflow-x-auto md:block print:block">
      <table className="w-full border-collapse text-sm print:text-[9pt]">
        <thead>
          <tr>
            <th colSpan={span} className="border border-slate-400 bg-slate-100 px-2 py-1.5 text-left text-base print:bg-white">
              {title} · Dãy <b>{group.name}</b> · {group.lines.length} dòng
            </th>
          </tr>
          <tr className="bg-slate-50 print:bg-white">
            <th className={th}>Vị trí</th>
            <th className={th}>SKU</th>
            <th className={th}>Tên hàng</th>
            <th className={th}>ĐVT</th>
            {!blind && <th className={`${th} text-right`}>SL hệ thống</th>}
            {pv.enabled && <th className={`${th} ${small}`}>Quy cách</th>}
            {pv.enabled && <th className={`${th} w-20`}>Bao nguyên</th>}
            {pv.enabled && <th className={`${th} w-20`}>Kg lẻ</th>}
            <th className={`${th} w-24`}>SL thực đếm</th>
            <th className={`${th} w-24`}>Chênh lệch</th>
            {cols.batch && <th className={`${th} ${small}`}>Batch No</th>}
            {cols.manuf && <th className={`${th} ${small}`}>Ngày SX</th>}
            {cols.receive && <th className={`${th} ${small}`}>Ngày nhập</th>}
            {cols.expiry && <th className={`${th} ${small}`}>Hạn dùng</th>}
            {cols.condition && <th className={`${th} ${small}`}>Tình trạng</th>}
            {cols.note && <th className={`${th} w-32`}>Ghi chú</th>}
          </tr>
        </thead>
        <tbody>
          {group.lines.map((l) => (
            <tr key={l.key} className="h-9 print:h-[8mm]">
              <td className={`${td} whitespace-nowrap font-semibold`}>{l.location}</td>
              <td className={`${td} whitespace-nowrap`}>{l.sku}</td>
              <td className={td}>{l.description}</td>
              <td className={td}>{l.uom}</td>
              {!blind && (
                <td className={`${td} whitespace-nowrap text-right font-semibold`}>
                  {fmtQty(l.qty_system)}
                  <Flag line={l} />
                  {pv.enabled && pv.specOf(l.sku) && <span className={`block font-normal text-slate-500 ${small}`}>{fmtBook(l.qty_system, pv.specOf(l.sku)!)}</span>}
                </td>
              )}
              {pv.enabled && <td className={`${td} ${small}`}>{specText(pv.specOf(l.sku))}</td>}
              {pv.enabled && <td className={`${td} whitespace-nowrap text-right`}>{pv.packs.get(l.key)?.specs.map((x) => fmtN(x.count)).join('; ') ?? ''}</td>}
              {pv.enabled && <td className={`${td} whitespace-nowrap text-right`}>{pv.packs.has(l.key) ? fmtN(pv.packs.get(l.key)!.loose_kg) : ''}</td>}
              <td className={`${td} whitespace-nowrap text-right font-semibold`}>{counts.has(l.key) ? fmtQty(counts.get(l.key)!) : ''}</td>
              <td className={`${td} whitespace-nowrap text-right font-semibold ${LEVEL_CLASS[levelOf(l, counts, pv) ?? 'match']}`}>{fmtDiff(diffOf(l, counts))}</td>
              {cols.batch && <td className={`${td} ${small}`}>{l.batch_no}{l.lots > 1 ? ` (${l.lots} lot)` : ''}</td>}
              {cols.manuf && <td className={`${td} ${small}`}>{fmtDate(l.manuf_date)}</td>}
              {cols.receive && <td className={`${td} ${small}`}>{fmtDate(l.receive_date)}</td>}
              {cols.expiry && <td className={`${td} ${small}`}>{fmtDate(l.expiry_date)}</td>}
              {cols.condition && <td className={`${td} ${small} ${l.condition && l.condition !== 'GOOD' ? 'font-bold' : ''}`}>{l.condition}</td>}
              {cols.note && <td className={`${td} ${small}`}>{notes.get(l.key) ?? ''}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

function SheetCards({ group, prefs, counts, notes, pv }: { group: SheetGroup; prefs: Prefs; counts: Counts; notes: Notes; pv: PackView }) {
  const { cols, blind } = prefs
  return (
    <section className="space-y-2 md:hidden print:hidden">
      <h3 className="sticky top-0 bg-slate-100 px-2 py-2 text-lg font-bold">Dãy {group.name} · {group.lines.length} dòng</h3>
      {group.lines.map((l) => (
        <article key={l.key} className="space-y-2 rounded-xl bg-white p-3 shadow-sm">
          <div className="flex items-start justify-between gap-2">
            <p className="min-w-0 break-words text-xl font-bold">{l.location || '—'}</p>
            <p className="shrink-0 text-right font-semibold">{l.sku}</p>
          </div>
          <p className="break-words text-slate-700">{l.description}</p>
          <div className={`grid gap-1 text-center ${blind ? 'grid-cols-2' : 'grid-cols-3'}`}>
            {!blind && (
              <div className="rounded-lg bg-slate-50 px-1 py-1">
                <p className="text-xs text-slate-500">SL hệ thống</p>
                <p className="font-bold">{fmtQty(l.qty_system)}<Flag line={l} /></p>
                {pv.enabled && pv.specOf(l.sku) && <p className="text-xs text-slate-500">{fmtBook(l.qty_system, pv.specOf(l.sku)!)}</p>}
              </div>
            )}
            <div className="rounded-lg bg-slate-50 px-1 py-1">
              <p className="text-xs text-slate-500">SL thực đếm</p>
              <p className="font-bold">{counts.has(l.key) ? fmtQty(counts.get(l.key)!) : '—'}</p>
              {pv.packs.has(l.key) && <p className="text-xs text-slate-500">{fmtAgg(pv.packs.get(l.key)!)}</p>}
            </div>
            <div className="rounded-lg bg-slate-50 px-1 py-1">
              <p className="text-xs text-slate-500">Chênh lệch</p>
              <p className={`font-bold ${LEVEL_CLASS[levelOf(l, counts, pv) ?? 'match']}`}>{counts.has(l.key) ? fmtDiff(diffOf(l, counts)) || '—' : '—'}</p>
            </div>
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
            {([
              ['ĐVT', l.uom, true],
              ['Quy cách', specText(pv.specOf(l.sku)), pv.enabled],
              ['Batch No', `${l.batch_no ?? ''}${l.lots > 1 ? ` (${l.lots} lot)` : ''}`, cols.batch],
              ['Ngày SX', fmtDate(l.manuf_date), cols.manuf],
              ['Ngày nhập', fmtDate(l.receive_date), cols.receive],
              ['Hạn dùng', fmtDate(l.expiry_date), cols.expiry],
              ['Tình trạng', l.condition, cols.condition],
              ['Ghi chú', notes.get(l.key) ?? '', cols.note],
            ] as const).map(([k, v, on]) =>
              on ? (
                <div key={k} className="contents">
                  <dt className="text-slate-500">{k}</dt>
                  <dd className={`min-w-0 break-words ${k === 'Tình trạng' && v && v !== 'GOOD' ? 'font-bold' : ''}`}>{v || '—'}</dd>
                </div>
              ) : null,
            )}
          </dl>
        </article>
      ))}
    </section>
  )
}

async function exportExcel(groups: SheetGroup[], prefs: Prefs, name: string, counts: Counts, notes: Notes, pv: PackView) {
  const XLSX = await import('xlsx')
  const header = ['Dãy kệ', 'Vị trí', 'SKU', 'Tên hàng', 'ĐVT']
  if (!prefs.blind) header.push('SL hệ thống')
  if (pv.enabled) header.push(...PACK_EXPORT_HEADER)
  header.push('SL thực đếm', 'Chênh lệch')
  if (pv.enabled) header.push('Đánh giá lệch')
  if (prefs.cols.batch) header.push('Batch No')
  if (prefs.cols.manuf) header.push('Ngày SX')
  if (prefs.cols.receive) header.push('Ngày nhập')
  if (prefs.cols.expiry) header.push('Hạn dùng')
  if (prefs.cols.condition) header.push('Tình trạng')
  if (prefs.cols.note) header.push('Ghi chú')
  const rows: (string | number)[][] = [header]
  for (const g of groups)
    for (const l of g.lines) {
      const r: (string | number)[] = [g.name, l.location, l.sku, l.description, l.uom]
      if (!prefs.blind) r.push(l.qty_system ?? '')
      const c = counts.get(l.key)
      const d = diffOf(l, counts)
      if (pv.enabled) r.push(...packExportCells(pv.packs.get(l.key), pv.specOf(l.sku)))
      r.push(c ?? '', d ?? '')
      if (pv.enabled) {
        const lv = levelOf(l, counts, pv)
        r.push(lv === null ? '' : lv === 'match' ? 'Khớp' : lv === 'within' ? 'Trong ngưỡng' : 'Vượt ngưỡng')
      }
      if (prefs.cols.batch) r.push(l.batch_no)
      if (prefs.cols.manuf) r.push(fmtDate(l.manuf_date))
      if (prefs.cols.receive) r.push(fmtDate(l.receive_date))
      if (prefs.cols.expiry) r.push(fmtDate(l.expiry_date))
      if (prefs.cols.condition) r.push(l.condition)
      if (prefs.cols.note) r.push(notes.get(l.key) ?? '')
      rows.push(r)
    }
  const ws = XLSX.utils.aoa_to_sheet(rows)
  ws['!cols'] = header.map((h) => ({ wch: h === 'Tên hàng' ? 40 : h === 'Ghi chú' ? 24 : 14 }))
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Phiếu kiểm')
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
  downloadBlob(`phieu-kiem-${name}-${today()}.xlsx`, out, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
}

export default function InventoryCheckPage() {
  const data = useSourceRows('wa.check.source')
  const [prefs, setPrefs] = usePersisted<Prefs>('wa.check.prefs', DEFAULT_PREFS)
  const [filters, setFilters] = useState({ warehouse: '', rack: '', category: '', condition: '', locationText: '' })

  const opts: SheetOptions = { ...DEFAULT_OPTIONS, ...filters, merge: prefs.merge, blind: prefs.blind }
  const periods = useLoad(listCountPeriods, [data.source?.id, data.source?.loaded_at])
  const sourcePeriods = useMemo(() => (periods.data ?? []).filter((p) => p.source_id === data.source?.id), [periods.data, data.source?.id])
  const openPeriod = sourcePeriods.find((p) => !p.closed_at)
  const [periodSel, setPeriodSel] = useState<{ source: number | undefined; id: number | null | undefined }>({ source: undefined, id: undefined })
  // Mặc định: kỳ mở của nguồn; "Không có" nếu chưa có (id = null).
  const periodId = periodSel.source === data.source?.id && periodSel.id !== undefined ? periodSel.id : (openPeriod?.id ?? null)
  // Phần đếm đã áp lựa chọn đối chiếu (để tính tổng) + mọi phần và lựa chọn (để tìm vị trí trùng).
  const snap = useLoad(() => (periodId === null ? Promise.resolve(null)
    : Promise.all([getPeriodLines(periodId), listPeriodParts(periodId), listPeriodParts(periodId, null, { raw: true }), listCellDecisions(periodId)])), [periodId])
  const periodData = periodId === null ? null : (snap.data ?? null)
  const conflicts = useMemo((): ConflictRow[] => {
    if (!periodData) return []
    const [snapLines, , raw, decisions] = periodData
    const lineOf = new Map(snapLines.map((l) => [l.origin_lot_id, l]))
    return findLocationConflicts(raw, decisions).map((c) => ({ ...c, sku: lineOf.get(c.origin_lot_id)?.sku ?? raw.find((p) => p.origin_lot_id === c.origin_lot_id)?.sku ?? '', description: lineOf.get(c.origin_lot_id)?.description ?? '' }))
  }, [periodData])

  // Kỳ kiểm: dựng từ ảnh chụp; dòng "ngoài file" nằm cuối. Không có kỳ: dựng từ tồn hiện tại.
  const { groups, counts, notes, packs } = useMemo((): { groups: SheetGroup[]; counts: Counts; notes: Notes; packs?: Map<string, PackAgg> } => {
    const noCounts: Counts = new Map()
    const noNotes: Notes = new Map()
    if (!periodData) return { groups: buildSheet(data.rows, opts, data.uomOf), counts: noCounts, notes: noNotes }
    const [snapLines, parts] = periodData
    // Kỳ đã chốt mà file tồn đã nạp lại: lot_id mới không có trong ảnh chụp, không coi là "ngoài file".
    const current = periodCurrentRows(sourcePeriods.find((p) => p.id === periodId), data.source?.period, data.rows)
    const all = buildPeriodSheetRows(snapLines, parts, current.map((r) => ({ ...r, lot_id: (r as { lot_id?: number | null }).lot_id ?? null, origin_lot_id: (r as { origin_lot_id?: number | null }).origin_lot_id ?? null })), data.source?.id ?? 0)
    const inFile = buildSheet(all.filter((r) => !r.out_of_file), opts, data.uomOf)
    const outLines = buildSheet(all.filter((r) => r.out_of_file), opts, data.uomOf).flatMap((g) => g.lines)
    const gs: SheetGroup[] = outLines.length ? [...inFile, { name: 'Ngoài file', lines: outLines }] : inFile
    // Kiểm mù: không điền số đếm, chênh lệch, tóm tắt.
    if (prefs.blind) return { groups: gs, counts: noCounts, notes: noNotes }
    const pc = periodCounts(all, parts, prefs.merge)
    // Vị trí nhiều người đếm chưa đối chiếu: ghi rõ ở cột Ghi chú (cả khi in).
    for (const c of conflicts) {
      if (c.decision) continue
      const r = all.find((x) => x.id === c.origin_lot_id)
      if (!r) continue
      const k = sheetKey(r, prefs.merge)
      const prev = pc.notes.get(k)
      pc.notes.set(k, [`CẦN ĐỐI CHIẾU ${c.location || '(không vị trí)'}`, prev].filter(Boolean).join(' · '))
    }
    return { groups: gs, counts: pc.counts, notes: pc.notes, packs: periodPacks(all, parts, prefs.merge) }
  }, [periodData, conflicts, data.rows, data.uomOf, data.source?.id, data.source?.period, sourcePeriods, periodId, filters, prefs.merge, prefs.blind]) // eslint-disable-line react-hooks/exhaustive-deps
  const lines = countLines(groups)
  const packCfg = useLoad(() => Promise.all([getCountSettings(), listSkuPacks(), listSkuTolerances()]), [])
  const pv = useMemo<PackView>(() => {
    if (!packCfg.data) return NO_PACK
    const [settings, specs, tols] = packCfg.data
    if (!settings.enabled) return NO_PACK
    const bySku = groupSpecs(specs)
    const tolBy = new Map(tols.map((t) => [t.sku_key, t]))
    return {
      enabled: true,
      specOf: (sku) => defaultSpec(bySku.get(packKey(sku)) ?? []),
      packs: packs ?? new Map(),
      tolOf: (sku) => resolveTolerance(settings, tolBy.get(packKey(sku))),
    }
  }, [packCfg.data, packs])
  const title = `Phiếu kiểm kho · ${data.source?.name ?? ''} · ${fmtDate(today())}`

  const warehouses = useMemo(() => distinct(data.rows, (r) => r.warehouse), [data.rows])
  const racks = useMemo(() => distinct(data.rows, (r) => rackGroup(r.location)), [data.rows])
  const categories = useMemo(() => distinct(data.rows, (r) => r.category), [data.rows])
  const conditions = useMemo(() => distinct(data.rows, (r) => r.condition), [data.rows])

  const sel = (label: string, k: keyof typeof filters, options: string[]) =>
    options.length === 0 ? null : (
      <Field label={label}>
        <select className={inputClass} value={filters[k]} onChange={(e) => setFilters((f) => ({ ...f, [k]: e.target.value }))}>
          <option value="">Tất cả</option>
          {options.map((o) => <option key={o}>{o}</option>)}
        </select>
      </Field>
    )

  if (data.noData) return <NoDataNotice />

  return (
    <div className="space-y-4">
      <div className="no-print space-y-4">
        {data.error && <Notice kind="error">{data.error}</Notice>}
        <Card className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Nguồn dữ liệu">
              <select className={inputClass} value={data.source?.id ?? ''} onChange={(e) => { data.setSourceId(Number(e.target.value)); setFilters({ warehouse: '', rack: '', category: '', condition: '', locationText: '' }) }}>
                {data.sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
            <Field label="Kỳ kiểm">
              <select className={inputClass} value={periodId ?? ''} onChange={(e) => setPeriodSel({ source: data.source?.id, id: e.target.value === '' ? null : Number(e.target.value) })}>
                <option value="">Không có</option>
                {sourcePeriods.map((p) => <option key={p.id} value={p.id}>{p.name}{p.closed_at ? ' (đã đóng)' : ''}</option>)}
              </select>
            </Field>
            {sel("Kho", "warehouse", warehouses)}
            {racks.length > 1 && sel("Dãy kệ", "rack", racks)}
            {sel("Nhóm hàng", "category", categories)}
            {sel("Tình trạng", "condition", conditions)}
            <Field label="Vị trí chứa…">
              <ClearableInput wrapClass="block" className={inputClass} value={filters.locationText} placeholder="vd: A01" onChange={(e) => setFilters((f) => ({ ...f, locationText: e.target.value }))} />
            </Field>
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <label className="flex min-h-11 items-center gap-2">
              <input type="checkbox" className="size-5" checked={prefs.merge} onChange={(e) => setPrefs((p) => ({ ...p, merge: e.target.checked }))} />
              Gộp theo (Vị trí, SKU, Batch)
            </label>
            <label className="flex min-h-11 items-center gap-2">
              <input type="checkbox" className="size-5" checked={prefs.blind} onChange={(e) => setPrefs((p) => ({ ...p, blind: e.target.checked }))} />
              Kiểm mù (ẩn SL hệ thống)
            </label>
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-1">
            <span className="text-sm font-medium text-slate-700">Cột in:</span>
            {(Object.keys(COL_LABELS) as (keyof Prefs['cols'])[]).map((k) => (
              <label key={k} className="flex min-h-9 items-center gap-1.5 text-sm">
                <input type="checkbox" className="size-4" checked={prefs.cols[k]} onChange={(e) => setPrefs((p) => ({ ...p, cols: { ...p.cols, [k]: e.target.checked } }))} />
                {COL_LABELS[k]}
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button kind="primary" disabled={lines === 0} onClick={() => printPage('landscape')}>In A4 ngang / Lưu PDF</Button>
            <Button disabled={lines === 0} onClick={() => exportExcel(groups, prefs, data.source?.name ?? 'kiem-kho', counts, notes, pv)}>Xuất Excel</Button>
            <span className="text-slate-600">{lines} dòng · {groups.length} dãy kệ</span>
          </div>
          <p className="text-sm text-slate-500">Muốn lưu PDF: bấm In rồi chọn máy in “Lưu thành PDF”. Chọn khổ A4, lề mặc định.</p>
        </Card>
        {periodId !== null && <ReconcilePanel periodId={periodId} conflicts={conflicts} onChanged={snap.reload} />}
        {data.loading && <Notice>Đang tải…</Notice>}
        {!data.loading && lines === 0 && <Notice kind="warn">Không có dòng nào khớp bộ lọc.</Notice>}
      </div>

      {groups.map((g) => (
        <div key={g.name} className="rack-group space-y-2">
          <SheetCards group={g} prefs={prefs} counts={counts} notes={notes} pv={pv} />
          <SheetTable group={g} title={title} prefs={prefs} counts={counts} notes={notes} pv={pv} />
        </div>
      ))}
    </div>
  )
}
