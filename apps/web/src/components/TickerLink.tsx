import type { MouseEvent, ReactNode } from 'react'
import { Link } from 'react-router-dom'

/**
 * v4: the ONLY way to render a clickable ticker / company name. Primary click -> full chart `/c/:symbol`.
 * `peek` renders a small trailing button that opens the quick-peek popover (shell listens for `ov:peek`) without navigating.
 */
export const chartPath = (symbol: string): string => `/c/${encodeURIComponent(symbol.toUpperCase())}`

export interface PeekDetail { symbol: string; x: number; y: number }
export function openPeek(symbol: string, anchor?: { x: number; y: number }): void {
  window.dispatchEvent(new CustomEvent<PeekDetail>('ov:peek', { detail: { symbol: symbol.toUpperCase(), x: anchor?.x ?? 0, y: anchor?.y ?? 0 } }))
}

export function TickerLink({ symbol, children, className = '', peek = false, title, onClick }: {
  symbol: string; children?: ReactNode; className?: string; peek?: boolean; title?: string; onClick?: (e: MouseEvent) => void
}) {
  const s = symbol.toUpperCase()
  return (
    <span className="inline-flex items-center gap-1 min-w-0 group/tl">
      <Link to={chartPath(s)} title={title ?? `Open ${s} chart`} onClick={onClick}
        className={`min-w-0 truncate hover:underline decoration-line-strong underline-offset-2 ${className}`}>
        {children ?? s}
      </Link>
      {peek && (
        <button type="button" aria-label={`Quick look at ${s}`}
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); openPeek(s, { x: r.right, y: r.bottom }) }}
          className="shrink-0 opacity-0 group-hover/tl:opacity-100 focus-visible:opacity-100 text-ink-3 hover:text-ink transition-opacity duration-120 rounded p-0.5">
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden><path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8Z" stroke="currentColor" strokeWidth="1.3" /><circle cx="8" cy="8" r="2" stroke="currentColor" strokeWidth="1.3" /></svg>
        </button>
      )}
    </span>
  )
}
