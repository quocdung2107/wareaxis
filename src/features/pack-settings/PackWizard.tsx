import { useEffect, useState } from 'react'
import { bestSheet, excel } from '../../shared/excel/client.ts'
import { assertFileSize, type SheetData, type TableData } from '../../shared/excel/reader.ts'
import { mergeSkuPacks } from '../../shared/inventory/repo.ts'
import { parsePackSheet } from '../../shared/inventory/pack.ts'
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

/** Nạp file quy cách: SKU, tên bao bì (tuỳ chọn), quy cách, khối lượng vỏ (tuỳ chọn). Thêm/cập nhật, không xoá mức cũ. */
export default function PackWizard({ file, onDone, onCancel }: Props) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  const [sheets, setSheets] = useState<{ name: string; rows: number }[]>([])
  const [sheet, setSheet] = useState('')
  const [table, setTable] = useState<TableData>({ headers: [], rows: [] })
  const [headerRow, setHeaderRow] = useState(0)
  const [cols, setCols] = useState({ sku: '', name: '', size: '', tare: '' })

  async function loadTable(sh: string, hdr: number) {
    const t = await excel.table(sh, { headerRow: hdr, headerRows: 1 })
    setSheet(sh)
    setHeaderRow(hdr)
    setTable(t)
    setCols({
      sku: guess(t.headers, /sku|mã\s*(hàng|sp|vt|sản\s*phẩm)|item|part/i),
      name: guess(t.headers, /tên\s*bao|bao\s*bì|đóng\s*gói|pack/i),
      size: guess(t.headers, /quy\s*cách|kg\s*\/|pack\s*size/i),
      tare: guess(t.headers, /vỏ|tare|khối\s*lượng\s*bì|kl\s*bì/i),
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
        // File mẫu có sheet "Quy cách" + "Hướng dẫn": ưu tiên sheet Quy cách.
        await loadTable(names.find((n) => /quy\s*cách/i.test(n.name))?.name ?? (await bestSheet(names)), 0)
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

  const ready = cols.sku !== '' && cols.size !== '' && cols.sku !== cols.size
  const parsed = ready
    ? parsePackSheet(
        { name: sheet, matrix: [table.headers, ...table.rows], merges: [], formulaCols: [] } as SheetData,
        { sku: Number(cols.sku), size: Number(cols.size), name: cols.name === '' ? null : Number(cols.name), tare: cols.tare === '' ? null : Number(cols.tare) },
        0,
      )
    : null

  async function load() {
    if (!parsed) return
    setBusy(true)
    setError('')
    try {
      if (parsed.rows.length === 0) throw new Error('Không đọc được dòng nào có SKU và quy cách. Kiểm tra lại cột.')
      await mergeSkuPacks(parsed.rows)
      const skus = new Set(parsed.rows.map((r) => r.sku_key)).size
      onDone(`Đã nạp ${parsed.rows.length} mức quy cách cho ${skus} SKU` + (parsed.skipped ? ` (bỏ ${parsed.skipped} dòng thiếu SKU hoặc quy cách).` : '.'))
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
      <h2 className="text-lg font-semibold">Nạp file quy cách: {file.name}</h2>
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
            <Field label="Cột quy cách (kg/đơn vị)">{colSelect('size')}</Field>
            <Field label="Cột tên bao bì (Bao, Phi, Jumbo…)">{colSelect('name', true)}</Field>
            <Field label="Cột khối lượng vỏ (kg)">{colSelect('tare', true)}</Field>
          </div>
          {parsed && (
            <Notice>
              Đọc được <b>{parsed.rows.length}</b> mức quy cách (bỏ {parsed.skipped} dòng). Nạp sẽ <b>thêm mới hoặc cập nhật</b>, không xoá mức đã có. Dòng đầu của mỗi SKU là mặc định.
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
