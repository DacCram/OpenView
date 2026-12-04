import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { dirClass, fmtPct } from '../lib/format'
import { TickerLogo } from './TickerLogo'

/**
 * Backwards-compatible alias of TickerLogo: `src` is ignored (the backend /api/logo endpoint is the single source of logos).
 * Monogram / Logo are kept as aliases so older call sites keep compiling.
 */
export function Avatar({ symbol, size = 36, className = '', name }: { symbol: string; size?: number; src?: string | null; className?: string; name?: string | null }) {
  return <TickerLogo symbol={symbol} name={name} size={size} className={className} />
}
export const Monogram = Avatar
export const Logo = Avatar

export function Delta({ v, className = '' }: { v: number | null | undefined; className?: string }) {
  return <span className={`num ${dirClass(v)} ${className}`}>{fmtPct(v)}</span>
}

/** Colour is driven strictly by the sign of the instrument's daily changePct (>= 0 gain, < 0 loss), never by the spark data. */
export function Sparkline({ data, changePct, width = 96, height = 32 }: { data: number[]; changePct: number | null | undefined; width?: number; height?: number }) {
  const uid = useId().replace(/:/g, '')
  if (!data || data.length < 2) return <div style={{ width, height }} />
  const min = Math.min(...data), max = Math.max(...data), rng = max - min || 1
  const isUp = (changePct ?? 0) >= 0
  const pts = data.map((v, i) => `${((i / (data.length - 1)) * width).toFixed(1)},${(height - 2 - ((v - min) / rng) * (height - 4)).toFixed(1)}`)
  const c = isUp ? 'rgb(var(--gain))' : 'rgb(var(--loss))'
  const id = `sg${uid}`
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="shrink-0" data-dir={isUp ? 'up' : 'down'}>
      <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" style={{ stopColor: c, stopOpacity: 0.16 }} /><stop offset="1" style={{ stopColor: c, stopOpacity: 0 }} /></linearGradient></defs>
      <polygon points={`0,${height} ${pts.join(' ')} ${width},${height}`} fill={`url(#${id})`} />
      <polyline points={pts.join(' ')} fill="none" style={{ stroke: c }} strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}

export function Skeleton({ className = '' }: { className?: string }) { return <div className={`skeleton ${className}`} /> }

export function ErrorNote({ msg, onRetry }: { msg: string; onRetry?: () => void }) {
  return (
    <div className="flex items-center gap-3 text-sm text-ink-2 p-3">
      <span className="w-1.5 h-1.5 rounded-full bg-loss shrink-0" />
      <span className="flex-1">{msg}</span>
      {onRetry && <button className="btn" onClick={onRetry}>Retry</button>}
    </div>
  )
}

/** Flat panel with an optional hairline-separated header. No stale chip: data health lives in the top bar status dot. */
export function Card({ title, right, children, className = '' }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`panel ${className}`}>
      {(title || right) && (
        <header className="flex items-center justify-between gap-3 px-3.5 h-9 border-b border-line">
          <h2 className="label">{title}</h2>
          {right}
        </header>
      )}
      <div className="p-3.5">{children}</div>
    </section>
  )
}

/** Measure the active child of a container to position a sliding indicator. */
export function useSlider(value: string, deps: unknown[] = []) {
  const wrap = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState<{ x: number; w: number } | null>(null)
  const [ready, setReady] = useState(false)
  useLayoutEffect(() => {
    const measure = () => {
      const el = wrap.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(value)}"]`)
      if (!el) { setBox(null); return }
      setBox((b) => (b && b.x === el.offsetLeft && b.w === el.offsetWidth ? b : { x: el.offsetLeft, w: el.offsetWidth }))
    }
    measure()
    const ro = new ResizeObserver(measure)
    if (wrap.current) ro.observe(wrap.current)
    void document.fonts?.ready.then(measure)
    const id = requestAnimationFrame(() => setReady(true)) // no slide on first paint
    return () => { ro.disconnect(); cancelAnimationFrame(id) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, ...deps])
  return { wrap, box, ready }
}

type SegItem<T extends string> = T | { id: T; label: string }
/** Segmented text control with a crisp sliding indicator (true toggles / small mode switches). */
export function Segmented<T extends string>({ items, value, onChange, label, className = '' }: { items: readonly SegItem<T>[]; value: T; onChange: (v: T) => void; label?: (v: T) => string; className?: string }) {
  const { wrap, box, ready } = useSlider(value, [items.length])
  return (
    <div ref={wrap} className={`seg no-scrollbar ${className}`} role="group">
      <span aria-hidden className="seg-ind" style={{ width: box?.w ?? 0, opacity: box ? 1 : 0, transform: `translateX(${box?.x ?? 0}px)`, transition: ready ? undefined : 'none' }} />
      {items.map((it) => {
        const id = (typeof it === 'string' ? it : it.id) as T
        const text = typeof it === 'string' ? (label ? label(it) : it) : it.label
        return <button key={id} type="button" data-id={id} aria-pressed={value === id} className="seg-btn" onClick={() => onChange(id)}>{text}</button>
      })}
    </div>
  )
}
/** Legacy name for Segmented. */
export const Pills = Segmented

/** Underline tabs with a sliding 2px indicator. Items may carry an optional count/badge. */
export function Tabs<T extends string>({ items, value, onChange, className = '' }: { items: readonly { id: T; label: ReactNode; count?: number | string }[]; value: T; onChange: (v: T) => void; className?: string }) {
  const { wrap, box, ready } = useSlider(value, [items.length])
  return (
    <div ref={wrap} className={`tabs h-full ${className}`} role="tablist">
      {items.map((it) => (
        <button key={it.id} type="button" role="tab" data-id={it.id} aria-selected={value === it.id} className="tab" onClick={() => onChange(it.id)}>
          {it.label}{it.count != null && <span className="num text-2xs text-ink-3">{it.count}</span>}
        </button>
      ))}
      <span aria-hidden className="tabs-ind" style={{ width: box?.w ?? 0, opacity: box ? 1 : 0, transform: `translateX(${box?.x ?? 0}px)`, transition: ready ? undefined : 'none' }} />
    </div>
  )
}

/** Single toggle chip. */
export function Pill({ children, active, onClick, className = '', title }: { children: ReactNode; active?: boolean; onClick?: () => void; className?: string; title?: string }) {
  return <button type="button" title={title} aria-pressed={active} onClick={onClick} className={`pill ${active ? 'pill-active' : ''} ${className}`}>{children}</button>
}

const BADGE: Record<string, string> = {
  neutral: 'chip', gain: 'chip chip-gain', loss: 'chip chip-loss', accent: 'chip chip-accent', amber: 'chip chip-amber',
}
export function Badge({ children, tone = 'neutral', className = '' }: { children: ReactNode; tone?: 'neutral' | 'gain' | 'loss' | 'accent' | 'amber'; className?: string }) {
  return <span className={`${BADGE[tone]} ${className}`}>{children}</span>
}

/** Keyboard shortcut badge. */
export function Kbd({ children }: { children: ReactNode }) { return <kbd className="kbd">{children}</kbd> }

/** Icon-only button (28px square, hover fill, 120ms). */
export function IconButton({ label, onClick, children, className = '', active, spin }: { label: string; onClick?: () => void; children: ReactNode; className?: string; active?: boolean; spin?: boolean }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick}
      className={`lift w-7 h-7 shrink-0 rounded-ctl inline-flex items-center justify-center ${active ? 'text-ink bg-hover/10' : 'text-ink-2 hover:text-ink'} ${spin ? 'animate-spin' : ''} ${className}`}>
      {children}
    </button>
  )
}

/** Hover tooltip wrapper. side = which side the bubble appears on. */
export function Tip({ label, kbd, side = 'l', children, className = '' }: { label: ReactNode; kbd?: string; side?: 'l' | 'r' | 't' | 'b'; children: ReactNode; className?: string }) {
  return (
    <span className={`tip tip-${side} ${className}`}>
      {children}
      <span className="tip-bubble" role="tooltip">{label}{kbd && <kbd className="kbd">{kbd}</kbd>}</span>
    </span>
  )
}
