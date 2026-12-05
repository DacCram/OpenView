import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import type { QuoteV4, RibbonLeg, RibbonResponse } from '../../lib/apiV4'
import { dirClass, fmtPct, fmtPrice } from '../../lib/format'
import type { ApiState } from '../../lib/hooks'
import { IconChart } from '../icons'
import { chartPath } from '../TickerLink'
import { Segmented, Skeleton, Sparkline } from '../ui'
import { cleanSpark, pickLeg, sessionMarker, type RibbonMode } from './ribbonLogic'

interface Cell { id: string; label: string; leg: RibbonLeg; marker: string | null }

function TapeCell({ c, selected, onSelect }: { c: Cell; selected: boolean; onSelect: (symbol: string) => void }) {
  const nav = useNavigate()
  const q: QuoteV4 | null = c.leg.quote
  const spark = cleanSpark(c.leg.spark)
  const mk = sessionMarker(q?.session)
  return (
    <div className="group relative shrink-0 w-[156px] md:w-[168px] border-l border-line first:border-l-0">
      <button type="button" aria-pressed={selected} aria-label={`${c.label} ${q ? fmtPrice(q.price) + ' ' + fmtPct(q.changePct) : 'no quote'}. Show in the chart`}
        onClick={() => onSelect(c.leg.symbol)} onDoubleClick={() => nav(chartPath(c.leg.symbol))}
        className="block w-full text-left px-4 py-3 hover:bg-hover/[.035] transition-colors">
        <div className="flex items-baseline gap-2 min-w-0">
          <span className="text-t12 text-ink-2 truncate">{c.label}</span>
          {c.marker && <span className="text-t11 text-ink-3 shrink-0">{c.marker}</span>}
          {mk && <span className="text-t11 text-amber shrink-0">{mk}</span>}
        </div>
        <div className="mt-1 num text-t15 leading-tight">{q ? fmtPrice(q.price) : <Skeleton className="w-16 h-4" />}</div>
        <div className="mt-0.5 flex items-end justify-between gap-2">
          <span className={`num text-t12 ${dirClass(q?.changePct)}`}>{q ? fmtPct(q.changePct) : '—'}</span>
          <Sparkline data={spark} changePct={q?.changePct} width={64} height={22} />
        </div>
      </button>
      <Link to={chartPath(c.leg.symbol)} aria-label={`Open ${c.label} chart`} title="Open full chart" tabIndex={0}
        className="absolute top-2 right-2 w-6 h-6 rounded-ctl inline-flex items-center justify-center text-ink-3 hover:text-ink hover:bg-hover/[.08] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:hidden transition-opacity">
        <IconChart size={13} />
      </Link>
      {selected && <span aria-hidden className="absolute left-4 right-4 bottom-0 h-[2px] bg-accent" />}
    </div>
  )
}

/** Indices and futures tape + commodities, from /api/ribbon. Click shows the instrument in the hero; double-click or the chart icon opens the full chart. */
export function Ribbon({ ribbon, mode, onMode, selected, onSelect }: {
  ribbon: ApiState<RibbonResponse>; mode: RibbonMode; onMode: (m: RibbonMode) => void; selected: string; onSelect: (symbol: string) => void
}) {
  const d = ribbon.data
  const scroller = useRef<HTMLDivElement>(null)
  const [edge, setEdge] = useState({ left: false, right: false })
  const measure = useCallback(() => {
    const el = scroller.current
    if (el) setEdge({ left: el.scrollLeft > 4, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 })
  }, [])
  useEffect(() => {
    measure()
    const el = scroller.current
    if (!el) return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [measure, d])

  const indices: Cell[] = (d?.items ?? []).map((it) => {
    const p = pickLeg(it, mode)
    return { id: it.key, label: it.label, leg: p.leg, marker: p.isFuture ? 'Futures' : null }
  })
  const commodities: Cell[] = (d?.commodities ?? []).map((c) => ({ id: c.symbol, label: c.name, leg: { symbol: c.symbol, quote: c.quote, spark: c.spark }, marker: null }))
  const mask = edge.right && edge.left ? 'linear-gradient(to right, transparent, #000 28px, #000 calc(100% - 28px), transparent)'
    : edge.right ? 'linear-gradient(to right, #000 calc(100% - 36px), transparent)' : edge.left ? 'linear-gradient(to left, #000 calc(100% - 36px), transparent)' : undefined

  return (
    <section aria-label="Indices and futures">
      <div className="flex items-center justify-between gap-4 mb-3">
        <h2 className="text-t15 font-semibold">Markets</h2>
        <Segmented items={[{ id: 'cash', label: 'Cash' }, { id: 'futures', label: 'Futures' }] as const} value={mode} onChange={onMode} />
      </div>
      <div className="-mx-gutter">
        <div ref={scroller} onScroll={measure} className="strip flex overflow-x-auto no-scrollbar border-y border-line px-gutter"
          style={{ WebkitMaskImage: mask, maskImage: mask }}>
          {!d && ribbon.loading && Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="shrink-0 w-[168px] px-4 py-3 border-l border-line first:border-l-0"><Skeleton className="w-14 h-3" /><Skeleton className="w-20 h-4 mt-2" /><Skeleton className="w-12 h-3 mt-2" /></div>
          ))}
          {indices.map((c) => <TapeCell key={c.id} c={c} selected={selected === c.leg.symbol} onSelect={onSelect} />)}
          {commodities.length > 0 && <span aria-hidden className="shrink-0 w-6 border-l border-line-strong" />}
          {commodities.map((c) => <TapeCell key={c.id} c={c} selected={selected === c.leg.symbol} onSelect={onSelect} />)}
          {!d && !ribbon.loading && <div className="py-4 text-t13 text-ink-3">Market data is unavailable right now. <button type="button" onClick={ribbon.reload} className="ml-2 text-ink-2 hover:text-ink underline underline-offset-2">Retry</button></div>}
        </div>
      </div>
    </section>
  )
}
