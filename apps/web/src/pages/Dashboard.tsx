import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type { Candle, Dashboard as Dash, NewsItem, Quote } from '../lib/api'
import { BONDS_PATH, predictionsPath, type BondsResponse, type PredictionMarket, type PredictionsResponse, type YieldPoint } from '../lib/apiV2'
import { useApp } from '../lib/AppContext'
import { useApi } from '../lib/hooks'
import { fmtPrice, fmtSigned, symLabel, timeAgo } from '../lib/format'
import { selectSymbol } from '../lib/selectSymbol'
import { HeroChart, type HeroHover } from '../components/HeroChart'
import { TickerLogo } from '../components/TickerLogo'
import { Chg, Spark } from '../components/macro/Spark'
import { Empty, Section, SectionError, SeeAll, Skel, Tabs } from '../components/macro/Panel'
import { PredictionMini } from '../components/odds/PredictionCard'
import { byVolumeDesc, limitPerKey } from '../components/odds/oddsUtil'
import { YieldCurveChart, CURVE_COLORS } from '../components/bonds/YieldCurveChart'
import { SpreadPill } from '../components/bonds/SpreadPill'
import { bpsClass, classifySpread, fmtBps, fmtYield, hasCurve } from '../components/bonds/curveUtil'
import { CorporateBonds } from '../components/bonds/CorporateBonds'
import { EventRadar } from '../components/events/EventRadar'
import { SectorHeatmap } from '../components/heatmap/SectorHeatmap'

const HERO = [
  { id: '^GSPC', label: 'S&P 500' }, { id: '^NDX', label: 'Nasdaq 100' }, { id: '^FTSE', label: 'FTSE 100' },
  { id: 'BTC-USD', label: 'Bitcoin' }, { id: 'DX-Y.NYB', label: 'DXY' },
] as const
const TF = { '1D': ['5m', '1d'], '1W': ['15m', '5d'], '1M': ['1d', '1mo'], '6M': ['1d', '6mo'], '1Y': ['1d', '1y'] } as const
type TFKey = keyof typeof TF
const TF_ITEMS = (Object.keys(TF) as TFKey[]).map((k) => ({ id: k, label: k }))
const chartLink = (s: string) => `/c/${encodeURIComponent(s)}`

function heroQuote(dash: Dash | null, sym: string): Quote | undefined {
  return dash?.indices.find((i) => i.symbol === sym)?.quote ?? (sym === 'BTC-USD' ? dash?.macro.btc?.quote : sym === 'DX-Y.NYB' ? dash?.macro.dxy?.quote : undefined)
}

function fmtHoverTime(t: number, intraday: boolean): string {
  const d = new Date(t * 1000)
  return intraday ? d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

function Hero({ dash, sym, setSym }: { dash: Dash | null; sym: string; setSym: (s: string) => void }) {
  const [tf, setTf] = useState<TFKey>('1D')
  const [hover, setHover] = useState<HeroHover | null>(null)
  const [interval, range] = TF[tf]
  const c = useApi<{ candles: Candle[] }>(`/api/candles/${encodeURIComponent(sym)}?interval=${interval}&range=${range}`, 60000)
  const known = HERO.find((h) => h.id === sym)
  const label = known?.label ?? dash?.indices.find((i) => i.symbol === sym)?.name ?? symLabel(sym)
  const candles = c.data?.candles ?? []
  const quote = heroQuote(dash, sym)
  const intraday = tf === '1D' || tf === '1W'
  const first = candles[0]?.c, last = candles[candles.length - 1]?.c
  const price = hover?.price ?? quote?.price ?? last
  const base = hover ? first : tf === '1D' && quote ? quote.prevClose : first
  const chgAbs = price != null && base ? price - base : null
  const chgPct = price != null && base ? ((price - base) / base) * 100 : null
  const tabs = known ? HERO.map((h) => ({ id: h.id as string, label: h.label })) : [...HERO.map((h) => ({ id: h.id as string, label: h.label })), { id: sym, label }]
  return (
    <Section>
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <Tabs items={tabs} value={sym} onChange={(s) => { setSym(s); setHover(null) }} label="Chart instrument" />
        <Link to={chartLink(sym)} className="ed-link">Open chart <span aria-hidden>→</span></Link>
      </div>
      <div className="pt-4">
        <div className="mv-label">{label} <span className="normal-case tracking-normal font-medium ml-1">{symLabel(sym)}</span></div>
        <div className="flex items-baseline flex-wrap gap-x-4 gap-y-1 mt-1.5">
          <span className="mv-num font-semibold leading-none text-[38px] sm:text-[46px] tracking-[-.04em] text-ink">{fmtPrice(price)}</span>
          <span className="flex items-baseline gap-2">
            <span className={`mv-num text-[16px] sm:text-[18px] font-medium ${chgPct == null || chgPct === 0 ? 'text-ink-3' : chgPct > 0 ? 'text-gain' : 'text-loss'}`}>{chgAbs == null ? '' : fmtSigned(chgAbs)}</span>
            <Chg v={chgPct} className="text-[16px] sm:text-[18px] font-medium" />
          </span>
        </div>
        <div className="text-[11.5px] text-ink-3 mv-num mt-1.5 h-4">{hover ? fmtHoverTime(hover.time, intraday) : tf === '1D' ? 'Today' : `Past ${tf === '1W' ? 'week' : tf === '1M' ? 'month' : tf === '6M' ? '6 months' : 'year'}`}</div>
      </div>
      <div className="h-[280px] md:h-[340px] relative mt-2">
        {candles.length > 0 ? <HeroChart candles={candles} intraday={intraday} baseline={tf === '1D' ? quote?.prevClose : null} onHover={setHover} />
          : c.loading ? <Skel className="absolute inset-0" /> : <SectionError msg={c.error ?? 'No chart data'} onRetry={c.reload} />}
      </div>
      <div className="flex justify-end pt-2"><Tabs size="sm" items={TF_ITEMS} value={tf} onChange={setTf} label="Range" /></div>
    </Section>
  )
}

function IndicesColumn({ dash, sym, setSym }: { dash: Dash | null; sym: string; setSym: (s: string) => void }) {
  return (
    <Section title="Indices">
      {!dash ? <div className="flex flex-col gap-2 pt-2">{Array.from({ length: 8 }, (_, i) => <Skel key={i} className="h-[40px]" />)}</div>
        : dash.indices.length === 0 ? <Empty>No index data yet.</Empty> : (
          <div className="ed-idx ed-rows">
            {dash.indices.map((i) => (
              <button key={i.symbol} type="button" aria-current={sym === i.symbol} onClick={() => { setSym(i.symbol); selectSymbol(i.symbol) }} className="ed-row" title={`${i.name} (${symLabel(i.symbol)})`}>
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium text-ink truncate leading-tight">{i.name}</div>
                  <div className="text-[10.5px] text-ink-3 mv-num mt-0.5">{symLabel(i.symbol)}</div>
                </div>
                <div className="text-right shrink-0">
                  <div className="mv-num text-[13px] font-semibold leading-tight">{fmtPrice(i.quote.price)}</div>
                  <Chg v={i.quote.changePct} className="text-[11.5px]" />
                </div>
              </button>
            ))}
          </div>
        )}
    </Section>
  )
}

function MacroStrip({ dash }: { dash: Dash | null }) {
  const items = [
    { k: 'US Dollar', sym: 'DX-Y.NYB', v: dash?.macro.dxy }, { k: 'VIX', sym: '^VIX', v: dash?.macro.vix }, { k: 'Bitcoin', sym: 'BTC-USD', v: dash?.macro.btc },
  ]
  return (
    <div className="ed-strip border-y border-line">
      {items.map((m) => (
        <button key={m.k} type="button" onClick={() => selectSymbol(m.sym)} className="text-left px-3 sm:px-5 first:pl-0 py-3.5 min-w-0 cursor-pointer hover:bg-hover/[.04] transition-colors flex items-center gap-4">
          <div className="min-w-0 flex-1">
            <div className="mv-label truncate">{m.k}</div>
            {!dash ? <Skel className="h-6 w-24 mt-1" /> : !m.v ? <div className="text-[12px] text-ink-3 mt-1">Unavailable</div> : (
              <div className="flex items-baseline gap-2 mt-0.5 flex-wrap">
                <span className="mv-num text-[20px] sm:text-[22px] font-semibold tracking-[-.03em]">{fmtPrice(m.v.quote.price)}</span>
                <Chg v={m.v.quote.changePct} className="text-[12px]" />
              </div>
            )}
          </div>
          {m.v && <span className="hidden sm:block"><Spark data={m.v.spark} changePct={m.v.quote.changePct} width={64} height={28} area={false} /></span>}
        </button>
      ))}
    </div>
  )
}

function MoversPanel({ dash }: { dash: Dash | null }) {
  const [mode, setMode] = useState<'movers' | 'heatmap'>('movers')
  const [tab, setTab] = useState<'gainers' | 'losers' | 'active'>('gainers')
  const rows = dash?.movers?.[tab] ?? []
  return (
    <Section
      title={<Tabs size="lg" items={[{ id: 'movers', label: 'Movers' }, { id: 'heatmap', label: 'Heatmap' }] as const} value={mode} onChange={setMode} label="View" className="!-mb-2 !gap-5 [&_.ed-tab]:!text-[11px] [&_.ed-tab]:!font-semibold [&_.ed-tab]:!tracking-[.12em] [&_.ed-tab]:!uppercase" />}
      right={mode === 'movers' ? <Tabs size="sm" items={[{ id: 'gainers', label: 'Gainers' }, { id: 'losers', label: 'Losers' }, { id: 'active', label: 'Active' }] as const} value={tab} onChange={setTab} label="Movers list" /> : undefined}
    >
      {mode === 'heatmap' ? <div className="pt-3"><SectorHeatmap onSelect={selectSymbol} height={372} /></div>
        : !dash ? <div className="flex flex-col gap-2 pt-2">{Array.from({ length: 7 }, (_, i) => <Skel key={i} className="h-[40px]" />)}</div>
        : rows.length === 0 ? <Empty>No movers right now.</Empty> : (
          <div className="ed-rows">
            {rows.slice(0, 8).map((q) => (
              <button key={q.symbol} type="button" onClick={() => selectSymbol(q.symbol)} className="ed-row !py-[7px]">
                <TickerLogo symbol={q.symbol} name={q.name} size={28} />
                <div className="min-w-0 flex-1"><div className="text-[13px] font-semibold leading-tight">{q.symbol}</div><div className="text-[11.5px] text-ink-3 truncate">{q.name}</div></div>
                <div className="text-right shrink-0"><div className="mv-num text-[13px] font-medium">{fmtPrice(q.price)}</div><Chg v={q.changePct} className="text-[11.5px]" /></div>
              </button>
            ))}
          </div>
        )}
    </Section>
  )
}

/** Old dashboard.yieldCurve -> curve points, used when /api/bonds is unavailable. */
function fallbackCurve(dash: Dash | null): YieldPoint[] {
  return (dash?.yieldCurve ?? []).map((p) => ({ tenor: p.tenor, current: p.yield, m1Ago: null, y1Ago: null, changeBps: p.change * 100 }))
}

function YieldModule({ dash }: { dash: Dash | null }) {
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
    <Section title="Yield curve & key rates" right={<SeeAll to="/m">Macro</SeeAll>}>
      {(b.loading && !b.data && !dash) ? <Skel className="h-[230px] mt-3" /> : !usable ? <SectionError msg="Yield data unavailable" onRetry={b.reload} /> : (
        <>
          <div className="grid grid-cols-4 gap-3 pt-3 pb-2">
            {['2Y', '10Y', '30Y'].filter((t) => get(t)?.current != null).map((t) => {
              const p = get(t)
              return (
                <div key={t} className="min-w-0">
                  <div className="mv-label">{t}</div>
                  <div className="mv-num text-[19px] font-semibold tracking-[-.03em] leading-tight">{fmtYield(p?.current)}</div>
                  <div className={`mv-num text-[11px] ${bpsClass(p?.changeBps)}`}>{fmtBps(p?.changeBps, true)}</div>
                </div>
              )
            })}
            {spread && (
              <div className="min-w-0">
                <div className="mv-label">{spread.label}</div>
                <div className="mv-num text-[19px] font-semibold tracking-[-.03em] leading-tight">{fmtBps(spread.bps)}<span className="text-[11px] text-ink-3 font-normal"> bps</span></div>
                <SpreadPill status={spread.status} />
              </div>
            )}
          </div>
          <YieldCurveChart curve={curve} showM1={hasM1} height={206} compact />
          <div className="flex items-center justify-between gap-2 text-[11px] text-ink-3 mt-1">
            <span className="flex items-center gap-4">
              <span className="inline-flex items-center gap-1.5"><i className="inline-block w-3 h-0.5" style={{ background: CURVE_COLORS.current }} />Now</span>
              {hasM1 && <span className="inline-flex items-center gap-1.5"><i className="inline-block w-3 border-t border-dashed" style={{ borderColor: CURVE_COLORS.m1Ago }} />1M ago</span>}
            </span>
            <span className="mv-num">{real ? `as of ${b.data!.asOf}` : 'intraday'}</span>
          </div>
        </>
      )}
    </Section>
  )
}

function Pulse() {
  const macro = useApi<PredictionsResponse>(predictionsPath('macro', undefined, 12), 180000)
  const fin = useApi<PredictionsResponse>(predictionsPath('finance', undefined, 12), 180000)
  const items = useMemo(() => {
    const seen = new Set<string>(), out: PredictionMarket[] = []
    for (const m of [...(macro.data?.items ?? []), ...(fin.data?.items ?? [])]) if (!seen.has(m.id)) { seen.add(m.id); out.push(m) }
    return limitPerKey(out.sort(byVolumeDesc), (m) => m.url, 2).slice(0, 5)
  }, [macro.data, fin.data])
  const loading = (macro.loading && !macro.data) || (fin.loading && !fin.data)
  const failed = !macro.data && !fin.data && !!(macro.error || fin.error)
  return (
    <Section title="Prediction markets pulse" right={<SeeAll to="/m#odds">See all</SeeAll>}>
      {loading && items.length === 0 ? <div className="flex flex-col gap-2 pt-2">{Array.from({ length: 5 }, (_, i) => <Skel key={i} className="h-[62px]" />)}</div>
        : failed ? <SectionError msg="Odds unavailable" onRetry={() => { macro.reload(); fin.reload() }} />
        : items.length === 0 ? <Empty>No prediction markets right now.</Empty>
        : <div className="ed-rows">{items.map((m) => <PredictionMini key={m.id} m={m} />)}</div>}
    </Section>
  )
}

function News() {
  const [scope, setScope] = useState<'market' | 'watchlist'>('market')
  const n = useApi<{ items: NewsItem[] }>(`/api/news?scope=${scope}`, 300000)
  const items = (n.data?.items ?? []).slice(0, 12)
  return (
    <Section title="Latest news" right={<Tabs size="sm" items={[{ id: 'market', label: 'All market' }, { id: 'watchlist', label: 'My watchlist' }] as const} value={scope} onChange={setScope} label="News scope" />}>
      {n.loading && !n.data ? <div className="flex flex-col gap-3 pt-3">{Array.from({ length: 6 }, (_, i) => <Skel key={i} className="h-[40px]" />)}</div>
        : n.error && !n.data ? <SectionError msg={n.error} onRetry={n.reload} />
        : items.length === 0 ? <Empty>No headlines.</Empty> : (
          <div className="grid grid-cols-1 lg:grid-cols-2 lg:gap-x-10">
            {items.map((it) => (
              <article key={it.id} className="py-3 border-b border-line min-w-0">
                <a href={it.url} target="_blank" rel="noreferrer noopener" className="text-[13.5px] font-medium leading-snug text-ink block hover:text-accent transition-colors line-clamp-3">{it.title}</a>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1.5 text-[11px] text-ink-3">
                  <span>{it.source}</span><span aria-hidden>·</span><span>{timeAgo(it.publishedAt)}</span>
                  {it.symbols.slice(0, 3).map((s) => <button key={s} type="button" onClick={() => selectSymbol(s)} className="mv-num font-semibold text-ink-2 hover:text-accent cursor-pointer">{symLabel(s)}</button>)}
                </div>
              </article>
            ))}
          </div>
        )}
    </Section>
  )
}

export function Dashboard() {
  const d = useApi<Dash>('/api/dashboard', 30000)
  const dash = d.data
  const { watchlist } = useApp()
  const [sym, setSym] = useState<string>('^GSPC')
  return (
    <div className="ed-page pb-10">
      {d.error && <div className="text-[12.5px] text-ink-3 pb-4 flex gap-3">{dash ? `Showing the last loaded data. ${d.error}` : `Backend unavailable. ${d.error}`}<button type="button" className="mv-btn" onClick={d.reload}>Retry</button></div>}
      <div className="ed-grid">
        <div className="ed-m ed-w9"><Hero dash={dash} sym={sym} setSym={setSym} /></div>
        <div className="ed-m ed-w3 ed-first"><IndicesColumn dash={dash} sym={sym} setSym={setSym} /></div>
        <div className="ed-m ed-w12"><MacroStrip dash={dash} /></div>
        <div className="ed-m ed-w7"><MoversPanel dash={dash} /></div>
        <div className="ed-m ed-w5"><YieldModule dash={dash} /></div>
        <div className="ed-m ed-w5"><CorporateBonds variant="compact" /></div>
        <div className="ed-m ed-w7"><Pulse /></div>
        <div className="ed-m ed-w4"><EventRadar symbols={watchlist} compact /></div>
        <div className="ed-m ed-w8"><News /></div>
      </div>
    </div>
  )
}
