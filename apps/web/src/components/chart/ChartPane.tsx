import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from 'react'
import {
  createChart, LineSeries, LineStyle, PriceScaleMode,
  type IChartApi, type IPriceLine, type ISeriesApi, type MouseEventParams, type SeriesType, type UTCTimestamp,
} from 'lightweight-charts'
import type { Alert } from '../../lib/api'
import { P, type CandleV4 as Candle, type ResearchResponse } from '../../lib/apiV4'
import { useApi } from '../../lib/hooks'
import { Freshness } from '../Freshness'
import { useCandles } from '../../lib/chart/useCandles'
import { subscribeTicks } from '../../lib/ws'
import { comparePath, type CompareResponse } from '../../lib/apiV2'
import type { IndicatorInstance } from '../../lib/indicators'
import type { ScaleMode } from '../../lib/chartPrefs'
import { compareChangePct, rebaseCompare } from '../../lib/chart/compare'
import { alertColor, chartOptionsFromPalette, compareColorFor, installDevThemeSwitcher, isTransparent, targetColors, useThemePalette } from '../../lib/chart/chartTheme'
import { createIndicator, destroyIndicators, indicatorColorsKey, indicatorsKey, layoutPanes, type IndicatorHandle, type LegendItem } from '../../lib/chart/indicatorSeries'
import { intervalDef, isDailyPlus, supportsExtended, type ChartInterval, type ChartType } from '../../lib/chart/intervals'
import { TargetsPrimitive } from '../../lib/chart/primitives'
import { targetLines } from '../../lib/chart/priceTargets'
import { DEFAULT_VISIBLE_BARS, fetchRangeFor, rangeWindow, type RangeId } from '../../lib/chart/ranges'
import { resampleClosesForInterval, resampleForInterval } from '../../lib/chart/resample'
import { applyMainSeriesTheme, cleanCandles, createMainSeries, toMainData } from '../../lib/chart/series'
import type { SyncBus } from '../../lib/chart/syncBus'
import { formatAxisTime, formatCrosshairTime, type TzId } from '../../lib/chart/tz'
import { Legend, type CompareChip, type LegendExtra } from './Legend'

export interface ChartPaneHandle {
  /** Canvas of the chart (no HTML overlays) or null if not ready. */
  screenshot: () => HTMLCanvasElement | null
  /** Re-enable price autoscale and fit all bars. */
  fit: () => void
  /** Turn price auto-scaling on/off (off = the user's manual price range is kept). */
  setAutoScale: (on: boolean) => void
}
export interface MainRef { chart: IChartApi; series: ISeriesApi<SeriesType> }

export interface ChartPaneProps {
  ref?: Ref<ChartPaneHandle>
  /** unique id used for crosshair sync */
  paneId: string
  symbol: string
  name?: string
  interval: ChartInterval
  ctype: ChartType
  indicators: IndicatorInstance[]
  compare?: string[]
  onRemoveCompare?: (s: string) => void
  /** effective scale mode (already forced to 'percent' by the page while compare is active) */
  scale: ScaleMode
  grid: boolean
  watermark: boolean
  tz: TzId
  range: RangeId | null
  /** bump to re-apply the range window even if `range` did not change */
  rangeNonce: number
  alerts?: Alert[]
  /** request pre/after-market bars (intraday intervals only) and dim them */
  extended?: boolean
  /** draw Wall Street low/mean/high price targets into the right whitespace */
  targets?: boolean
  sync?: SyncBus | null
  active?: boolean
  header?: ReactNode
  live: boolean
  /** Called whenever the main (price) series is (re)created, with null on teardown. */
  onMain?: (m: MainRef | null) => void
  onAutoScale?: (auto: boolean) => void
  onActivate?: () => void
}

const SCALE_MODE: Record<ScaleMode, PriceScaleMode> = { normal: PriceScaleMode.Normal, percent: PriceScaleMode.Percentage, log: PriceScaleMode.Logarithmic }
const TOP_MARGIN = 0.08
/** Right-hand whitespace (bars) while the price-target fan is shown, and where the fan ends. */
const TARGET_OFFSET = 30, TARGET_HORIZON = 28, DEFAULT_OFFSET = 6

export function ChartPane(p: ChartPaneProps) {
  const { symbol, interval, ctype, scale, grid, watermark, tz, range, rangeNonce, paneId, sync, onMain, onAutoScale } = p
  const def = intervalDef(interval)
  const daily = isDailyPlus(interval)
  const compareList = useMemo(() => p.compare ?? [], [p.compare])
  const compareKey = compareList.join(',')

  const palette = useThemePalette()
  const paletteRef = useRef(palette); paletteRef.current = palette
  const box = useRef<HTMLDivElement>(null)
  const [chart, setChart] = useState<IChartApi | null>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const [main, setMain] = useState<ISeriesApi<SeriesType> | null>(null)
  const [ver, setVer] = useState(0)
  const [hoverT, setHoverT] = useState<number | null>(null)
  const [hoverVals, setHoverVals] = useState<Map<ISeriesApi<SeriesType>, number>>(new Map())
  const [legendItems, setLegendItems] = useState<LegendItem[]>([])

  // ---------------------------------------------------------------- data
  const fetchRange = fetchRangeFor(interval, range)
  const prepost = !!p.extended && supportsExtended(interval)
  const cd = useCandles(P.candles(symbol, def.api, fetchRange, prepost), p.live ? 60000 : 15000)
  const bars = useMemo(() => (cd.data ? resampleForInterval(cleanCandles(cd.data.candles ?? []), interval) : []), [cd.data, interval])
  const loading = !bars.length && cd.loading
  const candlesRef = useRef<Candle[]>([])
  const barIdx = useRef(new Map<number, number>())

  // refs mirroring props for stable callbacks
  const indsRef = useRef(p.indicators); indsRef.current = p.indicators
  const rangeRef = useRef({ range, interval }); rangeRef.current = { range, interval }
  const ctypeRef = useRef(ctype); ctypeRef.current = ctype
  const handlesRef = useRef<IndicatorHandle[]>([])
  const cmpRef = useRef<{ symbol: string; series: ISeriesApi<SeriesType> }[]>([])
  const viewKeyRef = useRef('')
  const prevLenRef = useRef(0)
  const incomingSync = useRef<number | null | undefined>(undefined)
  const legendItemsRef = useRef<LegendItem[]>([])
  const targetsRef = useRef<{ prim: TargetsPrimitive; set: ReturnType<typeof targetLines> } | null>(null)

  legendItemsRef.current = legendItems
  const volumeOn = p.indicators.some((i) => i.visible && i.kind === 'volume')
  const margins = useMemo(() => ({ top: TOP_MARGIN, bottom: volumeOn ? 0.22 : 0.06 }), [volumeOn])

  // ---------------------------------------------------------------- chart creation
  useEffect(() => {
    const el = box.current
    if (!el) return
    const pal = chartOptionsFromPalette(paletteRef.current)
    const c = createChart(el, {
      ...pal,
      autoSize: true,
      layout: { ...pal.layout, fontSize: 12, fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif', attributionLogo: false },
      rightPriceScale: { ...pal.rightPriceScale, scaleMargins: { top: TOP_MARGIN, bottom: 0.06 }, minimumWidth: 64 },
      timeScale: { ...pal.timeScale, timeVisible: true, secondsVisible: false, rightOffset: DEFAULT_OFFSET, minBarSpacing: 0.4 },
    })
    setChart(c)
    // dev-only handle used by the visual verification scripts
    if (import.meta.env.DEV) { installDevThemeSwitcher(); const g = window as unknown as { __ovCharts?: Record<string, IChartApi> }; (g.__ovCharts ??= {})[paneId] = c }
    chartRef.current = c
    return () => { setChart(null) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // Removal of the chart is deferred so every other cleanup (series, indicators, drawings primitive) runs against a live chart.
  // Calling chart/series methods after chart.remove() re-schedules a draw that throws "Object is disposed" from a rAF callback.
  useEffect(() => () => {
    const c = chartRef.current
    chartRef.current = null
    if (c) setTimeout(() => { try { c.remove() } catch { /* already gone */ } }, 0)
  }, [])

  // theme change: re-apply canvas options in place (chart + series objects are kept, so zoom/drawings survive)
  useEffect(() => {
    if (!chart) return
    try { chart.applyOptions(chartOptionsFromPalette(palette)) } catch { /* disposed */ }
  }, [chart, palette])

  // ---------------------------------------------------------------- main series (re-created on chart type change)
  useEffect(() => {
    if (!chart) return
    const s = createMainSeries(chart, ctype, paletteRef.current)
    setMain(s)
    onMain?.({ chart, series: s })
    return () => {
      try { chart.removeSeries(s) } catch { /* chart already disposed */ }
      setMain(null)
      onMain?.(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chart, ctype])

  useEffect(() => {
    if (!main) return
    applyMainSeriesTheme(main, ctypeRef.current, palette)
    // extended-hours bars carry per-point dimmed colours: refill them for the new palette (view is kept)
    if (candlesRef.current.some((b) => b.ext)) { try { main.setData(toMainData(ctypeRef.current, candlesRef.current, palette) as never) } catch { /* disposed */ } }
  }, [main, palette])

  // price scale: mode + margins (top margin keeps the topmost axis label fully visible)
  useEffect(() => {
    if (!chart || !main) return
    const opts = { mode: SCALE_MODE[scale], scaleMargins: margins, autoScale: true }
    chart.applyOptions({ rightPriceScale: { scaleMargins: margins } })
    main.priceScale().applyOptions(opts)
    onAutoScale?.(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chart, main, scale, margins])

  useEffect(() => {
    chart?.applyOptions({ grid: { vertLines: { visible: grid }, horzLines: { visible: grid } } })
  }, [chart, grid])

  // time-axis + crosshair labels in the selected timezone
  useEffect(() => {
    chart?.applyOptions({
      localization: { timeFormatter: (t: unknown) => formatCrosshairTime(Number(t), tz, daily) },
      timeScale: {
        timeVisible: !daily,
        tickMarkFormatter: (t: unknown, type: number) => formatAxisTime(Number(t), tz, daily, type === 0 ? 'year' : type === 1 ? 'month' : type === 2 ? 'day' : 'time'),
      },
    })
  }, [chart, tz, daily])

  // ---------------------------------------------------------------- applying the visible window
  const applyView = useCallback(() => {
    if (!chart) return
    const ts = chart.timeScale()
    const b = candlesRef.current
    if (!b.length) return
    const { range: r, interval: iv } = rangeRef.current
    const d = intervalDef(iv)
    if (r) {
      const w = rangeWindow(r, b.map((x) => x.t), d.secs)
      if (!w) { ts.fitContent(); return }
      // Equivalent to timeScale().setVisibleRange({from,to}) plus a small right pad. (getVisibleLogicalRange() is
      // lazy in lightweight-charts and returns the previous range until the next paint, so compute indices here.)
      let lo = 0, hi = b.length - 1
      while (lo < hi) { const mid = (lo + hi) >> 1; if (b[mid].t >= w.from) hi = mid; else lo = mid + 1 }
      ts.setVisibleLogicalRange({ from: lo - 0.5, to: b.length - 1 + 4 })
    } else {
      const n = DEFAULT_VISIBLE_BARS[iv]
      if (b.length > n) ts.setVisibleLogicalRange({ from: b.length - n, to: b.length - 1 + 6 })
      else ts.fitContent()
    }
  }, [chart])

  // ---------------------------------------------------------------- push candles into the main series
  const viewKey = `${symbol}|${interval}|${range ?? ''}|${rangeNonce}`
  useEffect(() => {
    if (!chart || !main) return
    if (!bars.length) {
      // new interval/symbol is loading (or failed): drop stale bars so the legend/ticks never mix timeframes
      candlesRef.current = []
      barIdx.current = new Map()
      viewKeyRef.current = ''
      prevLenRef.current = 0
      try { main.setData([]); handlesRef.current.forEach((h) => h.setData([])) } catch { /* disposed */ }
      setVer((n) => n + 1)
      return
    }
    const ts = chart.timeScale()
    const sameView = viewKeyRef.current === viewKey
    const prevLr = sameView ? ts.getVisibleLogicalRange() : null
    const prevTr = sameView ? ts.getVisibleRange() : null
    candlesRef.current = bars.slice()
    barIdx.current = new Map(bars.map((b, i) => [b.t, i]))
    main.setData(toMainData(ctypeRef.current, candlesRef.current, paletteRef.current) as never)
    handlesRef.current.forEach((h) => h.setData(candlesRef.current))
    if (!sameView) { viewKeyRef.current = viewKey; applyView() }
    else if (prevLr) {
      // keep the user's view. Parked on the latest bar -> follow it (same bar width); otherwise restore by time
      const atEdge = prevLr.to >= prevLenRef.current - 1.5
      if (atEdge) {
        const off = prevLr.to - (prevLenRef.current - 1)
        const to = bars.length - 1 + off
        ts.setVisibleLogicalRange({ from: to - (prevLr.to - prevLr.from), to })
      } else if (prevTr) ts.setVisibleRange(prevTr)
    }
    prevLenRef.current = bars.length
    setVer((n) => n + 1)
  }, [chart, main, bars, viewKey, applyView])

  // the series type changes when ctype does: refill after re-creation (also handled above through `main` dep)

  // ---------------------------------------------------------------- indicators (structure re-created only when settings change)
  const indKey = indicatorsKey(p.indicators)
  const indColors = indicatorColorsKey(p.indicators)
  useEffect(() => {
    if (!chart || !main) return
    const handles = indsRef.current.filter((i) => i.visible).map((i) => createIndicator(chart, i, paletteRef.current, main))
    handlesRef.current = handles
    layoutPanes(chart)
    if (candlesRef.current.length) handles.forEach((h) => h.setData(candlesRef.current))
    setLegendItems(handles.flatMap((h) => h.legend))
    return () => { destroyIndicators(chart, handles); handlesRef.current = []; setLegendItems([]) }
  }, [chart, main, indKey])

  // theme / user colour change: recolour indicator series in place (no re-creation, no zoom loss)
  useEffect(() => {
    const hs = handlesRef.current
    if (!hs.length) return
    for (const h of hs) { const ind = indsRef.current.find((i) => i.id === h.id); if (ind) h.recolor(ind, palette) }
    setVer((n) => n + 1)
  }, [palette, indColors, indKey])

  // ---------------------------------------------------------------- compare overlays
  const cmpPath = compareList.length ? comparePath(compareList, def.api, fetchRange) : null
  const cmp = useApi<CompareResponse>(cmpPath, 60000)
  const cmpOk = cmp.data && cmp.data.interval === def.api ? cmp.data : null
  const cmpSeriesKey = compareKey
  useEffect(() => {
    if (!chart || !main || !compareList.length) return
    const created = compareList.map((sym, i) => ({
      symbol: sym,
      series: chart.addSeries(LineSeries, { color: compareColorFor(paletteRef.current, i), lineWidth: 2, priceLineVisible: false, lastValueVisible: true, crosshairMarkerVisible: true, title: sym }),
    }))
    cmpRef.current = created
    return () => {
      for (const c of created) { try { chart.removeSeries(c.series) } catch { /* gone */ } }
      cmpRef.current = []
    }
  }, [chart, main, cmpSeriesKey, compareList])
  useEffect(() => {
    cmpRef.current.forEach((c, i) => { try { c.series.applyOptions({ color: compareColorFor(palette, i) }) } catch { /* gone */ } })
  }, [palette, cmpSeriesKey, main])
  const cmpPoints = useMemo(() => {
    const out = new Map<string, { t: number; c: number }[]>()
    for (const s of cmpOk?.series ?? []) out.set(s.symbol.toUpperCase(), resampleClosesForInterval(s.points ?? [], interval))
    return out
  }, [cmpOk, interval])
  useEffect(() => {
    if (!bars.length) return
    const base = bars.map((b) => ({ t: b.t, c: b.c }))
    for (const c of cmpRef.current) {
      const pts = cmpPoints.get(c.symbol.toUpperCase())
      try { c.series.setData(pts ? rebaseCompare(pts, base).map((x) => ({ time: x.time as UTCTimestamp, value: x.value })) : []) } catch { /* series gone */ }
    }
  }, [bars, cmpPoints, cmpSeriesKey, main])

  // keep the compare chips' % in step with the visible window
  useEffect(() => {
    if (!chart || !compareList.length) return
    const ts = chart.timeScale()
    const h = () => setVer((n) => n + 1)
    ts.subscribeVisibleTimeRangeChange(h)
    return () => { try { ts.unsubscribeVisibleTimeRangeChange(h) } catch { /* disposed */ } }
  }, [chart, compareKey]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---------------------------------------------------------------- analyst price targets (fan into the right whitespace)
  const research = useApi<ResearchResponse>(p.targets ? P.research(symbol) : null, 600000)
  const targetSet = useMemo(
    () => (p.targets && research.data?.symbol?.toUpperCase() === symbol.toUpperCase() ? targetLines(research.data.targets, null) : []),
    [p.targets, research.data, symbol],
  )
  const targetKey = targetSet.map((l) => `${l.kind}:${l.price}`).join('|')
  useEffect(() => {
    if (!chart || !main || !targetSet.length) return
    const prim = new TargetsPrimitive()
    main.attachPrimitive(prim)
    chart.timeScale().applyOptions({ rightOffset: TARGET_OFFSET })
    const lines: IPriceLine[] = targetSet.map((l) => main.createPriceLine({
      price: l.price, color: l.kind === 'mean' ? paletteRef.current.accent : paletteRef.current.textMuted, lineVisible: false, axisLabelVisible: true, title: l.kind === 'mean' ? 'Mean target' : l.kind === 'high' ? 'High target' : 'Low target',
    }))
    targetsRef.current = { prim, set: targetSet }
    pushTargets()
    return () => {
      targetsRef.current = null
      try { main.detachPrimitive(prim) } catch { /* gone */ }
      for (const l of lines) { try { main.removePriceLine(l) } catch { /* gone */ } }
      try { chart.timeScale().applyOptions({ rightOffset: DEFAULT_OFFSET }) } catch { /* disposed */ }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chart, main, targetKey])
  function pushTargets() {
    const t = targetsRef.current
    const arr = candlesRef.current
    const last = arr[arr.length - 1]
    if (!t || !last) return
    t.prim.setStyle({ ...targetColors(paletteRef.current), halo: isTransparent(paletteRef.current.bg) ? 'rgba(0,0,0,.55)' : paletteRef.current.bg })
    t.prim.setData({ lastIdx: arr.length - 1, lastPrice: last.c, horizonBars: TARGET_HORIZON, lines: targetLines(research.data?.targets, last.c) })
  }
  useEffect(() => { pushTargets() }) // cheap; keeps the fan origin on the latest bar/price and recolours on theme change

  // ---------------------------------------------------------------- alert price lines
  useEffect(() => {
    if (!main) return
    const lines: IPriceLine[] = []
    for (const a of p.alerts ?? []) {
      if (a.threshold == null) continue
      lines.push(main.createPriceLine({ price: a.threshold, color: alertColor(palette), lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: true, title: a.type === 'price_above' ? 'Alert ≥' : 'Alert ≤' }))
    }
    return () => { for (const l of lines) { try { main.removePriceLine(l) } catch { /* series gone */ } } }
  }, [main, p.alerts, palette])

  // ---------------------------------------------------------------- live ticks
  useEffect(() => {
    if (!main) return
    const tf = def.secs
    let legendTimer: ReturnType<typeof setTimeout> | undefined
    let indTimer: ReturnType<typeof setTimeout> | undefined
    let haTimer: ReturnType<typeof setTimeout> | undefined
    const off = subscribeTicks([symbol], (tk) => {
      const arr = candlesRef.current
      const last = arr[arr.length - 1]
      if (!last) return
      let bar: Candle
      if (tk.ts >= last.t + tf && interval !== '1mo') {
        bar = { t: last.t + Math.floor((tk.ts - last.t) / tf) * tf, o: tk.price, h: tk.price, l: tk.price, c: tk.price, v: tk.volume ?? 0 }
        arr.push(bar)
        barIdx.current.set(bar.t, arr.length - 1)
      } else {
        bar = { ...last, c: tk.price, h: Math.max(last.h, tk.price), l: Math.min(last.l, tk.price), v: last.v + (tk.volume ?? 0) }
        arr[arr.length - 1] = bar
      }
      const ct = ctypeRef.current
      try {
        if (ct !== 'heikin') main.update(toMainData(ct, [bar], paletteRef.current)[0] as never)
        else if (!haTimer) haTimer = setTimeout(() => { haTimer = undefined; const d = toMainData('heikin', candlesRef.current, paletteRef.current); const l = d[d.length - 1]; if (l) main.update(l as never) }, 1000)
      } catch { /* series replaced */ }
      if (!legendTimer) legendTimer = setTimeout(() => { legendTimer = undefined; setVer((n) => n + 1) }, 400)
      if (!indTimer) indTimer = setTimeout(() => { indTimer = undefined; handlesRef.current.forEach((h) => h.setData(candlesRef.current)) }, 3000)
    })
    return () => { off(); clearTimeout(legendTimer); clearTimeout(indTimer); clearTimeout(haTimer) }
  }, [main, symbol, interval, def.secs])

  // ---------------------------------------------------------------- crosshair: legend + split sync
  useEffect(() => {
    if (!chart || !main) return
    const onMove = (e: MouseEventParams) => {
      const t = e.time != null && e.point ? (e.time as number) : null
      setHoverT((prev) => (prev === t ? prev : t))
      if (t == null) setHoverVals((prev) => (prev.size ? new Map() : prev))
      else {
        const m = new Map<ISeriesApi<SeriesType>, number>()
        for (const it of legendItemsRef.current) {
          const v = (e.seriesData.get(it.series) as { value?: number } | undefined)?.value
          if (v != null) m.set(it.series, v)
        }
        setHoverVals(m)
      }
      if (sync) {
        if (incomingSync.current !== undefined && incomingSync.current === t) { incomingSync.current = undefined; return }
        sync.emit(paneId, t)
      }
    }
    chart.subscribeCrosshairMove(onMove)
    return () => chart.unsubscribeCrosshairMove(onMove)
  }, [chart, main, sync, paneId])

  useEffect(() => {
    if (!sync || !chart || !main) return
    return sync.on(paneId, (time) => {
      incomingSync.current = time
      try {
        if (time == null) { chart.clearCrosshairPosition(); return }
        const arr = candlesRef.current
        let lo = 0, hi = arr.length - 1, found = -1
        while (lo <= hi) { const mid = (lo + hi) >> 1; if (arr[mid].t <= time) { found = mid; lo = mid + 1 } else hi = mid - 1 }
        if (found < 0) { chart.clearCrosshairPosition(); return }
        chart.setCrosshairPosition(arr[found].c, arr[found].t as UTCTimestamp, main)
      } catch { /* ignore */ }
    })
  }, [sync, chart, main, paneId])

  // ---------------------------------------------------------------- autoscale tracking
  useEffect(() => {
    const el = box.current
    if (!el || !main || !onAutoScale) return
    const check = () => setTimeout(() => { try { onAutoScale(main.priceScale().options().autoScale) } catch { /* gone */ } }, 40)
    el.addEventListener('pointerup', check)
    el.addEventListener('wheel', check, { passive: true })
    el.addEventListener('dblclick', check)
    return () => { el.removeEventListener('pointerup', check); el.removeEventListener('wheel', check); el.removeEventListener('dblclick', check) }
  }, [main, onAutoScale])

  useImperativeHandle(p.ref, () => ({
    screenshot: () => { try { return chart ? chart.takeScreenshot() : null } catch { return null } },
    fit: () => {
      if (!chart || !main) return
      main.priceScale().applyOptions({ autoScale: true })
      chart.timeScale().fitContent()
      onAutoScale?.(true)
    },
    setAutoScale: (on) => {
      if (!main) return
      main.priceScale().applyOptions({ autoScale: on })
      onAutoScale?.(on)
    },
  }), [chart, main, onAutoScale])

  // ---------------------------------------------------------------- legend data (hover bar, else latest)
  void ver
  const latest = candlesRef.current[candlesRef.current.length - 1] ?? null
  const hoverBar = hoverT != null ? (barIdx.current.get(hoverT) != null ? candlesRef.current[barIdx.current.get(hoverT) as number] : null) : null
  const shown = hoverBar ?? latest
  const shownIdx = shown ? barIdx.current.get(shown.t) ?? candlesRef.current.length - 1 : -1
  const prevClose = shownIdx > 0 ? candlesRef.current[shownIdx - 1].c : null
  const extras: LegendExtra[] = legendItems.map((it) => {
    let v: number | null | undefined = hoverT != null ? hoverVals.get(it.series) : undefined
    if (v == null && hoverT == null) {
      try { const d = it.series.data() as readonly { value?: number }[]; for (let i = d.length - 1; i >= 0; i--) { if (d[i].value != null) { v = d[i].value; break } } } catch { /* ignore */ }
    }
    return { label: it.label, color: it.color, value: v ?? null, compact: it.compact }
  })
  let visFrom: number | null = null
  if (chart && compareList.length) { try { visFrom = (chart.timeScale().getVisibleRange()?.from as number | undefined) ?? null } catch { /* disposed */ } }
  const chips: CompareChip[] = compareList.map((s, i) => ({ symbol: s, color: compareColorFor(palette, i), pct: compareChangePct(cmpPoints.get(s.toUpperCase()) ?? [], visFrom) }))

  // one quiet line: data source + as-of (Freshness), or a failed refresh with Retry. Never a blank crash.
  const refreshFailed = !!cd.error && bars.length > 0
  const targetsNote = p.targets && !research.loading && research.data && !targetSet.length ? 'No analyst price targets for this symbol' : null
  const extNote = prepost ? 'Extended hours' : null
  const surface = isTransparent(palette.bg) ? 'rgb(var(--panel) / .55)' : palette.bg

  return (
    <div className={`flex flex-col min-w-0 min-h-0 flex-1 relative ${p.active ? 'cv-pane-active' : ''}`} onPointerDown={p.onActivate} data-pane={paneId}>
      {p.header}
      <div className="relative flex-1 min-h-0 overflow-hidden" style={{ background: surface }}>
        {watermark && <div className="cv-watermark" style={{ color: palette.watermark }} aria-hidden="true">{symbol.replace(/^\^/, '')}</div>}
        {/* top padding keeps the topmost price-axis label fully inside the canvas */}
        <div ref={box} className="absolute inset-0" style={{ padding: '10px 0 0 0', zIndex: 1 }} />
        <Legend symbol={symbol} name={p.name} intervalLabel={def.label} bar={shown} prevClose={prevClose} extras={extras} compare={chips} onRemoveCompare={p.onRemoveCompare} />
        {bars.length > 0 && (
          <div className="cv-status" data-err={refreshFailed}>
            {p.live && !refreshFailed && <span className="inline-flex items-center gap-1.5"><i className="cv-status-dot" />Live</span>}
            {refreshFailed
              ? <Freshness meta={{ error: 'Refresh failed, showing last data', stale: true }} onRetry={cd.reload} className="pointer-events-auto" />
              : <Freshness meta={cd.data} />}
          </div>
        )}
        {(targetsNote || extNote || (p.targets && targetSet.length > 0)) && (
          <div className="cv-note">{p.targets && targetSet.length > 0 ? 'Analyst 12-month price targets' : targetsNote}{extNote && <span>{extNote}</span>}</div>
        )}
        {loading && (
          <div className="cv-skel" aria-busy="true" aria-label="Loading chart">
            {Array.from({ length: 38 }, (_, i) => (
              <span key={i} className="cv-skel-bar" style={{ left: `${3 + i * 2.5}%`, height: `${20 + ((i * 37) % 41) + Math.sin(i / 3) * 12}%` }} />
            ))}
          </div>
        )}
        {!loading && !bars.length && (
          <div className="absolute inset-0 z-[3] flex items-center justify-center p-6" style={{ background: surface }}>
            <div className="cv-err flex items-center gap-3 text-[13px] px-4 py-3">
              <span className="w-1.5 h-1.5 rounded-full bg-loss shrink-0" />
              <span className="cv-ink2">{cd.error ?? 'No candle data for this symbol / interval.'}</span>
              <button className="cv-btn" onClick={cd.reload}>Retry</button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
export default ChartPane

