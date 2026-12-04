import { memo, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type Quote, type SearchResult } from '../../lib/api'
import { useApp } from '../../lib/AppContext'
import { useFlash, useLocalStorage } from '../../lib/hooks'
import { fmtPrice, symLabel } from '../../lib/format'
import { TickerLogo } from '../TickerLogo'
import { Delta, Skeleton, Sparkline } from '../ui'
import { IconPlus, IconSpark, IconX } from '../icons'
import { WatchlistTabs } from './WatchlistTabs'
import { Empty, inputCls, usePanelSymbol } from './shared'

/* ---- lazily cached intraday sparks (only fetched while the toggle is on) ---- */
const sparkCache = new Map<string, { at: number; pts: number[] }>()
const SPARK_TTL = 5 * 60_000
function useSparks(symbols: string[], enabled: boolean): Record<string, number[]> {
  const [, force] = useState(0)
  const key = symbols.join(',')
  useEffect(() => {
    if (!enabled) return
    let alive = true
    const todo = symbols.filter((s) => { const c = sparkCache.get(s); return !c || Date.now() - c.at > SPARK_TTL })
    const worker = async () => {
      while (alive && todo.length) {
        const s = todo.shift()!
        try {
          const r = await api<{ candles: { c: number }[] }>(`/api/candles/${encodeURIComponent(s)}?interval=5m&range=1d`)
          const cs = r.candles.map((x) => x.c)
          const step = Math.max(1, Math.ceil(cs.length / 40))
          sparkCache.set(s, { at: Date.now(), pts: cs.filter((_, i) => i % step === 0 || i === cs.length - 1) })
        } catch { sparkCache.set(s, { at: Date.now() - SPARK_TTL + 30_000, pts: [] }) }
        if (alive) force((n) => n + 1)
      }
    }
    void Promise.all([worker(), worker(), worker()])
    return () => { alive = false }
  }, [key, enabled]) // eslint-disable-line react-hooks/exhaustive-deps
  const out: Record<string, number[]> = {}
  if (enabled) for (const s of symbols) { const c = sparkCache.get(s); if (c?.pts.length) out[s] = c.pts }
  return out
}

interface RowProps {
  sym: string; q: Quote | undefined; active: boolean; spark: number[] | undefined
  dragging: boolean; dropEdge: 'top' | 'bottom' | null
  onOpen: (s: string) => void; onRemove: (s: string) => void
  onDragStart: () => void; onDragOver: () => void; onDrop: () => void; onDragEnd: () => void
}
const Row = memo(function Row({ sym, q, active, spark, dragging, dropEdge, onOpen, onRemove, onDragStart, onDragOver, onDrop, onDragEnd }: RowProps) {
  const flash = useFlash(q?.price)
  return (
    <div role="button" tabIndex={0} draggable data-wl-row={sym} aria-current={active ? 'true' : undefined}
      onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', sym); onDragStart() }}
      onDragOver={(e) => { e.preventDefault(); onDragOver() }} onDrop={(e) => { e.preventDefault(); onDrop() }} onDragEnd={onDragEnd}
      onClick={() => onOpen(sym)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onOpen(sym) } }}
      className={`group relative flex items-center gap-3 pl-4 pr-3 h-[48px] cursor-pointer select-none border-b border-line transition-colors hover:bg-hover/[.05] ${active ? 'bg-hover/[.07]' : ''} ${dragging ? 'opacity-35' : ''} ${flash}`}>
      {dropEdge && <span className={`absolute left-0 right-0 h-[2px] bg-accent ${dropEdge === 'top' ? '-top-px' : '-bottom-px'}`} />}
      {active && <span className="absolute left-0 inset-y-0 w-[2px] bg-accent" />}
      <TickerLogo symbol={sym} name={q?.name} size={28} />
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-bold leading-tight truncate text-ink">{symLabel(sym)}</div>
        <div className="text-[11px] text-ink-3 truncate leading-tight mt-0.5">{q?.name ?? ' '}</div>
      </div>
      {spark && <Sparkline data={spark} changePct={q?.changePct} width={52} height={22} />}
      <div className="text-right shrink-0 min-w-[68px]">
        <div className="num text-[13px] leading-tight text-ink">{q ? fmtPrice(q.price) : <Skeleton className="w-12 h-3.5 ml-auto" />}</div>
        {q ? <Delta v={q.changePct} className="block text-[11.5px] leading-tight mt-0.5" /> : <Skeleton className="w-9 h-3 mt-1 ml-auto" />}
      </div>
      <button className="h-5 shrink-0 overflow-hidden flex items-center justify-center rounded-full text-ink-3 hover:text-loss w-0 group-hover:w-[18px] focus:w-[18px] [@media(hover:none)]:w-[18px] transition-[width,color] duration-150"
        onClick={(e) => { e.stopPropagation(); onRemove(sym) }} aria-label={`Remove ${sym}`}><IconX size={12} /></button>
    </div>
  )
})

function QuickAdd() {
  const { addSymbol, watchlist } = useApp()
  const [val, setVal] = useState('')
  const [res, setRes] = useState<SearchResult[]>([])
  const [idx, setIdx] = useState(0)
  const [focus, setFocus] = useState(false)
  const box = useRef<HTMLFormElement>(null)

  useEffect(() => {
    const t = val.trim()
    if (!t) { setRes([]); return }
    let alive = true
    const id = setTimeout(async () => {
      try { const r = await api<{ results: SearchResult[] }>(`/api/search?q=${encodeURIComponent(t)}`); if (alive) { setRes(r.results.slice(0, 6)); setIdx(0) } } catch { if (alive) setRes([]) }
    }, 180)
    return () => { alive = false; clearTimeout(id) }
  }, [val])
  useEffect(() => {
    const f = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setFocus(false) }
    document.addEventListener('mousedown', f)
    return () => document.removeEventListener('mousedown', f)
  }, [])

  const add = (s: string) => { addSymbol(s); setVal(''); setRes([]) }
  const open = focus && val.trim() !== '' && res.length > 0
  return (
    <form ref={box} className="relative px-3 py-2.5 shrink-0 border-t border-line" onSubmit={(e) => { e.preventDefault(); const r = res[idx]; if (open && r) add(r.symbol); else if (val.trim()) add(val.trim()) }}>
      {open && (
        <div className="popover pop-in absolute left-3 right-3 bottom-full mb-1 p-1 z-20 max-h-[40vh] overflow-y-auto" style={{ transformOrigin: 'bottom' }} role="listbox">
          {res.map((r, i) => (
            <button type="button" role="option" aria-selected={i === idx} key={r.symbol + i} onMouseEnter={() => setIdx(i)} onClick={() => add(r.symbol)}
              className={`w-full flex items-center gap-2.5 px-2 py-1.5 rounded-md text-left ${i === idx ? 'bg-hover/[.08]' : ''}`}>
              <TickerLogo symbol={r.symbol} name={r.name} size={22} />
              <div className="min-w-0 flex-1"><div className="text-[12.5px] font-semibold leading-tight">{r.symbol}</div><div className="text-[11px] text-ink-3 truncate leading-tight">{r.name}</div></div>
              <span className="text-[10.5px] text-ink-3">{watchlist.includes(r.symbol) ? 'Added' : r.exchange}</span>
            </button>
          ))}
        </div>
      )}
      <div className="flex items-center gap-2">
        <input className={inputCls} placeholder="Add symbol" value={val} autoComplete="off" spellCheck={false} aria-label="Add symbol"
          onFocus={() => setFocus(true)} onChange={(e) => { setVal(e.target.value); setFocus(true) }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(i + 1, res.length - 1)) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(i - 1, 0)) }
            else if (e.key === 'Escape') { setFocus(false); (e.target as HTMLInputElement).blur() }
          }} />
        <button className="w-8 h-8 shrink-0 rounded-ctl border border-line inline-flex items-center justify-center text-ink-2 hover:text-ink hover:border-line-strong transition-colors" type="submit" aria-label="Add symbol"><IconPlus size={13} /></button>
      </div>
    </form>
  )
}

export function WatchlistPanel() {
  const { watchlist, quotes, removeSymbol, reorder, selectSymbol, activeSymbol } = useApp()
  const { routeSymbol } = usePanelSymbol()
  const nav = useNavigate()
  const [showSpark, setShowSpark] = useLocalStorage<boolean>('ov.wl.spark', false)
  const sparks = useSparks(watchlist, showSpark)
  const [drag, setDrag] = useState<number | null>(null)
  const [over, setOver] = useState<number | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  // on /c/* a click opens that chart; elsewhere it selects the symbol (dossier updates, no navigation)
  const open = (s: string) => { if (routeSymbol) nav(`/c/${encodeURIComponent(s)}`); else selectSymbol(s) }
  const endDrag = () => { setDrag(null); setOver(null) }

  // keep the active row visible when stepping with the arrow keys
  useEffect(() => {
    if (!activeSymbol) return
    scroller.current?.querySelector<HTMLElement>(`[data-wl-row="${CSS.escape(activeSymbol)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [activeSymbol, watchlist])

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-stretch h-10 shrink-0 border-b border-line">
        <WatchlistTabs />
        <button className={`self-center w-7 h-7 mr-2 rounded-md flex items-center justify-center transition-colors hover:bg-hover/[.07] ${showSpark ? 'text-accent' : 'text-ink-3 hover:text-ink'}`} onClick={() => setShowSpark(!showSpark)} aria-pressed={showSpark} title="Toggle mini charts" aria-label="Toggle mini charts"><IconSpark /></button>
      </div>
      <div ref={scroller} className="flex-1 min-h-0 overflow-y-auto">
        {watchlist.length === 0 && <Empty>Nothing here yet.<br />Add a symbol below or press <kbd className="kbd">Ctrl</kbd> <kbd className="kbd">K</kbd>.</Empty>}
        {watchlist.map((s, i) => (
          <Row key={s} sym={s} q={quotes[s]} active={activeSymbol === s} spark={sparks[s]}
            dragging={drag === i} dropEdge={drag != null && over === i && drag !== i ? (drag < i ? 'bottom' : 'top') : null}
            onOpen={open} onRemove={removeSymbol}
            onDragStart={() => setDrag(i)} onDragOver={() => { if (over !== i) setOver(i) }}
            onDrop={() => { if (drag != null) reorder(drag, i); endDrag() }} onDragEnd={endDrag} />
        ))}
      </div>
      <QuickAdd />
    </div>
  )
}
