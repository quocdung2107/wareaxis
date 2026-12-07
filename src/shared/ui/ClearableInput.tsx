import { useRef, useState } from 'react'
import type { ChangeEvent, InputHTMLAttributes, Ref } from 'react'
import { Icon } from './icons'

type Props = InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement>; wrapClass?: string }

const setNativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set

/** Ô nhập có nút "x" xoá nhanh khi ô có nội dung. Bấm "x" đi qua onChange như người dùng tự xoá. */
export function ClearableInput({ ref, wrapClass = '', className = '', onChange, disabled, readOnly, ...p }: Props) {
  const inner = useRef<HTMLInputElement | null>(null)
  const [typed, setTyped] = useState(() => String(p.defaultValue ?? '') !== '')
  const hasValue = p.value !== undefined ? String(p.value) !== '' : typed

  const setRefs = (el: HTMLInputElement | null) => {
    inner.current = el
    if (typeof ref === 'function') ref(el)
    else if (ref) ref.current = el
  }

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    setTyped(e.target.value !== '')
    onChange?.(e)
  }

  const clear = () => {
    const el = inner.current
    if (!el) return
    setNativeValue?.call(el, '')
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.focus()
  }

  const show = hasValue && !disabled && !readOnly

  return (
    <span className={`relative ${wrapClass}`}>
      <input
        {...p}
        ref={setRefs}
        disabled={disabled}
        readOnly={readOnly}
        onChange={handleChange}
        className={`${className} ${show ? 'pr-11' : ''}`}
      />
      {show && (
        <button
          type="button"
          aria-label="Xoá nội dung"
          tabIndex={-1}
          onPointerDown={(e) => e.preventDefault()}
          onMouseDown={(e) => e.preventDefault()}
          onClick={clear}
          className="absolute right-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center text-slate-400 hover:text-slate-600"
        >
          <Icon name="x" size={16} />
        </button>
      )}
    </span>
  )
}
