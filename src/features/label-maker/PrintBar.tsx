import { Button, Card } from '../../shared/ui/ui.tsx'
import { printLabels } from './print.ts'
import { paperOf, perSheet, type LabelTemplate } from './model.ts'

/** Nút in + số tờ + "bắt đầu từ ô" (tờ tem đã dùng dở) + nhắc cài đặt in. */
export function PrintBar({ t, count, skip, setSkip, blocker, beforePrint }: {
  t: LabelTemplate
  count: number
  skip: number
  setSkip: (n: number) => void
  blocker?: string
  beforePrint?: () => void
}) {
  const p = paperOf(t)
  const per = perSheet(p)
  const sheets = count === 0 ? 0 : Math.ceil((count + skip) / per)
  return (
    <Card className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <Button kind="primary" disabled={!!blocker || count === 0} onClick={() => { beforePrint?.(); printLabels(t) }}>In / Lưu PDF</Button>
        <span className="text-slate-600">{count} nhãn · {sheets} tờ</span>
        {per > 1 && (
          <label className="flex min-h-11 items-center gap-2 text-sm">
            Bắt đầu từ ô số
            <input
              type="number" min={1} max={per} inputMode="numeric"
              className="min-h-11 w-20 rounded-lg border border-slate-300 px-2 text-base"
              value={skip + 1}
              onChange={(e) => setSkip(Math.min(per - 1, Math.max(0, Math.floor(Number(e.target.value) || 1) - 1)))}
            />
            <span className="text-slate-500">/ {per}</span>
          </label>
        )}
      </div>
      <p className="text-sm text-slate-500">
        Khi in chọn khổ giấy <b>{p.w}×{p.h} mm</b>{p.w === 210 && p.h === 297 ? ' (A4)' : p.w === 148 && p.h === 210 ? ' (A5)' : ''}, tỉ lệ <b>100%</b>, lề <b>Không (None)</b>.
        {per > 1 && ' "Bắt đầu từ ô" để in tiếp lên tờ tem đã dùng dở (đếm theo hàng, trái sang phải).'} Ô viền đỏ = chữ tràn.
      </p>
    </Card>
  )
}
