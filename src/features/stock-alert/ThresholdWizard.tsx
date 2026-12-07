import { useEffect, useState } from 'react'
import { bestSheet, excel } from '../../shared/excel/client.ts'
import { assertFileSize, type SheetData, type TableData } from '../../shared/excel/reader.ts'
import { replaceThresholds } from '../../shared/inventory/repo.ts'
import { parseThresholdSheet, skippedText } from '../../shared/inventory/threshold.ts'
import { Button, Card, Field, inputClass, Notice } from '../../shared/ui/ui.tsx'

interface Props {
  file: File
  onDone: (message: string) => void
  onCancel: () => void
}

const guess = (headers: string[], re: RegExp) => {
  const i = headers.findIndex((h) => re.test(h))
  return i < 0 ? '' : String(i)
}

/** Nạp file ngưỡng: SKU, Tối thiểu, Tối đa (ít nhất một), ghi chú. Thay toàn bộ ngưỡng cũ. */
export default function ThresholdWizard({ file, onDone, onCancel }: Props) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  const [sheets, setSheets] = useState<{ name: string; rows: number }[]>([])
  const [sheet, setSheet] = useState('')
  const [table, setTable] = useState<TableData>({ headers: [], rows: [] })
  const [headerRow, setHeaderRow] = useState(0)
  const [cols, setCols] = useState({ sku: '', min: '', max: '', note: '' })

  async function loadTable(sh: string, hdr: number) {
    const t = await excel.table(sh, { headerRow: hdr, headerRows: 1 })
    setSheet(sh)
    setHeaderRow(hdr)
    setTable(t)
    setCols({
      sku: guess(t.headers, /sku|mã\s*(hàng|sp|vt|sản\s*phẩm)|item|part/i),
      min: guess(t.headers, /tối\s*thiểu|\bmin\b|tồn\s*min/i),
      max: guess(t.headers, /tối\s*đa|\bmax\b|tồn\s*max/i),
      note: guess(t.headers, /ghi\s*chú|note/i),
    })
  }

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        assertFileSize(file.size)
        const names = await excel.open(await file.arrayBuffer())
        if (!alive) return
        setSheets(names)
        // File mẫu có sheet "Ngưỡng" + "Hướng dẫn": ưu tiên sheet Ngưỡng.
        await loadTable(names.find((n) => /ngưỡng/i.test(n.name))?.name ?? (await bestSheet(names)), 0)
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        if (alive) setBusy(false)
      }
    })()
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const num = (v: string) => (v === '' ? null : Number(v))
  const ready = cols.sku !== '' && (cols.min !== '' || cols.max !== '') && cols.sku !== cols.min && cols.sku !== cols.max && (cols.min === '' || cols.min !== cols.max)
  const parsed = ready
    ? parseThresholdSheet(
        { name: sheet, matrix: [table.headers, ...table.rows], merges: [], formulaCols: [] } as SheetData,
        { sku: Number(cols.sku), min: num(cols.min), max: num(cols.max), note: num(cols.note) },
        0,
      )
    : null
  const skipped = parsed ? skippedText(parsed.skipped) : ''

  async function load() {
    if (!parsed) return
    setBusy(true)
    setError('')
    try {
      if (parsed.rows.length === 0) throw new Error('Không đọc được dòng nào có SKU và Tối thiểu/Tối đa. Kiểm tra lại cột.')
      await replaceThresholds(parsed.rows, file.name)
      onDone(`Đã nạp ngưỡng cho ${parsed.rows.length} SKU` + (skipped ? ` (bỏ ${skipped}).` : '.'))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  const colSelect = (k: keyof typeof cols, optional = false) => (
    <select className={inputClass} value={cols[k]} onChange={(e) => setCols((c) => ({ ...c, [k]: e.target.value }))}>
      <option value="">{optional ? '— không có —' : '— chọn cột —'}</option>
      {table.headers.map((h, i) => (
        <option key={i} value={i}>{h || `Cột ${i + 1}`} — {String(table.rows[0]?.[i] ?? '')}</option>
      ))}
    </select>
  )

  return (
    <Card className="space-y-4">
      <h2 className="text-lg font-semibold">Nạp file ngưỡng tồn: {file.name}</h2>
      {error && <Notice kind="error">{error}</Notice>}
      {busy && <Notice>Đang xử lý…</Notice>}
      {sheets.length > 0 && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Sheet">
              <select className={inputClass} value={sheet} onChange={(e) => loadTable(e.target.value, 0).catch((x) => setError(String(x.message ?? x)))}>
                {sheets.map((s) => <option key={s.name} value={s.name}>{s.name} ({s.rows} dòng)</option>)}
              </select>
            </Field>
            <Field label="Dòng tiêu đề (số dòng trong file)">
              <input className={inputClass} type="number" min={1} value={headerRow + 1}
                onChange={(e) => loadTable(sheet, Math.max(0, Number(e.target.value) - 1)).catch((x) => setError(String(x.message ?? x)))} />
            </Field>
            <Field label="Cột SKU / Mã">{colSelect('sku')}</Field>
            <Field label="Cột Tối thiểu">{colSelect('min', true)}</Field>
            <Field label="Cột Tối đa">{colSelect('max', true)}</Field>
            <Field label="Cột ghi chú">{colSelect('note', true)}</Field>
          </div>
          {!ready && cols.sku !== '' && <Notice kind="warn">Chọn ít nhất một cột Tối thiểu hoặc Tối đa (khác cột SKU).</Notice>}
          {parsed && (
            <Notice>
              Đọc được <b>{parsed.rows.length}</b> SKU có ngưỡng{skipped ? ` (bỏ ${skipped})` : ''}. Nạp sẽ <b>thay toàn bộ</b> ngưỡng cũ; SKU không có trong file sẽ không còn cảnh báo.
            </Notice>
          )}
          <div className="flex flex-wrap gap-2">
            <Button kind="primary" onClick={load} disabled={busy || !ready}>Nạp</Button>
            <Button onClick={onCancel}>Huỷ</Button>
          </div>
        </>
      )}
      {sheets.length === 0 && !busy && <Button onClick={onCancel}>Đóng</Button>}
    </Card>
  )
}
