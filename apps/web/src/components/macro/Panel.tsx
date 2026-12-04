import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import '../../styles/macro.css'

/** Editorial module: small-caps muted label, thin rule, optional right-hand actions. No box, no chrome. */
export function Section({ id, title, right, children, className = '', bodyClass = '' }: { id?: string; title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section id={id} className={`min-w-0 flex flex-col ${className}`} style={id ? { scrollMarginTop: 12 } : undefined}>
      {(title || right) && (
        <header className="ed-sec-h">
          {typeof title === 'string' ? <h2 className="ed-label truncate">{title}</h2> : <div className="min-w-0 max-w-full">{title}</div>}
          {right && <div className="flex items-center gap-3 min-w-0 max-w-full">{right}</div>}
        </header>
      )}
      <div className={`min-w-0 flex-1 ${bodyClass}`}>{children}</div>
    </section>
  )
}

/** Text link with arrow, e.g. "See all →". Internal route when `to` is given. */
export function SeeAll({ to, href, children = 'See all', onClick }: { to?: string; href?: string; children?: ReactNode; onClick?: () => void }) {
  const inner = <>{children} <span aria-hidden>→</span></>
  if (to) return <Link to={to} className="ed-link">{inner}</Link>
  if (href) return <a href={href} className="ed-link">{inner}</a>
  return <button type="button" onClick={onClick} className="ed-link">{inner}</button>
}

export function Skel({ className = '', style }: { className?: string; style?: React.CSSProperties }) { return <div className={`mv-skel ${className}`} style={style} /> }

/** Quiet inline failure: plain text + retry link (no colour blobs). */
export function SectionError({ msg, onRetry }: { msg: string; onRetry?: () => void }) {
  return (
    <div className="flex items-center gap-3 text-[12.5px] text-ink-3 py-3">
      <span className="flex-1 min-w-0">{msg}</span>
      {onRetry && <button type="button" className="mv-btn" onClick={onRetry}>Retry</button>}
    </div>
  )
}

export function Empty({ children }: { children: ReactNode }) { return <div className="text-[12.5px] text-ink-3 py-4 leading-relaxed">{children}</div> }

/** Text tabs with a sliding 2px underline. `size` sm = compact secondary tabs, lg = section-level. */
export function Tabs<T extends string>({ items, value, onChange, size = 'md', className = '', label }: { items: readonly { id: T; label: ReactNode }[]; value: T; onChange: (v: T) => void; size?: 'sm' | 'md' | 'lg'; className?: string; label?: string }) {
  const wrap = useRef<HTMLDivElement>(null)
  const [ind, setInd] = useState<{ left: number; width: number } | null>(null)
  useLayoutEffect(() => {
    const measure = () => {
      const el = wrap.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(value)}"]`)
      setInd(el ? { left: el.offsetLeft, width: el.offsetWidth } : null)
    }
    measure()
    const ro = new ResizeObserver(measure)
    if (wrap.current) ro.observe(wrap.current)
    return () => ro.disconnect()
  }, [value, items])
  return (
    <div ref={wrap} className={`ed-tabs ${size === 'sm' ? 'ed-tabs-sm' : size === 'lg' ? 'ed-tabs-lg' : ''} ${className}`} role="group" aria-label={label}>
      {ind && <span className="ed-tabs-ind" style={{ transform: `translateX(${ind.left}px)`, width: ind.width }} />}
      {items.map((it) => <button key={it.id} type="button" data-id={it.id} aria-pressed={value === it.id} className="ed-tab" onClick={() => onChange(it.id)}>{it.label}</button>)}
    </div>
  )
}
/** Back-compat name used by the odds/macro components. */
export const Segmented = Tabs

export function useElementWidth<T extends HTMLElement>(fallback = 600): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null)
  const [w, setW] = useState(fallback)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(Math.max(120, Math.floor(el.clientWidth))))
    ro.observe(el)
    setW(Math.max(120, Math.floor(el.clientWidth)))
    return () => ro.disconnect()
  }, [])
  return [ref, w]
}
