import { useEffect, useRef, useState, type ReactNode } from 'react'
import { IcChevDown } from './dIcons'

/** CSS-variable colour (theme tokens are rgb triplets). cv('gain', .4) -> rgb(var(--gain) / .4) */
export const cv = (name: string, a?: number): string => (a == null ? `rgb(var(--${name}))` : `rgb(var(--${name}) / ${a})`)

/** Hairline-separated section (not a boxed card). */
export function Section({ title, right, children, className = '' }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`px-4 py-4 border-t border-line first:border-t-0 ${className}`}>
      {(title || right) && (
        <div className="flex items-center justify-between gap-2 mb-2.5">
          {title && <h3 className="text-[10.5px] font-medium uppercase tracking-[.09em] text-ink-3">{title}</h3>}
          {right}
        </div>
      )}
      {children}
    </section>
  )
}

/** Smooth height expander (grid-rows trick: no measuring, works with changing content). */
export function Collapse({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <div className="grid" style={{ gridTemplateRows: open ? '1fr' : '0fr', opacity: open ? 1 : 0, transition: 'grid-template-rows .32s cubic-bezier(.3,.9,.3,1), opacity .22s ease' }} aria-hidden={!open} inert={!open}>
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  )
}

/** Quiet text toggle ("Show all stats ⌄"). */
export function Toggle({ open, onClick, children }: { open: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-expanded={open}
      className="mt-2 inline-flex items-center gap-1 text-[12px] font-medium text-ink-2 hover:text-ink transition-colors">
      {children}<IcChevDown size={13} style={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .3s' }} />
    </button>
  )
}

export function Row({ label, value, sub, valueClass = '' }: { label: ReactNode; value: ReactNode; sub?: ReactNode; valueClass?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-[5px] text-[12.5px]">
      <span className="text-ink-3 shrink-0">{label}</span>
      <span className="min-w-0 text-right">
        <span className={`num text-ink ${valueClass}`}>{value}</span>
        {sub && <span className="num text-ink-3 text-[11px] ml-2">{sub}</span>}
      </span>
    </div>
  )
}

/** Plain 28px icon button with a native tooltip. */
export function IconBtn({ label, onClick, active, children, className = '' }: { label: string; onClick?: () => void; active?: boolean; children: ReactNode; className?: string }) {
  return (
    <button type="button" title={label} aria-label={label} onClick={onClick}
      className={`w-7 h-7 rounded-md inline-flex items-center justify-center transition-colors hover:bg-hover/[.07] ${active ? 'text-accent' : 'text-ink-2 hover:text-ink'} ${className}`}>
      {children}
    </button>
  )
}

/** Measured width of an element (for hand-built SVG charts). */
export function useWidth<T extends HTMLElement>(initial = 320): [React.RefObject<T | null>, number] {
  const ref = useRef<T | null>(null)
  const [w, setW] = useState(initial)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(Math.max(120, Math.round(el.clientWidth))))
    ro.observe(el)
    setW(Math.max(120, Math.round(el.clientWidth)))
    return () => ro.disconnect()
  }, [])
  return [ref, w]
}

/** Click-outside + Esc for popovers. */
export function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!open) return
    const md = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close() }
    const kd = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('mousedown', md); document.addEventListener('keydown', kd)
    return () => { document.removeEventListener('mousedown', md); document.removeEventListener('keydown', kd) }
  }, [open, close])
  return ref
}
