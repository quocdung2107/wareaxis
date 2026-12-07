import { useState, type ReactNode } from 'react'
import { openCountPeriod, type CountPeriod, type Source } from '../../shared/inventory/repo.ts'
import { Button, inputClass, Notice } from '../../shared/ui/ui.tsx'
import { confirmDialog } from '../../shared/ui/Dialog.tsx'

export type StatusFilter = 'all' | 'unchecked' | 'diff' | 'match'
export const FILTERS: [StatusFilter, string][] = [['all', 'Tất cả'], ['unchecked', 'Chưa kiểm'], ['diff', 'Lệch'], ['match', 'Đã khớp']]

/** Mở kỳ kiểm cho nguồn; xác nhận trước khi đóng kỳ đang mở của nguồn đó. Trả về id kỳ mới, hoặc null nếu huỷ. */
export async function openPeriodFor(src: Source, periods: CountPeriod[]): Promise<number | null> {
  const open = periods.find((p) => p.source_id === src.id && !p.closed_at)
  if (open && !(await confirmDialog(`Nguồn "${src.name}" đang có kỳ kiểm mở "${open.name}".
Mở kỳ mới sẽ đóng kỳ đó (vẫn xem được). Tiếp tục?`, { okText: 'Mở kỳ mới' }))) return null
  return openCountPeriod(src)
}

export default function PeriodBar({ sources, periods, selectedId, filter, expanded, onToggle, trailing, onSelect, onFilter, onChanged }: {
  sources: Source[]
  periods: CountPeriod[]
  selectedId: number | null
  filter: StatusFilter
  expanded: boolean
  onToggle: () => void
  /** Nút đặt cùng hàng với nút thu gọn (vd Lịch sử). */
  trailing?: ReactNode
  onSelect: (id: number | null) => void
  onFilter: (f: StatusFilter) => void
  onChanged: (newId: number) => void
}) {
  const [srcId, setSrcId] = useState<number>(sources[0]?.id ?? 0)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const src = sources.find((s) => s.id === srcId) ?? sources[0]

  async function open() {
    if (!src) return
    setBusy(true)
    setErr('')
    try {
      const id = await openPeriodFor(src, periods)
      if (id != null) onChanged(id)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    }
    setBusy(false)
  }

  const sel = periods.find((p) => p.id === selectedId)
  const summary = sel ? `${sel.name}${sel.closed_at ? ' (đã đóng)' : ''} · ${FILTERS.find(([k]) => k === filter)?.[1]}` : 'Chưa chọn kỳ kiểm'

  return (
    <div className="space-y-2">
      <div className="flex items-stretch gap-2">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls="period-panel"
        className="flex min-h-11 min-w-0 flex-1 items-center justify-between gap-2 rounded-xl bg-white px-3 py-1.5 text-left shadow-sm"
        onClick={onToggle}
      >
        <span className="min-w-0">
          <span className="block text-xs font-medium text-slate-500">Kỳ kiểm & bộ lọc</span>
          <span className="block truncate text-sm font-semibold">{summary}</span>
        </span>
        <span aria-hidden="true" className={`shrink-0 text-slate-500 transition-transform ${expanded ? 'rotate-180' : ''}`}>▾</span>
      </button>
      {trailing}
      </div>
      {expanded && (
        <div id="period-panel" className="space-y-2 rounded-xl bg-white p-3 shadow-sm">
          <label className="block text-sm font-medium text-slate-600" htmlFor="period-select">Kỳ kiểm</label>
          <select id="period-select" className={inputClass} value={selectedId ?? ''} onChange={(e) => onSelect(e.target.value ? Number(e.target.value) : null)}>
            <option value="">Không chọn kỳ kiểm</option>
            {periods.map((p) => (
              <option key={p.id} value={p.id}>{p.name} · {p.source}{p.closed_at ? ' (đã đóng)' : ''}</option>
            ))}
          </select>
          <div className="flex flex-wrap gap-2">
            {sources.length > 1 && (
              <select className={`${inputClass} flex-1`} aria-label="Nguồn mở kỳ" value={src?.id ?? ''} onChange={(e) => setSrcId(Number(e.target.value))}>
                {sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            )}
            <Button className="flex-1" disabled={busy || !src} onClick={open}>Mở kỳ kiểm mới</Button>
          </div>
          {err && <Notice kind="error">{err}</Notice>}
          {selectedId != null && (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Bộ lọc">
              {FILTERS.map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={filter === k}
                  className={`min-h-11 flex-1 rounded-lg border px-3 text-base font-medium ${filter === k ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 bg-white text-slate-800'}`}
                  onClick={() => onFilter(k)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
