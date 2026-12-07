import { useMemo, useRef, useState } from 'react'
import {
  deleteSkuPack, distinctSkus, getCountSettings, listSkuPacks, listSkuTolerances, saveSkuPack, setCountSettings,
  setDefaultSkuPack, setSkuTolerance,
} from '../../shared/inventory/repo.ts'
import { fmtN, groupSpecs, normalizeNumInput, PACK_TEMPLATE_GUIDE, packKey, packTemplateRows, type CountSettings, type PackSpec, type SkuTolerance } from '../../shared/inventory/pack.ts'
import { Button, Card, downloadBlob, Field, inputClass, Notice, useLoad } from '../../shared/ui/ui.tsx'
import { ClearableInput } from '../../shared/ui/ClearableInput.tsx'
import { confirmDialog } from '../../shared/ui/Dialog.tsx'
import PackWizard from './PackWizard.tsx'

const PACK_NAMES = ['Bao', 'Thùng', 'Phi', 'Jumbo', 'Tank', 'Can']

/** "" = null; số dương; còn lại NaN (báo lỗi). */
const numField = (s: string): number | null => {
  const t = normalizeNumInput(s.trim())
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) && n > 0 ? n : NaN
}
const show = (n: number | null | undefined) => (n == null ? '' : String(n))

function GeneralCard({ settings, onSaved }: { settings: CountSettings; onSaved: (m: string) => void }) {
  const [enabled, setEnabled] = useState(settings.enabled)
  const [pct, setPct] = useState(show(settings.tol_pct))
  const [kg, setKg] = useState(show(settings.tol_kg))
  const [err, setErr] = useState('')
  async function save() {
    const p = numField(pct)
    const k = numField(kg)
    if (Number.isNaN(p) || Number.isNaN(k)) return setErr('Ngưỡng phải là số lớn hơn 0, hoặc để trống')
    setErr('')
    await setCountSettings({ enabled, tol_pct: p, tol_kg: k })
    onSaved('Đã lưu cài đặt chung.')
  }
  const summary = [settings.enabled ? 'Đang bật' : 'Đang tắt', settings.tol_pct != null ? `ngưỡng ${fmtN(settings.tol_pct)}%` : '', settings.tol_kg != null ? `ngưỡng ${fmtN(settings.tol_kg)} kg` : '', settings.tol_pct == null && settings.tol_kg == null ? 'chưa đặt ngưỡng' : ''].filter(Boolean).join(' · ')
  return (
    <details className="rounded-xl bg-white shadow-sm">
      <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-2 px-4 font-semibold">
        <span>Cài đặt chung</span>
        <span className="text-sm font-normal text-slate-500">{summary}</span>
      </summary>
      <div className="space-y-3 px-4 pb-4">
      <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" className="size-5" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        Kiểm theo quy cách (bao nguyên + cân lẻ)
      </label>
      <p className="text-sm text-slate-600">Tắt: ô kiểm nhập kg như cũ. SKU chưa có quy cách luôn nhập kg.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Ngưỡng lệch chấp nhận (% tồn sổ)">
          <input className={inputClass} inputMode="decimal" value={pct} placeholder="vd 0,5 — trống = không dùng" onChange={(e) => setPct(e.target.value)} />
        </Field>
        <Field label="Ngưỡng lệch chấp nhận (kg)">
          <input className={inputClass} inputMode="decimal" value={kg} placeholder="vd 2 — trống = không dùng" onChange={(e) => setKg(e.target.value)} />
        </Field>
      </div>
      <p className="text-sm text-slate-600">
        Có cả hai thì lấy mức lớn hơn. Lệch trong ngưỡng hiện màu vàng, vượt ngưỡng màu đỏ. Ngưỡng chỉ đổi màu, không đổi số lệch.
      </p>
      {err && <Notice kind="error">{err}</Notice>}
      <Button kind="primary" onClick={() => save().catch((e) => setErr(String(e)))}>Lưu cài đặt chung</Button>
      </div>
    </details>
  )
}

type Draft = { id?: number; sku: string; name: string; size: string; tare: string; isDefault: boolean }
const EMPTY: Draft = { sku: '', name: 'Bao', size: '', tare: '', isDefault: false }

/** Thêm / sửa một quy cách. Khi sửa có thêm nút Đặt mặc định và Xoá. */
function SpecForm({ draft, setDraft, skus, onSaved, onClose }: {
  draft: Draft; setDraft: (d: Draft) => void; skus: { sku: string; description: string }[]; onSaved: (m: string) => void; onClose: () => void
}) {
  const [err, setErr] = useState('')
  async function save() {
    const size = numField(draft.size)
    const tare = numField(draft.tare)
    if (!draft.sku.trim()) return setErr('Nhập SKU')
    if (size == null || Number.isNaN(size)) return setErr('Quy cách phải là số lớn hơn 0')
    if (Number.isNaN(tare)) return setErr('Khối lượng vỏ phải là số lớn hơn 0, hoặc để trống')
    setErr('')
    const spec: PackSpec = {
      id: draft.id, sku_key: packKey(draft.sku), sku: draft.sku.trim(), pack_name: draft.name.trim() || 'Bao',
      pack_size: size, tare_kg: tare, is_default: draft.isDefault,
    }
    await saveSkuPack(spec)
    onSaved(`Đã lưu ${spec.pack_name} ${fmtN(size)} cho ${spec.sku}.`)
    onClose()
  }
  async function remove() {
    if (draft.id == null) return
    if (!(await confirmDialog(`Xoá quy cách ${draft.name} ${draft.size} của ${draft.sku}? Phần đếm cũ giữ nguyên.`, { danger: true, okText: 'Xoá' }))) return
    await deleteSkuPack(draft.id, packKey(draft.sku))
    onSaved('Đã xoá.')
    onClose()
  }
  async function makeDefault() {
    if (draft.id == null) return
    await setDefaultSkuPack(draft.id, packKey(draft.sku))
    onSaved(`${draft.sku}: đổi mặc định.`)
    onClose()
  }
  return (
    <Card className="space-y-3">
      <h2 className="text-lg font-semibold">{draft.id != null ? `Sửa quy cách · ${draft.sku}` : 'Thêm quy cách'}</h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {draft.id == null && (
          <div className="col-span-2 lg:col-span-1">
            <Field label="SKU / Mã">
              <ClearableInput wrapClass="block" className={inputClass} value={draft.sku} list="pack-skus" autoComplete="off" onChange={(e) => setDraft({ ...draft, sku: e.target.value })} />
              <datalist id="pack-skus">{skus.map((s) => <option key={s.sku} value={s.sku}>{s.description}</option>)}</datalist>
            </Field>
          </div>
        )}
        <Field label="Tên bao bì">
          <input className={inputClass} value={draft.name} list="pack-names" onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          <datalist id="pack-names">{PACK_NAMES.map((n) => <option key={n} value={n} />)}</datalist>
        </Field>
        <Field label="Quy cách (kg)">
          <input className={inputClass} inputMode="decimal" value={draft.size} placeholder="vd 25" onChange={(e) => setDraft({ ...draft, size: e.target.value })} />
        </Field>
        <Field label="Vỏ (kg)">
          <input className={inputClass} inputMode="decimal" value={draft.tare} placeholder="trống = không có" onChange={(e) => setDraft({ ...draft, tare: e.target.value })} />
        </Field>
      </div>
      {err && <Notice kind="error">{err}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button kind="primary" onClick={() => save().catch((e) => setErr(String(e)))}>Lưu</Button>
        <Button onClick={onClose}>Huỷ</Button>
        {draft.id != null && !draft.isDefault && <Button onClick={() => makeDefault().catch((e) => setErr(String(e)))}>Đặt mặc định</Button>}
        {draft.id != null && <Button kind="danger" onClick={() => remove().catch((e) => setErr(String(e)))}>Xoá</Button>}
      </div>
    </Card>
  )
}

function ToleranceRow({ sku, skuKey, current, onSaved }: { sku: string; skuKey: string; current?: SkuTolerance; onSaved: (m: string) => void }) {
  const [pct, setPct] = useState(show(current?.tol_pct))
  const [kg, setKg] = useState(show(current?.tol_kg))
  const [err, setErr] = useState('')
  async function save() {
    const p = numField(pct)
    const k = numField(kg)
    if (Number.isNaN(p) || Number.isNaN(k)) return setErr('Số lớn hơn 0 hoặc để trống')
    setErr('')
    await setSkuTolerance({ sku_key: skuKey, sku, tol_pct: p, tol_kg: k })
    onSaved(p == null && k == null ? `${sku}: dùng ngưỡng chung.` : `${sku}: đã lưu ngưỡng riêng.`)
  }
  const label = current ? [current.tol_pct != null ? `${fmtN(current.tol_pct)}%` : '', current.tol_kg != null ? `${fmtN(current.tol_kg)} kg` : ''].filter(Boolean).join(' / ') : ''
  return (
    <details>
      <summary className="cursor-pointer text-sm text-slate-500">Ngưỡng riêng{label ? `: ${label}` : ' (đang dùng ngưỡng chung)'}</summary>
      <div className="mt-2 grid grid-cols-[1fr_1fr_auto] items-center gap-2">
        <input className={inputClass} inputMode="decimal" value={pct} placeholder="%" aria-label={`Ngưỡng % của ${sku}`} onChange={(e) => setPct(e.target.value)} />
        <input className={inputClass} inputMode="decimal" value={kg} placeholder="kg" aria-label={`Ngưỡng kg của ${sku}`} onChange={(e) => setKg(e.target.value)} />
        <Button onClick={() => save().catch((e) => setErr(String(e)))}>Lưu</Button>
      </div>
      {err && <p className="text-sm text-red-700">{err}</p>}
    </details>
  )
}

async function downloadTemplate() {
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()
  const ws = XLSX.utils.aoa_to_sheet(packTemplateRows())
  ws['!cols'] = [{ wch: 14 }, { wch: 12 }, { wch: 14 }, { wch: 18 }, { wch: 40 }]
  XLSX.utils.book_append_sheet(wb, ws, 'Quy cách')
  const guide = XLSX.utils.aoa_to_sheet(PACK_TEMPLATE_GUIDE)
  guide['!cols'] = [{ wch: 110 }]
  XLSX.utils.book_append_sheet(wb, guide, 'Hướng dẫn')
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
  downloadBlob('mau-quy-cach.xlsx', out, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
}

export default function PackSettingsPage() {
  const settings = useLoad(getCountSettings, [])
  const packs = useLoad(() => listSkuPacks(), [])
  const tols = useLoad(listSkuTolerances, [])
  const skus = useLoad(distinctSkus, [])
  const [file, setFile] = useState<File | null>(null)
  const [msg, setMsg] = useState('')
  const [q, setQ] = useState('')
  const [draft, setDraft] = useState<Draft | null>(null)
  const picker = useRef<HTMLInputElement>(null)

  const descOf = useMemo(() => new Map((skus.data ?? []).map((s) => [packKey(s.sku), s.description])), [skus.data])
  const tolOf = useMemo(() => new Map((tols.data ?? []).map((t) => [t.sku_key, t])), [tols.data])
  const groups = useMemo(() => {
    const needle = q.trim().toUpperCase()
    return [...groupSpecs(packs.data ?? [])].filter(([k, g]) => !needle || k.includes(needle.replace(/\s+/g, '')) || g[0].sku.toUpperCase().includes(needle) || (descOf.get(k) ?? '').toUpperCase().includes(needle))
  }, [packs.data, q, descOf])

  const done = (m: string) => { setMsg(m); packs.reload(); tols.reload(); settings.reload() }

  return (
    <div className="space-y-4">
      <p className="text-slate-600">Quy cách đóng gói theo SKU để kiểm theo phần nguyên + phần lẻ. Dòng đầu của mỗi SKU là mặc định khi kiểm.</p>
      {msg && <Notice>{msg}</Notice>}
      {settings.data && <GeneralCard key={JSON.stringify(settings.data)} settings={settings.data} onSaved={done} />}

      {file ? (
        <PackWizard file={file} onDone={(m) => { setFile(null); done(m) }} onCancel={() => setFile(null)} />
      ) : draft ? (
        <SpecForm draft={draft} setDraft={setDraft} skus={skus.data ?? []} onSaved={done} onClose={() => setDraft(null)} />
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button kind="primary" onClick={() => picker.current?.click()}>Nạp file Excel</Button>
          <Button onClick={() => downloadTemplate().catch((e) => setMsg(String(e)))}>Tải file mẫu</Button>
          <Button onClick={() => setDraft(EMPTY)}>Thêm tay</Button>
          <input ref={picker} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) setFile(f); e.target.value = '' }} />
        </div>
      )}

      <Card className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 className="text-lg font-semibold">{groups.length} SKU có quy cách</h2>
          <ClearableInput wrapClass="block w-full sm:w-72" className={inputClass} value={q} placeholder="Tìm SKU, tên hàng" onChange={(e) => setQ(e.target.value)} />
        </div>
        {packs.error && <Notice kind="error">{String(packs.error)}</Notice>}
        {!packs.loading && groups.length === 0 && <Notice>Chưa có quy cách nào. Tải file mẫu, điền rồi nạp lại.</Notice>}
        <ul className="divide-y divide-slate-100">
          {groups.map(([k, g]) => (
            <li key={k} className="space-y-1 py-2">
              <p><b>{g[0].sku}</b>{descOf.get(k) ? <span className="text-slate-600"> · {descOf.get(k)}</span> : null}</p>
              <div className="flex flex-wrap gap-2">
                {g.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`min-h-9 rounded-full px-3 text-sm ${s.is_default ? 'bg-brand-600 text-white' : 'border border-slate-300 bg-white'}`}
                    aria-label={`Sửa ${s.pack_name} ${fmtN(s.pack_size)} của ${s.sku}`}
                    onClick={() => { setDraft({ id: s.id, sku: s.sku, name: s.pack_name, size: String(s.pack_size), tare: show(s.tare_kg), isDefault: s.is_default }); window.scrollTo({ top: 0, behavior: 'smooth' }) }}
                  >
                    {s.pack_name} {fmtN(s.pack_size)}{s.tare_kg ? ` · vỏ ${fmtN(s.tare_kg)}` : ''}
                  </button>
                ))}
              </div>
              <ToleranceRow key={JSON.stringify(tolOf.get(k) ?? null)} sku={g[0].sku} skuKey={k} current={tolOf.get(k)} onSaved={done} />
            </li>
          ))}
        </ul>
        {groups.length > 0 && <p className="text-sm text-slate-500">Bấm vào một quy cách để sửa, đặt mặc định hoặc xoá. Ô màu xanh là mặc định.</p>}
      </Card>
    </div>
  )
}
