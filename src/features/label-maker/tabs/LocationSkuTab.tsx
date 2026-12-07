import { useMemo, useRef, useState } from 'react'
import { bestSheet, excel } from '../../../shared/excel/client.ts'
import { assertFileSize, type Cell } from '../../../shared/excel/reader.ts'
import { NoDataNotice, useSourceRows } from '../../../shared/inventory/hooks.tsx'
import { buildSheet, DEFAULT_OPTIONS, distinct, fmtDate, rackGroup, type SheetLine } from '../../../shared/inventory/sheet.ts'
import { ClearableInput } from '../../../shared/ui/ClearableInput.tsx'
import { Button, Card, downloadBlob, Field, inputClass, Notice, usePersisted } from '../../../shared/ui/ui.tsx'
import { BlockEditor } from '../BlockEditor.tsx'
import { guessListMapping, LIST_FIELDS, rowsToItems, SAMPLE_CSV, uniqueLocations, type ListItem, type ListMapping } from '../excelList.ts'
import { LabelSheets, type LabelItem } from '../LabelBlocks.tsx'
import { LOC_DEFAULT, LOC_FIELDS, migrateOldLocPrefs, oldCodeSource, type CodeSource } from '../locationSku.ts'
import { Modal } from '../Modal.tsx'
import { paperOf, patchBlock } from '../model.ts'
import { PrintBar } from '../PrintBar.tsx'
import { readJson, useStoredTemplate, writeJson } from '../templateStore.ts'

type Item = ListItem
type Origin = 'file' | 'stock'
type Prefs = { mode: 'line' | 'location'; codeSource: CodeSource; origin: Origin }

const OLD_KEY = 'wa.label.prefs'
const FILE_KEY = 'wa.label.loc.file'
function initialPrefs(): Prefs {
  const old = readJson(OLD_KEY) as { mode?: unknown } | undefined
  return { mode: old?.mode === 'location' ? 'location' : 'line', codeSource: oldCodeSource(old), origin: 'file' }
}

type FileList = { name: string; items: Item[] }
function loadFileList(): FileList | null {
  const raw = readJson(FILE_KEY) as FileList | undefined
  return raw && typeof raw.name === 'string' && Array.isArray(raw.items) ? raw : null
}

export default function LocationSkuTab() {
  const [prefs, setPrefs] = usePersisted<Prefs>('wa.label.loc', initialPrefs())
  const [t, setT] = useStoredTemplate('wa.label.v2.loc', LOC_DEFAULT, () => migrateOldLocPrefs(readJson(OLD_KEY)))
  const [fileList, setFileListState] = useState<FileList | null>(loadFileList)
  const setFileList = (f: FileList | null) => { setFileListState(f); writeJson(FILE_KEY, f) }
  const [excluded, setExcluded] = useState<Set<string>>(new Set())
  const [skip, setSkip] = useState(0)
  const [layoutOpen, setLayoutOpen] = useState(false)
  const codeBlock = t.blocks.find((b) => b.field === 'code')

  const stock = useStockItems(prefs.origin === 'stock', prefs.mode)
  const fileItems = useMemo(() => {
    const all = fileList?.items ?? []
    return prefs.mode === 'location' ? uniqueLocations(all).map((i) => ({ ...i, sku: '', batch: '', description: '', expiry: '' })) : all
  }, [fileList, prefs.mode])
  const items = prefs.origin === 'stock' ? stock.items : fileItems

  const chosen = items.filter((i) => !excluded.has(i.key))
  const labelItems: LabelItem[] = chosen.map((i) => ({
    key: i.key,
    values: {
      location: i.location, sku: i.sku, batch: i.batch, description: i.description,
      expiry: i.expiry ? fmtDate(i.expiry) : '',
      code: i[prefs.codeSource],
    },
  }))
  const setOrigin = (origin: Origin) => { setPrefs((p) => ({ ...p, origin })); setExcluded(new Set()) }
  const tabBtn = (o: Origin, label: string) => (
    <Button role="tab" aria-selected={prefs.origin === o} kind={prefs.origin === o ? 'primary' : 'secondary'} className="flex-1 sm:flex-none" onClick={() => setOrigin(o)}>{label}</Button>
  )

  return (
    <div className="space-y-4">
      <div className="no-print space-y-4">
        <Card className="space-y-4">
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Nguồn nhãn">
            {tabBtn('file', 'Từ file Excel (hàng mới / dự kiến nhập)')}
            {tabBtn('stock', 'Từ tồn kho đã nạp')}
          </div>

          {prefs.origin === 'file'
            ? <ExcelListSource list={fileList} onLoaded={(f) => { setFileList(f); setExcluded(new Set()) }} />
            : stock.panel}

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Mỗi nhãn là">
              <select className={inputClass} value={prefs.mode} onChange={(e) => { setPrefs((p) => ({ ...p, mode: e.target.value as Prefs['mode'] })); setExcluded(new Set()) }}>
                <option value="line">Một dòng hàng (vị trí + SKU + lô)</option>
                <option value="location">Một vị trí (đánh dấu kệ/pallet)</option>
              </select>
            </Field>
            <Field label="Mã vạch / QR">
              <div className="flex items-center gap-2">
                <label className="flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap">
                  <input type="checkbox" className="size-5" checked={!!codeBlock?.show} onChange={(e) => setT((x) => ({ ...x, blocks: patchBlock(x.blocks, 'code', { show: e.target.checked }) }))} />
                  In mã của
                </label>
                <select className={inputClass} value={prefs.codeSource} disabled={!codeBlock?.show} onChange={(e) => setPrefs((p) => ({ ...p, codeSource: e.target.value as CodeSource }))}>
                  <option value="location">Vị trí</option>
                  <option value="sku">SKU</option>
                  <option value="batch">Batch</option>
                </select>
              </div>
            </Field>
            <Field label="Trình bày">
              <Button className="w-full" onClick={() => setLayoutOpen(true)}>Khổ giấy, thứ tự, cỡ chữ… <span className="truncate text-sm font-normal text-slate-500">({paperOf(t).name})</span></Button>
            </Field>
          </div>
        </Card>

        {items.length > 0 && (
          <details className="rounded-xl bg-white p-4 shadow-sm">
            <summary className="min-h-9 cursor-pointer font-medium">Chọn nhãn cần in ({chosen.length}/{items.length})</summary>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button onClick={() => setExcluded(new Set())}>Chọn tất cả</Button>
              <Button onClick={() => setExcluded(new Set(items.map((i) => i.key)))}>Bỏ chọn tất cả</Button>
            </div>
            <ul className="mt-2 grid max-h-72 gap-1 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
              {items.map((i) => (
                <li key={i.key}>
                  <label className="flex min-h-10 items-center gap-2 text-sm">
                    <input type="checkbox" className="size-5" checked={!excluded.has(i.key)} onChange={(e) => setExcluded((s) => { const n = new Set(s); if (e.target.checked) n.delete(i.key); else n.add(i.key); return n })} />
                    <span>{[i.location, i.sku, i.batch].filter(Boolean).join(' · ')}</span>
                  </label>
                </li>
              ))}
            </ul>
          </details>
        )}
        {items.length > 0 && chosen.length === 0 && <Notice kind="warn">Chưa chọn nhãn nào.</Notice>}
        <PrintBar t={t} count={chosen.length} skip={skip} setSkip={setSkip} />
      </div>

      <LabelSheets t={t} defs={LOC_FIELDS} items={labelItems} skip={skip} />

      {layoutOpen && (
        <Modal title="Trình bày nhãn vị trí / SKU" onClose={() => setLayoutOpen(false)} wide>
          <BlockEditor t={t} defs={LOC_FIELDS} def={LOC_DEFAULT} onChange={setT} namedKey="wa.label.v2.loc.named" />
          <Button kind="primary" className="w-full" onClick={() => setLayoutOpen(false)}>Xong</Button>
        </Modal>
      )}
    </div>
  )
}

/** Nguồn "tồn kho đã nạp": bộ lọc như cũ. */
function useStockItems(active: boolean, mode: Prefs['mode']) {
  const data = useSourceRows('wa.label.source')
  const [filters, setFilters] = useState({ warehouse: '', rack: '', category: '', condition: '', locationText: '' })
  const items: Item[] = useMemo(() => {
    if (!active) return []
    const lines: SheetLine[] = buildSheet(data.rows, { ...DEFAULT_OPTIONS, ...filters }, data.uomOf).flatMap((g) => g.lines)
    const all = lines.map((l) => ({ key: l.key, location: l.location, sku: l.sku, batch: l.batch_no, description: l.description, expiry: l.expiry_date }))
    return mode === 'location' ? uniqueLocations(all).map((i) => ({ ...i, key: i.location, sku: '', batch: '', description: '', expiry: '' })) : all
  }, [active, data.rows, data.uomOf, filters, mode])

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

  const panel = data.noData ? <NoDataNotice /> : (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Field label="Nguồn dữ liệu">
        <select className={inputClass} value={data.source?.id ?? ''} onChange={(e) => data.setSourceId(Number(e.target.value))}>
          {data.sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </Field>
      {sel('Kho', 'warehouse', warehouses)}
      {racks.length > 1 && sel('Dãy kệ', 'rack', racks)}
      {sel('Nhóm hàng', 'category', categories)}
      {sel('Tình trạng', 'condition', conditions)}
      <Field label="Vị trí chứa…">
        <ClearableInput wrapClass="block" className={inputClass} value={filters.locationText} onChange={(e) => setFilters((f) => ({ ...f, locationText: e.target.value }))} />
      </Field>
    </div>
  )
  return { items, panel }
}

/** Nạp danh sách từ file Excel/CSV ngoài; ghép cột tự đoán theo tiêu đề, sửa được. Không ghi vào tồn kho. */
function ExcelListSource({ list, onLoaded }: { list: FileList | null; onLoaded: (f: FileList | null) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [table, setTable] = useState<{ name: string; headers: string[]; rows: Cell[][] } | null>(null)
  const [mapping, setMapping] = useState<ListMapping>({})

  async function open(file: File) {
    setErr('')
    setBusy(true)
    try {
      assertFileSize(file.size)
      const sheets = await excel.open(await file.arrayBuffer())
      if (sheets.length === 0) throw new Error('File không có sheet nào.')
      const sheet = await bestSheet(sheets)
      const { info } = await excel.inspect(sheet)
      const tb = await excel.table(sheet, info)
      setTable({ name: file.name, headers: tb.headers, rows: tb.rows })
      setMapping(guessListMapping(tb.headers))
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }

  const preview = table ? rowsToItems(table.rows, mapping) : null

  return (
    <div className="space-y-3">
      <input ref={input} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => e.target.files?.[0] && void open(e.target.files[0])} />
      <div className="flex flex-wrap items-center gap-2">
        <Button kind="primary" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Đang đọc…' : list ? 'Nạp file khác' : 'Chọn file Excel / CSV'}</Button>
        <Button onClick={() => downloadBlob('mau-tem-vi-tri.csv', SAMPLE_CSV, 'text/csv;charset=utf-8')}>Tải file mẫu</Button>
        {list && <span className="text-slate-600">Đang dùng: <b>{list.name}</b> · {list.items.length} dòng</span>}
        {list && <Button kind="danger" onClick={() => onLoaded(null)}>Bỏ danh sách</Button>}
      </div>
      {!list && !table && <p className="text-sm text-slate-500">Danh sách hàng mới về hoặc dự kiến nhập: mỗi dòng có Vị trí và/hoặc SKU (thêm Lô, Tên hàng, Hạn dùng nếu có). Chỉ dùng để in tem, không đổi tồn kho.</p>}
      {err && <Notice kind="error">{err}</Notice>}
      {table && preview && (
        <div className="space-y-3 rounded-lg border border-slate-200 p-3">
          <p className="font-medium">{table.name}: ghép cột</p>
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {LIST_FIELDS.map(({ k, label }) => (
              <Field key={k} label={label}>
                <select className={inputClass} value={mapping[k] ?? ''} onChange={(e) => setMapping((m) => ({ ...m, [k]: e.target.value === '' ? undefined : Number(e.target.value) }))}>
                  <option value="">— Không có —</option>
                  {table.headers.map((h, i) => <option key={i} value={i}>{h || `Cột ${i + 1}`}</option>)}
                </select>
              </Field>
            ))}
          </div>
          <p className="text-sm text-slate-600">
            {preview.items.length} nhãn{preview.skipped ? ` · bỏ ${preview.skipped} dòng thiếu cả Vị trí lẫn SKU` : ''}{preview.capped ? ' · chỉ lấy 3000 dòng đầu' : ''}
          </p>
          <div className="flex gap-2">
            <Button kind="primary" disabled={preview.items.length === 0} onClick={() => { onLoaded({ name: table.name, items: preview.items }); setTable(null) }}>Dùng danh sách này</Button>
            <Button onClick={() => setTable(null)}>Huỷ</Button>
          </div>
        </div>
      )}
    </div>
  )
}
