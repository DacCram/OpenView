import { useEffect, useMemo, useRef, useState } from 'react'
import type { QuoteV4 } from '../../lib/apiV4'
import { useApp } from '../../lib/AppContext'
import { useDensity } from '../../lib/density'
import { orderWithPins, usePins } from '../../lib/watchlists'
import { AddSymbol } from './AddSymbol'
import { ListTabs } from './ListTabs'
import { PortfolioSummary } from './PortfolioSummary'
import { useSparks } from './useSparks'
import { WatchRow } from './WatchRow'

/** Watchlist tabs, rows (pinned first), quick add and the portfolio summary. `width` hides sparklines when the sidebar is narrow. */
export function SidebarBody({ width }: { width: number }) {
  const { watchlist, quotes, removeSymbol, reorder, activeSymbol } = useApp()
  const { pins, toggle } = usePins()
  const compact = useDensity() === 'compact'
  const shown = useMemo(() => orderWithPins(watchlist, pins), [watchlist, pins])
  const pinned = useMemo(() => new Set(pins), [pins])
  const sparks = useSparks(shown)
  const [drag, setDrag] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const end = () => { setDrag(null); setOver(null) }

  useEffect(() => {
    if (!activeSymbol) return
    scroller.current?.querySelector<HTMLElement>(`[data-wl-row="${CSS.escape(activeSymbol)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [activeSymbol, shown])

  const drop = (to: string) => {
    if (drag && drag !== to && pinned.has(drag) === pinned.has(to)) reorder(watchlist.indexOf(drag), watchlist.indexOf(to))
    end()
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-stretch h-11 shrink-0 border-b border-line"><ListTabs /></div>
      <div ref={scroller} className="flex-1 min-h-0 overflow-y-auto">
        {shown.length === 0 && <p className="px-4 py-8 text-t13 text-ink-3 leading-relaxed">This list is empty. Add a symbol below, or press <kbd className="kbd">/</kbd> to search.</p>}
        <ul>
          {shown.map((s) => {
            const di = shown.indexOf(s), dragIdx = drag ? shown.indexOf(drag) : -1
            return (
              <WatchRow key={s} sym={s} q={quotes[s] as QuoteV4 | undefined} spark={sparks[s]} pinned={pinned.has(s)} active={activeSymbol === s} compact={compact} showSpark={width >= 270}
                dragging={drag === s} dropEdge={drag && over === s && drag !== s && pinned.has(drag) === pinned.has(s) ? (dragIdx < di ? 'bottom' : 'top') : null}
                onTogglePin={toggle} onRemove={removeSymbol}
                onDragStart={() => setDrag(s)} onDragOver={() => { if (over !== s) setOver(s) }} onDrop={() => drop(s)} onDragEnd={end} />
            )
          })}
        </ul>
      </div>
      <AddSymbol />
      <PortfolioSummary />
    </div>
  )
}
