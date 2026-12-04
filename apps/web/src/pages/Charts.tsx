import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import {
  AreaSeries, BarSeries, CandlestickSeries, ColorType, createChart, CrosshairMode, HistogramSeries, LineSeries, LineStyle,
  type IChartApi, type IPriceLine, type ISeriesApi, type MouseEventParams, type SeriesType, type UTCTimestamp,
} from 'lightweight-charts'
import { api, INTERVAL_RANGE, type Alert, type Candle, type Interval, type Quote } from '../lib/api'
import { useApp } from '../lib/AppContext'
import { useApi, useLocalStorage } from '../lib/hooks'
import { dirClass, fmtCompact, fmtPrice, fmtPct } from '../lib/format'
import { subscribeTicks, onLiveStatus, isLive } from '../lib/ws'
import {
  atr, bollinger, DEFAULT_INDICATORS, ema, heikinAshi, INDICATOR_LABEL, macd, rsi, sma, supertrend, vwap,
  type IndicatorInstance, type Series,
} from '../lib/indicators'
import { IndicatorManager } from '../components/IndicatorManager'
import { Avatar, ErrorNote, Pills, Skeleton } from '../components/ui'

const GAIN = '#00E676', LOSS = '#FF4D5E'
type ChartType = 'candles' | 'hollow' | 'area' | 'line' | 'bar' | 'heikin'
const TYPES: { id: ChartType; label: string }[] = [
  { id: 'candles', label: 'Candles' }, { id: 'hollow', label: 'Hollow' }, { id: 'area', label: 'Area' },
  { id: 'line', label: 'Line' }, { id: 'bar', label: 'Bars' }, { id: 'heikin', label: 'Heikin-Ashi' },
]
const TFS: { id: Interval; label: string; secs: number }[] = [
  { id: '1m', label: '1m', secs: 60 }, { id: '5m', label: '5m', secs: 300 }, { id: '15m', label: '15m', secs: 900 },
  { id: '1h', label: '1H', secs: 3600 }, { id: '4h', label: '4H', secs: 14400 }, { id: '1d', label: '1D', secs: 86400 },
  { id: '1w', label: '1W', secs: 604800 }, { id: '1mo', label: '1M', secs: 2592000 },
]
type Tool = 'none' | 'sr' | 'alert'
interface Legend { o?: number; h?: number; l?: number; c?: number; v?: number; extras: { label: string; color: string; value: number }[] }

const toLine = (times: number[], s: Series) => times.map((t, i) => (s[i] == null ? { time: t as UTCTimestamp } : { time: t as UTCTimestamp, value: s[i] as number }))

function cleanCandles(raw: Candle[]): Candle[] {
  const out: Candle[] = []
  for (const c of [...raw].sort((a, b) => a.t - b.t)) {
    if (c.c == null || c.o == null) continue
    if (out.length && out[out.length - 1].t === c.t) out[out.length - 1] = c; else out.push(c)
  }
  return out
}

export function Charts() {
  const { symbol } = useParams()
  const { watchlist } = useApp()
  if (!symbol) return <Navigate to={`/charts/${encodeURIComponent(watchlist[0] ?? 'AAPL')}`} replace />
  return <Studio key={symbol} symbol={decodeURIComponent(symbol)} />
}

function Studio({ symbol }: { symbol: string }) {
  const { setPeek, pushToast, addSymbol, watchlist } = useApp()
  const [interval, setIntervalV] = useLocalStorage<Interval>('ov.interval', '1d')
  const [ctype, setCtype] = useLocalStorage<ChartType>('ov.ctype', 'candles')
  const [inds, setIndsRaw] = useLocalStorage<IndicatorInstance[]>('ov.indicators', DEFAULT_INDICATORS)
  const [mgr, setMgr] = useState(false)
  const [tool, setTool] = useState<Tool>('none')
  const [sr, setSr] = useLocalStorage<number[]>(`ov.sr.${symbol}`, [])
  const [live, setLive] = useState(isLive())
  const [legend, setLegend] = useState<Legend | null>(null)
  const [built, setBuilt] = useState(0)
  const [ver, setVer] = useState(0)

  useEffect(() => { setPeek(symbol) }, [symbol, setPeek])
  useEffect(() => onLiveStatus(setLive), [])

  // Sync indicators with server prefs (best effort)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const setInds = useCallback((v: IndicatorInstance[]) => {
    setIndsRaw(v)
    clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => { api('/api/prefs/indicators', { method: 'PUT', json: { json: v } }).catch(() => undefined) }, 600)
  }, [setIndsRaw])
  useEffect(() => {
    api<unknown>('/api/prefs/indicators').then((r) => {
      const j = r && typeof r === 'object' && 'json' in (r as object) ? (r as { json: unknown }).json : r
      if (Array.isArray(j) && j.length && !localStorage.getItem('ov.indicators')) setIndsRaw(j as IndicatorInstance[])
    }).catch(() => undefined)
  }, [setIndsRaw])

  const quote = useApi<Quote>(`/api/quote/${encodeURIComponent(symbol)}`, 30000)
  const cd = useApi<{ candles: Candle[]; stale?: boolean }>(`/api/candles/${encodeURIComponent(symbol)}?interval=${interval}&range=${INTERVAL_RANGE[interval]}`, live ? 60000 : 15000)
  const alerts = useApi<{ alerts: Alert[] }>('/api/alerts')
  const symAlerts = useMemo(() => (alerts.data?.alerts ?? []).filter((a) => a.symbol === symbol && a.active && (a.type === 'price_above' || a.type === 'price_below') && a.threshold != null), [alerts.data, symbol])

  const candlesRef = useRef<Candle[]>([])
  const candles = useMemo(() => { const c = cleanCandles(cd.data?.candles ?? []); candlesRef.current = c; return c }, [cd.data])

  const el = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const mainRef = useRef<ISeriesApi<SeriesType> | null>(null)
  const volRef = useRef<ISeriesApi<'Histogram'> | null>(null)
  const toolRef = useRef<Tool>('none')
  toolRef.current = tool
  const extrasRef = useRef<{ label: string; color: string; series: ISeriesApi<SeriesType> }[]>([])
  const lastKey = useRef('')

  // Create chart once
  useEffect(() => {
    if (!el.current) return
    const chart = createChart(el.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: 'rgba(232,238,246,.55)', fontFamily: 'Inter', panes: { separatorColor: 'rgba(255,255,255,.08)', separatorHoverColor: 'rgba(56,225,255,.2)' }, attributionLogo: false },
      grid: { vertLines: { color: 'rgba(255,255,255,.03)' }, horzLines: { color: 'rgba(255,255,255,.04)' } },
      rightPriceScale: { borderColor: 'rgba(255,255,255,.08)' },
      timeScale: { borderColor: 'rgba(255,255,255,.08)', timeVisible: true, secondsVisible: false },
      crosshair: { mode: CrosshairMode.Normal },
    })
    chartRef.current = chart
    const onMove = (p: MouseEventParams) => {
      const main = mainRef.current
      if (!main) return
      if (!p.time || !p.point) { setLegend(null); return }
      const d = p.seriesData.get(main) as { open?: number; high?: number; low?: number; close?: number; value?: number } | undefined
      const t = p.time as number
      const bar = candlesRef.current.find((c) => c.t === t)
      const extras = extrasRef.current.flatMap((e) => { const v = (p.seriesData.get(e.series) as { value?: number } | undefined)?.value; return v == null ? [] : [{ label: e.label, color: e.color, value: v }] })
      setLegend({ o: d?.open ?? bar?.o ?? d?.value, h: d?.high ?? bar?.h, l: d?.low ?? bar?.l, c: d?.close ?? d?.value ?? bar?.c, v: bar?.v, extras })
    }
    const onClick = (p: MouseEventParams) => {
      const t = toolRef.current
      const main = mainRef.current
      if (t === 'none' || !main || !p.point) return
      const price = main.coordinateToPrice(p.point.y)
      if (price == null) return
      const val = Math.round((price as number) * 10000) / 10000
      if (t === 'sr') { setSr((prev) => [...prev, val]); setTool('none') }
      else {
        const last = candlesRef.current[candlesRef.current.length - 1]?.c ?? val
        const type = val >= last ? 'price_above' : 'price_below'
        api('/api/alerts', { method: 'POST', json: { symbol, type, threshold: val } })
          .then(() => { pushToast({ title: 'Alert created', body: `${symbol} ${type === 'price_above' ? '≥' : '≤'} ${fmtPrice(val)}`, tone: 'gain' }); alertsReloadRef.current() })
          .catch((e) => pushToast({ title: 'Alert failed', body: e instanceof Error ? e.message : 'error', tone: 'loss' }))
        setTool('none')
      }
    }
    chart.subscribeCrosshairMove(onMove)
    chart.subscribeClick(onClick)
    return () => { chart.unsubscribeCrosshairMove(onMove); chart.unsubscribeClick(onClick); chart.remove(); chartRef.current = null; mainRef.current = null }
  }, [symbol, pushToast, setSr])
  const alertsReloadRef = useRef(alerts.reload)
  alertsReloadRef.current = alerts.reload

  // Rebuild all series (main + indicators) when data/type/indicators change
  useEffect(() => {
    const chart = chartRef.current
    if (!chart || !candles.length) return
    const key = `${symbol}|${interval}`
    const range = key === lastKey.current ? chart.timeScale().getVisibleLogicalRange() : null
    for (const s of chart.panes().flatMap((p) => p.getSeries())) chart.removeSeries(s)
    while (chart.panes().length > 1) chart.removePane(chart.panes().length - 1)
    extrasRef.current = []
    volRef.current = null

    const bars = ctype === 'heikin' ? heikinAshi(candles) : candles
    const times = candles.map((c) => c.t)
    const closes = candles.map((c) => c.c)
    let main: ISeriesApi<SeriesType>
    if (ctype === 'area') {
      const up = closes[closes.length - 1] >= closes[0]
      main = chart.addSeries(AreaSeries, { lineColor: up ? GAIN : LOSS, topColor: up ? 'rgba(0,230,118,.28)' : 'rgba(255,77,94,.28)', bottomColor: 'rgba(0,0,0,0)', lineWidth: 2 })
      main.setData(candles.map((c) => ({ time: c.t as UTCTimestamp, value: c.c })))
    } else if (ctype === 'line') {
      main = chart.addSeries(LineSeries, { color: '#38E1FF', lineWidth: 2 })
      main.setData(candles.map((c) => ({ time: c.t as UTCTimestamp, value: c.c })))
    } else if (ctype === 'bar') {
      main = chart.addSeries(BarSeries, { upColor: GAIN, downColor: LOSS })
      main.setData(candles.map((c) => ({ time: c.t as UTCTimestamp, open: c.o, high: c.h, low: c.l, close: c.c })))
    } else {
      const hollow = ctype === 'hollow'
      main = chart.addSeries(CandlestickSeries, { upColor: hollow ? 'rgba(0,0,0,0)' : GAIN, downColor: LOSS, borderUpColor: GAIN, borderDownColor: LOSS, wickUpColor: GAIN, wickDownColor: LOSS })
      main.setData(bars.map((c) => ({ time: c.t as UTCTimestamp, open: c.o, high: c.h, low: c.l, close: c.c })))
    }
    mainRef.current = main

    const addExtra = (label: string, color: string, s: ISeriesApi<SeriesType>) => extrasRef.current.push({ label, color, series: s })
    const lineOpts = (color: string, w: 1 | 2 = 2) => ({ color, lineWidth: w, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false })
    let panes = 0
    const newPane = () => { const p = chart.addPane(); panes++; return p }

    for (const ind of inds) {
      if (!ind.visible) continue
      const name = `${INDICATOR_LABEL[ind.kind]}${ind.kind === 'vwap' ? '' : ' ' + ind.period}`
      switch (ind.kind) {
        case 'sma': case 'ema': {
          const s = chart.addSeries(LineSeries, lineOpts(ind.color))
          s.setData(toLine(times, (ind.kind === 'sma' ? sma : ema)(closes, ind.period))); addExtra(name, ind.color, s); break
        }
        case 'bb': {
          const b = bollinger(closes, ind.period, ind.period2 ?? 2)
          const u = chart.addSeries(LineSeries, lineOpts(ind.color, 1)); u.setData(toLine(times, b.upper))
          const l = chart.addSeries(LineSeries, lineOpts(ind.color, 1)); l.setData(toLine(times, b.lower))
          const m = chart.addSeries(LineSeries, { ...lineOpts(ind.color, 1), lineStyle: LineStyle.Dashed }); m.setData(toLine(times, b.mid))
          addExtra(`${name} upper`, ind.color, u); addExtra(`${name} lower`, ind.color, l); break
        }
        case 'vwap': {
          const s = chart.addSeries(LineSeries, lineOpts(ind.color)); s.setData(toLine(times, vwap(candles))); addExtra('VWAP', ind.color, s); break
        }
        case 'supertrend': {
          const st = supertrend(candles, ind.period, ind.period2 ?? 3)
          const s = chart.addSeries(LineSeries, lineOpts(ind.color))
          s.setData(times.map((t, i) => (st.line[i] == null ? { time: t as UTCTimestamp } : { time: t as UTCTimestamp, value: st.line[i] as number, color: st.dir[i] === 1 ? GAIN : LOSS })))
          addExtra(`Supertrend ${ind.period}`, ind.color, s); break
        }
        case 'volume': {
          const p = newPane()
          const h = p.addSeries(HistogramSeries, { priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false })
          h.setData(candles.map((c) => ({ time: c.t as UTCTimestamp, value: c.v, color: c.c >= c.o ? 'rgba(0,230,118,.55)' : 'rgba(255,77,94,.55)' })))
          const ma = p.addSeries(LineSeries, lineOpts(ind.color)); ma.setData(toLine(times, sma(candles.map((c) => c.v), ind.period)))
          volRef.current = h; break
        }
        case 'rsi': {
          const p = newPane()
          const s = p.addSeries(LineSeries, { ...lineOpts(ind.color), lastValueVisible: true }); s.setData(toLine(times, rsi(closes, ind.period)))
          s.createPriceLine({ price: 70, color: 'rgba(255,77,94,.5)', lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: false })
          s.createPriceLine({ price: 30, color: 'rgba(0,230,118,.5)', lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: false })
          addExtra(`RSI ${ind.period}`, ind.color, s); break
        }
        case 'macd': {
          const p = newPane()
          const m = macd(closes, ind.period, ind.period2 ?? 26, 9)
          const h = p.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false })
          h.setData(times.map((t, i) => (m.hist[i] == null ? { time: t as UTCTimestamp } : { time: t as UTCTimestamp, value: m.hist[i] as number, color: (m.hist[i] as number) >= 0 ? 'rgba(0,230,118,.6)' : 'rgba(255,77,94,.6)' })))
          const l = p.addSeries(LineSeries, lineOpts(ind.color)); l.setData(toLine(times, m.line))
          const sg = p.addSeries(LineSeries, lineOpts('#FFB84D')); sg.setData(toLine(times, m.signal))
          addExtra('MACD', ind.color, l); addExtra('Signal', '#FFB84D', sg); break
        }
        case 'atr': {
          const p = newPane()
          const s = p.addSeries(LineSeries, { ...lineOpts(ind.color), lastValueVisible: true }); s.setData(toLine(times, atr(candles, ind.period)))
          addExtra(`ATR ${ind.period}`, ind.color, s); break
        }
      }
    }
    const ps = chart.panes()
    if (ps.length > 1) { ps[0].setStretchFactor(Math.max(2, 5 - panes)); for (let i = 1; i < ps.length; i++) ps[i].setStretchFactor(1) }

    if (range) chart.timeScale().setVisibleLogicalRange(range)
    else { chart.timeScale().fitContent(); lastKey.current = key }
    setBuilt((n) => n + 1)
  }, [candles, ctype, inds, symbol, interval, ver])

  // Price lines: S/R + alert levels
  useEffect(() => {
    const s = mainRef.current
    if (!s) return
    const lines: IPriceLine[] = []
    for (const p of sr) lines.push(s.createPriceLine({ price: p, color: '#B388FF', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: 'S/R' }))
    for (const a of symAlerts) lines.push(s.createPriceLine({ price: a.threshold as number, color: '#FFB84D', lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: true, title: a.type === 'price_above' ? 'Alert ≥' : 'Alert ≤' }))
    return () => { for (const l of lines) { try { s.removePriceLine(l) } catch { /* series gone */ } } }
  }, [sr, symAlerts, built])

  // Reset when switching interval -> force fit
  useEffect(() => { lastKey.current = '' }, [interval])

  // Live ticks
  const tfSecs = TFS.find((t) => t.id === interval)?.secs ?? 86400
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const off = subscribeTicks([symbol], (tk) => {
      const arr = candlesRef.current
      const last = arr[arr.length - 1]
      const main = mainRef.current
      if (!last || !main) return
      let bar: Candle
      if (tk.ts >= last.t + tfSecs && interval !== '1mo') {
        bar = { t: last.t + Math.floor((tk.ts - last.t) / tfSecs) * tfSecs, o: tk.price, h: tk.price, l: tk.price, c: tk.price, v: tk.volume ?? 0 }
        arr.push(bar)
      } else {
        bar = { ...last, c: tk.price, h: Math.max(last.h, tk.price), l: Math.min(last.l, tk.price), v: last.v + (tk.volume ?? 0) }
        arr[arr.length - 1] = bar
      }
      if (ctype === 'area' || ctype === 'line') main.update({ time: bar.t as UTCTimestamp, value: bar.c } as never)
      else if (ctype !== 'heikin') main.update({ time: bar.t as UTCTimestamp, open: bar.o, high: bar.h, low: bar.l, close: bar.c } as never)
      if (!timer) timer = setTimeout(() => { timer = undefined; setVer((n) => n + 1) }, 3000)
    })
    return () => { off(); clearTimeout(timer) }
  }, [symbol, interval, tfSecs, ctype])

  const q = quote.data
  const lastC = candles[candles.length - 1]
  const shown: Legend = legend ?? { o: lastC?.o, h: lastC?.h, l: lastC?.l, c: lastC?.c, v: lastC?.v, extras: [] }
  const chg = shown.c != null && shown.o ? ((shown.c - shown.o) / shown.o) * 100 : null

  return (
    <div className="flex flex-col gap-3">
      <div className="glass-card !rounded-[28px] p-4 md:p-5">
        <div className="flex flex-wrap items-center gap-3 mb-3">
          <Avatar symbol={symbol} size={44} />
          <div className="min-w-0">
            <div className="flex items-baseline gap-2"><h1 className="text-xl font-semibold">{symbol}</h1>{q && <span className="text-[13px] text-white/45 truncate">{q.name}</span>}</div>
            {q && <div className="flex items-baseline gap-2"><span className="num text-2xl font-semibold">{fmtPrice(q.price)}</span><span className={`num text-[13px] ${dirClass(q.changePct)}`}>{fmtPct(q.changePct)}</span></div>}
          </div>
          <div className="flex-1" />
          <span className={`glass-pill px-3 py-1 text-[11px] flex items-center gap-2 ${live ? 'text-gain' : 'text-amber-400'}`}><span className="pulse-dot" /><span className="text-white/60">{live ? 'Live ticks' : 'Polling 15s'}</span></span>
          {!watchlist.includes(symbol) && <button className="btn" onClick={() => addSymbol(symbol)}>+ Watchlist</button>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Pills items={TFS.map((t) => ({ id: t.id, label: t.label }))} value={interval} onChange={setIntervalV} />
          <Pills items={TYPES} value={ctype} onChange={setCtype} />
          <button className="btn" onClick={() => setMgr(true)}>Indicators · {inds.filter((i) => i.visible).length}</button>
          <button className={`btn ${tool === 'sr' ? 'btn-accent' : ''}`} onClick={() => setTool(tool === 'sr' ? 'none' : 'sr')} title="Click chart to place a horizontal support/resistance line">S/R line</button>
          <button className={`btn ${tool === 'alert' ? 'btn-accent' : ''}`} onClick={() => setTool(tool === 'alert' ? 'none' : 'alert')} title="Click chart to set a price alert">Alert line</button>
          {sr.length > 0 && <button className="btn" onClick={() => setSr([])}>Clear lines ({sr.length})</button>}
        </div>
        {tool !== 'none' && <div className="text-[12px] text-accent mt-2">Click on the chart to place a {tool === 'sr' ? 'support/resistance line' : 'price alert'}.</div>}
      </div>

      <div className="glass-card !rounded-[28px] p-3 relative">
        <div className="absolute top-4 left-5 z-10 pointer-events-none text-[12px] num flex flex-wrap gap-x-3 gap-y-0.5 max-w-[85%]">
          <span className="text-white/50">O <span className={dirClass(chg)}>{fmtPrice(shown.o)}</span></span>
          <span className="text-white/50">H <span className={dirClass(chg)}>{fmtPrice(shown.h)}</span></span>
          <span className="text-white/50">L <span className={dirClass(chg)}>{fmtPrice(shown.l)}</span></span>
          <span className="text-white/50">C <span className={dirClass(chg)}>{fmtPrice(shown.c)}</span></span>
          <span className={dirClass(chg)}>{fmtPct(chg)}</span>
          <span className="text-white/50">Vol <span className="text-white/80">{fmtCompact(shown.v)}</span></span>
          {shown.extras.map((e) => <span key={e.label} style={{ color: e.color }}>{e.label} {fmtPrice(e.value)}</span>)}
        </div>
        <div ref={el} className="w-full h-[calc(100vh-290px)] min-h-[460px]" style={{ cursor: tool === 'none' ? undefined : 'crosshair' }} />
        {candles.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center p-6">
            {cd.loading ? <Skeleton className="absolute inset-3" /> : <div className="glass-card"><ErrorNote msg={cd.error ?? 'No candle data for this symbol/timeframe.'} onRetry={cd.reload} /></div>}
          </div>
        )}
        {cd.data?.stale && <span className="absolute top-3 right-5 text-[11px] text-amber-400">stale data</span>}
        {cd.error && candles.length > 0 && <span className="absolute top-3 right-5 text-[11px] text-loss">refresh failed</span>}
      </div>

      {(sr.length > 0 || symAlerts.length > 0) && (
        <div className="flex flex-wrap gap-2">
          {sr.map((p, i) => <button key={`s${i}`} className="btn !py-1 num" style={{ color: '#B388FF' }} onClick={() => setSr(sr.filter((_, j) => j !== i))}>S/R {fmtPrice(p)} ✕</button>)}
          {symAlerts.map((a) => <button key={a.id} className="btn !py-1 num" style={{ color: '#FFB84D' }} onClick={() => api(`/api/alerts/${a.id}`, { method: 'DELETE' }).then(() => alerts.reload()).catch(() => undefined)}>Alert {a.type === 'price_above' ? '≥' : '≤'} {fmtPrice(a.threshold)} ✕</button>)}
        </div>
      )}
      {mgr && <IndicatorManager value={inds} onChange={setInds} onClose={() => setMgr(false)} />}
    </div>
  )
}
