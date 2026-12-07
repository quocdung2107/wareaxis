// Phần "Trình bày" dùng chung: font, số nhãn/trang, loại mã, danh sách khối (thứ tự, cỡ, đậm, căn), mẫu có tên.
import { useState } from 'react'
import { readJson, writeJson } from './templateStore.ts'
import { Button, Field, inputClass, Notice } from '../../shared/ui/ui.tsx'
import { Modal } from './Modal.tsx'
import {
  a4Paper, FONTS, moveBlock, normalizeNamedList, PAPER_PRESETS, paperError, paperFactor, paperOf, patchBlock, PER_PAGE,
  removeNamed, renameNamed, saveNamed, scaleBlocks, stepSize, toggleAuto,
  type Align, type Block, type CodeKind, type FieldDef, type FontId, type LabelTemplate, type NamedTemplate, type Paper, type PerPage,
} from './model.ts'

const ALIGNS: { a: Align; label: string; title: string }[] = [
  { a: 'left', label: '⇤ Trái', title: 'Căn trái' },
  { a: 'center', label: '↔ Giữa', title: 'Căn giữa' },
  { a: 'right', label: 'Phải ⇥', title: 'Căn phải' },
]
const ALIGN_TEXT: Record<Align, string> = { left: 'trái', center: 'giữa', right: 'phải' }
const SMALL = 'inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-base font-semibold disabled:opacity-40'
const ON = 'border-brand-600 bg-brand-50 text-brand-800'

type Props = {
  t: LabelTemplate
  defs: FieldDef[]
  onChange: (t: LabelTemplate) => void
  def: LabelTemplate
  /** Khoá lưu danh sách mẫu có tên. */
  namedKey: string
  perPageOptions?: PerPage[]
}

/** Tóm tắt một dòng: "18 pt · đậm · giữa · kẻ dưới". */
function summary(b: Block, kind: FieldDef['kind']) {
  const size = kind === 'code' ? `cao ${b.size === 'auto' ? b.maxSize : b.size} mm` : b.size === 'auto' ? `tự co ≤${b.maxSize} pt` : `${b.size} pt`
  return [size, kind === 'text' && b.bold && 'đậm', ALIGN_TEXT[b.align], b.rule && 'kẻ dưới', b.prefix.trim() && `"${b.prefix.trim()}"`].filter(Boolean).join(' · ')
}

const paperKey = (t: LabelTemplate) => {
  if (!t.paper) return `a4:${t.perPage}`
  const i = PAPER_PRESETS.findIndex((p) => JSON.stringify(p) === JSON.stringify(t.paper))
  return i >= 0 ? `preset:${i}` : 'custom'
}

export function BlockEditor({ t, defs, onChange, def, namedKey, perPageOptions = PER_PAGE }: Props) {
  const [editing, setEditing] = useState<string | null>(null)
  const [paperOpen, setPaperOpen] = useState(false)
  const defOf = new Map(defs.map((d) => [d.id, d]))
  const kindOf = (f: string) => defOf.get(f)?.kind ?? 'text'
  const hasCode = defs.some((d) => d.kind === 'code')
  const set = (patch: Partial<LabelTemplate>) => onChange({ ...t, ...patch })
  const setBlocks = (blocks: LabelTemplate['blocks']) => set({ blocks })
  const updBlock = (field: string, fn: (b: Block) => Block) => setBlocks(t.blocks.map((x) => (x.field === field ? fn(x) : x)))

  /** Đổi khổ: co giãn cỡ chữ theo kích thước ô mới. */
  function changePaper(paper: Paper | null, perPage: PerPage = t.perPage) {
    const to = paper ?? a4Paper(perPage)
    onChange({ ...t, paper, perPage, blocks: scaleBlocks(t.blocks, paperFactor(paperOf(t), to), kindOf) })
  }
  function onPaperSelect(v: string) {
    if (v === 'custom') return setPaperOpen(true)
    const [kind, n] = v.split(':')
    if (kind === 'a4') changePaper(null, Number(n) as PerPage)
    else changePaper(structuredClone(PAPER_PRESETS[Number(n)]))
  }

  // QR vuông cần cạnh lớn hơn chiều cao mã vạch: đổi loại mã thì đổi cỡ theo.
  function changeCodeType(c: CodeKind) {
    if (c === t.codeType) return
    const f = c === 'qr' ? 2 : 0.5
    set({ codeType: c, blocks: t.blocks.map((b) => (kindOf(b.field) === 'code' ? scaleBlocks([b], f, () => 'code')[0] : b)) })
  }

  const editBlock = editing ? t.blocks.find((b) => b.field === editing) : undefined
  const editDef = editing ? defOf.get(editing) : undefined
  const p = paperOf(t)

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Khổ giấy / tờ tem">
          <div className="flex gap-2">
            <select className={inputClass} value={paperKey(t)} onChange={(e) => onPaperSelect(e.target.value)}>
              {perPageOptions.map((n) => <option key={n} value={`a4:${n}`}>A4 · {n} nhãn/trang</option>)}
              {PAPER_PRESETS.map((pp, i) => <option key={pp.name} value={`preset:${i}`}>{pp.name}</option>)}
              <option value="custom">{paperKey(t) === 'custom' ? `${p.name} (tự đặt)` : 'Tự đặt khổ…'}</option>
            </select>
            <Button className="shrink-0" title="Chỉnh khổ giấy, lề, căn máy in" onClick={() => setPaperOpen(true)}>Chỉnh</Button>
          </div>
        </Field>
        <Field label="Font">
          <select className={inputClass} value={t.font} onChange={(e) => set({ font: e.target.value as FontId })}>
            {(Object.keys(FONTS) as FontId[]).map((f) => <option key={f} value={f}>{FONTS[f].label}</option>)}
          </select>
        </Field>
        {hasCode && (
          <Field label="Loại mã">
            <select className={inputClass} value={t.codeType} onChange={(e) => changeCodeType(e.target.value as CodeKind)}>
              <option value="code128">Mã vạch Code128</option>
              <option value="qr">QR</option>
            </select>
          </Field>
        )}
      </div>
      <p className="text-sm text-slate-500">{p.cols * p.rows} ô/tờ · ô {fmt(p.labelW)}×{fmt(p.labelH)} mm{p.rotate ? ` · chữ xoay ${p.rotate}°` : ''}{t.offsetX || t.offsetY ? ` · dịch máy in ${fmt(t.offsetX)}/${fmt(t.offsetY)} mm` : ''}</p>

      <div>
        <p className="mb-1 text-sm font-medium text-slate-700">Các dòng trên nhãn (từ trên xuống). Bấm vào dòng để chỉnh.</p>
        <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200">
          {t.blocks.map((b, i) => {
            const d = defOf.get(b.field)
            if (!d) return null
            return (
              <li key={b.field} className={`flex items-center gap-2 px-2 py-1 ${b.show ? '' : 'bg-slate-50 text-slate-500'}`}>
                <input type="checkbox" className="size-5 shrink-0" aria-label={`In ${d.label}`} checked={b.show} onChange={(e) => setBlocks(patchBlock(t.blocks, b.field, { show: e.target.checked }))} />
                <button type="button" className="flex min-h-11 min-w-0 flex-1 flex-col items-start justify-center rounded-lg px-2 text-left hover:bg-slate-50" onClick={() => setEditing(b.field)}>
                  <span className="font-medium">{d.label}</span>
                  <span className="truncate text-xs text-slate-500">{summary(b, d.kind)}</span>
                </button>
                <button type="button" className={SMALL} title="Lên trên" aria-label={`Đưa ${d.label} lên`} disabled={i === 0} onClick={() => setBlocks(moveBlock(t.blocks, i, -1))}>↑</button>
                <button type="button" className={SMALL} title="Xuống dưới" aria-label={`Đưa ${d.label} xuống`} disabled={i === t.blocks.length - 1} onClick={() => setBlocks(moveBlock(t.blocks, i, 1))}>↓</button>
              </li>
            )
          })}
        </ul>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button onClick={() => onChange({ ...structuredClone(def), paper: t.paper, perPage: t.perPage, offsetX: t.offsetX, offsetY: t.offsetY, blocks: scaleBlocks(def.blocks, paperFactor(paperOf(def), p), kindOf) })}>Về trình bày mặc định</Button>
        </div>
      </div>

      <TemplateBar t={t} def={def} namedKey={namedKey} onApply={onChange} />

      {editBlock && editDef && (
        <Modal title={`Dòng: ${editDef.label}`} onClose={() => setEditing(null)}>
          <BlockForm b={editBlock} kind={editDef.kind} onChange={(fn) => updBlock(editBlock.field, fn)} />
          <Button kind="primary" className="w-full" onClick={() => setEditing(null)}>Xong</Button>
        </Modal>
      )}
      {paperOpen && (
        <PaperModal t={t} onClose={() => setPaperOpen(false)} onApply={(paper, offsetX, offsetY) => {
          const to = paper ?? a4Paper(t.perPage)
          onChange({ ...t, paper, offsetX, offsetY, blocks: scaleBlocks(t.blocks, paperFactor(paperOf(t), to), kindOf) })
          setPaperOpen(false)
        }} />
      )}
    </div>
  )
}

const fmt = (n: number) => String(Math.round(n * 10) / 10)

function BlockForm({ b, kind, onChange }: { b: Block; kind: FieldDef['kind']; onChange: (fn: (b: Block) => Block) => void }) {
  const code = kind === 'code'
  return (
    <div className="space-y-4">
      <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" className="size-5" checked={b.show} onChange={(e) => onChange((x) => ({ ...x, show: e.target.checked }))} />
        In dòng này
      </label>
      <div>
        <p className="mb-1 text-sm font-medium text-slate-700">{code ? 'Chiều cao mã (mm)' : 'Cỡ chữ (pt)'}</p>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={SMALL} aria-label="Nhỏ hơn 5" onClick={() => onChange((x) => stepSize(x, -5, kind))}>−5</button>
          <button type="button" className={SMALL} aria-label="Nhỏ hơn" onClick={() => onChange((x) => stepSize(x, -1, kind))}>−</button>
          <span className="min-w-20 text-center text-lg font-semibold tabular-nums">{b.size === 'auto' ? `≤ ${b.maxSize}` : b.size}</span>
          <button type="button" className={SMALL} aria-label="Lớn hơn" onClick={() => onChange((x) => stepSize(x, 1, kind))}>+</button>
          <button type="button" className={SMALL} aria-label="Lớn hơn 5" onClick={() => onChange((x) => stepSize(x, 5, kind))}>+5</button>
        </div>
        {!code && (
          <label className="mt-2 flex min-h-11 items-center gap-2">
            <input type="checkbox" className="size-5" checked={b.size === 'auto'} onChange={() => onChange(toggleAuto)} />
            Tự co chữ cho vừa một dòng (cỡ trên là cỡ lớn nhất)
          </label>
        )}
      </div>
      {!code && (
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" className="size-5" checked={b.bold} onChange={(e) => onChange((x) => ({ ...x, bold: e.target.checked }))} />
          Chữ đậm
        </label>
      )}
      <div>
        <p className="mb-1 text-sm font-medium text-slate-700">Căn</p>
        <div className="flex gap-2">
          {ALIGNS.map(({ a, label, title }) => (
            <button key={a} type="button" className={`${SMALL} flex-1 ${b.align === a ? ON : ''}`} title={title} aria-pressed={b.align === a} onClick={() => onChange((x) => ({ ...x, align: a }))}>{label}</button>
          ))}
        </div>
      </div>
      <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" className="size-5" checked={b.rule} onChange={(e) => onChange((x) => ({ ...x, rule: e.target.checked }))} />
        Kẻ đường dưới dòng này
      </label>
      {!code && (
        <Field label="Chữ đứng trước giá trị (VD: ĐT: )">
          <input className={inputClass} value={b.prefix} onChange={(e) => onChange((x) => ({ ...x, prefix: e.target.value }))} />
        </Field>
      )}
    </div>
  )
}

const PAPER_FIELDS: { k: keyof Paper; label: string; step?: number }[] = [
  { k: 'w', label: 'Tờ rộng (mm)' }, { k: 'h', label: 'Tờ cao (mm)' },
  { k: 'cols', label: 'Số cột tem', step: 1 }, { k: 'rows', label: 'Số hàng tem', step: 1 },
  { k: 'labelW', label: 'Tem rộng (mm)' }, { k: 'labelH', label: 'Tem cao (mm)' },
  { k: 'marginLeft', label: 'Lề trái tới tem đầu (mm)' }, { k: 'marginTop', label: 'Lề trên tới tem đầu (mm)' },
  { k: 'gapX', label: 'Khe giữa 2 cột (mm)' }, { k: 'gapY', label: 'Khe giữa 2 hàng (mm)' },
]

/** Chỉnh khổ tờ + căn máy in. A4 không đổi gì thì giữ là A4 (paper = null). */
function PaperModal({ t, onClose, onApply }: { t: LabelTemplate; onClose: () => void; onApply: (p: Paper | null, ox: number, oy: number) => void }) {
  const [d, setD] = useState<Record<string, string | number | boolean>>(() => ({ ...paperOf(t), name: t.paper ? t.paper.name : 'Khổ tự đặt' }))
  const [ox, setOx] = useState(String(t.offsetX))
  const [oy, setOy] = useState(String(t.offsetY))
  const n = (v: unknown) => Number(String(v).replace(',', '.'))
  const paper: Paper = {
    name: String(d.name).trim() || 'Khổ tự đặt',
    w: n(d.w), h: n(d.h), cols: n(d.cols), rows: n(d.rows), labelW: n(d.labelW), labelH: n(d.labelH),
    marginLeft: n(d.marginLeft), marginTop: n(d.marginTop), gapX: n(d.gapX), gapY: n(d.gapY),
    rotate: n(d.rotate) === 90 ? 90 : n(d.rotate) === 270 ? 270 : 0, outline: d.outline === true,
  }
  const err = paperError(paper)
  const offErr = [ox, oy].some((v) => !(Math.abs(n(v)) <= 20)) ? 'Dịch máy in trong khoảng −20 đến 20 mm.' : ''
  const sameA4 = !t.paper && JSON.stringify({ ...paper, name: '' }) === JSON.stringify({ ...a4Paper(t.perPage), name: '' })

  return (
    <Modal title="Khổ giấy và căn máy in" onClose={onClose} wide>
      <Field label="Tên khổ">
        <input className={inputClass} value={String(d.name)} onChange={(e) => setD({ ...d, name: e.target.value })} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        {PAPER_FIELDS.map(({ k, label }) => (
          <Field key={k} label={label}>
            <input className={inputClass} inputMode="decimal" value={String(d[k])} onChange={(e) => setD({ ...d, [k]: e.target.value })} />
          </Field>
        ))}
        <Field label="Xoay chữ trong tem">
          <select className={inputClass} value={String(d.rotate)} onChange={(e) => setD({ ...d, rotate: Number(e.target.value) })}>
            <option value="0">Không xoay</option>
            <option value="90">Xoay 90° (đọc từ trên xuống)</option>
            <option value="270">Xoay 270° (đọc từ dưới lên)</option>
          </select>
        </Field>
        <label className="flex min-h-11 items-center gap-2 self-end">
          <input type="checkbox" className="size-5" checked={d.outline === true} onChange={(e) => setD({ ...d, outline: e.target.checked })} />
          In viền tem (đường cắt)
        </label>
      </div>
      <div className="space-y-2 rounded-lg bg-slate-50 p-3">
        <p className="text-sm font-medium text-slate-700">Căn máy in: in lệch thì dịch cả trang (mm, âm = sang trái / lên trên)</p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Dịch ngang"><input className={inputClass} inputMode="decimal" value={ox} onChange={(e) => setOx(e.target.value)} /></Field>
          <Field label="Dịch dọc"><input className={inputClass} inputMode="decimal" value={oy} onChange={(e) => setOy(e.target.value)} /></Field>
        </div>
        <p className="text-xs text-slate-500">Mẹo: in thử trên giấy thường cùng khổ, đặt chồng lên tờ tem soi đèn, đo độ lệch rồi nhập vào đây.</p>
      </div>
      {(err || offErr) && <Notice kind="error">{err || offErr}</Notice>}
      <div className="flex gap-2">
        <Button kind="primary" className="flex-1" disabled={!!err || !!offErr} onClick={() => onApply(sameA4 ? null : paper, n(ox), n(oy))}>Áp dụng</Button>
        <Button className="flex-1" onClick={onClose}>Huỷ</Button>
      </div>
    </Modal>
  )
}

/** Lưu / chọn / đổi tên / xoá mẫu có tên (chỉ lưu trình bày, không lưu dữ liệu nhãn). */
function TemplateBar({ t, def, namedKey, onApply }: { t: LabelTemplate; def: LabelTemplate; namedKey: string; onApply: (t: LabelTemplate) => void }) {
  const [list, setListState] = useState<NamedTemplate[]>(() => normalizeNamedList(readJson(namedKey), def))
  const [sel, setSel] = useState('')
  const [name, setName] = useState('')
  const [msg, setMsg] = useState('')
  const setList = (l: NamedTemplate[]) => { setListState(l); writeJson(namedKey, l) }
  const exists = list.some((x) => x.name.toLowerCase() === name.trim().toLowerCase())

  return (
    <div className="space-y-2 rounded-lg border border-slate-200 p-3">
      <p className="text-sm font-medium text-slate-700">Mẫu đã lưu</p>
      <div className="flex flex-wrap gap-2">
        <select className={`${inputClass} sm:!w-64`} aria-label="Chọn mẫu" value={sel} onChange={(e) => {
          const n = e.target.value
          setSel(n)
          setName(n)
          const m = list.find((x) => x.name === n)
          if (m) { onApply(structuredClone(m.t)); setMsg(`Đã áp dụng mẫu "${n}".`) }
        }}>
          <option value="">{list.length ? '— Chọn mẫu để áp dụng —' : 'Chưa có mẫu nào'}</option>
          {list.map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
        </select>
        {sel && <Button kind="danger" onClick={() => { if (!confirm(`Xoá mẫu "${sel}"?`)) return; setList(removeNamed(list, sel)); setMsg(`Đã xoá mẫu "${sel}".`); setSel(''); setName('') }}>Xoá mẫu</Button>}
      </div>
      <div className="flex flex-wrap gap-2">
        <input className={`${inputClass} sm:!w-64`} aria-label="Tên mẫu" placeholder="Tên mẫu, ví dụ: Giao hàng 4/trang" value={name} onChange={(e) => setName(e.target.value)} />
        <Button kind="primary" disabled={!name.trim()} onClick={() => {
          if (exists && !confirm(`Ghi đè mẫu "${name.trim()}" bằng trình bày hiện tại?`)) return
          setList(saveNamed(list, name, t)); setSel(name.trim()); setMsg(`Đã lưu mẫu "${name.trim()}".`)
        }}>{exists ? 'Ghi đè mẫu' : 'Lưu thành mẫu'}</Button>
        {sel && name.trim() && name.trim() !== sel && !exists && (
          <Button onClick={() => { setList(renameNamed(list, sel, name)); setMsg(`Đã đổi tên thành "${name.trim()}".`); setSel(name.trim()) }}>Đổi tên "{sel}"</Button>
        )}
      </div>
      {msg && <p className="text-sm text-slate-600" role="status">{msg}</p>}
    </div>
  )
}
