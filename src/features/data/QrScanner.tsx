// Quét mã QR bằng camera ngay trong app (không dùng app camera của máy: trên iPhone, camera mở link bằng
// Safari chứ không mở app đã cài, và hai bên không chung dữ liệu). Dùng BarcodeDetector nếu trình duyệt có,
// không thì jsQR. Không quét được thì dán chuỗi mã vào ô bên dưới.
import { useEffect, useRef, useState } from 'react'
import { Button, inputClass, Notice } from '../../shared/ui/ui.tsx'

type Detector = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> }

export default function QrScanner({ onResult, onCancel }: { onResult: (text: string) => void; onCancel: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [err, setErr] = useState('')
  const [manual, setManual] = useState('')

  useEffect(() => {
    let stream: MediaStream | null = null
    let timer = 0
    let alive = true
    ;(async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('Trình duyệt này không mở được camera. Hãy dán mã bên dưới.')
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
        if (!alive) return
        const v = video.current!
        v.srcObject = stream
        await v.play()
        const BD = (globalThis as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector
        const detector = BD ? new BD({ formats: ['qr_code'] }) : null
        const jsQR = detector ? null : (await import('jsqr')).default
        const canvas = document.createElement('canvas')
        const ctx = canvas.getContext('2d', { willReadFrequently: true })!
        const tick = async () => {
          if (!alive) return
          if (v.videoWidth) {
            let text = ''
            if (detector) {
              text = (await detector.detect(v).catch(() => []))[0]?.rawValue ?? ''
            } else if (jsQR) {
              const scale = Math.min(1, 640 / v.videoWidth)
              canvas.width = Math.round(v.videoWidth * scale)
              canvas.height = Math.round(v.videoHeight * scale)
              ctx.drawImage(v, 0, 0, canvas.width, canvas.height)
              const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
              text = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })?.data ?? ''
            }
            if (text && alive) return onResult(text)
          }
          timer = window.setTimeout(tick, 200)
        }
        void tick()
      } catch (e) {
        const name = (e as Error)?.name
        setErr(name === 'NotAllowedError' ? 'App chưa được dùng camera. Hãy cho phép camera trong cài đặt trình duyệt, hoặc dán mã bên dưới.'
          : e instanceof Error ? e.message : String(e))
      }
    })()
    return () => {
      alive = false
      clearTimeout(timer)
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [onResult])

  return (
    <div className="space-y-3">
      {err ? <Notice kind="warn">{err}</Notice> : (
        <video ref={video} className="aspect-square w-full max-w-sm rounded-xl bg-black object-cover" muted playsInline />
      )}
      <p className="text-sm text-slate-600">Hướng camera vào mã QR trên màn hình máy tính.</p>
      <div className="flex flex-wrap gap-2">
        <input className={`${inputClass} min-w-0 flex-1`} value={manual} placeholder="Hoặc dán mã (bắt đầu bằng WA1)" onChange={(e) => setManual(e.target.value)} />
        <Button disabled={!manual.trim()} onClick={() => onResult(manual)}>Dùng mã này</Button>
        <Button onClick={onCancel}>Huỷ</Button>
      </div>
    </div>
  )
}
