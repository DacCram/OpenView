import type { ReactNode } from 'react'
import { useMatch } from 'react-router-dom'
import { useApp } from '../../lib/AppContext'

/** Symbol context for panels: `routeSymbol` is set only on /c/:symbol; `symbol` always resolves (selected watchlist symbol, then SPY). */
export function usePanelSymbol(): { routeSymbol: string | null; symbol: string } {
  const m = useMatch('/c/:symbol')
  const { peek } = useApp()
  let routeSymbol: string | null = null
  if (m?.params.symbol) { try { routeSymbol = decodeURIComponent(m.params.symbol).toUpperCase() } catch { routeSymbol = m.params.symbol.toUpperCase() } }
  return { routeSymbol, symbol: routeSymbol ?? peek ?? 'SPY' }
}

export function PanelHeader({ title, sub, right }: { title: ReactNode; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center gap-2 h-9 px-3 shrink-0 border-b border-white/[.06]">
      <h2 className="label !text-white/60">{title}</h2>
      {sub && <span className="num text-[11px] text-accent/90 truncate">{sub}</span>}
      <div className="flex-1" />
      {right}
    </div>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="px-4 py-6 text-center text-[12.5px] text-white/40 leading-relaxed">{children}</div>
}

export function Tabs<T extends string>({ items, value, onChange }: { items: { id: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex p-0.5 rounded-full bg-white/[.05] border border-white/[.07]">
      {items.map((it) => (
        <button key={it.id} onClick={() => onChange(it.id)} className={`rounded-full px-2.5 py-0.5 text-[11.5px] font-medium transition-colors ${value === it.id ? 'bg-white/12 text-white' : 'text-white/50 hover:text-white/80'}`}
          style={value === it.id ? { background: 'rgba(255,255,255,.12)' } : undefined}>{it.label}</button>
      ))}
    </div>
  )
}
