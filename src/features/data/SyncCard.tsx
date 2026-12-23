// Trao đổi bảng kiểm giữa máy tính và điện thoại (bước C, bản tạm qua file).
//   Máy tính: Tải bảng kiểm → gửi file sang điện thoại → điện thoại "Nhận file".
//   Điện thoại: Tải kết quả → gửi file về máy tính → máy tính "Nhận file".
// Bước sau thay việc gửi file bằng quét mã QR; định dạng gói giữ nguyên.
import { useRef, useState } from 'react'
import { getCounterName, setCounterName } from '../../shared/sync/device.ts'
import { applyPackageFile, buildBoardPackage, buildResultsPackage, listSyncPeriods, type SyncPeriod } from '../../shared/sync/count-sync.ts'
import { Button, Card, downloadBlob, Field, inputClass, Notice, useLoad } from '../../shared/ui/ui.tsx'

const fileSafe = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase()

/** Điện thoại: mở bảng chia sẻ (gửi thẳng qua Zalo...) nếu trình duyệt hỗ trợ; không thì tải file về. */
async function shareOrDownload(name: string, text: string) {
  const file = new File([text], name, { type: 'application/json' })
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean }
  if (nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: name })
      return
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return
    }
  }
  downloadBlob(name, text, 'application/json')
}

function BoardLine({ p }: { p: SyncPeriod }) {
  return (
    <p className="text-sm">
      <b>{p.name}</b> · nguồn {p.source} · {p.lines} dòng · mã bảng <b className="font-mono tracking-widest">{p.code}</b>
    </p>
  )
}

export default function SyncCard({ onChanged }: { onChanged?: () => void }) {
  const list = useLoad(listSyncPeriods, [])
  const [name, setName] = useState(getCounterName())
  const [msg, setMsg] = useState<{ kind: 'info' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const picker = useRef<HTMLInputElement>(null)

  async function run(fn: () => Promise<string | void>) {
    setBusy(true)
    setMsg(null)
    try {
      const text = await fn()
      if (text) setMsg({ kind: 'info', text })
      list.reload()
      onChanged?.()
    } catch (e) {
      setMsg({ kind: 'error', text: e instanceof Error ? e.message : String(e) })
    }
    setBusy(false)
  }

  const publish = (p: SyncPeriod) => run(async () => {
    const pkg = await buildBoardPackage(p.period_id)
    await shareOrDownload(`bang-kiem-${fileSafe(p.source)}-${pkg.code}.json`, JSON.stringify(pkg))
    return `Bảng kiểm mã ${pkg.code} đã sẵn sàng. Gửi file này sang điện thoại, rồi bấm "Nhận file" trên điện thoại.`
  })
  const sendResults = (p: SyncPeriod) => run(async () => {
    const pkg = await buildResultsPackage(p.period_uid)
    await shareOrDownload(`ket-qua-${p.code}-${fileSafe(pkg.counter || 'may')}.json`, JSON.stringify(pkg))
    return `Kết quả đã sẵn sàng: ${pkg.parts.length} phần đếm${pkg.deleted.length ? `, ${pkg.deleted.length} phần đã xoá` : ''}. Gửi file về máy tính, rồi bấm "Nhận file" trên máy tính. Gửi lại nhiều lần không bị trùng.`
  })

  const local = list.data?.local ?? []
  const received = list.data?.received ?? []

  return (
    <Card className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Kiểm kê nhiều máy</h2>
        <p className="text-sm text-slate-600">
          Máy tính phát bảng kiểm, điện thoại nhận bảng, đếm rồi gửi kết quả về. Hai máy cùng hiện một mã bảng là cùng một bảng.
          Bản thử này chuyển bằng file; bản sau thay bằng quét mã QR.
        </p>
      </div>
      {msg && <Notice kind={msg.kind === 'error' ? 'error' : 'info'}>{msg.text}</Notice>}
      {list.error && <Notice kind="error">{list.error}</Notice>}

      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <Field label="Tên người đếm trên máy này">
          <input className={inputClass} value={name} maxLength={40} placeholder="vd: An" onChange={(e) => setName(e.target.value)} onBlur={() => setCounterName(name)} />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button kind="primary" disabled={busy} onClick={() => picker.current?.click()}>Nhận file</Button>
        </div>
      </div>
      <input
        ref={picker}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) run(async () => applyPackageFile(await f.text()))
        }}
      />

      <section className="space-y-2">
        <h3 className="font-semibold">Phát bảng kiểm (máy tính)</h3>
        {local.length === 0 && <p className="text-sm text-slate-600">Chưa có kỳ kiểm đang mở. Nạp file tồn rồi mở kỳ kiểm ở trang Tra SKU.</p>}
        {local.map((p) => (
          <div key={p.period_id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-2">
            <div>
              <BoardLine p={p} />
              <p className="text-xs text-slate-500">Đã nhận {p.received} phần đếm từ điện thoại · máy này đếm {p.mine} phần</p>
            </div>
            <Button disabled={busy} onClick={() => publish(p)}>Gửi bảng kiểm</Button>
          </div>
        ))}
      </section>

      <section className="space-y-2">
        <h3 className="font-semibold">Bảng nhận từ máy tính (điện thoại)</h3>
        {received.length === 0 && <p className="text-sm text-slate-600">Chưa nhận bảng nào. Bấm "Nhận file" và chọn file bảng kiểm máy tính gửi.</p>}
        {received.map((p) => (
          <div key={p.period_id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-2">
            <div>
              <BoardLine p={p} />
              <p className="text-xs text-slate-500">Máy này đã đếm {p.mine} phần</p>
            </div>
            <Button disabled={busy} onClick={() => sendResults(p)}>Gửi kết quả</Button>
          </div>
        ))}
      </section>
    </Card>
  )
}
