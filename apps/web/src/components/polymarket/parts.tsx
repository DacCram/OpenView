import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Meta } from '../../lib/apiV4'
import { Freshness } from '../Freshness'
import { Skeleton } from '../ui'

/** Measured content width of an element (px), 0 until laid out. */
export function useElementWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null)
  const [w, setW] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(Math.floor(el.getBoundingClientRect().width)))
    ro.observe(el)
    setW(Math.floor(el.getBoundingClientRect().width))
    return () => ro.disconnect()
  }, [])
  return [ref, w]
}

/** Loading / error shell shared by every Polymarket card. Renders children only when data exists (stale data stays visible). */
export function CardBody({ loading, error, hasData, onRetry, skeleton, children }: { loading: boolean; error: string | null; hasData: boolean; onRetry: () => void; skeleton?: ReactNode; children: ReactNode }) {
  if (hasData) return <>{children}</>
  if (error) {
    return (
      <div className="py-6 text-t13 text-ink-3" role="status">
        This market could not be loaded ({error}). <button type="button" onClick={onRetry} className="ml-1 text-ink-2 hover:text-ink underline underline-offset-2">Retry</button>
      </div>
    )
  }
  return loading ? <>{skeleton ?? <div className="py-3"><Skeleton className="w-40 h-8" /><Skeleton className="w-full h-28 mt-4" /></div>}</> : null
}

export function CardFoot({ meta, url, onRetry }: { meta: Partial<Meta> | null; url?: string; onRetry: () => void }) {
  return (
    <div className="mt-4 flex items-center justify-between gap-3">
      <Freshness meta={meta} onRetry={onRetry} />
      {url && <a href={url} target="_blank" rel="noopener noreferrer" className="text-t12 text-ink-2 hover:text-ink underline underline-offset-4 decoration-line-strong whitespace-nowrap">View on Polymarket</a>}
    </div>
  )
}

/** Horizontal probability bar (track + fill). `strong` = the leading outcome. */
export function ProbBar({ p, strong }: { p: number; strong?: boolean }) {
  const w = Math.max(0, Math.min(1, p)) * 100
  return (
    <div className="h-1.5 rounded-full bg-hover/[.08] overflow-hidden" role="presentation">
      <div className={`h-full rounded-full ${strong ? 'bg-ink' : 'bg-ink-3'}`} style={{ width: `${w}%`, transition: 'width .3s var(--ease)' }} />
    </div>
  )
}
