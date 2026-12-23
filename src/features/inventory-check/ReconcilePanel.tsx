// Đối chiếu ô có nhiều người đếm (bước B). Luật: cùng người cùng ô thì cộng; khác người cùng ô thì thủ kho chọn
// giữ số của một người hoặc cộng cả hai. Muốn đếm lại: người đếm sửa/xoá phần của họ rồi gửi kết quả lại.
import { useState } from 'react'
import { clearCellDecision, setCellDecision } from '../../shared/inventory/history.ts'
import { counterLabel, type LocationConflict } from '../../shared/inventory/reconcile.ts'
import { fmtQty } from '../../shared/inventory/sheet.ts'
import { getDeviceId } from '../../shared/sync/device.ts'
import { Button, Card, Notice } from '../../shared/ui/ui.tsx'

export interface ConflictRow extends LocationConflict {
  sku: string
  description: string
}

export default function ReconcilePanel({ periodId, conflicts, onChanged }: { periodId: number; conflicts: ConflictRow[]; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  if (!conflicts.length) return null
  const me = getDeviceId()
  const open = conflicts.filter((c) => !c.decision)
  const done = conflicts.filter((c) => c.decision)

  async function run(fn: () => Promise<void>) {
    setBusy(true)
    setErr('')
    try {
      await fn()
      onChanged()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    }
    setBusy(false)
  }
  const devices = (c: ConflictRow) => c.counters.map((x) => x.device_uid)
  const sum = (c: ConflictRow) => c.counters.reduce((a, x) => a + x.qty, 0)

  return (
    <Card className="no-print space-y-3">
      <h2 className="text-lg font-bold">
        {open.length ? `${open.length} vị trí cần đối chiếu` : 'Đã đối chiếu xong các vị trí trùng'}
      </h2>
      {open.length > 0 && (
        <p className="text-sm text-slate-600">
          Hai người trở lên đếm cùng một vị trí. Chọn số giữ lại, hoặc cộng nếu họ đếm hai phần khác nhau của cùng ô.
          Muốn đếm lại thì nhờ người đếm sửa phần của họ trên điện thoại rồi gửi kết quả lại.
        </p>
      )}
      {err && <Notice kind="error">{err}</Notice>}
      <ul className="divide-y divide-slate-200">
        {[...open, ...done].map((c) => (
          <li key={`${c.origin_lot_id}|${c.location}`} className="space-y-2 py-3">
            <p>
              <b>{c.location || '(không vị trí)'}</b> · {c.sku} <span className="text-slate-600">{c.description}</span>
            </p>
            <div className="flex flex-wrap gap-2">
              {c.counters.map((x) => {
                const kept = c.decision?.decision === 'keep' && c.decision.keep_device === x.device_uid
                return (
                  <Button key={x.device_uid} kind={kept ? 'primary' : 'secondary'} disabled={busy}
                    onClick={() => run(() => setCellDecision(periodId, c.origin_lot_id, c.location, x.device_uid, devices(c)))}>
                    Giữ số {counterLabel(x, me)}: {fmtQty(x.qty)}
                  </Button>
                )
              })}
              <Button kind={c.decision?.decision === 'sum' ? 'primary' : 'secondary'} disabled={busy}
                onClick={() => run(() => setCellDecision(periodId, c.origin_lot_id, c.location, null, devices(c)))}>
                Cộng cả: {fmtQty(sum(c))}
              </Button>
              {c.decision && (
                <Button disabled={busy} onClick={() => run(() => clearCellDecision(periodId, c.origin_lot_id, c.location))}>Bỏ chọn</Button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  )
}
