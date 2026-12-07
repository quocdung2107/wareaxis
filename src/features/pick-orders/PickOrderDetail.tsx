import { useEffect, useMemo, useState } from 'react'
import PickForm, { fromInputDt, toInputDt, type LocTarget } from '../sku-lookup/PickForm.tsx'
import { buildPickExport, deletePick, getPickedByLot, getSkuStockInfo, nowLocal, savePick, skuKey, updatePick, type Pick } from '../../shared/inventory/history.ts'
import { getRowsBySku, getSkuWeights, getUomMap, listCustomers, searchSkus, type SkuHit } from '../../shared/inventory/repo.ts'
import { fmtQty } from '../../shared/inventory/sheet.ts'
import { exportRows } from '../../shared/inventory/exportFile.ts'
import { customerLabel } from '../../shared/inventory/customers.ts'
import { openShippingLabel } from '../label-maker/shipping.ts'
import { makeUomLabeler } from '../../shared/inventory/uom.ts'
import { Button, Card, Field, inputClass, Notice, useLoad } from '../../shared/ui/ui.tsx'
import {
  addLines, deleteLine, deletePickOrder, getPickOrder, listLines, listOrderPicks, setAllowSkuTag, setCustomerCode, setLineNeed, setOrderRef,
  type PickOrderLine,
} from './api.ts'
import { allocPicked, fmtKg, lineProgress, weighLines, parsePickSheet, pickedBySku, type LineError } from './logic.ts'
import { confirmDialog, promptNumber } from '../../shared/ui/Dialog'
import { matchesWant, suggestPick, type SuggestItem } from './suggest.ts'
import { ClearableInput } from '../../shared/ui/ClearableInput.tsx'

type AutoLine = { line: PickOrderLine; items: SuggestItem[]; missing: number }

type EditState = { pick: Pick; qty: string; location: string; batch: string; note: string; at: string }

export default function PickOrderDetail({ id, onBack }: { id: number; onBack: () => void }) {
  const order = useLoad(() => getPickOrder(id), [id])
  const lines = useLoad(() => listLines(id), [id])
  const picks = useLoad(() => listOrderPicks(id), [id])
  const lineSkus = useMemo(() => (lines.data ?? []).map((l) => l.sku), [lines.data])
  const info = useLoad(() => getSkuStockInfo(lineSkus), [lineSkus.join('|'), picks.data])
  const weights = useLoad(getSkuWeights, [])
  const customers = useLoad(listCustomers, [])
  const [refText, setRefText] = useState<string | null>(null)
  const [term, setTerm] = useState('')
  const [hits, setHits] = useState<SkuHit[]>([])
  const [sku, setSku] = useState<SkuHit | null>(null)
  const [need, setNeed] = useState('')
  const [errs, setErrs] = useState<LineError[]>([])
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [form, setForm] = useState<{ line: PickOrderLine; target: LocTarget; choices: LocTarget[] } | null>(null)
  const [edit, setEdit] = useState<EditState | null>(null)
  const [auto, setAuto] = useState<AutoLine[] | null>(null)
  const [autoBusy, setAutoBusy] = useState(false)

  useEffect(() => {
    let alive = true
    const t = setTimeout(() => searchSkus(term).then((h) => alive && setHits(h), () => {}), 120)
    return () => { alive = false; clearTimeout(t) }
  }, [term])

  const done = useMemo(() => pickedBySku(picks.data ?? []), [picks.data])
  const o = order.data
  const alloc = useMemo(() => allocPicked(lines.data ?? [], done), [lines.data, done])
  const weighed = useMemo(
    () => weighLines((lines.data ?? []).map((l, i) => ({ sku: l.sku, qty: alloc[i] })), weights.data ?? new Map()),
    [lines.data, alloc, weights.data],
  )
  const fail = (e: unknown) => setErr(e instanceof Error ? e.message : String(e))
  const reloadAll = () => { lines.reload(); picks.reload() }

  async function doExport(kind: 'xlsx' | 'csv') {
    if (!o) return
    try {
      const list = picks.data ?? []
      await exportRows(buildPickExport(list, await getSkuStockInfo(list.map((p) => p.sku)), await getSkuWeights()), `picking-${o.code}`, kind)
    } catch (e) { fail(e) }
  }

  async function addBySku() {
    const code = sku?.sku ?? term.trim()
    const n = Number(need.replace(',', '.'))
    if (!code) return setErr('Chọn hoặc gõ SKU')
    if (!Number.isFinite(n) || n <= 0) return setErr('Số cần phải là số lớn hơn 0')
    try {
      const rows = await getRowsBySku(code)
      const uomOf = makeUomLabeler(await getUomMap())
      await addLines(id, [{ sku: code, description: sku?.description ?? '', uom: rows[0] ? uomOf(rows[0].uom_raw) : '', qty_need: n }])
      setTerm(''); setSku(null); setNeed(''); setErr(''); setMsg('')
      lines.reload()
    } catch (e) { fail(e) }
  }

  async function importExcel(file: File) {
    setErrs([]); setMsg(''); setErr('')
    try {
      const { assertFileSize, readWorkbook } = await import('../../shared/excel/reader.ts')
      assertFileSize(file.size)
      const sheets = readWorkbook(await file.arrayBuffer())
      const parsed = sheets.map(parsePickSheet)
      const res = parsed.find((r) => r.missing.length === 0)
      if (!res) {
        const miss = parsed[0]?.missing ?? ['SKU', 'Số lượng']
        return setErr(`Không tìm thấy cột ${miss.join(' và ')} trong file. Cần tiêu đề cột "SKU" và "Số lượng".`)
      }
      await addLines(id, res.lines)
      setErrs(res.errors)
      setMsg(`Đã thêm ${res.lines.length} SKU${res.errors.length ? `, bỏ qua ${res.errors.length} dòng lỗi` : ''}.`)
      lines.reload()
    } catch (e) { fail(e) }
  }

  async function openPick(line: PickOrderLine) {
    try {
      const [rows, map, picked] = await Promise.all([getRowsBySku(line.sku), getUomMap(), getPickedByLot(line.sku)])
      const uomOf = makeUomLabeler(map)
      const choices: LocTarget[] = rows.filter((r) => matchesWant(r, line)).map((r) => ({
        sku: line.sku, description: line.description || r.description || '', source: r.source, location: r.location ?? '',
        batch_no: r.batch_no ?? '', uom: line.uom || uomOf(r.uom_raw), qtySystem: r.qty_system,
        picked: (r.lot_id != null ? picked.get(r.lot_id) : undefined) ?? 0,
        lot_id: r.lot_id ?? null, manuf_date: r.manuf_date ?? '',
      }))
      const target: LocTarget = { sku: line.sku, description: line.description, source: '', location: '', batch_no: '', uom: line.uom, qtySystem: null, picked: 0, lot_id: null, manuf_date: '' }
      if (choices.length === 0) return setErr(`Không có lô nào của ${line.sku} khớp Batch/Ngày SX của dòng này`)
      setForm({ line, target, choices })
    } catch (e) { fail(e) }
  }

  async function previewAuto() {
    setErr(''); setMsg('')
    try {
      const data = lines.data ?? []
      const results: (AutoLine | null)[] = data.map(() => null)
      const pickedCache = new Map<string, Map<number, number>>()
      const rowsCache = new Map<string, Awaited<ReturnType<typeof getRowsBySku>>>()
      // Dòng có Batch/Ngày SX xét trước để giữ đúng lô của nó; kết quả vẫn theo thứ tự dòng.
      const order = data.map((_, i) => i).sort((a, b) => Number(!!(data[b].batch_no || data[b].manuf_date)) - Number(!!(data[a].batch_no || data[a].manuf_date)) || a - b)
      for (const i of order) {
        const l = data[i]
        const need = Math.round((l.qty_need - alloc[i]) * 1e6) / 1e6
        if (need <= 0) continue
        const key = l.sku.toUpperCase()
        let picked = pickedCache.get(key)
        if (!picked) { picked = new Map(await getPickedByLot(l.sku)); pickedCache.set(key, picked) }
        let rows = rowsCache.get(key)
        if (!rows) { rows = await getRowsBySku(l.sku); rowsCache.set(key, rows) }
        const res = suggestPick(rows, need, picked, l)
        // Dòng PK trùng SKU: trừ phần đã gợi ý để không lấy trùng cùng một lô.
        for (const it of res.items) {
          if (it.row.lot_id != null) picked.set(it.row.lot_id, (picked.get(it.row.lot_id) ?? 0) + it.qty)
        }
        results[i] = { line: l, items: res.items, missing: res.missing }
      }
      const out = results.filter((x): x is AutoLine => x !== null)
      if (out.length === 0) return setMsg('Mọi dòng đã đủ, không còn gì để tự chọn.')
      setAuto(out)
    } catch (e) { fail(e) }
  }

  async function confirmAuto() {
    if (!auto || !o) return
    setAutoBusy(true)
    try {
      const uomOf = makeUomLabeler(await getUomMap())
      const at = nowLocal()
      let n = 0
      for (const a of auto) {
        for (const it of a.items) {
          await savePick({
            sku: a.line.sku, description: a.line.description || it.row.description || '', source: it.row.source,
            location: (it.row.location ?? '').trim(), batch_no: (it.row.batch_no ?? '').trim(), lot_id: it.row.lot_id ?? null,
            uom: a.line.uom || uomOf(it.row.uom_raw), qty: it.qty, order_no: o.code, picked_at: at, note: '', pick_order_id: id,
          })
          n++
        }
      }
      setAuto(null)
      setMsg(`Đã ghi ${n} lần lấy.`)
      reloadAll()
    } catch (e) { fail(e) } finally { setAutoBusy(false) }
  }

  async function saveEdit() {
    if (!edit) return
    try {
      await updatePick(edit.pick.id, {
        qty: Number(edit.qty.replace(',', '.')), location: edit.location.trim(), batch_no: edit.batch.trim(),
        note: edit.note.trim(), picked_at: fromInputDt(edit.at),
      })
      setEdit(null)
      reloadAll()
    } catch (e) { fail(e) }
  }

  async function removePick(p: Pick) {
    if (!(await confirmDialog('Xoá lần lấy này? Số đã lấy sẽ giảm theo.', { danger: true }))) return
    try { await deletePick(p.id); reloadAll() } catch (e) { fail(e) }
  }

  async function removeOrder() {
    if (!(await confirmDialog('Xoá lệnh lấy hàng này? Các lần lấy đã ghi vẫn còn ở Lịch sử.', { danger: true }))) return
    try { await deletePickOrder(id); onBack() } catch (e) { fail(e) }
  }

  async function saveRef() {
    try { await setOrderRef(id, refText ?? o?.order_ref ?? ''); setRefText(null); order.reload() } catch (e) { fail(e) }
  }

  async function saveCustomer(code: string) {
    try { await setCustomerCode(id, code); order.reload() } catch (e) { fail(e) }
  }

  async function changeNeed(l: PickOrderLine) {
    const v = await promptNumber(`Số cần của ${l.sku}`, fmtQty(l.qty_need))
    if (v === null) return
    try { await setLineNeed(l.id, Number(v.replace(',', '.'))); lines.reload() } catch (e) { fail(e) }
  }

  async function removeLine(l: PickOrderLine) {
    if (!(await confirmDialog(`Bỏ dòng ${l.sku} khỏi đơn?`, { danger: true }))) return
    try { await deleteLine(l.id); lines.reload() } catch (e) { fail(e) }
  }

  const upd = (patch: Partial<EditState>) => setEdit((e) => (e ? { ...e, ...patch } : e))

  return (
    <div className="space-y-4">
      <Button onClick={onBack}>← Danh sách đơn</Button>
      {o && (
        <Card className="space-y-3">
          <h2 className="text-xl font-bold">{o.code}{o.name ? ` · ${o.name}` : ''}</h2>
          <p className="text-sm text-slate-500">{o.created_at}</p>
          <Field label="Mã đơn hàng DH-xxxx">
            <div className="flex gap-2">
              <ClearableInput wrapClass="block" className={inputClass} value={refText ?? o.order_ref ?? ''} placeholder="Chưa gắn" onChange={(e) => setRefText(e.target.value)} />
              <Button disabled={refText === null} onClick={saveRef}>Lưu</Button>
            </div>
          </Field>
          <Field label="Khách hàng (có thể để trống)">
            <select className={inputClass} value={o.customer_code ?? ''} onChange={(e) => saveCustomer(e.target.value)}>
              <option value="">— Chưa chọn —</option>
              {o.customer_code && !(customers.data ?? []).some((c) => c.code.trim().toUpperCase() === o.customer_code!.trim().toUpperCase()) && (
                <option value={o.customer_code}>{o.customer_code}</option>
              )}
              {(customers.data ?? []).map((c) => <option key={c.code} value={c.code}>{c.name} ({c.code})</option>)}
            </select>
          </Field>
          {o.customer_code && <p>Khách: <b>{customerLabel(o.customer_code, customers.data ?? [])}</b></p>}
          <div>
            <Button onClick={() => openShippingLabel({
              customerCode: o.customer_code ?? '',
              orderCode: o.order_ref ?? o.code,
              weight: weighed.totalKg > 0 ? fmtKg(weighed.totalKg) : '',
            })}>In nhãn giao hàng</Button>
          </div>
          <label className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox" className="h-5 w-5 shrink-0" checked={o.allow_sku_tag}
              onChange={(e) => setAllowSkuTag(id, e.target.checked).then(order.reload, fail)}
            />
            <span>Cho phép gắn thẻ SKU từ Tra SKU</span>
          </label>
        </Card>
      )}
      {(err || order.error || lines.error || picks.error || info.error) && <Notice kind="error">{err || order.error || lines.error || picks.error || info.error}</Notice>}
      {weighed.missing > 0 && <Notice kind="warn">{weighed.missing} SKU thiếu KL</Notice>}
      {msg && <Notice kind="info">{msg}</Notice>}
      {errs.length > 0 && (
        <Notice kind="warn">
          <ul className="list-disc pl-5">{errs.slice(0, 20).map((e) => <li key={e.row}>Dòng {e.row}: {e.message}</li>)}</ul>
          {errs.length > 20 && <p>… và {errs.length - 20} dòng khác.</p>}
        </Notice>
      )}

      <Card className="space-y-3">
        <h3 className="text-lg font-bold">Thêm hàng cần lấy</h3>
        <Field label="SKU hoặc tên hàng (tìm trong dữ liệu đã nạp)">
          <ClearableInput wrapClass="block" className={inputClass} value={term} autoComplete="off" onChange={(e) => { setTerm(e.target.value); setSku(null) }} />
        </Field>
        {hits.length > 0 && !sku && (
          <ul className="divide-y rounded-lg border border-slate-200">
            {hits.map((h) => (
              <li key={h.sku}>
                <button type="button" className="block min-h-11 w-full px-3 py-2 text-left" onClick={() => { setSku(h); setTerm(h.sku); setHits([]) }}>
                  <b>{h.sku}</b> <span className="text-sm text-slate-600">{h.description}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <Field label="Số cần">
          <ClearableInput wrapClass="block" className={inputClass} inputMode="decimal" value={need} onChange={(e) => setNeed(e.target.value)} />
        </Field>
        <Button kind="primary" onClick={addBySku}>Thêm dòng</Button>
        <Field label="Hoặc nhập từ Excel (cột SKU + Số lượng)">
          <input className={inputClass} type="file" accept=".xlsx,.xls,.csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) importExcel(f); e.target.value = '' }} />
        </Field>
      </Card>

      <h3 className="text-lg font-bold">Hàng cần lấy</h3>
      {(lines.data?.length ?? 0) > 0 && <p>Tổng khối lượng (đã lấy): <b>{fmtKg(weighed.totalKg)} kg</b></p>}
      {(lines.data?.length ?? 0) > 0 && <Button kind="primary" onClick={previewAuto}>Tự chọn tất cả</Button>}
      {!lines.loading && (lines.data?.length ?? 0) === 0 && <p className="text-slate-600">Chưa có dòng nào.</p>}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {(lines.data ?? []).map((l, idx) => {
          const w = weighed.rows[idx]
          const pr = lineProgress(l.qty_need, alloc[idx])
          const i = info.data?.get(skuKey(l.sku))
          return (
            <Card key={l.id} className="space-y-2">
              <p className="text-lg font-bold">{l.sku}</p>
              {(l.batch_no || l.manuf_date) && <p className="text-sm text-slate-600">{l.batch_no ? `Batch ${l.batch_no}` : ''}{l.batch_no && l.manuf_date ? ' · ' : ''}{l.manuf_date ? `Ngày SX ${l.manuf_date}` : ''}</p>}
              {l.description && <p className="text-sm text-slate-600">{l.description}</p>}
              <p>Cần <b>{fmtQty(pr.need)}</b> · Đã lấy <b>{fmtQty(pr.picked)}</b> · Còn thiếu{' '}
                <b className={pr.missing > 0 ? 'text-red-700' : 'text-green-700'}>{fmtQty(pr.missing)}</b> {l.uom}</p>
              <p className="text-sm text-slate-600">
                {w?.unitKg == null
                  ? <span className="font-semibold text-amber-700">thiếu KL</span>
                  : <>KL đơn vị <b>{fmtKg(w.unitKg)}</b> kg · KL dòng <b>{fmtKg(w.lineKg ?? 0)}</b> kg</>}
              </p>
              {i && (
                <p className="text-sm text-slate-600">Tổng hệ thống <b>{fmtQty(i.total)}</b> · Tồn ước tính{' '}
                  <b className={i.estimate < 0 ? 'text-red-700' : ''}>{fmtQty(i.estimate)}</b> · Hold <b>{fmtQty(i.hold)}</b> {l.uom}</p>
              )}
              {pr.extra > 0 && <Notice kind="warn">Lấy dư {fmtQty(pr.extra)} {l.uom}.</Notice>}
              <div className="h-3 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuenow={pr.pct} aria-valuemin={0} aria-valuemax={100} aria-label={`Tiến độ ${l.sku}`}>
                <div className={`h-full ${pr.extra > 0 ? 'bg-amber-500' : 'bg-brand-600'}`} style={{ width: `${pr.pct}%` }} />
              </div>
              <div className="flex gap-2">
                <Button kind="primary" className="flex-1" onClick={() => openPick(l)}>Lấy hàng</Button>
                <Button onClick={() => changeNeed(l)}>Sửa SL</Button>
                <Button kind="danger" onClick={() => removeLine(l)}>Bỏ</Button>
              </div>
            </Card>
          )
        })}
      </div>

      <h3 className="text-lg font-bold">Lịch sử lấy của đơn</h3>
      <div className="flex gap-2">
        <Button disabled={(picks.data?.length ?? 0) === 0} onClick={() => doExport('xlsx')}>Xuất Excel</Button>
        <Button disabled={(picks.data?.length ?? 0) === 0} onClick={() => doExport('csv')}>Xuất CSV</Button>
      </div>
      {!picks.loading && (picks.data?.length ?? 0) === 0 && <p className="text-slate-600">Chưa lấy lần nào.</p>}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {(picks.data ?? []).map((p) => (
          <Card key={p.id} className="space-y-1">
            <p className="text-sm text-slate-500">{p.picked_at}</p>
            <p className="text-lg font-bold">{p.sku} <span className="text-base font-normal">· {p.location || '—'}{p.batch_no ? ` · ${p.batch_no}` : ''}</span></p>
            <p>Lấy <b>{fmtQty(p.qty)}</b> {p.uom}</p>
            {p.note && <p className="text-sm">Ghi chú: {p.note}</p>}
            <div className="flex gap-2 pt-1">
              <Button className="flex-1" onClick={() => setEdit({ pick: p, qty: String(p.qty), location: p.location, batch: p.batch_no, note: p.note, at: toInputDt(p.picked_at) })}>Sửa</Button>
              <Button kind="danger" onClick={() => removePick(p)}>Xoá</Button>
            </div>
          </Card>
        ))}
      </div>

      <Button kind="danger" onClick={removeOrder}>Xoá lệnh lấy hàng</Button>

      {form && o && (
        <PickForm
          target={form.target}
          pickOrder={{ id, code: o.code, need: form.line.qty_need, picked: alloc[(lines.data ?? []).findIndex((x) => x.id === form.line.id)] ?? 0, choices: form.choices }}
          onClose={() => setForm(null)}
          onSaved={reloadAll}
        />
      )}
      {auto && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" role="dialog" aria-modal="true" aria-label="Xem trước tự chọn">
          <div className="max-h-[90vh] w-full max-w-lg space-y-3 overflow-y-auto rounded-t-xl bg-white p-4 shadow-lg sm:rounded-xl">
            <h2 className="text-xl font-bold">Xem trước tự chọn</h2>
            {auto.every((a) => a.items.length === 0) && <Notice kind="warn">Không dòng nào có tồn để lấy.</Notice>}
            {auto.map((a) => (
              <div key={a.line.id} className="space-y-1 border-b border-slate-200 pb-2">
                <p className="font-bold">{a.line.sku} <span className="font-normal text-slate-600">{a.line.description}</span></p>
                {a.items.map((it, k) => (
                  <p key={k} className="text-sm">{it.row.location || '—'}{it.row.batch_no ? ` · ${it.row.batch_no}` : ''}{it.row.manuf_date ? ` · NSX ${it.row.manuf_date}` : ''} · lấy <b>{fmtQty(it.qty)}</b> {a.line.uom}</p>
                ))}
                {a.missing > 0 && <p className="text-sm font-semibold text-red-700">Thiếu {fmtQty(a.missing)} {a.line.uom}</p>}
              </div>
            ))}
            <div className="flex gap-2">
              <Button kind="primary" className="flex-1" disabled={autoBusy || auto.every((a) => a.items.length === 0)} onClick={confirmAuto}>Xác nhận lấy</Button>
              <Button className="flex-1" disabled={autoBusy} onClick={() => setAuto(null)}>Huỷ</Button>
            </div>
          </div>
        </div>
      )}
      {edit && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 md:items-center" role="dialog" aria-modal="true" aria-label="Sửa lần lấy">
          <div className="max-h-dvh w-full max-w-md space-y-3 overflow-y-auto rounded-b-2xl bg-white p-4 md:rounded-2xl">
            <h2 className="text-xl font-bold">Sửa lần lấy · {edit.pick.sku}</h2>
            <Field label="Số lượng"><ClearableInput wrapClass="block" className={inputClass} inputMode="decimal" value={edit.qty} onChange={(e) => upd({ qty: e.target.value })} /></Field>
            <p className="text-sm text-slate-600">Lô: {edit.location || '—'}{edit.batch ? ` · ${edit.batch}` : ''}{edit.pick.lot_id != null ? ` · Lô #${edit.pick.lot_id}` : ''}</p>
            <Field label="Ngày giờ"><input className={inputClass} type="datetime-local" value={edit.at} onChange={(e) => upd({ at: e.target.value })} /></Field>
            <Field label="Ghi chú"><ClearableInput wrapClass="block" className={inputClass} value={edit.note} onChange={(e) => upd({ note: e.target.value })} /></Field>
            <div className="flex gap-2">
              <Button kind="primary" className="flex-1" onClick={saveEdit}>Lưu</Button>
              <Button className="flex-1" onClick={() => setEdit(null)}>Huỷ</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
