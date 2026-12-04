import { memo, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type Quote, type SearchResult } from '../../lib/api'
import { useApp } from '../../lib/AppContext'
import { useFinnhub, useFlash, useLocalStorage, useProfile } from '../../lib/hooks'
import { fmtPrice, symLabel } from '../../lib/format'
import { Avatar, Delta, Skeleton, Sparkline } from '../ui'
import { IconPlus, IconSpark, IconX } from '../icons'
import { Empty, PanelHeader, usePanelSymbol } from './shared'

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
  sym: string; q: Quote | undefined; active: boolean; logos: boolean; spark: number[] | undefined
  dragging: boolean; dropEdge: 'top' | 'bottom' | null
  onOpen: (s: string) => void; onRemove: (s: string) => void
  onDragStart: () => void; onDragOver: () => void; onDrop: () => void; onDragEnd: () => void
}
const Row = memo(function Row({ sym, q, active, logos, spark, dragging, dropEdge, onOpen, onRemove, onDragStart, onDragOver, onDrop, onDragEnd }: RowProps) {
  const flash = useFlash(q?.price)
  const profile = useProfile(sym, logos)
  return (
    <div role="button" tabIndex={0} draggable
      onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', sym); onDragStart() }}
      onDragOver={(e) => { e.preventDefault(); onDragOver() }} onDrop={(e) => { e.preventDefault(); onDrop() }} onDragEnd={onDragEnd}
      onClick={() => onOpen(sym)} onKeyDown={(e) => { if (e.key === 'Enter') onOpen(sym) }}
      className={`group relative flex items-center gap-2.5 pl-2 pr-1.5 h-[46px] rounded-[14px] cursor-pointer select-none row-hover ${active ? 'bg-white/[.09]' : ''} ${dragging ? 'opacity-35' : ''} ${flash}`}>
      {dropEdge && <span className={`absolute left-2 right-2 h-0.5 rounded-full bg-accent shadow-[0_0_8px_#38E1FF] ${dropEdge === 'top' ? '-top-px' : '-bottom-px'}`} />}
      {active && <span className="absolute left-0 top-2.5 bottom-2.5 w-[2px] rounded-full bg-accent" />}
      <Avatar symbol={sym} size={28} src={profile?.logo} />
      <div className="min-w-0 flex-1">
        <div className="text-[12.5px] font-semibold leading-tight truncate">{symLabel(sym)}</div>
        <div className="text-[10.5px] text-white/40 truncate leading-tight">{q?.name ?? ' '}</div>
      </div>
      {spark && <Sparkline data={spark} changePct={q?.changePct} width={52} height={22} />}
      <div className="text-right shrink-0 min-w-[64px]">
        <div className="num text-[12.5px] leading-tight mb-0.5">{q ? fmtPrice(q.price) : <Skeleton className="w-12 h-3.5 ml-auto" />}</div>
        {q ? <Delta v={q.changePct} className="block text-[11px] leading-tight" /> : <Skeleton className="w-9 h-3 mt-1 ml-auto" />}
      </div>
      <button className="w-5 h-5 shrink-0 rounded-full flex items-center justify-center text-white/35 hover:text-loss hover:bg-loss/10 opacity-0 group-hover:opacity-100 focus:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity"
        onClick={(e) => { e.stopPropagation(); onRemove(sym) }} aria-label={`Remove ${sym}`}><IconX size={11} /></button>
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
    <form ref={box} className="relative p-2 shrink-0 border-t border-white/[.06]" onSubmit={(e) => { e.preventDefault(); const r = res[idx]; if (open && r) add(r.symbol); else if (val.trim()) add(val.trim()) }}>
      {open && (
        <div className="popover pop-in absolute left-2 right-2 bottom-full mb-1 p-1 z-20 max-h-[40vh] overflow-y-auto" style={{ transformOrigin: 'bottom' }}>
          {res.map((r, i) => (
            <button type="button" key={r.symbol + i} onMouseEnter={() => setIdx(i)} onClick={() => add(r.symbol)}
              className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-xl text-left ${i === idx ? 'bg-white/10' : ''}`}>
              <Avatar symbol={r.symbol} size={22} />
              <div className="min-w-0 flex-1"><div className="text-[12px] font-semibold leading-tight">{r.symbol}</div><div className="text-[10.5px] text-white/45 truncate leading-tight">{r.name}</div></div>
              <span className="text-[10px] text-white/35">{watchlist.includes(r.symbol) ? 'added' : r.exchange}</span>
            </button>
          ))}
        </div>
      )}
      <div className="flex items-center gap-1.5">
        <input className="input flex-1 min-w-0 !py-1.5" placeholder="Add symbol…" value={val} autoComplete="off" spellCheck={false}
          onFocus={() => setFocus(true)} onChange={(e) => { setVal(e.target.value); setFocus(true) }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(i + 1, res.length - 1)) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(i - 1, 0)) }
            else if (e.key === 'Escape') { setFocus(false); (e.target as HTMLInputElement).blur() }
          }} />
        <button className="btn btn-accent !px-2.5 !py-1.5 lift" type="submit" aria-label="Add symbol"><IconPlus size={13} /></button>
      </div>
    </form>
  )
}

export function WatchlistPanel() {
  const { watchlist, quotes, removeSymbol, reorder, setPeek } = useApp()
  const { routeSymbol } = usePanelSymbol()
  const nav = useNavigate()
  const finnhub = useFinnhub()
  const [showSpark, setShowSpark] = useLocalStorage<boolean>('ov.wl.spark', false)
  const sparks = useSparks(watchlist, showSpark)
  const [drag, setDrag] = useState<number | null>(null)
  const [over, setOver] = useState<number | null>(null)
  const open = (s: string) => { setPeek(s); nav(`/c/${encodeURIComponent(s)}`) }
  const endDrag = () => { setDrag(null); setOver(null) }

  return (
    <div className="flex flex-col h-full min-h-0">
      <PanelHeader title="Watchlist" sub={watchlist.length ? String(watchlist.length) : undefined}
        right={<button className={`w-6 h-6 rounded-full flex items-center justify-center lift ${showSpark ? 'text-accent bg-accent/10' : 'text-white/45'}`} onClick={() => setShowSpark(!showSpark)} aria-pressed={showSpark} title="Toggle mini charts" aria-label="Toggle mini charts"><IconSpark /></button>} />
      <div className="flex-1 min-h-0 overflow-y-auto scroll-fade px-1.5 py-2">
        {watchlist.length === 0 && <Empty>Nothing here yet.<br />Add a symbol below or press <kbd className="kbd">Ctrl</kbd> <kbd className="kbd">K</kbd>.</Empty>}
        {watchlist.map((s, i) => (
          <Row key={s} sym={s} q={quotes[s]} active={routeSymbol === s} logos={finnhub} spark={sparks[s]}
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
