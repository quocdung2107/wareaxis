// Kiểm kê nhiều máy: máy tính chính phát bảng kiểm, điện thoại nhận bảng, đếm và gửi kết quả về.
//   Ghép máy một lần: máy tính bật kết nối và hiện mã QR, điện thoại quét trong app.
//   Đồng bộ khi cần: điện thoại bấm Đồng bộ (máy tính phải đang mở app). Dữ liệu đi thẳng giữa hai máy (WebRTC).
//   Không có mạng: chuyển bằng file, cùng định dạng gói, nạp không trùng.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { getCounterName, setCounterName } from '../../shared/sync/device.ts'
import { applyPackageFile, buildBoardPackage, buildResultsPackage, listSyncPeriods, type SyncPeriod } from '../../shared/sync/count-sync.ts'
import {
  PAIR_PARAM, createHostIdentity, getHostIdentity, listPairedHosts, pairCode, pairUrl, parsePairCode, removePairedHost, renameHost,
  savePairedHost, updatePairedHost, type HostIdentity, type PairedHost,
} from '../../shared/sync/pairing.ts'
import { hostEnabled, hostState, startHostService, stopHostService, subscribeHost } from '../../shared/sync/host-service.ts'
import { signalAvailable } from '../../shared/sync/signal.ts'
import { Code } from '../../shared/ui/Code.tsx'
import { confirmDialog } from '../../shared/ui/Dialog.tsx'
import { Button, Card, downloadBlob, Field, inputClass, Notice, useLoad } from '../../shared/ui/ui.tsx'
import QrScanner from './QrScanner.tsx'

const fileSafe = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase()
const fmtTime = (iso?: string) => (iso ? new Date(iso).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) : '')
const appUrl = () => `${location.origin}${location.pathname}`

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

function useHost() {
  const snap = useRef(hostState())
  return useSyncExternalStore(
    (f) => subscribeHost(() => { snap.current = hostState(); f() }),
    () => snap.current,
  )
}

/** Máy tính chính: bật kết nối, hiện mã QR, xem điện thoại nào vừa đồng bộ. */
function HostSection({ onSynced }: { onSynced: () => void }) {
  const { status, events } = useHost()
  const [id, setId] = useState<HostIdentity | null>(getHostIdentity())
  const [name, setName] = useState(id?.name ?? 'Máy tính kho')
  const [on, setOn] = useState(hostEnabled())
  const lastEvent = events[0]?.at
  useEffect(() => { if (lastEvent) onSynced() }, [lastEvent]) // eslint-disable-line react-hooks/exhaustive-deps

  async function enable() {
    const h = getHostIdentity() ? renameHost(name)! : createHostIdentity(name)
    setId(h)
    setOn(true)
    await startHostService(h)
  }
  async function newCode() {
    if (!(await confirmDialog('Đổi mã QR: mọi điện thoại đã ghép phải quét lại mã mới. Tiếp tục?', { okText: 'Đổi mã' }))) return
    const h = createHostIdentity(name)
    setId(h)
    setOn(true)
    await startHostService(h)
  }

  const statusText = status.state === 'listening' ? (status.busy ? 'Đang đồng bộ với điện thoại…' : 'Đang chờ điện thoại đồng bộ')
    : status.state === 'starting' ? 'Đang bật…' : status.state === 'reconnecting' ? 'Kênh kết nối bị rớt, đang tự nối lại…' : status.state === 'error' ? `Lỗi: ${status.message}` : 'Đã tắt'

  if (!on || !id) {
    return (
      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <Field label="Tên máy tính (hiện trên điện thoại)">
          <input className={inputClass} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Button kind="primary" onClick={enable}>Bật kết nối với điện thoại</Button>
      </div>
    )
  }
  return (
    <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
      <div className="space-y-1">
        <div className="rounded-lg bg-white p-2 shadow-sm"><Code type="qr" value={pairUrl(id, appUrl())} className="w-full" /></div>
        <button type="button" className="w-full break-all text-left font-mono text-[10px] text-slate-400" title="Bấm để chép mã"
          onClick={() => navigator.clipboard?.writeText(pairCode(id))}>
          {pairCode(id)}
        </button>
      </div>
      <div className="space-y-2">
        <p><b>{id.name}</b></p>
        <p className={`text-sm ${status.state === 'error' ? 'text-red-700' : 'text-slate-700'}`}>{statusText}</p>
        <p className="text-sm text-slate-600">Trên điện thoại: mở app, vào Nạp dữ liệu, bấm "Quét mã QR máy tính". Chỉ cần quét một lần. Giữ app trên máy tính mở khi điện thoại đồng bộ.</p>
        <div className="flex flex-wrap gap-2">
          {status.state === 'error' && <Button onClick={() => startHostService(id)}>Thử lại</Button>}
          <Button onClick={() => { stopHostService(); setOn(false) }}>Tắt kết nối</Button>
          <Button onClick={newCode}>Đổi mã QR</Button>
        </div>
        {events.length > 0 && (
          <ul className="space-y-1 text-sm">
            {events.slice(0, 5).map((e) => (
              <li key={e.at + e.text} className="rounded bg-slate-50 px-2 py-1">
                <span className="text-slate-500">{fmtTime(e.at)}</span> {e.counter && <b>{e.counter}: </b>}{e.text}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

/** Điện thoại: quét QR một lần, sau đó bấm Đồng bộ khi cần. */
function PhoneSection({ onSynced }: { onSynced: () => void }) {
  const [hosts, setHosts] = useState<PairedHost[]>(listPairedHosts())
  const [scanning, setScanning] = useState(false)
  const [step, setStep] = useState<{ host: string; text: string; kind: 'info' | 'error' } | null>(null)
  const [busy, setBusy] = useState(false)
  const refresh = () => setHosts(listPairedHosts())

  const pair = useCallback(async (text: string) => {
    setScanning(false)
    const p = parsePairCode(text)
    if (!p) return setStep({ host: '', text: 'Đây không phải mã kết nối của máy tính kho.', kind: 'error' })
    savePairedHost(p)
    setHosts(listPairedHosts())
    setStep({ host: p.host_id, text: `Đã ghép với "${p.name}". Bấm Đồng bộ khi máy tính đang mở app.`, kind: 'info' })
  }, [])

  // Mở app bằng đường dẫn trong mã QR (quét bằng camera trên Android): hỏi rồi ghép.
  useEffect(() => {
    const raw = new URLSearchParams(location.search).get(PAIR_PARAM)
    if (!raw) return
    history.replaceState(null, '', `${location.pathname}${location.hash}`)
    const p = parsePairCode(raw)
    if (p) void confirmDialog(`Ghép máy này với máy tính "${p.name}" để đồng bộ kiểm kê?`, { okText: 'Ghép máy' }).then((ok) => { if (ok) void pair(raw) })
  }, [pair])

  async function sync(h: PairedHost) {
    setBusy(true)
    setStep({ host: h.host_id, text: 'Đang tìm máy tính…', kind: 'info' })
    try {
      const { syncWithHost } = await import('../../shared/sync/rtc.ts')
      const { phoneReportText } = await import('../../shared/sync/session.ts')
      const r = await syncWithHost(h, (text) => setStep({ host: h.host_id, text, kind: 'info' }))
      const text = phoneReportText(r)
      updatePairedHost(h.host_id, { last_sync_at: new Date().toISOString(), last_result: text })
      setStep({ host: h.host_id, text, kind: 'info' })
      onSynced()
    } catch (e) {
      setStep({ host: h.host_id, text: e instanceof Error ? e.message : String(e), kind: 'error' })
    }
    refresh()
    setBusy(false)
  }

  return (
    <div className="space-y-2">
      {hosts.map((h) => (
        <div key={h.host_id} className="space-y-1 rounded-lg bg-slate-50 p-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-semibold">{h.name}</p>
              <p className="text-xs text-slate-500">{h.last_sync_at ? `Đồng bộ lần cuối ${fmtTime(h.last_sync_at)}` : 'Chưa đồng bộ lần nào'}</p>
            </div>
            <div className="flex gap-2">
              <Button kind="primary" disabled={busy} onClick={() => sync(h)}>Đồng bộ</Button>
              <Button disabled={busy} onClick={async () => {
                if (await confirmDialog(`Bỏ ghép với "${h.name}"? Dữ liệu đã nhận vẫn giữ trên máy này.`, { okText: 'Bỏ ghép' })) { removePairedHost(h.host_id); refresh() }
              }}>Bỏ ghép</Button>
            </div>
          </div>
          {step?.host === h.host_id ? <Notice kind={step.kind === 'error' ? 'error' : 'info'}>{step.text}</Notice>
            : h.last_result ? <p className="text-xs text-slate-600">{h.last_result}</p> : null}
        </div>
      ))}
      {step && !step.host && <Notice kind="error">{step.text}</Notice>}
      {scanning ? <QrScanner onResult={pair} onCancel={() => setScanning(false)} />
        : <Button kind={hosts.length ? 'secondary' : 'primary'} onClick={() => { setStep(null); setScanning(true) }}>Quét mã QR máy tính</Button>}
    </div>
  )
}

export default function SyncCard({ onChanged }: { onChanged?: () => void }) {
  const list = useLoad(listSyncPeriods, [])
  const [name, setName] = useState(getCounterName())
  const [msg, setMsg] = useState<{ kind: 'info' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const canLink = typeof RTCPeerConnection !== 'undefined' && signalAvailable()
  const synced = () => { list.reload(); onChanged?.() }

  async function run(fn: () => Promise<string | void>) {
    setBusy(true)
    setMsg(null)
    try {
      const text = await fn()
      if (text) setMsg({ kind: 'info', text })
      synced()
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
          Máy tính chính phát bảng kiểm, điện thoại nhận bảng, đếm rồi gửi kết quả về. Hai máy cùng hiện một mã bảng là cùng một bảng.
        </p>
      </div>
      {msg && <Notice kind={msg.kind === 'error' ? 'error' : 'info'}>{msg.text}</Notice>}
      {list.error && <Notice kind="error">{list.error}</Notice>}

      <Field label="Tên người đếm trên máy này">
        <input className={inputClass} value={name} maxLength={40} placeholder="vd: An" onChange={(e) => { setName(e.target.value); setCounterName(e.target.value) }} />
      </Field>

      {canLink ? (
        <>
          <section className="space-y-2">
            <h3 className="font-semibold">Trên máy tính chính</h3>
            <HostSection onSynced={synced} />
          </section>
          <section className="space-y-2">
            <h3 className="font-semibold">Trên điện thoại</h3>
            <PhoneSection onSynced={synced} />
          </section>
        </>
      ) : (
        <Notice kind="warn">Bản app này chưa kết nối trực tiếp được giữa hai máy. Hãy dùng cách chuyển bằng file bên dưới.</Notice>
      )}

      <section className="space-y-2">
        <h3 className="font-semibold">Bảng kiểm trên máy này</h3>
        {local.length === 0 && received.length === 0 && <p className="text-sm text-slate-600">Chưa có. Máy tính: nạp file tồn rồi mở kỳ kiểm ở trang Tra SKU. Điện thoại: đồng bộ để nhận bảng.</p>}
        {local.map((p) => (
          <div key={p.period_id} className="rounded-lg bg-slate-50 p-2">
            <BoardLine p={p} />
            <p className="text-xs text-slate-500">Bảng của máy này · đã nhận {p.received} phần đếm từ điện thoại · máy này đếm {p.mine} phần</p>
          </div>
        ))}
        {received.map((p) => (
          <div key={p.period_id} className="rounded-lg bg-slate-50 p-2">
            <BoardLine p={p} />
            <p className="text-xs text-slate-500">Nhận từ máy tính · máy này đã đếm {p.mine} phần</p>
          </div>
        ))}
      </section>

      <details className="rounded-lg border border-slate-200 p-2">
        <summary className="cursor-pointer text-sm font-semibold">Chuyển bằng file (khi không có mạng)</summary>
        <div className="mt-2 space-y-2">
          <Button disabled={busy} onClick={() => picker.current?.click()}>Nhận file</Button>
          {local.map((p) => (
            <div key={p.period_id} className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm">{p.name} · mã {p.code}</span>
              <Button disabled={busy} onClick={() => publish(p)}>Gửi bảng kiểm</Button>
            </div>
          ))}
          {received.map((p) => (
            <div key={p.period_id} className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm">{p.name} · mã {p.code}</span>
              <Button disabled={busy} onClick={() => sendResults(p)}>Gửi kết quả</Button>
            </div>
          ))}
        </div>
        <input
          ref={picker}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) void run(async () => applyPackageFile(await f.text()))
          }}
        />
      </details>
    </Card>
  )
}
