import { useEffect, useState } from 'react'
import { getCountLines, saveCount, updateCount, nowLocal, type CountLine, type CountPackFields, type CountSession } from '../../shared/inventory/history.ts'
import { getCountSettings, listSkuPacks, listSkuTolerances, saveSkuPack } from '../../shared/inventory/repo.ts'
import {
  computePackCount, diffLevel, fmtBook, fmtN, normalizeNumInput, packKey, resolveTolerance, validatePackCount,
  type CountLineIn, type DiffLevel, type LooseWeigh, type PackSpec, type Tolerance,
} from '../../shared/inventory/pack.ts'
import { fmtQty } from '../../shared/inventory/sheet.ts'
import { Button, Field, inputClass, Notice, usePersisted } from '../../shared/ui/ui.tsx'
import { NumPad } from '../../shared/ui/NumPad.tsx'
import { applyKey, useTouchKeypad } from '../../shared/ui/numpad-keys.ts'
import { calcDiff, evalExpr, sumLines } from './calc.ts'
import { fromInputDt, toInputDt, type LocTarget } from './PickForm.tsx'

const round4 = (v: number) => Math.round(v * 1e4) / 1e4

/** Ngữ cảnh kỳ kiểm: phần đếm được ghi vào (kỳ, gốc); qty_system = SL file trong ảnh chụp. */
export interface PeriodCtx {
  periodId: number
  origin: number
  snapQty: number
  /** Tổng đếm của các phần khác (không tính phần đang sửa). */
  otherTotal: number
  usedLocations: string[]
  editing?: CountSession
}

const LEVEL_CLASS: Record<DiffLevel, string> = { match: 'text-green-700', within: 'text-amber-600', over: 'text-red-700' }

/** Lựa chọn quy cách: chỉ số trong danh sách, 'custom' = Khác (nhập tay). */
type Choice = number | 'custom'
type Mode = 'pack' | 'kg'
type Custom = { name: string; size: string; tare: string; save: boolean }
type PackEntry = { expr: string; count: number }

const parseNum = (s: string): number | null => {
  const t = normalizeNumInput(s.trim())
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : NaN
}
const evalIn = (s: string) => evalExpr(normalizeNumInput(s))

/**
 * Ô nhập + nút "+": Enter cũng thêm. Số đang gõ dở vẫn được tính khi lưu (không bị quên).
 * touch: dùng bàn phím số trong app. Ô chỉ đọc và không nhận focus, vì iPhone (Safari, Edge…) vẫn bật bàn phím
 * hệ thống che bàn phím số dù đặt inputMode none; chạm vào ô thì chọn ô đó (onFocus) để bàn phím số nhập vào.
 */
function AddRow({ value, onChange, onAdd, placeholder, label, autoFocus, touch, active, onFocus, onBlur }: {
  value: string; onChange: (v: string) => void; onAdd: () => void; placeholder: string; label: string; autoFocus?: boolean
  touch: boolean; active: boolean; onFocus: () => void; onBlur: () => void
}) {
  // Mở ô đầu tiên sẵn bàn phím số (thay autoFocus). Chỉ chạy khi mở, nên không theo dõi onFocus.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (touch && autoFocus) onFocus() }, [touch, autoFocus])
  return (
    <div className="flex gap-2">
      <input
        className={`${inputClass} text-lg ${active ? 'border-brand-600 ring-2 ring-brand-600/30' : ''} ${touch ? 'caret-transparent' : ''}`}
        value={value}
        inputMode={touch ? 'none' : 'decimal'}
        readOnly={touch}
        tabIndex={touch ? -1 : undefined}
        autoComplete="off"
        autoFocus={autoFocus && !touch}
        onPointerDown={touch ? (e) => { e.preventDefault(); onFocus(); e.currentTarget.scrollIntoView({ block: 'center', behavior: 'smooth' }) } : undefined}
        onFocus={touch ? (e) => e.currentTarget.blur() : () => onFocus()}
        onBlur={touch ? undefined : onBlur}
        placeholder={placeholder}
        aria-label={label}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onAdd() } }}
      />
      <Button kind="primary" className="w-12 shrink-0 px-0 text-xl" onClick={onAdd} aria-label={`Thêm ${label.toLowerCase()}`}>+</Button>
    </div>
  )
}

function EntryList({ items, onRemove }: { items: string[]; onRemove: (i: number) => void }) {
  if (!items.length) return null
  return (
    <ul className="divide-y divide-slate-100 text-slate-700">
      {items.map((t, i) => (
        <li key={i} className="flex min-h-9 items-center justify-between gap-2">
          <span className="min-w-0 break-words">{t}</span>
          <button type="button" className="size-9 shrink-0 rounded-full text-xl text-slate-400 hover:bg-slate-100 hover:text-red-600" aria-label={`Xoá dòng ${i + 1}`} onClick={() => onRemove(i)}>×</button>
        </li>
      ))}
    </ul>
  )
}

export default function CountDrawer({ target, period, onClose, onSaved }: { target: LocTarget; period?: PeriodCtx; onClose: () => void; onSaved: () => void }) {
  const editing = period?.editing
  const [countLoc, setCountLoc] = useState(editing ? (editing.count_location ?? '') : target.location)
  const [at, setAt] = useState(toInputDt(editing?.counted_at || nowLocal()))
  const [atTouched, setAtTouched] = useState(Boolean(editing))
  const [note, setNote] = useState(editing?.note ?? '')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const [ready, setReady] = useState(false)
  const [enabled, setEnabled] = useState(false)
  const [specs, setSpecs] = useState<PackSpec[]>([])
  const [choice, setChoice] = useState<Choice>(0)
  // Cách kiểm: nhớ lựa chọn lần cuối giữa các lần kiểm (không đổi khi đang sửa phần cũ).
  const [pref, setPref] = usePersisted<{ mode: Mode }>('wa.count.mode', { mode: 'pack' })
  const [mode, setModeState] = useState<Mode>('kg')
  const [optsOpen, setOptsOpen] = useState(false)
  const [custom, setCustom] = useState<Custom>({ name: 'Bao', size: '', tare: '', save: true })
  const [tol, setTol] = useState<Tolerance>({ tol_pct: null, tol_kg: null })

  // Phần nguyên: nhiều cụm (pallet). Phần lẻ: nhiều lần cân.
  const [packs, setPacks] = useState<PackEntry[]>([])
  const [packIn, setPackIn] = useState('')
  const [weighs, setWeighs] = useState<LooseWeigh[]>([])
  const [weighIn, setWeighIn] = useState('')
  const [weighTare, setWeighTare] = useState(false)
  // Chỉ nhập kg / phép tính (cách cũ)
  const [lines, setLines] = useState<{ expr: string; value: number }[]>([])
  const [kgIn, setKgIn] = useState('')
  // Bàn phím số trong app (màn hình cảm ứng): ô đang nhập.
  const touch = useTouchKeypad()
  const [active, setActive] = useState<'pack' | 'weigh' | 'kg' | null>(null)
  // Màn hình cảm ứng: bỏ focus của ô tìm SKU phía sau, nếu không bàn phím hệ thống vẫn mở đè bàn phím số
  // (ô số trong khung này không nhận focus nữa nên không còn kéo focus đi như trước).
  useEffect(() => { if (touch) (document.activeElement as HTMLElement | null)?.blur?.() }, [touch])

  useEffect(() => {
    let alive = true
    const key = packKey(target.sku)
    Promise.all([getCountSettings(), listSkuPacks(key), listSkuTolerances(), editing ? getCountLines(editing.id) : Promise.resolve([] as CountLine[])])
      .then(([settings, sp, tols, ls]) => {
        if (!alive) return
        setSpecs(sp)
        setEnabled(settings.enabled)
        setTol(resolveTolerance(settings, tols.find((t) => t.sku_key === key)))
        if (editing && editing.pack_size != null) {
          const i = sp.findIndex((s) => s.pack_size === editing.pack_size && s.pack_name === (editing.pack_name ?? '') && (s.tare_kg ?? null) === (editing.tare_kg ?? null))
          setModeState('pack')
          if (i >= 0) setChoice(i)
          else {
            setChoice('custom')
            setCustom({ name: editing.pack_name ?? 'Bao', size: String(editing.pack_size), tare: editing.tare_kg == null ? '' : String(editing.tare_kg), save: false })
          }
          const size = editing.pack_size
          setPacks(ls.filter((l) => l.kind === 'pack' && !(l.value === 0 && l.expr === '0')).map((l) => {
            const r = evalIn(l.expr)
            return { expr: l.expr, count: r.ok ? r.value : Math.round(l.value / size) }
          }))
          setWeighs(ls.filter((l) => l.kind === 'loose').map((l) => ({ gross: l.gross ?? l.value, useTare: l.tare != null })))
          setWeighTare(Boolean(editing.tare_kg))
        } else {
          setLines(ls.map((l) => ({ expr: l.expr, value: l.value })))
          const m: Mode = !editing && settings.enabled ? pref.mode : 'kg'
          setModeState(m)
          setChoice(sp.length ? 0 : 'custom')
          if (sp.length) setWeighTare(Boolean(sp[0].tare_kg))
          // Theo quy cách mà SKU chưa có quy cách: mở Tuỳ chọn để nhập quy cách.
          if (m === 'pack' && !sp.length) setOptsOpen(true)
        }
        setReady(true)
      }, (e) => alive && setErr(String(e)))
    return () => { alive = false }
  }, [editing, target.sku]) // eslint-disable-line react-hooks/exhaustive-deps

  function setMode(m: Mode) {
    setModeState(m)
    setErr('')
    if (!editing) setPref({ mode: m })
    if (m === 'pack' && !specs.length) { setChoice('custom'); setOptsOpen(true) }
  }
  const spec: { pack_name: string; pack_size: number; tare_kg: number | null } | null =
    typeof choice === 'number'
      ? specs[choice] ?? null
      : (() => {
          const size = parseNum(custom.size)
          const tare = parseNum(custom.tare)
          return size && size > 0 ? { pack_name: custom.name.trim() || 'Bao', pack_size: size, tare_kg: tare && tare > 0 ? tare : null } : null
        })()
  const unit = (spec?.pack_name || 'Bao').toLowerCase()

  // Số đang gõ dở (chưa bấm +) vẫn được tính.
  const packPending = packIn.trim() ? evalIn(packIn) : null
  const weighPending = weighIn.trim() ? evalIn(weighIn) : null
  const kgPending = kgIn.trim() ? evalIn(kgIn) : null
  const pendingErr = (mode === 'pack' && packPending && !packPending.ok && `Số nguyên: ${packPending.error}`)
    || (mode === 'pack' && weighPending && !weighPending.ok && `Lẻ: ${weighPending.error}`)
    || (mode === 'kg' && kgPending && !kgPending.ok && kgPending.error) || ''
  const allPacks = packPending?.ok ? [...packs, { expr: packIn.trim(), count: packPending.value }] : packs
  const useTareNow = Boolean(weighTare && spec?.tare_kg)
  const allWeighs = weighPending?.ok && weighPending.value > 0 ? [...weighs, { gross: weighPending.value, useTare: useTareNow }] : weighs
  const allLines = kgPending?.ok ? [...lines, { expr: kgIn.trim(), value: kgPending.value }] : lines

  const packCalc = mode === 'pack' && spec ? computePackCount({ ...spec, packs: allPacks, weighs: allWeighs }) : null
  const total = mode === 'pack' ? (packCalc?.qty_counted ?? 0) : sumLines(allLines.map((l) => l.value))
  const sysQty = period ? period.snapQty : target.qtySystem
  const grand = period ? Math.round((period.otherTotal + total) * 1e6) / 1e6 : total
  // Trong kỳ kiểm: Lệch = tổng đếm − SL file; ngoài kỳ giữ cách cũ (hệ thống − đếm).
  const diff = period ? grand - (sysQty ?? 0) : calcDiff(sysQty, total)
  const level = diffLevel(diff, sysQty, tol)

  function addPack() {
    if (!packPending) return
    if (!packPending.ok) return setErr(packPending.error)
    if (!Number.isInteger(packPending.value) || packPending.value < 0) return setErr('Số nguyên phải là số nguyên ≥ 0 (phần dở dang nhập ở ô Lẻ)')
    setPacks((p) => [...p, { expr: packIn.trim(), count: packPending.value }])
    setPackIn('')
    setErr('')
  }
  function addWeigh() {
    if (!weighPending) return
    if (!weighPending.ok) return setErr(weighPending.error)
    if (!(weighPending.value > 0)) return setErr('Số cân lẻ phải lớn hơn 0')
    if (useTareNow && spec?.tare_kg && weighPending.value < spec.tare_kg) return setErr(`Số cân ${fmtN(weighPending.value)} nhỏ hơn vỏ ${fmtN(spec.tare_kg)}: bỏ tick "Cân cả vỏ" nếu đã trừ vỏ`)
    setWeighs((w) => [...w, { gross: weighPending.value, useTare: useTareNow }])
    setWeighIn('')
    setErr('')
  }
  function addKg() {
    if (!kgPending) return
    if (!kgPending.ok) return setErr(kgPending.error)
    setLines((l) => [...l, { expr: kgIn.trim(), value: kgPending.value }])
    setKgIn('')
    setErr('')
  }
  function choose(v: string) {
    const c: Choice = v === 'custom' ? v : Number(v)
    setChoice(c)
    setErr('')
    const t = typeof c === 'number' ? specs[c]?.tare_kg : parseNum(custom.tare)
    setWeighTare(Boolean(t && t > 0))
  }

  async function save() {
    if (pendingErr) return setErr(pendingErr)
    let saveLines: CountLineIn[]
    let pack: CountPackFields = { pack_name: null, pack_size: null, pack_count: null, tare_kg: null, loose_kg: null }
    if (mode === 'pack') {
      if (!spec) return setErr('Nhập quy cách (kg/đơn vị)')
      const v = validatePackCount({ pack_size: spec.pack_size, packs: allPacks, weighs: allWeighs, tare_kg: spec.tare_kg })
      if (v) return setErr(v)
      if (!packCalc) return setErr('Chưa tính được số lượng')
      saveLines = packCalc.lines
      pack = { pack_name: spec.pack_name, pack_size: spec.pack_size, pack_count: packCalc.pack_count, tare_kg: spec.tare_kg, loose_kg: packCalc.loose_kg }
    } else {
      if (allLines.length === 0) return setErr('Chưa nhập số lượng')
      saveLines = allLines.map((l) => ({ ...l, kind: 'kg' as const }))
    }
    setBusy(true)
    try {
      if (mode === 'pack' && choice === 'custom' && custom.save && spec) {
        await saveSkuPack({ sku_key: packKey(target.sku), sku: target.sku, pack_name: spec.pack_name, pack_size: spec.pack_size, tare_kg: spec.tare_kg, is_default: specs.length === 0 })
      }
      if (editing) {
        await updateCount(editing.id, { qty_system: sysQty ?? 0, qty_counted: total, diff: total - (sysQty ?? 0), count_location: countLoc.trim(), note: note.trim(), lines: saveLines, ...pack })
      } else {
        await saveCount({
          sku: target.sku, description: target.description, source: target.source, location: target.location,
          batch_no: target.batch_no, uom: target.uom, qty_system: sysQty ?? 0, qty_counted: total, diff,
          // Giờ kiểm: lấy lúc bấm lưu, trừ khi người dùng đã sửa trong Tuỳ chọn.
          counted_at: atTouched ? fromInputDt(at) : nowLocal(), note: note.trim(), lines: saveLines, ...pack,
          ...(period ? { count_period_id: period.periodId, origin_lot_id: period.origin, count_location: countLoc.trim() } : {}),
        })
      }
      onSaved()
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  const canSave = ready && !pendingErr && (mode === 'pack' ? Boolean(spec) : allLines.length > 0)
  const showTabs = ready && (enabled || mode === 'pack')
  const fmtAt = (v: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/.exec(v); return m ? `${m[3]}/${m[2]} ${m[4]}` : v }
  const specLine = mode === 'pack'
    ? spec ? `${spec.pack_name} ${fmtN(spec.pack_size)} kg · ${spec.tare_kg ? `vỏ ${fmtN(spec.tare_kg)} kg` : 'không vỏ'}` : 'Chưa có quy cách'
    : ''
  const atLine = `Giờ kiểm ${fmtAt(at)}`

  const pad = !touch || !active ? null
    : active === 'kg' ? (mode === 'kg' ? { set: (k: string) => setKgIn((v) => applyKey(v, k)), add: addKg, label: 'Thêm dòng' } : null)
    : mode !== 'pack' ? null
    : active === 'pack' ? { set: (k: string) => setPackIn((v) => applyKey(v, k)), add: addPack, label: `Thêm cụm ${unit}` }
    : { set: (k: string) => setWeighIn((v) => applyKey(v, k)), add: addWeigh, label: 'Thêm lần cân' }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 md:items-center" role="dialog" aria-modal="true" aria-label="Kiểm tồn">
      <div className={`max-h-dvh w-full max-w-md space-y-3 overflow-y-auto overscroll-contain rounded-b-2xl bg-white p-4 md:max-h-[90dvh] md:rounded-2xl ${pad ? 'pb-80' : ''}`}>
        <div>
          <h2 className="text-xl font-bold">{editing ? 'Sửa phần đếm' : period ? 'Ghi thêm' : 'Kiểm'} · {target.sku}</h2>
          {target.description && <p className="text-sm text-slate-600">{target.description}</p>}
          <p className="text-slate-700">
            {target.location || '—'}{target.batch_no ? ` · ${target.batch_no}` : ''} · {period ? 'SL file' : 'tồn hệ thống'} <b>{fmtQty(sysQty)}</b> {target.uom}
            {mode === 'pack' && spec && sysQty != null ? <span className="text-slate-500"> ({fmtBook(sysQty, spec)})</span> : null}
          </p>
        </div>
        {editing?.split_applied ? <Notice kind="warn">Phần này đã chốt vị trí. Sửa số đếm chỉ đổi kết quả kiểm, không đổi tồn.</Notice> : null}

        {period && (
          <Field label="Vị trí đếm (không bắt buộc)">
            <input className={inputClass} value={countLoc} list="count-locs" autoComplete="off" placeholder="Bỏ trống = vị trí của dòng" onChange={(e) => setCountLoc(e.target.value)} />
            <datalist id="count-locs">{period.usedLocations.map((l) => <option key={l} value={l} />)}</datalist>
          </Field>
        )}

        {showTabs && (
          <div className="flex gap-1 rounded-lg bg-slate-100 p-1" role="tablist" aria-label="Cách kiểm">
            {(['pack', 'kg'] as const).map((m) => (
              <button key={m} type="button" role="tab" aria-selected={mode === m} className={`min-h-10 flex-1 rounded-md text-base ${mode === m ? 'bg-white font-semibold shadow-sm' : 'text-slate-600'}`} onClick={() => setMode(m)}>
                {m === 'pack' ? 'Theo quy cách' : 'Nhập số lượng'}
              </button>
            ))}
          </div>
        )}

        <details className="rounded-lg bg-slate-50" open={optsOpen} onToggle={(e) => setOptsOpen((e.target as HTMLDetailsElement).open)}>
          <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 px-3 text-slate-700">
            <span className="min-w-0">{[specLine, atLine].filter(Boolean).join(' · ')}</span>
            <span className="shrink-0 text-sm text-brand-600">Tuỳ chọn</span>
          </summary>
          <div className="space-y-3 px-3 pb-3">
            {mode === 'pack' && (
              <Field label="Quy cách">
                <select className={inputClass} value={String(choice)} onChange={(e) => choose(e.target.value)}>
                  {specs.map((s, i) => (
                    <option key={s.id ?? i} value={i}>
                      {s.pack_name} {fmtN(s.pack_size)} kg{s.tare_kg ? ` · vỏ ${fmtN(s.tare_kg)}` : ''}{i === 0 && specs.length > 1 ? ' (mặc định)' : ''}
                    </option>
                  ))}
                  <option value="custom">Khác… (nhập quy cách)</option>
                </select>
              </Field>
            )}
            {mode === 'pack' && choice === 'custom' && (
              <div className="grid grid-cols-3 gap-2">
                <Field label="Tên">
                  <input className={inputClass} value={custom.name} list="count-pack-names" onChange={(e) => setCustom({ ...custom, name: e.target.value })} />
                  <datalist id="count-pack-names">{['Bao', 'Thùng', 'Phi', 'Jumbo', 'Tank', 'Can'].map((n) => <option key={n} value={n} />)}</datalist>
                </Field>
                <Field label="Kg/đơn vị">
                  <input className={inputClass} inputMode="decimal" value={custom.size} onChange={(e) => setCustom({ ...custom, size: e.target.value })} />
                </Field>
                <Field label="Vỏ (kg)">
                  <input className={inputClass} inputMode="decimal" value={custom.tare} placeholder="—" onChange={(e) => { setCustom({ ...custom, tare: e.target.value }); const t = parseNum(e.target.value); setWeighTare(Boolean(t && t > 0)) }} />
                </Field>
                <label className="col-span-3 flex min-h-9 items-center gap-2 text-sm">
                  <input type="checkbox" className="size-5" checked={custom.save} onChange={(e) => setCustom({ ...custom, save: e.target.checked })} />
                  Lưu cho SKU này
                </label>
              </div>
            )}
            <Field label="Giờ kiểm (mặc định: lúc bấm lưu)">
              <input className={inputClass} type="datetime-local" value={at} onChange={(e) => { setAt(e.target.value); setAtTouched(true) }} />
            </Field>
          </div>
        </details>

        {mode === 'pack' ? (
          <div className="space-y-3">
            <div className="space-y-1">
              <span className="block font-medium">{spec?.pack_name || 'Bao'} nguyên</span>
              <AddRow value={packIn} onChange={(v) => { setPackIn(v); setErr('') }} onAdd={addPack} placeholder="vd 40 hoặc 8*5 — mỗi pallet bấm +" label="Số nguyên" autoFocus touch={touch} active={touch && active === 'pack'} onFocus={() => setActive('pack')} onBlur={() => setActive(null)} />
              <EntryList items={packs.map((p) => `${p.expr}${p.expr !== fmtN(p.count) ? ` = ${fmtN(p.count)}` : ''} ${unit}`)} onRemove={(i) => setPacks((ps) => ps.filter((_, j) => j !== i))} />
            </div>
            <div className="space-y-1">
              <span className="block font-medium">Lẻ (kg cân, mỗi bao dở một lần)</span>
              <AddRow value={weighIn} onChange={(v) => { setWeighIn(v); setErr('') }} onAdd={addWeigh} placeholder="kg trên cân" label="Số cân lẻ" touch={touch} active={touch && active === 'weigh'} onFocus={() => setActive('weigh')} onBlur={() => setActive(null)} />
              {spec?.tare_kg ? (
                <label className="flex min-h-9 items-center gap-2 text-sm">
                  <input type="checkbox" className="size-5" checked={weighTare} onChange={(e) => setWeighTare(e.target.checked)} />
                  Cân cả vỏ (tự trừ {fmtN(spec.tare_kg)} kg)
                </label>
              ) : null}
              <EntryList
                items={weighs.map((w) => {
                  const t = w.useTare && spec?.tare_kg ? spec.tare_kg : 0
                  return t ? `${fmtN(w.gross)} − vỏ ${fmtN(t)} = ${fmtN(Math.max(0, w.gross - t))} kg` : `${fmtN(w.gross)} kg`
                })}
                onRemove={(i) => setWeighs((ws) => ws.filter((_, j) => j !== i))}
              />
            </div>
          </div>
        ) : (
          <div className="space-y-1">
            <span className="block font-medium">Số lượng ({target.uom || 'kg'})</span>
            <AddRow value={kgIn} onChange={(v) => { setKgIn(v); setErr('') }} onAdd={addKg} placeholder="vd 6*12 hoặc 90x7-3" label="Phép tính" autoFocus touch={touch} active={touch && active === 'kg'} onFocus={() => setActive('kg')} onBlur={() => setActive(null)} />
            <EntryList items={lines.map((l) => `${l.expr} = ${round4(l.value)}`)} onRemove={(i) => setLines((ls) => ls.filter((_, j) => j !== i))} />
          </div>
        )}
        {(err || pendingErr) && <Notice kind="error">{err || pendingErr}</Notice>}

        <div className="space-y-1 border-t border-slate-200 pt-2">
          {mode === 'pack' && packCalc && spec && (
            <p className="text-slate-600">
              {fmtN(packCalc.pack_count)} {unit} × {fmtN(spec.pack_size)}{packCalc.loose_kg ? ` + ${fmtN(packCalc.loose_kg)} lẻ` : ''}
            </p>
          )}
          <p className="text-3xl font-extrabold">{period ? 'Phần này' : 'Tổng'}: {round4(total)} <span className="text-base font-normal">{target.uom}</span></p>
          {period && <p className="text-lg">Tổng sau khi ghi = {round4(period.otherTotal)} + {round4(total)} = <b>{round4(grand)}</b></p>}
          <p className={`text-xl font-bold ${LEVEL_CLASS[level]}`}>
            Lệch: {round4(diff)}{level === 'within' ? <span className="text-base font-normal"> (trong ngưỡng)</span> : null}
          </p>
        </div>

        <Field label="Ghi chú">
          <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>

        <div className="flex gap-2">
          <Button kind="primary" className="flex-1" disabled={busy || !canSave} onClick={save}>{editing ? 'Lưu sửa' : 'Lưu kiểm'}</Button>
          <Button className="flex-1" onClick={onClose}>Đóng</Button>
        </div>
      </div>
      {pad && (
        <NumPad
          addLabel={pad.label}
          onKey={(k) => { pad.set(k); setErr('') }}
          onAdd={pad.add}
          onDone={() => { setActive(null); (document.activeElement as HTMLElement | null)?.blur() }}
        />
      )}
    </div>
  )
}
