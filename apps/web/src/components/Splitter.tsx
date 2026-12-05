import { useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react'

/**
 * v4 resizable panes (orchestrator-owned). `useSplit` keeps a size (px) persisted in localStorage;
 * `<Splitter>` is a 1px hairline with an 8px hit area. Usage:
 *   const [w, setW] = useSplit('ov.sidebar.width', 300, 220, 520)
 *   <Splitter axis="x" invert onDrag={(dx) => setW((v) => v + dx)} onReset={() => setW(300)} />
 * `axis="x"` -> vertical bar resizing width; `axis="y"` -> horizontal bar resizing height. `invert` flips the sign
 * (use for panes on the right/bottom that grow when dragged left/up).
 */
export function useSplit(key: string, def: number, min: number, max: number): [number, (v: number | ((p: number) => number)) => void] {
  const clamp = useCallback((v: number) => Math.round(Math.min(max, Math.max(min, v))), [min, max])
  const [size, setSize] = useState<number>(() => {
    try { const n = Number(localStorage.getItem(key)); return Number.isFinite(n) && n > 0 ? clamp(n) : def } catch { return def }
  })
  useEffect(() => { try { localStorage.setItem(key, String(size)) } catch { /* ignore */ } }, [key, size])
  const set = useCallback((v: number | ((p: number) => number)) => setSize((p) => clamp(typeof v === 'function' ? v(p) : v)), [clamp])
  return [size, set]
}

export function Splitter({ axis, onDrag, onReset, invert = false, label = 'Resize', className = '' }: {
  axis: 'x' | 'y'; onDrag: (delta: number) => void; onReset?: () => void; invert?: boolean; label?: string; className?: string
}) {
  const last = useRef<number | null>(null)
  const [active, setActive] = useState(false)
  const down = (e: RPointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    last.current = axis === 'x' ? e.clientX : e.clientY
    setActive(true)
  }
  const move = (e: RPointerEvent<HTMLDivElement>) => {
    if (last.current == null) return
    const p = axis === 'x' ? e.clientX : e.clientY
    const d = p - last.current
    last.current = p
    if (d) onDrag(invert ? -d : d)
  }
  const up = (e: RPointerEvent<HTMLDivElement>) => {
    last.current = null; setActive(false)
    try { e.currentTarget.releasePointerCapture(e.pointerId) } catch { /* ignore */ }
  }
  const key = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 40 : 10
    const dec = axis === 'x' ? 'ArrowLeft' : 'ArrowUp', inc = axis === 'x' ? 'ArrowRight' : 'ArrowDown'
    if (e.key === dec) { e.preventDefault(); onDrag(invert ? step : -step) }
    else if (e.key === inc) { e.preventDefault(); onDrag(invert ? -step : step) }
    else if (e.key === 'Enter' && onReset) { e.preventDefault(); onReset() }
  }
  const x = axis === 'x'
  return (
    <div role="separator" aria-orientation={x ? 'vertical' : 'horizontal'} aria-label={label} tabIndex={0}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={onReset} onKeyDown={key}
      className={`group relative shrink-0 select-none touch-none z-20 ${x ? 'w-px cursor-col-resize' : 'h-px cursor-row-resize'} bg-line ${className}`}>
      <span aria-hidden className={`absolute ${x ? 'inset-y-0 -left-1 -right-1' : 'inset-x-0 -top-1 -bottom-1'}`} />
      <span aria-hidden className={`absolute transition-opacity duration-120 bg-accent ${active ? 'opacity-100' : 'opacity-0 group-hover:opacity-60 group-focus-visible:opacity-100'} ${x ? 'inset-y-0 -left-px w-[3px]' : 'inset-x-0 -top-px h-[3px]'}`} />
    </div>
  )
}
