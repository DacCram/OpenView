import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import '../../styles/macro.css'

export function StaleChip({ show = true, title = 'Showing cached data' }: { show?: boolean; title?: string }) {
  if (!show) return null
  return <span className="mv-chip" style={{ color: '#FFB020', background: 'rgba(255,176,32,.12)', borderColor: 'rgba(255,176,32,.3)' }} title={title}>stale</span>
}

export function Panel({ title, right, stale, children, className = '', bodyClass = '' }: { title?: ReactNode; right?: ReactNode; stale?: boolean; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={`mv-panel flex flex-col ${className}`}>
      {(title || right) && (
        <header className="flex items-center justify-between gap-2 px-3 pt-2.5 pb-1.5 min-w-0 flex-wrap">
          <div className="flex items-center gap-2 min-w-0"><h2 className="mv-label truncate">{title}</h2><StaleChip show={stale} /></div>
          {right && <div className="flex items-center gap-2 min-w-0 max-w-full">{right}</div>}
        </header>
      )}
      <div className={`px-3 pb-3 min-w-0 flex-1 ${bodyClass}`}>{children}</div>
    </section>
  )
}

export function Skel({ className = '' }: { className?: string }) { return <div className={`mv-skel ${className}`} /> }

export function SectionError({ msg, onRetry }: { msg: string; onRetry?: () => void }) {
  return (
    <div className="flex items-center gap-2.5 text-[12.5px] text-white/60 py-3">
      <span className="w-2 h-2 rounded-full shrink-0" style={{ background: '#FF4D5E' }} />
      <span className="flex-1 min-w-0">{msg}</span>
      {onRetry && <button className="mv-btn" onClick={onRetry}>Retry</button>}
    </div>
  )
}

/** Segmented control with an animated sliding active pill. */
export function Segmented<T extends string>({ items, value, onChange, className = '' }: { items: readonly { id: T; label: string }[]; value: T; onChange: (v: T) => void; className?: string }) {
  const wrap = useRef<HTMLDivElement>(null)
  const [ind, setInd] = useState<{ left: number; width: number } | null>(null)
  useLayoutEffect(() => {
    const measure = () => {
      const el = wrap.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(value)}"]`)
      if (el) setInd({ left: el.offsetLeft, width: el.offsetWidth })
    }
    measure()
    const ro = new ResizeObserver(measure)
    if (wrap.current) ro.observe(wrap.current)
    return () => ro.disconnect()
  }, [value, items])
  return (
    <div ref={wrap} className={`mv-seg mv-scroll ${className}`} role="group">
      {ind && <span className="mv-seg-ind" style={{ left: ind.left, width: ind.width }} />}
      {items.map((it) => <button key={it.id} data-id={it.id} aria-pressed={value === it.id} className="mv-seg-btn" onClick={() => onChange(it.id)}>{it.label}</button>)}
    </div>
  )
}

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
