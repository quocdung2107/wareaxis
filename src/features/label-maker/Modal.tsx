import { useEffect, useRef, type ReactNode } from 'react'

// Hộp thoại lồng nhau: Esc chỉ đóng hộp trên cùng.
const stack: symbol[] = []

/** Hộp thoại đơn giản (khai báo trong JSX). Trên điện thoại hiện sát đáy màn hình. Esc / bấm nền để đóng. */
export function Modal({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose })
  useEffect(() => {
    const id = Symbol('modal')
    stack.push(id)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && stack[stack.length - 1] === id && close.current()
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      stack.splice(stack.indexOf(id), 1)
    }
  }, [])
  return (
    <div className="no-print fixed inset-0 z-[90] flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className={`flex max-h-[90vh] w-full flex-col rounded-t-2xl bg-white shadow-xl sm:rounded-2xl ${wide ? 'sm:max-w-2xl' : 'sm:max-w-md'}`}>
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button type="button" className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg text-xl text-slate-500 hover:bg-slate-100" aria-label="Đóng" onClick={onClose}>×</button>
        </div>
        <div className="space-y-4 overflow-y-auto p-4">{children}</div>
      </div>
    </div>
  )
}
