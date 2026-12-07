import { useRef, useState } from 'react'
import { exportDb, inspectDb, restoreDb } from '../../shared/db/client.ts'
import { backupFileName, pickSettings, summaryText } from '../../shared/db/backup.ts'
import { initSchema, resetSchema } from '../../shared/inventory/repo.ts'
import { Button, Card, Notice, downloadBlob } from '../../shared/ui/ui.tsx'
import { confirmDialog } from '../../shared/ui/Dialog'

function currentSettings() {
  const entries: [string, string][] = []
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)
    if (k) entries.push([k, localStorage.getItem(k) ?? ''])
  }
  return pickSettings(entries)
}

async function downloadBackup() {
  const { bytes, summary } = await exportDb(currentSettings())
  downloadBlob(backupFileName(), bytes as BlobPart, 'application/octet-stream')
  return summary
}

export default function BackupCard({ persistent, onRestored }: { persistent: boolean; onRestored: (message: string) => void }) {
  const picker = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [info, setInfo] = useState('')
  const [error, setError] = useState('')

  async function doExport() {
    setBusy(true)
    setError('')
    setInfo('')
    try {
      const s = await downloadBackup()
      setInfo(`Đã xuất file backup. Bên trong: ${summaryText(s)}.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function doRestore(file: File) {
    setBusy(true)
    setError('')
    setInfo('')
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const { meta, summary } = await inspectDb(bytes)
      const when = meta.createdAt ? new Date(meta.createdAt).toLocaleString('vi-VN') : 'không rõ'
      const ok = await confirmDialog(
        `Backup lúc ${when}.\nBên trong: ${summaryText(summary)}.\n\nToàn bộ dữ liệu trên máy này sẽ bị thay bằng dữ liệu trong file. Không hoàn tác được.`,
        { danger: true, okText: 'Khôi phục' },
      )
      if (!ok) return
      if (await confirmDialog('Tải bản sao lưu dữ liệu hiện tại của máy này trước khi thay?', { okText: 'Tải về' })) {
        await downloadBackup()
      }
      await restoreDb(bytes)
      for (const k of Object.keys(currentSettings())) localStorage.removeItem(k)
      for (const [k, v] of Object.entries(meta.settings)) localStorage.setItem(k, v)
      resetSchema()
      await initSchema()
      if (persistent) {
        location.reload()
        return
      }
      onRestored(`Đã khôi phục dữ liệu từ file backup: ${summaryText(summary)}.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="space-y-3">
      <h2 className="text-lg font-semibold">Sao lưu / chuyển sang máy khác</h2>
      <p className="text-sm text-slate-600">
        Gói toàn bộ dữ liệu trên máy (nguồn, tồn, kiểm kê, lệnh lấy hàng, cài đặt) vào một file; gửi qua Zalo/USB
        rồi khôi phục trên máy khác. Không cần mạng.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button kind="primary" disabled={busy} onClick={doExport}>Xuất file backup</Button>
        <Button disabled={busy} onClick={() => picker.current?.click()}>Khôi phục từ file backup</Button>
      </div>
      <input
        ref={picker}
        type="file"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void doRestore(file)
        }}
      />
      {info && <Notice>{info}</Notice>}
      {error && <Notice kind="error">{error}</Notice>}
    </Card>
  )
}
