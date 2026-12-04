import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { Candle, Dashboard as Dash, NewsItem, Quote } from '../lib/api'
import { useApp } from '../lib/AppContext'
import { useApi } from '../lib/hooks'
import { dirClass, fmtPct, fmtPrice, fmtSigned, symLabel, timeAgo } from '../lib/format'
import { HeroChart } from '../components/HeroChart'
import { Avatar, Card, Delta, ErrorNote, Pills, Skeleton, Sparkline } from '../components/ui'

const HERO = [
  { id: '^GSPC', label: 'S&P 500' }, { id: '^NDX', label: 'Nasdaq 100' }, { id: '^FTSE', label: 'FTSE 100' },
  { id: 'BTC-USD', label: 'Bitcoin' }, { id: 'DX-Y.NYB', label: 'DXY' },
] as const
const TF = { '1D': ['5m', '1d'], '1W': ['15m', '5d'], '1M': ['1d', '1mo'], '6M': ['1d', '6mo'], '1Y': ['1d', '1y'] } as const
type TFKey = keyof typeof TF

function Hero({ dash }: { dash: Dash | null }) {
  const [sym, setSym] = useState<string>('^GSPC')
  const [tf, setTf] = useState<TFKey>('1D')
  const [interval, range] = TF[tf]
  const c = useApi<{ candles: Candle[]; stale?: boolean }>(`/api/candles/${encodeURIComponent(sym)}?interval=${interval}&range=${range}`, 60000)
  const nav = useNavigate()
  const label = HERO.find((h) => h.id === sym)?.label ?? sym
  const candles = c.data?.candles ?? []
  const quote: Quote | undefined = dash?.indices.find((i) => i.symbol === sym)?.quote ?? (sym === 'BTC-USD' ? dash?.macro.btc?.quote : sym === 'DX-Y.NYB' ? dash?.macro.dxy?.quote : undefined)
  const first = candles[0]?.c, last = candles[candles.length - 1]?.c
  const price = quote?.price ?? last
  const chg = tf === '1D' && quote ? quote.changePct : first && last ? ((last - first) / first) * 100 : null
  return (
    <Card className="!p-6">
      <div className="flex flex-wrap items-start justify-between gap-4 mb-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="label">{label}</span>
            {c.data?.stale && <span className="text-[11px] text-amber-400" title="Showing cached data">stale</span>}
          </div>
          <div className="flex items-baseline gap-3 mt-1">
            <span className="num text-4xl font-semibold tracking-tight">{fmtPrice(price)}</span>
            <span className={`num text-base ${dirClass(chg)}`}>{fmtPct(chg)}</span>
          </div>
        </div>
        <div className="flex flex-col items-end gap-2 max-w-full">
          <Pills items={HERO} value={sym as never} onChange={(v) => setSym(v as string)} />
          <div className="flex items-center gap-2">
            <button className="btn !py-1" onClick={() => nav(`/charts/${encodeURIComponent(sym)}`)}>Open in Studio</button>
            <Pills items={Object.keys(TF) as TFKey[]} value={tf} onChange={setTf} />
          </div>
        </div>
      </div>
      <div className="h-[300px] md:h-[360px] relative">
        {candles.length > 0 ? <HeroChart candles={candles} intraday={tf === '1D' || tf === '1W'} /> : c.loading ? <Skeleton className="absolute inset-0" /> : <ErrorNote msg={c.error ?? 'No chart data'} onRetry={c.reload} />}
      </div>
    </Card>
  )
}

function Indices({ dash }: { dash: Dash | null }) {
  const nav = useNavigate()
  return (
    <Card title="Major indices">
      {!dash ? <Skeleton className="h-64" /> : dash.indices.length === 0 ? <ErrorNote msg="No index data yet" /> : (
        <div className="flex flex-col">
          {dash.indices.map((i) => (
            <div key={i.symbol} onClick={() => nav(`/charts/${encodeURIComponent(i.symbol)}`)} className="flex items-center gap-3 px-2 py-2 rounded-full hover:bg-white/5 cursor-pointer">
              <div className="min-w-0 flex-1"><div className="text-[13px] font-semibold">{i.name}</div><div className="text-[11px] text-white/40">{symLabel(i.symbol)}</div></div>
              <Sparkline data={i.spark} changePct={i.quote.changePct} />
              <div className="text-right w-24"><div className="num text-[13px]">{fmtPrice(i.quote.price)}</div><Delta v={i.quote.changePct} className="text-[11px]" /></div>
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

function YieldCurve({ dash }: { dash: Dash | null }) {
  const pts = dash?.yieldCurve ?? []
  const W = 320, H = 130, pad = 22
  return (
    <Card title="US yield curve">
      {!dash ? <Skeleton className="h-36" /> : pts.length < 2 ? <ErrorNote msg="Yield data unavailable" /> : (() => {
        const ys = pts.map((p) => p.yield), min = Math.min(...ys), max = Math.max(...ys), r = max - min || 1
        const xy = pts.map((p, i) => [pad + (i / (pts.length - 1)) * (W - pad * 2), H - 30 - ((p.yield - min) / r) * (H - 60)] as const)
        const inverted = pts[0].yield > pts[pts.length - 1].yield
        return (
          <>
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full">
              <polyline points={xy.map((p) => p.join(',')).join(' ')} fill="none" stroke={inverted ? '#FF4D5E' : '#38E1FF'} strokeWidth="2.2" strokeLinejoin="round" />
              {xy.map((p, i) => (
                <g key={i}>
                  <circle cx={p[0]} cy={p[1]} r="4" fill="#07090D" stroke={inverted ? '#FF4D5E' : '#38E1FF'} strokeWidth="2" />
                  <text x={p[0]} y={p[1] - 10} textAnchor="middle" fontSize="10" className="num" fill="rgba(255,255,255,.75)">{pts[i].yield.toFixed(2)}%</text>
                  <text x={p[0]} y={H - 6} textAnchor="middle" fontSize="10" fill="rgba(255,255,255,.4)">{pts[i].tenor}</text>
                </g>
              ))}
            </svg>
            <div className="text-[12px] text-white/45 num">{inverted ? 'Inverted' : 'Normal'} · 3M–30Y spread {fmtSigned(pts[pts.length - 1].yield - pts[0].yield)}</div>
          </>
        )
      })()}
    </Card>
  )
}

function Macro({ dash }: { dash: Dash | null }) {
  const nav = useNavigate()
  const items = [
    { k: 'DXY', sym: 'DX-Y.NYB', v: dash?.macro.dxy }, { k: 'Bitcoin', sym: 'BTC-USD', v: dash?.macro.btc }, { k: 'VIX', sym: '^VIX', v: dash?.macro.vix },
  ]
  return (
    <>
      {items.map((m) => (
        <Card key={m.k} className="cursor-pointer !p-4" title={m.k}>
          <div onClick={() => nav(`/charts/${encodeURIComponent(m.sym)}`)}>
            {!dash ? <Skeleton className="h-16" /> : !m.v ? <div className="text-[13px] text-white/40">Unavailable</div> : (
              <div className="flex items-center justify-between gap-2">
                <div><div className="num text-xl font-semibold">{fmtPrice(m.v.quote.price)}</div><Delta v={m.v.quote.changePct} className="text-[12px]" /></div>
                <Sparkline data={m.v.spark} changePct={m.v.quote.changePct} width={90} height={40} />
              </div>
            )}
          </div>
        </Card>
      ))}
    </>
  )
}

function Movers({ dash }: { dash: Dash | null }) {
  const [tab, setTab] = useState<'gainers' | 'losers' | 'active'>('gainers')
  const nav = useNavigate()
  const { setPeek } = useApp()
  const rows = dash?.movers?.[tab] ?? []
  return (
    <Card title="Movers" right={<Pills items={[{ id: 'gainers', label: 'Gainers' }, { id: 'losers', label: 'Losers' }, { id: 'active', label: 'Active' }] as const} value={tab} onChange={setTab} />}>
      {!dash ? <Skeleton className="h-64" /> : rows.length === 0 ? <div className="text-[13px] text-white/40 p-2">No movers right now.</div> : (
        <div className="flex flex-col">
          {rows.slice(0, 8).map((q) => (
            <div key={q.symbol} onClick={() => setPeek(q.symbol)} onDoubleClick={() => nav(`/charts/${q.symbol}`)} className="flex items-center gap-3 px-2 py-2 rounded-full hover:bg-white/5 cursor-pointer">
              <Avatar symbol={q.symbol} size={30} />
              <div className="min-w-0 flex-1"><div className="text-[13px] font-semibold">{q.symbol}</div><div className="text-[11px] text-white/40 truncate">{q.name}</div></div>
              <div className="text-right"><div className="num text-[13px]">{fmtPrice(q.price)}</div><Delta v={q.changePct} className="text-[11px]" /></div>
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

function News() {
  const [scope, setScope] = useState<'market' | 'watchlist'>('market')
  const n = useApi<{ items: NewsItem[]; stale?: boolean }>(`/api/news?scope=${scope}`, 300000)
  const nav = useNavigate()
  return (
    <Card title="News" right={<Pills items={[{ id: 'market', label: 'All Market' }, { id: 'watchlist', label: 'My Watchlist' }] as const} value={scope} onChange={setScope} />}>
      {n.loading && !n.data ? <Skeleton className="h-64" /> : n.error && !n.data ? <ErrorNote msg={n.error} onRetry={n.reload} /> : (n.data?.items.length ?? 0) === 0 ? <div className="text-[13px] text-white/40 p-2">No headlines.</div> : (
        <div className="flex flex-col divide-y divide-white/5">
          {n.data!.items.slice(0, 20).map((it) => (
            <article key={it.id} className="py-3 flex gap-3">
              <div className="min-w-0 flex-1">
                <a href={it.url} target="_blank" rel="noreferrer noopener" className="text-[14px] font-medium hover:text-accent leading-snug block">{it.title}</a>
                <div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-[11px] text-white/40">
                  <span>{it.source}</span><span>·</span><span>{timeAgo(it.publishedAt)}</span>
                  {it.symbols.slice(0, 5).map((s) => (
                    <button key={s} onClick={() => nav(`/charts/${encodeURIComponent(s)}`)} className="rounded-full px-2 py-0.5 bg-white/8 hover:bg-accent/20 hover:text-accent text-white/70 num cursor-pointer" style={{ background: 'rgba(255,255,255,.07)' }}>{s}</button>
                  ))}
                </div>
              </div>
              {it.imageUrl && <img src={it.imageUrl} alt="" loading="lazy" className="w-16 h-16 rounded-2xl object-cover shrink-0" onError={(e) => { e.currentTarget.style.display = 'none' }} />}
            </article>
          ))}
        </div>
      )}
    </Card>
  )
}

export function Dashboard() {
  const d = useApi<Dash>('/api/dashboard', 30000)
  const dash = d.data
  return (
    <div className="flex flex-col gap-4">
      {d.error && <div className="glass-card"><ErrorNote msg={dash ? `Showing cached data — ${d.error}` : `Backend unavailable — ${d.error}`} onRetry={d.reload} /></div>}
      <Hero dash={dash} />
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Indices dash={dash} />
        <div className="flex flex-col gap-4"><YieldCurve dash={dash} /><div className="grid grid-cols-1 sm:grid-cols-3 gap-4"><Macro dash={dash} /></div></div>
      </div>
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4"><Movers dash={dash} /><News /></div>
    </div>
  )
}
