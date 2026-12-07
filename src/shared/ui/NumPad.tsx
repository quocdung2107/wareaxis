import type { PointerEvent } from 'react'

const ROWS = [
  ['7', '8', '9', '÷'],
  ['4', '5', '6', '×'],
  ['1', '2', '3', '−'],
  [',', '0', '⌫', '+'],
]

/**
 * Bàn phím số cho ô phép tính (0-9, dấu phẩy, + − × ÷, xoá). Ghim đáy màn hình.
 * addLabel: nút thêm dòng (bấm = Enter của ô đang nhập). onDone: ẩn bàn phím.
 */
export function NumPad({ onKey, onAdd, onDone, addLabel = 'Thêm dòng' }: { onKey: (k: string) => void; onAdd: () => void; onDone: () => void; addLabel?: string }) {
  const key = 'flex min-h-14 items-center justify-center rounded-xl text-2xl font-semibold active:scale-95 select-none'
  // onPointerDown + preventDefault: không làm ô nhập mất focus (không bật/tắt bàn phím hệ thống).
  const press = (fn: () => void) => ({ onPointerDown: (e: PointerEvent) => { e.preventDefault(); fn() } })
  return (
    <div className="fixed inset-x-0 bottom-0 z-[60] border-t border-slate-200 bg-slate-100 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-4px_12px_rgba(0,0,0,0.08)]" role="group" aria-label="Bàn phím số">
      <div className="mx-auto grid max-w-md grid-cols-4 gap-2">
        {ROWS.flat().map((k) => (
          <button
            key={k}
            type="button"
            aria-label={k === '⌫' ? 'Xoá ký tự' : k === ',' ? 'Dấu phẩy' : k}
            className={`${key} ${/[0-9,]/.test(k) ? 'bg-white text-slate-900' : k === '⌫' ? 'bg-slate-300 text-slate-800' : 'bg-slate-200 text-brand-700'}`}
            {...press(() => onKey(k))}
          >
            {k}
          </button>
        ))}
        <button type="button" className={`${key} col-span-1 bg-slate-300 text-base text-slate-800`} {...press(onDone)}>Ẩn</button>
        <button type="button" className={`${key} col-span-3 bg-brand-600 text-lg text-white`} {...press(onAdd)}>{addLabel}</button>
      </div>
    </div>
  )
}
