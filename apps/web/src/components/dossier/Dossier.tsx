import { useCallback, useEffect, useMemo, useState } from 'react'
import { useMatch, useNavigate } from 'react-router-dom'
import { api, type Quote } from '../../lib/api'
import { useApp } from '../../lib/AppContext'
import { prefetchDossier, useDossier, useSymbolQuote } from '../../lib/dossierData'
import { fmtSignedNum, sessionInfo, shortExchange, splitPrice } from '../../lib/dossierLogic'
import { fmtPrice } from '../../lib/format'
import { useFlash, useProfile } from '../../lib/hooks'
import { subscribeTicks } from '../../lib/ws'
import { TickerLogo } from '../TickerLogo'
import { Skeleton } from '../ui'
import { IcAlert, IcChartLine, IcCompare, IcStar } from './dIcons'
import { AnalystSection, NewsSection, PerformanceSection, SeasonalsSection, StatsSection, TechnicalsSection, VolumeSection } from './Sections'
import { cv, IconBtn, Section, useDismiss } from './parts'

/** Live price for `symbol`: quote (batch or per-symbol) overlaid with WS ticks. */
function useLiveQuote(symbol: string): Quote | null {
  const { quotes } = useApp()
  const own = useSymbolQuote(symbol).data
  const [tick, setTick] = useState<{ symbol: string; price: number } | null>(null)
  useEffect(() => subscribeTicks([symbol], (t) => setTick({ symbol: t.symbol, price: t.price })), [symbol])
  const base = quotes[symbol] ?? (own && own.symbol.toUpperCase() === symbol ? own : null)
  return useMemo(() => {
    if (!base) return null
    const full = own && own.symbol.toUpperCase() === symbol ? own : null
    const q = { ...(full ?? {}), ...base, marketState: full?.marketState ?? base.marketState } as Quote
    if (tick && tick.symbol === symbol && q.prevClose) return { ...q, price: tick.price, change: tick.price - q.prevClose, changePct: ((tick.price - q.prevClose) / q.prevClose) * 100 }
    return q
  }, [base, own, tick, symbol])
}

function AlertMenu({ symbol, price }: { symbol: string; price: number | null }) {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const ref = useDismiss(open, close)
  const { pushToast } = useApp()
  const create = async (type: 'price_above' | 'price_below') => {
    setOpen(false)
    if (price == null) { pushToast({ title: 'No price yet', body: 'Waiting for a quote.', tone: 'loss' }); return }
    try {
      await api('/api/alerts', { method: 'POST', json: { symbol, type, threshold: price } })
      pushToast({ title: `Alert set · ${symbol}`, body: `${type === 'price_above' ? 'Above' : 'Below'} ${fmtPrice(price)}`, tone: 'gain' })
    } catch (e) { pushToast({ title: 'Could not create alert', body: e instanceof Error ? e.message : 'error', tone: 'loss' }) }
  }
  return (
    <div ref={ref} className="relative">
      <IconBtn label="Create alert at current price" onClick={() => setOpen(!open)} active={open}><IcAlert /></IconBtn>
      {open && (
        <div className="popover pop-in absolute right-0 top-full mt-1 z-30 w-[176px] p-1 text-[12.5px]" role="menu">
          <button role="menuitem" className="w-full text-left px-2.5 py-1.5 rounded-md hover:bg-hover/[.07]" onClick={() => void create('price_above')}>Alert above <span className="num">{fmtPrice(price)}</span></button>
          <button role="menuitem" className="w-full text-left px-2.5 py-1.5 rounded-md hover:bg-hover/[.07]" onClick={() => void create('price_below')}>Alert below <span className="num">{fmtPrice(price)}</span></button>
        </div>
      )}
    </div>
  )
}

function Header({ symbol }: { symbol: string }) {
  const { watchlist, addSymbol, removeSymbol } = useApp()
  const nav = useNavigate()
  const onChart = useMatch('/c/:symbol')
  const routeSym = (() => { const p = onChart?.params.symbol; if (!p) return null; try { return decodeURIComponent(p).toUpperCase() } catch { return p.toUpperCase() } })()
  const q = useLiveQuote(symbol)
  const d = useDossier(symbol).data
  const profile = useProfile(symbol)
  const flash = useFlash(q?.price)
  const name = d?.name ?? profile?.name ?? q?.name ?? null
  const exchange = shortExchange(d?.exchange ?? profile?.exchange)
  const sector = d?.sector ?? profile?.sector ?? q?.sector
  const industry = d?.industry ?? profile?.industry ?? q?.industry
  const crumb = [sector, industry && industry !== sector ? industry : null].filter(Boolean).join('  ›  ')
  const { whole, dec } = splitPrice(q?.price)
  const up = (q?.change ?? 0) >= 0
  const sess = sessionInfo(q?.marketState)
  const inList = watchlist.includes(symbol)
  const dot = sess.tone === 'open' ? cv('gain') : sess.tone === 'ext' ? cv('amber') : cv('ink-3')

  return (
    <Section>
      <div className="flex items-center gap-3">
        <TickerLogo symbol={symbol} name={name} size={40} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-[17px] font-bold leading-none tracking-tight text-ink">{symbol.replace('-USD', '')}</span>
            {exchange && <span className="border border-line rounded-[4px] px-1.5 text-[10px] leading-[16px] uppercase tracking-wide text-ink-3">{exchange}</span>}
          </div>
          <div className="text-[12.5px] text-ink-2 truncate mt-1">{name ?? <Skeleton className="h-3 w-32 inline-block" />}</div>
        </div>
      </div>
      {crumb && <div className="mt-2 text-[11.5px] text-ink-3 truncate">{crumb}</div>}

      <div className="mt-3.5">
        {q ? (
          <div className={`inline-flex items-baseline rounded ${flash}`}>
            <span className="num text-[30px] leading-none font-medium text-ink">{whole}</span>
            <span className="num text-[30px] leading-none font-bold text-ink">{dec}</span>
          </div>
        ) : <Skeleton className="h-[30px] w-36" />}
        {q && (
          <div className={`num mt-1.5 text-[13px] ${up ? 'text-gain' : 'text-loss'}`}>
            {fmtSignedNum(q.change, q.price >= 1 ? 2 : 4)} <span className="ml-1">({q.changePct > 0 ? '+' : ''}{q.changePct.toFixed(2)}%)</span>
          </div>
        )}
      </div>

      <div className="mt-3 flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11.5px] text-ink-2">
          <span className="w-[6px] h-[6px] rounded-full" style={{ background: dot }} />{q ? sess.label : '—'}
        </span>
        <div className="flex items-center -mr-1.5">
          {routeSym !== symbol && <IconBtn label="Open full chart" onClick={() => nav(`/c/${encodeURIComponent(symbol)}`)}><IcChartLine /></IconBtn>}
          <AlertMenu symbol={symbol} price={q?.price ?? null} />
          <IconBtn label="Add to compare" onClick={() => window.dispatchEvent(new CustomEvent('ov:comps', { detail: { symbols: [symbol] } }))}><IcCompare /></IconBtn>
          <IconBtn label={inList ? 'Remove from watchlist' : 'Add to watchlist'} active={inList} onClick={() => (inList ? removeSymbol(symbol) : addSymbol(symbol))}><IcStar filled={inList} /></IconBtn>
        </div>
      </div>
    </Section>
  )
}

/** Company dossier. `panel` = single narrow column for the right dock; `page` = wider two-column layout. */
export function Dossier({ symbol, variant = 'panel' }: { symbol: string; variant?: 'panel' | 'page' }) {
  const sym = symbol.toUpperCase()
  const { watchlist } = useApp()
  const ds = useDossier(sym)
  const q = useLiveQuote(sym)
  const d = ds.data && ds.data.symbol.toUpperCase() === sym ? ds.data : undefined
  const loading = ds.loading
  const failed = !d && !!ds.error && !ds.loading

  // warm neighbours so ↑/↓ scrubbing is instant
  useEffect(() => {
    if (!d) return
    const i = watchlist.indexOf(sym)
    if (i < 0) return
    const t = setTimeout(() => { for (const n of [watchlist[i + 1], watchlist[i - 1]]) if (n) prefetchDossier(n) }, 250)
    return () => clearTimeout(t)
  }, [d, sym, watchlist])

  const unavailable = failed ? (
    <div className="px-4 py-3 text-[12px] text-ink-3 border-t border-line">Company details unavailable. <button className="text-ink-2 hover:text-ink underline underline-offset-2" onClick={ds.reload}>Retry</button></div>
  ) : null

  const volume = <VolumeSection volume={q?.volume} avg={d?.stats.avgVolume30d ?? q?.avgVolume30d} />
  const news = <NewsSection news={d?.news} loading={loading} />
  const stats = <StatsSection d={d} price={q?.price} marketCap={q?.marketCap} loading={loading} />
  const perf = <PerformanceSection perf={d?.performance} loading={loading} />
  const seas = <SeasonalsSection d={d} loading={loading} />
  const tech = <TechnicalsSection t={d ? d.technicals : undefined} loading={loading} />
  const analyst = <AnalystSection a={d ? d.analyst : undefined} price={q?.price} loading={loading} />

  if (variant === 'page') {
    return (
      <div data-dossier={sym}>
        <Header symbol={sym} />
        {unavailable}
        <div className="md:grid md:grid-cols-2 md:divide-x md:divide-[var(--line)] border-t border-line">
          <div>{volume}{news}{stats}</div>
          <div>{perf}{seas}{tech}{analyst}</div>
        </div>
      </div>
    )
  }
  return (
    <div data-dossier={sym}>
      <Header symbol={sym} />
      {unavailable}
      {volume}{news}{stats}{perf}{seas}{tech}{analyst}
    </div>
  )
}
export default Dossier
