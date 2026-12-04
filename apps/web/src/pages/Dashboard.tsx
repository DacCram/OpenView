import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import type { Candle, Dashboard as Dash, NewsItem, Quote } from '../lib/api'
import { BONDS_PATH, predictionsPath, type BondsResponse, type PredictionMarket, type PredictionsResponse, type YieldPoint } from '../lib/apiV2'
import { useApi } from '../lib/hooks'
import { fmtPrice, symLabel, timeAgo } from '../lib/format'
import { HeroChart } from '../components/HeroChart'
import { Avatar } from '../components/ui'
import { Chg, Spark } from '../components/macro/Spark'
import { Panel, SectionError, Segmented, Skel } from '../components/macro/Panel'
import { PredictionMini } from '../components/odds/PredictionCard'
import { byVolumeDesc, limitPerKey } from '../components/odds/oddsUtil'
import { YieldCurveChart, CURVE_COLORS } from '../components/bonds/YieldCurveChart'
import { SpreadPill } from '../components/bonds/SpreadPill'
import { bpsClass, classifySpread, fmtBps, fmtYield, hasCurve } from '../components/bonds/curveUtil'

const HERO = [
  { id: '^GSPC', label: 'S&P 500' }, { id: '^NDX', label: 'Nasdaq 100' }, { id: '^FTSE', label: 'FTSE 100' },
  { id: 'BTC-USD', label: 'Bitcoin' }, { id: 'DX-Y.NYB', label: 'DXY' },
] as const
const TF = { '1D': ['5m', '1d'], '1W': ['15m', '5d'], '1M': ['1d', '1mo'], '6M': ['1d', '6mo'], '1Y': ['1d', '1y'] } as const
type TFKey = keyof typeof TF
const TF_ITEMS = (Object.keys(TF) as TFKey[]).map((k) => ({ id: k, label: k }))
const chartLink = (s: string) => `/c/${encodeURIComponent(s)}`

function Hero({ dash }: { dash: Dash | null }) {
  const [sym, setSym] = useState<string>('^GSPC')
  const [tf, setTf] = useState<TFKey>('1D')
  const [interval, range] = TF[tf]
  const c = useApi<{ candles: Candle[]; stale?: boolean }>(`/api/candles/${encodeURIComponent(sym)}?interval=${interval}&range=${range}`, 60000)
  const label = HERO.find((h) => h.id === sym)?.label ?? sym
  const candles = c.data?.candles ?? []
  const quote: Quote | undefined = dash?.indices.find((i) => i.symbol === sym)?.quote ?? (sym === 'BTC-USD' ? dash?.macro.btc?.quote : sym === 'DX-Y.NYB' ? dash?.macro.dxy?.quote : undefined)
  const first = candles[0]?.c, last = candles[candles.length - 1]?.c
  const price = quote?.price ?? last
  const chg = tf === '1D' && quote ? quote.changePct : first && last ? ((last - first) / first) * 100 : null
  return (
    <Panel
      className="xl:col-span-2"
      title={label}
      stale={!!c.data?.stale}
      right={<Link to={chartLink(sym)} className="text-[11.5px] font-semibold hover:underline" style={{ color: '#38E1FF' }}>Open chart ↗</Link>}
    >
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 mb-1">
        <div className="flex items-baseline gap-3">
          <span className="mv-num text-[28px] leading-none font-semibold tracking-tight">{fmtPrice(price)}</span>
          <Chg v={chg} className="text-[14px]" />
        </div>
        <div className="flex flex-wrap items-center gap-2 max-w-full min-w-0">
          <Segmented items={HERO.map((h) => ({ id: h.id as string, label: h.label }))} value={sym} onChange={setSym} />
          <Segmented items={TF_ITEMS} value={tf} onChange={setTf} />
        </div>
      </div>
      <div className="h-[250px] md:h-[300px] relative">
        {candles.length > 0 ? <HeroChart candles={candles} intraday={tf === '1D' || tf === '1W'} /> : c.loading ? <Skel className="absolute inset-0" /> : <SectionError msg={c.error ?? 'No chart data'} onRetry={c.reload} />}
      </div>
    </Panel>
  )
}

function IndicesStrip({ dash }: { dash: Dash | null }) {
  const nav = useNavigate()
  if (!dash) return <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-2">{Array.from({ length: 8 }, (_, i) => <Skel key={i} className="h-[62px]" />)}</div>
  if (dash.indices.length === 0) return <Panel title="Major indices"><SectionError msg="No index data yet" /></Panel>
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-2">
      {dash.indices.map((i) => (
        <button key={i.symbol} onClick={() => nav(chartLink(i.symbol))} className="mv-panel mv-lift text-left px-2.5 py-2 cursor-pointer min-w-0" title={`${i.name} (${symLabel(i.symbol)})`}>
          <div className="flex items-center justify-between gap-1 min-w-0">
            <span className="text-[11.5px] font-semibold truncate text-white/85">{i.name}</span>
            <Chg v={i.quote.changePct} className="text-[11px] shrink-0" />
          </div>
          <div className="flex items-end justify-between gap-1 mt-0.5">
            <span className="mv-num text-[14px] font-semibold">{fmtPrice(i.quote.price)}</span>
            <Spark data={i.spark} changePct={i.quote.changePct} width={54} height={20} />
          </div>
        </button>
      ))}
    </div>
  )
}

function Pulse() {
  const macro = useApi<PredictionsResponse>(predictionsPath('macro', undefined, 12), 180000)
  const fin = useApi<PredictionsResponse>(predictionsPath('finance', undefined, 12), 180000)
  const items = useMemo(() => {
    const seen = new Set<string>(), out: PredictionMarket[] = []
    for (const m of [...(macro.data?.items ?? []), ...(fin.data?.items ?? [])]) if (!seen.has(m.id)) { seen.add(m.id); out.push(m) }
    return limitPerKey(out.sort(byVolumeDesc), (m) => m.url, 2).slice(0, 6)
  }, [macro.data, fin.data])
  const loading = (macro.loading && !macro.data) || (fin.loading && !fin.data)
  const failed = !macro.data && !fin.data && !!(macro.error || fin.error)
  return (
    <Panel
      title="Prediction markets pulse"
      stale={!!(macro.data?.stale || fin.data?.stale)}
      right={<Link to="/m" className="text-[11.5px] font-semibold hover:underline" style={{ color: '#38E1FF' }}>See all →</Link>}
    >
      {loading && items.length === 0 ? <div className="flex flex-col gap-1.5">{Array.from({ length: 6 }, (_, i) => <Skel key={i} className="h-[42px]" />)}</div>
        : failed ? <SectionError msg="Odds unavailable" onRetry={() => { macro.reload(); fin.reload() }} />
        : items.length === 0 ? <div className="text-[12.5px] text-white/45 py-3">No prediction markets right now.</div>
        : <div className="flex flex-col -mx-1">{items.map((m) => <PredictionMini key={m.id} m={m} />)}</div>}
    </Panel>
  )
}

/** Old dashboard.yieldCurve -> curve points, used when /api/bonds is unavailable. */
function fallbackCurve(dash: Dash | null): YieldPoint[] {
  return (dash?.yieldCurve ?? []).map((p) => ({ tenor: p.tenor, current: p.yield, m1Ago: null, y1Ago: null, changeBps: p.change * 100 }))
}

function YieldCard({ dash }: { dash: Dash | null }) {
  const b = useApi<BondsResponse>(BONDS_PATH, 300000)
  const real = hasCurve(b.data?.curve)
  const curve = real ? b.data!.curve : fallbackCurve(dash)
  const usable = hasCurve(curve)
  const get = (t: string) => curve.find((p) => p.tenor === t)
  const s2s10 = real ? b.data!.spreads.s2s10 : null
  const t10 = get('10Y')?.current, t3m = get('3M')?.current
  const fbBps = t10 != null && t3m != null ? (t10 - t3m) * 100 : null
  const spread = s2s10 && s2s10.bps != null ? { label: '2s10s', bps: s2s10.bps, status: s2s10.status ?? classifySpread(s2s10.bps) } : fbBps != null ? { label: '3m10s', bps: fbBps, status: classifySpread(fbBps) } : null
  const hasM1 = curve.some((p) => p.m1Ago != null)
  return (
    <Panel
      title="Yield curve & key rates"
      stale={!!b.data?.stale}
      right={<Link to="/m" className="text-[11.5px] font-semibold hover:underline" style={{ color: '#38E1FF' }}>Macro →</Link>}
    >
      {(b.loading && !b.data && !dash) ? <Skel className="h-[200px]" /> : !usable ? <SectionError msg="Yield data unavailable" onRetry={b.reload} /> : (
        <>
          <div className="flex flex-wrap gap-1.5 mb-1.5">
            {['2Y', '10Y', '30Y'].filter((t) => get(t)?.current != null).map((t) => {
              const p = get(t)
              return (
                <div key={t} className="rounded-full px-2.5 py-1 flex items-baseline gap-1.5 text-[11.5px]" style={{ background: 'rgba(255,255,255,.05)', border: '1px solid rgba(255,255,255,.08)' }}>
                  <span className="text-white/50 font-semibold">{t}</span>
                  <span className="mv-num font-semibold">{fmtYield(p?.current)}</span>
                  <span className={`mv-num text-[10.5px] ${bpsClass(p?.changeBps)}`}>{fmtBps(p?.changeBps, true)}</span>
                </div>
              )
            })}
            {spread && (
              <div className="rounded-full px-2.5 py-1 flex items-center gap-1.5 text-[11.5px]" style={{ background: 'rgba(255,255,255,.05)', border: '1px solid rgba(255,255,255,.08)' }}>
                <span className="text-white/50 font-semibold">{spread.label}</span>
                <span className="mv-num font-semibold">{fmtBps(spread.bps, true)}</span>
                <SpreadPill status={spread.status} />
              </div>
            )}
          </div>
          <YieldCurveChart curve={curve} showM1={hasM1} height={150} compact />
          <div className="flex items-center justify-between gap-2 text-[10.5px] text-white/40 mt-0.5">
            <span className="flex items-center gap-2.5">
              <span className="inline-flex items-center gap-1"><i className="inline-block w-3 h-0.5" style={{ background: CURVE_COLORS.current }} />Now</span>
              {hasM1 && <span className="inline-flex items-center gap-1"><i className="inline-block w-3 border-t border-dashed border-white/60" />1M ago</span>}
            </span>
            <span className="mv-num">{real ? `as of ${b.data!.asOf}` : 'intraday (fallback)'}</span>
          </div>
        </>
      )}
    </Panel>
  )
}

function MacroCard({ dash }: { dash: Dash | null }) {
  const nav = useNavigate()
  const items = [
    { k: 'DXY', sym: 'DX-Y.NYB', v: dash?.macro.dxy }, { k: 'Bitcoin', sym: 'BTC-USD', v: dash?.macro.btc }, { k: 'VIX', sym: '^VIX', v: dash?.macro.vix },
  ]
  return (
    <Panel title="Macro" right={<Link to="/m" className="text-[11.5px] font-semibold hover:underline" style={{ color: '#38E1FF' }}>More →</Link>}>
      <div className="flex flex-col -mx-1">
        {items.map((m) => (
          <button key={m.k} onClick={() => nav(chartLink(m.sym))} className="mv-lift flex items-center gap-2 rounded-xl px-2 py-2 text-left cursor-pointer min-w-0">
            <div className="min-w-0 flex-1"><div className="text-[12.5px] font-semibold">{m.k}</div><div className="text-[10.5px] text-white/40">{symLabel(m.sym)}</div></div>
            {!dash ? <Skel className="h-8 w-28" /> : !m.v ? <span className="text-[12px] text-white/40">Unavailable</span> : (
              <>
                <Spark data={m.v.spark} changePct={m.v.quote.changePct} width={72} height={26} />
                <div className="text-right w-24"><div className="mv-num text-[13px] font-semibold">{fmtPrice(m.v.quote.price)}</div><Chg v={m.v.quote.changePct} className="text-[11px]" /></div>
              </>
            )}
          </button>
        ))}
      </div>
    </Panel>
  )
}

function Movers({ dash }: { dash: Dash | null }) {
  const [tab, setTab] = useState<'gainers' | 'losers' | 'active'>('gainers')
  const nav = useNavigate()
  const rows = dash?.movers?.[tab] ?? []
  return (
    <Panel title="Movers" right={<Segmented items={[{ id: 'gainers', label: 'Gainers' }, { id: 'losers', label: 'Losers' }, { id: 'active', label: 'Active' }] as const} value={tab} onChange={setTab} />}>
      {!dash ? <Skel className="h-[220px]" /> : rows.length === 0 ? <div className="text-[12.5px] text-white/40 p-2">No movers right now.</div> : (
        <div className="flex flex-col -mx-1">
          {rows.slice(0, 7).map((q) => (
            <button key={q.symbol} onClick={() => nav(chartLink(q.symbol))} className="mv-lift flex items-center gap-2.5 rounded-xl px-2 py-1.5 text-left cursor-pointer min-w-0">
              <Avatar symbol={q.symbol} size={26} />
              <div className="min-w-0 flex-1"><div className="text-[12.5px] font-semibold">{q.symbol}</div><div className="text-[10.5px] text-white/40 truncate">{q.name}</div></div>
              <div className="text-right"><div className="mv-num text-[12.5px]">{fmtPrice(q.price)}</div><Chg v={q.changePct} className="text-[11px]" /></div>
            </button>
          ))}
        </div>
      )}
    </Panel>
  )
}

function News() {
  const [scope, setScope] = useState<'market' | 'watchlist'>('market')
  const n = useApi<{ items: NewsItem[]; stale?: boolean }>(`/api/news?scope=${scope}`, 300000)
  const nav = useNavigate()
  const items = (n.data?.items ?? []).slice(0, 14)
  return (
    <Panel title="News" stale={!!n.data?.stale} right={<Segmented items={[{ id: 'market', label: 'All Market' }, { id: 'watchlist', label: 'My Watchlist' }] as const} value={scope} onChange={setScope} />}>
      {n.loading && !n.data ? <Skel className="h-48" /> : n.error && !n.data ? <SectionError msg={n.error} onRetry={n.reload} /> : items.length === 0 ? <div className="text-[12.5px] text-white/40 p-2">No headlines.</div> : (
        <div className="grid grid-cols-1 lg:grid-cols-2 lg:gap-x-6">
          {items.map((it) => (
            <article key={it.id} className="py-2 flex gap-3 border-b" style={{ borderColor: 'rgba(255,255,255,.05)' }}>
              <div className="min-w-0 flex-1">
                <a href={it.url} target="_blank" rel="noreferrer noopener" className="text-[13px] font-medium leading-snug block hover:text-[#38E1FF]">{it.title}</a>
                <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10.5px] text-white/40">
                  <span>{it.source}</span><span>·</span><span>{timeAgo(it.publishedAt)}</span>
                  {it.symbols.slice(0, 4).map((s) => (
                    <button key={s} onClick={() => nav(chartLink(s))} className="mv-num rounded-full px-1.5 py-px text-white/70 cursor-pointer hover:text-[#38E1FF]" style={{ background: 'rgba(255,255,255,.07)' }}>{s}</button>
                  ))}
                </div>
              </div>
              {it.imageUrl && <img src={it.imageUrl} alt="" loading="lazy" className="w-14 h-14 rounded-xl object-cover shrink-0" onError={(e) => { e.currentTarget.style.display = 'none' }} />}
            </article>
          ))}
        </div>
      )}
    </Panel>
  )
}

export function Dashboard() {
  const d = useApi<Dash>('/api/dashboard', 30000)
  const dash = d.data
  return (
    <div className="flex flex-col gap-2 min-w-0">
      {d.error && <div className="mv-panel px-3"><SectionError msg={dash ? `Showing cached data - ${d.error}` : `Backend unavailable - ${d.error}`} onRetry={d.reload} /></div>}
      <IndicesStrip dash={dash} />
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-2"><Hero dash={dash} /><Pulse /></div>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2"><YieldCard dash={dash} /><MacroCard dash={dash} /><Movers dash={dash} /></div>
      <News />
    </div>
  )
}
