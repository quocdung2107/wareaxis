// Một lần đồng bộ giữa điện thoại và máy tính chính, trên một Link đã nối (WebRTC hoặc dây giả khi kiểm thử).
//   điện thoại → máy tính: hello (mã máy, tên người đếm)
//   máy tính → điện thoại: boards (mọi bảng kiểm đang mở, mã máy tính)
//   điện thoại: nhận từng bảng; gom kết quả của mọi bảng máy tính này đã phát
//   điện thoại → máy tính: results
//   máy tính → điện thoại: done (câu báo cho từng gói kết quả)
// Mọi bước ghi theo uid, nên bị đứt giữa chừng thì lần sau đồng bộ lại là đủ.
import type { Link } from './link.ts'
import type { BoardPackage, ResultsPackage } from './count-package.ts'
import {
  applyBoardPackage, applyResultsPackage, buildBoardPackage, buildResultsPackage, listReceivedPeriodUids, listSyncPeriods, type BoardInfo,
} from './count-sync.ts'
import { resultsSummaryText } from './count-package.ts'
import { getCounterName, getDeviceId } from './device.ts'

export const SYNC_PROTOCOL = 'wareaxis-sync-1'

export interface HostEvent { at: string; counter: string; text: string }

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))

async function expect(link: Link, type: string, timeoutMs?: number) {
  const m = await link.next(timeoutMs)
  if (m.type === 'error') throw new Error(String(m.message ?? 'Máy bên kia báo lỗi.'))
  if (m.type !== type) throw new Error('Hai máy đang chạy hai bản app khác nhau. Hãy tải lại app trên cả hai máy.')
  return m
}

/** Máy tính: phục vụ một điện thoại. Trả về một dòng tóm tắt cho nhật ký. */
export async function serveSession(link: Link): Promise<HostEvent> {
  const hello = await expect(link, 'hello', 20_000)
  if (hello.protocol !== SYNC_PROTOCOL) {
    await link.send({ type: 'error', message: 'Điện thoại và máy tính đang chạy hai bản app khác nhau. Hãy tải lại app trên cả hai máy.' })
    throw new Error('Điện thoại dùng bản app khác.')
  }
  const counter = String(hello.counter ?? '').slice(0, 40) || `Máy …${String(hello.device ?? '').slice(-4)}`
  try {
    const { local } = await listSyncPeriods()
    const boards: BoardPackage[] = []
    for (const p of local) boards.push(await buildBoardPackage(p.period_id))
    await link.send({ type: 'boards', protocol: SYNC_PROTOCOL, host_device: getDeviceId(), boards })
    const res = await expect(link, 'results', 120_000)
    const pkgs = Array.isArray(res.packages) ? (res.packages as ResultsPackage[]) : []
    const lines: string[] = []
    for (const pkg of pkgs) {
      try { lines.push(resultsSummaryText(await applyResultsPackage(pkg))) } catch (e) { lines.push(`Không nhận được một gói kết quả: ${errText(e)}`) }
    }
    await link.send({ type: 'done', lines })
    const text = `${boards.length} bảng đã gửi; ${pkgs.length ? lines.join(' ') : 'chưa có kết quả mới.'}`
    return { at: new Date().toISOString(), counter, text }
  } catch (e) {
    try { await link.send({ type: 'error', message: errText(e) }) } catch { /* kênh đã đóng */ }
    throw e
  }
}

export interface PhoneReport {
  boards: { status: 'new' | 'same'; info: BoardInfo }[]
  sent: number
  lines: string[]
  /** 'relay': đi qua đường dự phòng vì mạng chặn nối thẳng. */
  via?: 'direct' | 'relay'
}

/** Điện thoại: nhận bảng mới, gửi kết quả của mọi bảng máy tính này đã phát. */
export async function runPhoneSync(link: Link, onStep: (text: string) => void = () => {}): Promise<PhoneReport> {
  await link.send({ type: 'hello', protocol: SYNC_PROTOCOL, device: getDeviceId(), counter: getCounterName() })
  onStep('Đang nhận bảng kiểm…')
  const b = await expect(link, 'boards', 60_000)
  if (b.protocol !== SYNC_PROTOCOL) throw new Error('Điện thoại và máy tính đang chạy hai bản app khác nhau. Hãy tải lại app trên cả hai máy.')
  const boards: PhoneReport['boards'] = []
  for (const pkg of (Array.isArray(b.boards) ? b.boards : []) as BoardPackage[]) boards.push(await applyBoardPackage(pkg))
  onStep('Đang gửi kết quả…')
  const packages: ResultsPackage[] = []
  for (const uid of await listReceivedPeriodUids(String(b.host_device ?? ''))) {
    const pkg = await buildResultsPackage(uid)
    if (pkg.parts.length || pkg.deleted.length) packages.push(pkg)
  }
  await link.send({ type: 'results', packages })
  const done = await expect(link, 'done', 120_000)
  return { boards, sent: packages.reduce((n, p) => n + p.parts.length, 0), lines: Array.isArray(done.lines) ? done.lines.map(String) : [] }
}

/** Câu báo trên điện thoại sau một lần đồng bộ. */
export function phoneReportText(r: PhoneReport): string {
  const parts: string[] = []
  const fresh = r.boards.filter((x) => x.status === 'new')
  if (fresh.length) parts.push(`Đã nhận bảng mới: ${fresh.map((x) => `${x.info.name} (mã ${x.info.code})`).join(', ')}.`)
  else if (r.boards.length) parts.push(`Bảng trên máy đã là bản mới nhất (mã ${r.boards.map((x) => x.info.code).join(', ')}).`)
  else parts.push('Máy tính chưa mở kỳ kiểm nào.')
  parts.push(r.sent ? (r.lines.join(' ') || `Đã gửi ${r.sent} phần đếm.`) : 'Chưa có phần đếm nào để gửi.')
  if (r.via === 'relay') parts.push('Đường truyền: qua đường dự phòng (mạng chặn nối thẳng; dữ liệu vẫn mã hoá).')
  else if (r.via === 'direct') parts.push('Đường truyền: nối thẳng với máy tính.')
  return parts.join(' ')
}
