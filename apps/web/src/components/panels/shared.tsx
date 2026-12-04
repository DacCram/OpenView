import type { ReactNode } from 'react'
import { useMatch } from 'react-router-dom'
import { useApp } from '../../lib/AppContext'

/** Symbol context for panels: `routeSymbol` is set only on /c/:symbol; `symbol` always resolves (active symbol, then SPY). */
export function usePanelSymbol(): { routeSymbol: string | null; symbol: string } {
  const m = useMatch('/c/:symbol')
  const { activeSymbol } = useApp()
  let routeSymbol: string | null = null
  if (m?.params.symbol) { try { routeSymbol = decodeURIComponent(m.params.symbol).toUpperCase() } catch { routeSymbol = m.params.symbol.toUpperCase() } }
  return { routeSymbol, symbol: routeSymbol ?? activeSymbol ?? 'SPY' }
}

/** Editorial panel header: 40px, title + muted context, hairline underneath. */
export function PanelHeader({ title, sub, right }: { title: ReactNode; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center gap-2 h-10 px-4 shrink-0 border-b border-line">
      <h2 className="text-[12.5px] font-semibold text-ink">{title}</h2>
      {sub && <span className="num text-[11.5px] text-ink-3 truncate">{sub}</span>}
      <div className="flex-1" />
      {right}
    </div>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="px-4 py-8 text-center text-[12.5px] text-ink-3 leading-relaxed">{children}</div>
}

/** Small uppercase section label used inside panels. */
export function Eyebrow({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center justify-between mb-1.5">
      <span className="text-[10.5px] font-medium uppercase tracking-[.09em] text-ink-3">{children}</span>
      {right}
    </div>
  )
}

export const inputCls = 'w-full min-w-0 rounded-ctl border border-line bg-transparent px-2.5 py-1.5 text-[12.5px] text-ink placeholder:text-ink-3 outline-none transition-colors hover:border-line-strong focus:border-accent'
