import { useRef, useState } from 'react'
import { getAlertSettings, getStockAlerts, getThresholdFile, listSources, setAlertSettings } from '../../shared/inventory/repo.ts'
import { normalizeNumInput } from '../../shared/inventory/pack.ts'
import { LEVEL_LABEL, THRESHOLD_TEMPLATE_GUIDE, thresholdTemplateRows, type StockAlertSettings } from '../../shared/inventory/threshold.ts'
import { exportRows } from '../../shared/inventory/exportFile.ts'
import { Button, Card, downloadBlob, Field, inputClass, Notice, useLoad } from '../../shared/ui/ui.tsx'
import { AlertsView } from './AlertsCard.tsx'
import ThresholdWizard from './ThresholdWizard.tsx'

async function downloadTemplate() {
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()
  const ws = XLSX.utils.aoa_to_sheet(thresholdTemplateRows())
  ws['!cols'] = [{ wch: 14 }, { wch: 24 }, { wch: 12 }, { wch: 12 }, { wch: 30 }]
  XLSX.utils.book_append_sheet(wb, ws, 'Ngưỡng')
  const guide = XLSX.utils.aoa_to_sheet(THRESHOLD_TEMPLATE_GUIDE)
  guide['!cols'] = [{ wch: 110 }]
  XLSX.utils.book_append_sheet(wb, guide, 'Hướng dẫn')
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
  downloadBlob('mau-nguong-ton.xlsx', out, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
}

const pctField = (s: string): number => {
  const n = Number(normalizeNumInput(s.trim()))
  return Number.isFinite(n) && n > 0 && n <= 100 ? n : NaN
}

function SettingsCard({ settings, sources, onSaved }: { settings: StockAlertSettings; sources: string[]; onSaved: (m: string) => void }) {
  const [source, setSource] = useState(settings.source ?? '')
  const [subtractOpen, setSubtractOpen] = useState(settings.subtractOpen)
  const [warn, setWarn] = useState(String(settings.warnPct))
  const [crit, setCrit] = useState(String(settings.critPct))
  const [err, setErr] = useState('')
  async function save() {
    const w = pctField(warn)
    const c = pctField(crit)
    if (Number.isNaN(w) || Number.isNaN(c)) return setErr('Mức % phải là số từ 1 đến 100')
    if (c < w) return setErr('Mức đỏ phải lớn hơn hoặc bằng mức cam')
    setErr('')
    await setAlertSettings({ source: source || null, subtractOpen, warnPct: w, critPct: c })
    onSaved('Đã lưu cài đặt cảnh báo.')
  }
  return (
    <details className="rounded-xl bg-white shadow-sm" open={!settings.source && sources.length > 1}>
      <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-2 px-4 font-semibold">
        <span>Cài đặt cảnh báo</span>
        <span className="text-sm font-normal text-slate-500">
          {settings.source ?? (sources.length === 1 ? sources[0] : 'chưa chọn nguồn')} · cam {settings.warnPct}% · đỏ {settings.critPct}%{settings.subtractOpen ? ' · trừ lệnh mở' : ''}
        </span>
      </summary>
      <div className="space-y-3 px-4 pb-4">
        <Field label="Nguồn tồn dùng để so ngưỡng">
          <select className={inputClass} value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="">{sources.length === 1 ? `Tự chọn (${sources[0]})` : '— chọn nguồn —'}</option>
            {sources.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </Field>
        <p className="text-sm text-slate-600">Chỉ dùng một nguồn: các file (MISA, WMS…) độc lập, cộng lại có thể đếm một kho hai lần.</p>
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" className="size-5" checked={subtractOpen} onChange={(e) => setSubtractOpen(e.target.checked)} />
          Trừ thêm phần lệnh lấy hàng đang mở chưa lấy
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Kho tồn nhiều (cam) khi % SKU chạm Tối đa từ">
            <input className={inputClass} inputMode="decimal" value={warn} onChange={(e) => setWarn(e.target.value)} />
          </Field>
          <Field label="Vượt ngưỡng kho (đỏ) khi % SKU chạm Tối đa từ">
            <input className={inputClass} inputMode="decimal" value={crit} onChange={(e) => setCrit(e.target.value)} />
          </Field>
        </div>
        <p className="text-sm text-slate-600">Tỷ lệ tính trên các SKU có cột Tối đa. SKU chạm Tối đa = tồn bằng hoặc lớn hơn Tối đa.</p>
        {err && <Notice kind="error">{err}</Notice>}
        <Button kind="primary" onClick={() => save().catch((e) => setErr(String(e)))}>Lưu cài đặt</Button>
      </div>
    </details>
  )
}

export default function ThresholdPage() {
  const settings = useLoad(getAlertSettings, [])
  const sources = useLoad(async () => (await listSources()).map((s) => s.name), [])
  const alerts = useLoad(getStockAlerts, [])
  const fileInfo = useLoad(getThresholdFile, [])
  const [file, setFile] = useState<File | null>(null)
  const [msg, setMsg] = useState('')
  const picker = useRef<HTMLInputElement>(null)

  const done = (m: string) => { setMsg(m); settings.reload(); alerts.reload(); fileInfo.reload() }

  async function exportAlerts() {
    const d = alerts.data
    if (d?.status !== 'ok') return
    const head = ['SKU', 'Tên hàng', 'Mức', 'Tồn để so', 'Tồn file', 'Đã lấy', 'Lệnh mở còn', 'Tối thiểu', 'Tối đa', 'Ghi chú']
    const rows = d.report.items.map((a) => [
      a.sku, a.description, a.level === 'ok' ? 'Trong ngưỡng' : LEVEL_LABEL[a.level], a.avail, a.total, a.picked, a.open,
      a.min_qty ?? '', a.max_qty ?? '', [a.missing ? 'Không có trong file tồn' : '', a.overPicked ? 'Lấy vượt tồn file' : ''].filter(Boolean).join('; '),
    ])
    await exportRows([head, ...rows], `canh-bao-ton-${d.source}`, 'xlsx')
  }

  return (
    <div className="space-y-4">
      <p className="text-slate-600">
        Ngưỡng Tối thiểu / Tối đa theo SKU, nạp từ file Excel. SKU không có ngưỡng thì không cảnh báo. Tồn để so = tồn file − đã lấy từ lúc nạp file; tính lại mỗi lần mở trang.
      </p>
      {msg && <Notice>{msg}</Notice>}
      {settings.data && sources.data && (
        <SettingsCard key={JSON.stringify(settings.data)} settings={settings.data} sources={sources.data} onSaved={done} />
      )}

      {file ? (
        <ThresholdWizard file={file} onDone={(m) => { setFile(null); done(m) }} onCancel={() => setFile(null)} />
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button kind="primary" onClick={() => picker.current?.click()}>Nạp file ngưỡng</Button>
          <Button onClick={() => downloadTemplate().catch((e) => setMsg(String(e)))}>Tải file mẫu</Button>
          {alerts.data?.status === 'ok' && <Button onClick={() => exportAlerts().catch((e) => setMsg(String(e)))}>Xuất Excel</Button>}
          <input ref={picker} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) setFile(f); e.target.value = '' }} />
          {fileInfo.data && <span className="text-sm text-slate-500">File đang dùng: {fileInfo.data.file_name} · nạp {fileInfo.data.loaded_at}</span>}
        </div>
      )}

      <Card className="space-y-3">
        <h2 className="text-lg font-semibold">Cảnh báo tồn kho</h2>
        {alerts.error && <Notice kind="error">{alerts.error}</Notice>}
        {alerts.loading && !alerts.data && <p className="text-slate-500">Đang tính…</p>}
        {alerts.data && <AlertsView key={JSON.stringify(alerts.data.settings)} data={alerts.data} />}
      </Card>
    </div>
  )
}
