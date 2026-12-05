import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Meta } from '../../lib/apiV4'
import { sourceLabel } from '../Freshness'

/** Width of an element via ResizeObserver (0 until measured). */
export function useElementWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T | null>(null)
  const [w, setW] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(Math.round(el.getBoundingClientRect().width)))
    ro.observe(el)
    setW(Math.round(el.getBoundingClientRect().width))
    return () => ro.disconnect()
  }, [])
  return [ref, w]
}

export const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** Counts from 0 up to the target ONCE (first non-null value, ease-out). Later changes (live ticks) snap. Reduced motion: no animation. */
export function useCountUp(target: number | null, ms = 700): number | null {
  const [anim, setAnim] = useState<number | null>(() => (target != null && !prefersReducedMotion() ? 0 : null))
  const played = useRef(false)
  const hasTarget = target != null
  const latest = useRef(target)
  latest.current = target
  useEffect(() => {
    if (!hasTarget || played.current) return
    if (prefersReducedMotion()) { played.current = true; setAnim(null); return }
    let raf = 0
    const t0 = performance.now()
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / ms)
      const t = latest.current ?? 0
      if (p >= 1) { played.current = true; setAnim(null); return }
      setAnim(t * (1 - Math.pow(1 - p, 3)))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [hasTarget, ms])
  return anim ?? target
}

/** Shows `children` in a fixed-position popover next to `anchor` (flips above/below, clamps horizontally). */
export function AnchoredPop({ anchor, children, width = 260, prefer = 'below' }: { anchor: DOMRect | null; children: ReactNode; width?: number; prefer?: 'above' | 'below' }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    if (!anchor || !ref.current) { setPos(null); return }
    const h = ref.current.offsetHeight
    const vw = window.innerWidth, vh = window.innerHeight
    const left = Math.min(Math.max(8, anchor.left + anchor.width / 2 - width / 2), vw - width - 8)
    const below = anchor.bottom + 8
    const above = anchor.top - 8 - h
    const useBelow = prefer === 'below' ? below + h <= vh - 8 || above < 8 : above < 8 && below + h <= vh - 8
    setPos({ left, top: useBelow ? below : Math.max(8, above) })
  }, [anchor, width, prefer, children])
  if (!anchor) return null
  return createPortal(
    <div ref={ref} role="tooltip" className="rp-pop popover" style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, width, padding: '10px 12px', visibility: pos ? 'visible' : 'hidden' }}>
      {children}
    </div>,
    document.body,
  )
}

/** Hover / focus / tap anchor state for an element. */
export function useAnchor() {
  const [rect, setRect] = useState<DOMRect | null>(null)
  const on = useCallback((e: { currentTarget: Element }) => setRect(e.currentTarget.getBoundingClientRect()), [])
  const off = useCallback(() => setRect(null), [])
  return { rect, on, off, toggle: (e: { currentTarget: Element }) => setRect((r) => (r ? null : e.currentTarget.getBoundingClientRect())) }
}

/** One-line honest "part unavailable" note with Retry. */
export function Unavailable({ what, meta, detail, onRetry }: { what: string; meta?: Partial<Meta> | null; detail?: string | null; onRetry?: () => void }) {
  const src = meta?.source && meta.source !== 'mixed' ? sourceLabel(meta.source) : 'the data provider'
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-3 text-[13px] text-ink-2" role="status">
      <span>{`${what} unavailable from ${src} right now.`}</span>
      {onRetry && <button type="button" onClick={onRetry} className="text-ink hover:underline underline-offset-2 decoration-line-strong">Retry</button>}
      {detail && <span className="w-full text-2xs text-ink-3 truncate" title={detail}>{detail}</span>}
    </div>
  )
}

export function Block({ title, note, right, children, className = '' }: { title: ReactNode; note?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`min-w-0 ${className}`}>
      <div className="flex items-baseline justify-between gap-3 mb-2.5">
        <div className="min-w-0">
          <h3 className="rp-h">{title}</h3>
          {note && <p className="rp-sub mt-0.5">{note}</p>}
        </div>
        {right && <div className="shrink-0">{right}</div>}
      </div>
      {children}
    </section>
  )
}

export function SkeletonRows({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-2.5 py-2" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton h-5" style={{ width: `${92 - ((i * 13) % 40)}%` }} />)}
    </div>
  )
}

/** Gain/loss text class for a performance number. */
export const dirText = (n: number | null | undefined): string => (n == null || !Number.isFinite(n) || n === 0 ? 'text-ink' : n > 0 ? 'text-gain' : 'text-loss')
