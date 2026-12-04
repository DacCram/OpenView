import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type AlertType, type Quote } from '../lib/api'
import { useApp } from '../lib/AppContext'
import { useApi } from '../lib/hooks'
import { dirClass, fmtCompact, fmtNum, fmtPrice, fmtSigned } from '../lib/format'
import { Avatar, Delta, Skeleton } from './ui'

function Watchlist() {
  const { watchlist, quotes, addSymbol, removeSymbol, reorder, peek, setPeek } = useApp()
  const [drag, setDrag] = useState<number | null>(null)
  const [over, setOver] = useState<number | null>(null)
  const [val, setVal] = useState('')
  const nav = useNavigate()
  return (
    <div className="glass-card p-4 flex flex-col min-h-0">
      <div className="flex items-center justify-between mb-2 px-1"><h2 className="label">Watchlist</h2><span className="text-[11px] text-white/35">drag to reorder</span></div>
      <div className="overflow-y-auto scroll-thin -mx-1 px-1 max-h-[38vh] lg:max-h-[34vh]">
        {watchlist.length === 0 && <div className="text-[13px] text-white/40 p-3">Nothing here yet. Add a symbol below or press Ctrl+K.</div>}
        {watchlist.map((s, i) => {
          const q = quotes[s]
          return (
            <div key={s} draggable
              onDragStart={() => setDrag(i)} onDragOver={(e) => { e.preventDefault(); setOver(i) }}
              onDrop={() => { if (drag != null) reorder(drag, i); setDrag(null); setOver(null) }} onDragEnd={() => { setDrag(null); setOver(null) }}
              onClick={() => setPeek(s)} onDoubleClick={() => nav(`/charts/${encodeURIComponent(s)}`)}
              className={`group flex items-center gap-3 px-2 py-2 rounded-full cursor-grab transition-colors ${peek === s ? 'bg-white/10' : 'hover:bg-white/5'} ${over === i && drag !== i ? 'outline outline-1 outline-accent/60' : ''} ${drag === i ? 'opacity-40' : ''}`}>
              <Avatar symbol={s} size={32} />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-semibold leading-tight">{s}</div>
                <div className="text-[11px] text-white/40 truncate">{q?.name ?? ' '}</div>
              </div>
              <div className="text-right">
                <div className="num text-[13px]">{q ? fmtPrice(q.price) : <Skeleton className="w-12 h-4" />}</div>
                {q && <Delta v={q.changePct} className="text-[11px]" />}
              </div>
              <button className="opacity-0 group-hover:opacity-100 text-white/40 hover:text-loss text-xs w-5" onClick={(e) => { e.stopPropagation(); removeSymbol(s) }} aria-label={`Remove ${s}`}>✕</button>
            </div>
          )
        })}
      </div>
      <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); addSymbol(val); setVal('') }}>
        <input className="input flex-1 min-w-0" placeholder="Add ticker…" value={val} onChange={(e) => setVal(e.target.value)} />
        <button className="btn" type="submit">Add</button>
      </form>
    </div>
  )
}

function RangeBar({ lo, hi, v }: { lo: number; hi: number; v: number }) {
  const pct = hi > lo ? Math.min(100, Math.max(0, ((v - lo) / (hi - lo)) * 100)) : 50
  return (
    <div>
      <div className="relative h-2 rounded-full bg-white/10">
        <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${pct}%`, background: 'linear-gradient(90deg,#FF4D5E,#38E1FF,#00E676)' }} />
        <div className="absolute top-1/2 w-3.5 h-3.5 rounded-full bg-white -translate-x-1/2 -translate-y-1/2 shadow" style={{ left: `${pct}%` }} />
      </div>
      <div className="flex justify-between num text-[11px] text-white/50 mt-1.5"><span>{fmtPrice(lo)}</span><span>{fmtPrice(hi)}</span></div>
    </div>
  )
}

function QuickPeek() {
  const { peek } = useApp()
  const nav = useNavigate()
  const { data, error, loading } = useApi<Quote>(peek ? `/api/quote/${encodeURIComponent(peek)}` : null, 30000)
  const { pushToast } = useApp()
  const [alertOpen, setAlertOpen] = useState(false)
  const [type, setType] = useState<AlertType>('price_above')
  const [thr, setThr] = useState('')

  if (!peek) return <div className="glass-card p-5 text-[13px] text-white/40">Select a ticker to peek.</div>
  const q = data && data.symbol.toUpperCase() === peek.toUpperCase() ? data : null
  const volRatio = q && q.avgVolume30d ? q.volume / q.avgVolume30d : null

  const create = async () => {
    const n = parseFloat(thr)
    if (!isFinite(n)) return
    try {
      await api('/api/alerts', { method: 'POST', json: { symbol: peek, type, threshold: n } })
      pushToast({ title: 'Alert created', body: `${peek} ${type.replace('_', ' ')} ${n}`, tone: 'gain' })
      setAlertOpen(false)
    } catch (e) { pushToast({ title: 'Could not create alert', body: e instanceof Error ? e.message : 'error', tone: 'loss' }) }
  }

  return (
    <div className="glass-card p-5">
      <div className="label mb-3">Quick peek</div>
      {loading && !q && <Skeleton className="h-40" />}
      {error && !q && <div className="text-[13px] text-white/50">Quote unavailable: {error}</div>}
      {q && (
        <>
          <div className="flex items-center gap-3">
            <Avatar symbol={q.symbol} size={42} />
            <div className="min-w-0 flex-1"><div className="font-semibold">{q.symbol}</div><div className="text-[12px] text-white/45 truncate">{q.name}</div></div>
            <div className="text-right"><div className="num text-lg font-semibold">{fmtPrice(q.price)}</div><div className={`num text-[12px] ${dirClass(q.change)}`}>{fmtSigned(q.change)} ({fmtSigned(q.changePct)}%)</div></div>
          </div>
          <div className="mt-4">
            <div className="flex justify-between text-[12px] text-white/50 mb-1.5"><span>Volume vs 30D avg</span><span className="num">{fmtCompact(q.volume)} / {fmtCompact(q.avgVolume30d)}</span></div>
            <div className="h-2 rounded-full bg-white/10 relative overflow-hidden">
              <div className="absolute inset-y-0 left-0 rounded-full bg-accent" style={{ width: `${Math.min(100, (volRatio ?? 0) * 50)}%` }} />
              <div className="absolute inset-y-0 left-1/2 w-px bg-white/50" />
            </div>
            <div className="num text-[11px] text-white/40 mt-1">{volRatio != null ? `${volRatio.toFixed(2)}x average` : 'No average volume'}</div>
          </div>
          <div className="grid grid-cols-2 gap-3 mt-4 text-[12px]">
            <div><div className="label">Market cap</div><div className="num text-[14px]">{fmtCompact(q.marketCap)}</div></div>
            <div><div className="label">P/E</div><div className="num text-[14px]">{fmtNum(q.pe)}</div></div>
          </div>
          <div className="mt-4">
            <div className="label mb-2">52W range</div>
            {q.low52w != null && q.high52w != null ? <RangeBar lo={q.low52w} hi={q.high52w} v={q.price} /> : <div className="text-[12px] text-white/40">Unavailable</div>}
          </div>
          {alertOpen && (
            <div className="mt-4 flex flex-col gap-2">
              <select className="input" value={type} onChange={(e) => setType(e.target.value as AlertType)}>
                <option value="price_above">Price above</option><option value="price_below">Price below</option><option value="pct_move">% move (abs)</option>
              </select>
              <div className="flex gap-2"><input className="input flex-1 min-w-0 num" placeholder={fmtPrice(q.price)} value={thr} onChange={(e) => setThr(e.target.value)} /><button className="btn btn-accent" onClick={create}>Save</button></div>
            </div>
          )}
          <div className="flex gap-2 mt-4">
            <button className="btn flex-1" onClick={() => { setAlertOpen((o) => !o); if (!thr) setThr(String(q.price)) }}>Create Alert</button>
            <button className="btn btn-accent flex-1" onClick={() => nav(`/charts/${encodeURIComponent(q.symbol)}`)}>Open Full Chart</button>
          </div>
        </>
      )}
    </div>
  )
}

export function RightRail() {
  const { railOpen, setRailOpen } = useApp()
  return (
    <>
      {railOpen && <div className="lg:hidden fixed inset-0 z-30 bg-black/50" onClick={() => setRailOpen(false)} />}
      <aside className={`${railOpen ? 'fixed inset-x-2 bottom-2 z-40 max-h-[82vh] overflow-y-auto scroll-thin' : 'hidden'} lg:block lg:static lg:w-[330px] lg:shrink-0 lg:max-h-none`}>
        <div className="flex flex-col gap-4 lg:sticky lg:top-20">
          <Watchlist />
          <QuickPeek />
        </div>
      </aside>
    </>
  )
}
