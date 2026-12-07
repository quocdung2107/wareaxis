// Bộ vẽ nhãn dùng chung: vẽ các khối theo thứ tự (phương án A), chia trang A4 dọc, tự co chữ.
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { Code } from '../../shared/ui/Code.tsx'
import { cellRects, clamp, contentSize, FONTS, fitSize, MIN_PT, paginate, paperOf, type Block, type FieldDef, type LabelTemplate, type Paper } from './model.ts'

export type LabelValues = Record<string, string>
export interface LabelItem { key: string; values: LabelValues }

const JUSTIFY = { left: 'flex-start', center: 'center', right: 'flex-end' } as const

/** Chữ tự co: cỡ lớn nhất ≤ max mà vẫn nằm trên một dòng. */
function AutoText({ text, max, style }: { text: string; max: number; style: CSSProperties }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const run = () => {
      el.style.whiteSpace = 'nowrap'
      const fits = (s: number) => {
        el.style.fontSize = `${s}pt`
        return el.scrollWidth <= el.clientWidth + 0.5
      }
      const size = fitSize(fits, max, MIN_PT)
      el.style.fontSize = `${size}pt`
      // Cỡ nhỏ nhất vẫn không vừa một dòng (tên rất dài trên tem nhỏ): cho xuống dòng thay vì cắt chữ.
      if (!fits(size)) el.style.whiteSpace = 'normal'
    }
    run()
    const ro = new ResizeObserver(run)
    ro.observe(el)
    return () => ro.disconnect()
  }, [text, max, style.fontFamily, style.fontWeight, style.fontStretch])
  return <div ref={ref} className="overflow-hidden break-words leading-tight" style={{ ...style, fontSize: `${max}pt` }}>{text}</div>
}

function BlockView({ b, def, value, t }: { b: Block; def: FieldDef; value: string; t: LabelTemplate }) {
  const ruleStyle: CSSProperties = b.rule ? { borderBottom: '0.4mm solid #000', paddingBottom: '1.5mm' } : {}
  if (def.kind === 'code') {
    const mm = typeof b.size === 'number' ? b.size : b.maxSize
    return (
      <div className="flex w-full" style={{ justifyContent: JUSTIFY[b.align], ...ruleStyle }}>
        {t.codeType === 'qr'
          ? <div style={{ width: `${mm}mm`, height: `${mm}mm` }}><Code type="qr" value={value} className="h-full w-full" /></div>
          : <div style={{ width: '90%', height: `${mm}mm` }}><Code type="code128" value={value} className="h-full w-full" /></div>}
      </div>
    )
  }
  const style: CSSProperties = { textAlign: b.align, fontWeight: b.bold ? 800 : 400, fontFamily: FONTS[t.font].family, fontStretch: FONTS[t.font].stretch }
  const text = `${b.prefix}${value}`
  return (
    <div style={ruleStyle}>
      {b.size === 'auto'
        ? <AutoText text={text} max={b.maxSize} style={style} />
        : <div className="whitespace-pre-line break-words leading-tight" style={{ ...style, fontSize: `${b.size}pt` }}>{text}</div>}
    </div>
  )
}

/** Một ô nhãn (nội dung có thể xoay). Nội dung tràn ô thì viền đỏ (chỉ trên màn hình). */
export function LabelCell({ t, defs, values, paper }: { t: LabelTemplate; defs: FieldDef[]; values: LabelValues; paper: Paper }) {
  const ref = useRef<HTMLDivElement>(null)
  const [over, setOver] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const o = el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1
    if (o !== over) setOver(o)
  }, [t, values, over])
  const defOf = new Map(defs.map((d) => [d.id, d]))
  const [cw, ch] = contentSize(paper)
  const side = Math.min(cw, ch)
  const pad = clamp(side * 0.06, 0.6, 4)
  const gap = clamp(side * 0.03, 0.2, 1.5)
  return (
    <div
      ref={ref}
      className="absolute flex flex-col justify-center overflow-hidden text-black"
      style={{
        width: `${cw}mm`, height: `${ch}mm`, left: `${(paper.labelW - cw) / 2}mm`, top: `${(paper.labelH - ch) / 2}mm`,
        transform: paper.rotate ? `rotate(${paper.rotate}deg)` : undefined,
        padding: `${pad}mm`, gap: `${gap}mm`, fontFamily: FONTS[t.font].family, fontStretch: FONTS[t.font].stretch,
      }}
    >
      {t.blocks.map((b) => {
        const def = defOf.get(b.field)
        const v = values[b.field] ?? ''
        if (!def || !b.show || !v.trim()) return null
        return <BlockView key={b.field} b={b} def={def} value={v} t={t} />
      })}
      {over && <span className="no-print absolute right-0 top-0 rounded bg-red-600 px-1 text-[8px] font-semibold leading-tight text-white">Tràn</span>}
    </div>
  )
}

/** Thu nhỏ xem trước theo khổ tờ (tờ nhỏ phóng to hơn). */
function zoomClass(p: Paper) {
  return p.w <= 160 ? '[zoom:0.55] sm:[zoom:0.9] lg:[zoom:1.1]' : '[zoom:0.4] sm:[zoom:0.7] lg:[zoom:0.9]'
}

/** Các tờ in: ô đặt tuyệt đối theo khổ giấy. `skip` ô đầu tờ 1 bỏ trống (tờ tem đã dùng dở). */
export function LabelSheets({ t, defs, items, skip = 0 }: { t: LabelTemplate; defs: FieldDef[]; items: LabelItem[]; skip?: number }) {
  const p = paperOf(t)
  const rects = cellRects(p, t.offsetX, t.offsetY)
  return (
    <div className="space-y-4 print:space-y-0">
      {paginate(items, rects.length, skip).map((page, pi) => (
        <div key={pi} className={`label-sheet relative mx-auto overflow-hidden bg-white shadow-sm print:shadow-none print:[zoom:1] ${zoomClass(p)}`} style={{ width: `${p.w}mm`, height: `${p.h - 0.3}mm` }}>
          {rects.map((r, i) => (
            <div
              key={i}
              className={`absolute border border-dashed ${p.outline ? 'border-slate-400' : 'border-slate-300 print:border-transparent'} ${page[i] ? '' : 'bg-slate-50 print:bg-transparent'}`}
              style={{ left: `${r.x}mm`, top: `${r.y}mm`, width: `${r.w}mm`, height: `${r.h}mm` }}
            >
              {page[i] && <LabelCell t={t} defs={defs} values={page[i]!.values} paper={p} />}
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}
