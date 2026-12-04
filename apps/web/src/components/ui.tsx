import { useId, type ReactNode } from 'react'
import { dirClass, fmtPct, initials } from '../lib/format'

export function Avatar({ symbol, size = 36 }: { symbol: string; size?: number }) {
  let h = 0
  for (const ch of symbol) h = (h * 31 + ch.charCodeAt(0)) % 360
  return (
    <div className="rounded-full flex items-center justify-center font-semibold shrink-0 text-white/90"
      style={{ width: size, height: size, fontSize: size * 0.36, background: `linear-gradient(135deg, hsla(${h},70%,45%,.55), hsla(${(h + 50) % 360},70%,30%,.55))`, border: '1px solid rgba(255,255,255,.14)' }}>
      {initials(symbol.replace('^', ''))}
    </div>
  )
}

export function Delta({ v, className = '' }: { v: number | null | undefined; className?: string }) {
  return <span className={`num ${dirClass(v)} ${className}`}>{fmtPct(v)}</span>
}

/** Color is driven strictly by the sign of the instrument's daily changePct (>= 0 green, < 0 red), never by the spark data. */
export function Sparkline({ data, changePct, width = 96, height = 32 }: { data: number[]; changePct: number | null | undefined; width?: number; height?: number }) {
  const uid = useId().replace(/:/g, '')
  if (!data || data.length < 2) return <div style={{ width, height }} />
  const min = Math.min(...data), max = Math.max(...data), rng = max - min || 1
  const isUp = (changePct ?? 0) >= 0
  const pts = data.map((v, i) => `${((i / (data.length - 1)) * width).toFixed(1)},${(height - 2 - ((v - min) / rng) * (height - 4)).toFixed(1)}`)
  const c = isUp ? '#00E676' : '#FF4D5E'
  const id = `sg${uid}`
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="shrink-0" data-dir={isUp ? 'up' : 'down'}>
      <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={c} stopOpacity=".28" /><stop offset="1" stopColor={c} stopOpacity="0" /></linearGradient></defs>
      <polygon points={`0,${height} ${pts.join(' ')} ${width},${height}`} fill={`url(#${id})`} />
      <polyline points={pts.join(' ')} fill="none" stroke={c} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}

export function Skeleton({ className = '' }: { className?: string }) { return <div className={`skeleton ${className}`} /> }

export function ErrorNote({ msg, onRetry }: { msg: string; onRetry?: () => void }) {
  return (
    <div className="flex items-center gap-3 text-[13px] text-white/60 p-3">
      <span className="w-2 h-2 rounded-full bg-loss shrink-0" />
      <span className="flex-1">{msg}</span>
      {onRetry && <button className="btn" onClick={onRetry}>Retry</button>}
    </div>
  )
}

export function Card({ title, right, children, className = '' }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`glass-card p-5 ${className}`}>
      {(title || right) && (
        <div className="flex items-center justify-between mb-3 gap-2">
          <h2 className="label">{title}</h2>
          {right}
        </div>
      )}
      {children}
    </section>
  )
}

export function Pills<T extends string>({ items, value, onChange, label }: { items: readonly (T | { id: T; label: string })[]; value: T; onChange: (v: T) => void; label?: (v: T) => string }) {
  return (
    <div className="glass-pill p-1 inline-flex gap-0.5 overflow-x-auto max-w-full scroll-thin">
      {items.map((it) => {
        const id = (typeof it === 'string' ? it : it.id) as T
        const text = typeof it === 'string' ? (label ? label(it) : it) : it.label
        return <button key={id} className={`pill ${value === id ? 'pill-active' : ''}`} onClick={() => onChange(id)}>{text}</button>
      })}
    </div>
  )
}
