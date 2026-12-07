import { paperOf, type LabelTemplate } from './model.ts'

/** Mở hộp thoại in với khổ đúng của tờ (lề 0; lề nằm trong khổ tờ). */
export function printLabels(t: LabelTemplate) {
  const p = paperOf(t)
  const style = document.createElement('style')
  style.textContent = `@page { size: ${p.w}mm ${p.h}mm; margin: 0; }`
  document.head.appendChild(style)
  const cleanup = () => {
    style.remove()
    window.removeEventListener('afterprint', cleanup)
  }
  window.addEventListener('afterprint', cleanup)
  window.print()
}
