import { HistogramSeries, LineSeries, LineStyle, type IChartApi, type IPriceLine, type ISeriesApi, type SeriesType, type UTCTimestamp } from 'lightweight-charts'
import type { Candle } from '../api'
import type { ChartPalette } from '../theme'
import { guideColors, histColor, indicatorColor, signalColor, trendColor, volumeColor, vpvrColors, withAlpha } from './chartTheme'
import { atr, autoFib, bollinger, ema, INDICATOR_LABEL, macd, rsi, sma, supertrend, volumeProfile, vwap, vwma, type IndicatorInstance, type Series } from '../indicators'
import { VpvrPrimitive } from './primitives'
import { analysisRange } from './visibleRange'

/** @deprecated stock v2 constants; charts take colours from the theme palette. Kept for external imports. */
export const GAIN = '#00E676'
export const LOSS = '#FF4D5E'

export interface LegendItem { label: string; color: string; series: ISeriesApi<SeriesType>; compact?: boolean }
export interface IndicatorHandle {
  id: string
  series: ISeriesApi<SeriesType>[]
  legend: LegendItem[]
  /** (Re)compute from bars and push into the existing series (no re-creation). */
  setData: (bars: Candle[]) => void
  /** Re-apply colours for a new palette / user colour WITHOUT re-creating series (also refreshes per-bar coloured data). */
  recolor: (ind: IndicatorInstance, p: ChartPalette) => void
  /** Release non-series resources (primitives, price lines, subscriptions). Called before the series are removed. */
  dispose?: () => void
}

const toLine = (times: number[], s: Series) =>
  times.map((t, i) => (s[i] == null ? { time: t as UTCTimestamp } : { time: t as UTCTimestamp, value: s[i] as number }))

const lineOpts = (color: string, w: 1 | 2 = 2) => ({ color, lineWidth: w, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false })
const oscMargins = { top: 0.1, bottom: 0.1 }

/** Overlay scale id used by the volume histogram (own scale margins, bottom 22% of the main pane). */
export const VOLUME_SCALE_ID = 'ov-volume'
export const VOLUME_MARGINS = { top: 0.8, bottom: 0 }

/** Stable string describing everything that requires re-creating series (excludes data and colours: those are re-applied live). */
export const indicatorsKey = (inds: IndicatorInstance[]): string =>
  inds.filter((i) => i.visible).map((i) => `${i.id}:${i.kind}:${i.period}:${i.period2 ?? ''}`).join('|')

/** Changes whenever a visible indicator's stored colour changes (drives `recolor`, never re-creation). */
export const indicatorColorsKey = (inds: IndicatorInstance[]): string => inds.filter((i) => i.visible).map((i) => `${i.id}:${i.color}`).join('|')

export const indicatorLabel = (ind: IndicatorInstance): string =>
  ind.kind === 'vpvr' ? 'VPVR' : ind.kind === 'autofib' ? 'Auto Fib' : `${INDICATOR_LABEL[ind.kind]}${ind.kind === 'vwap' ? '' : ' ' + ind.period}`

/**
 * Create the series for one indicator. Overlays (sma/ema/bb/vwap/supertrend/volume) live in the main pane;
 * oscillators (rsi/macd/atr) get their own pane. Volume is an overlay histogram with its own scale.
 * Colours come from the palette (`indicatorColor`); `recolor` re-applies them live on theme/colour change.
 */
export function createIndicator(chart: IChartApi, ind: IndicatorInstance, p: ChartPalette, main?: ISeriesApi<SeriesType>): IndicatorHandle {
  const name = indicatorLabel(ind)
  const series: ISeriesApi<SeriesType>[] = []
  const legend: LegendItem[] = []
  const reg = <T extends ISeriesApi<SeriesType>>(s: T): T => { series.push(s); return s }
  const leg = (label: string, color: string, s: ISeriesApi<SeriesType>, compact?: boolean) => legend.push({ label, color, series: s, compact })
  let setData: (bars: Candle[]) => void = () => undefined
  /** colours the series for (user colour, palette). Called once at creation and on every recolor. */
  let paint: (col: string, p: ChartPalette) => void = () => undefined
  /** true when setData bakes colours into the data points (needs a refill after recolor) */
  let dataColoured = false
  let lastBars: Candle[] = []
  let dispose: (() => void) | undefined
  const col0 = indicatorColor(ind.kind, ind.color, p)
  const opt = (s: ISeriesApi<SeriesType>, o: Record<string, unknown>) => { try { s.applyOptions(o as never) } catch { /* removed */ } }

  switch (ind.kind) {
    case 'sma': case 'ema': {
      const s = reg(chart.addSeries(LineSeries, lineOpts(col0)))
      leg(name, col0, s)
      paint = (c) => { opt(s, { color: c }); legend[0].color = c }
      setData = (b) => s.setData(toLine(b.map((x) => x.t), (ind.kind === 'sma' ? sma : ema)(b.map((x) => x.c), ind.period)))
      break
    }
    case 'vwma': {
      const s = reg(chart.addSeries(LineSeries, lineOpts(col0)))
      leg(name, col0, s)
      paint = (c) => { opt(s, { color: c }); legend[0].color = c }
      setData = (b) => s.setData(toLine(b.map((x) => x.t), vwma(b, ind.period)))
      break
    }
    case 'vpvr': {
      // Visible-range volume profile: recomputed whenever the visible logical range changes (rAF-coalesced).
      if (!main) break
      const prim = new VpvrPrimitive()
      main.attachPrimitive(prim)
      const ts = chart.timeScale()
      let raf = 0
      const run = () => {
        raf = 0
        const r = analysisRange(ts.getVisibleLogicalRange(), lastBars.length)
        prim.setData(r ? volumeProfile(lastBars, r.from, r.to, ind.period, ind.period2 ?? 70) : null)
      }
      const onRange = () => { if (!raf) raf = requestAnimationFrame(run) }
      ts.subscribeVisibleLogicalRangeChange(onRange)
      paint = (c, pp) => prim.setStyle({ ...vpvrColors(pp, c), text: pp.textMuted })
      setData = () => run()
      dispose = () => { if (raf) cancelAnimationFrame(raf); try { ts.unsubscribeVisibleLogicalRangeChange(onRange) } catch { /* disposed */ } try { main.detachPrimitive(prim) } catch { /* gone */ } }
      break
    }
    case 'autofib': {
      // Swing high/low over the visible range (period 0) or the last `period` bars; levels as labelled price lines.
      if (!main) break
      const ts = chart.timeScale()
      let lines: IPriceLine[] = []
      let sig = ''
      let colour = col0
      let raf = 0
      const clear = () => { for (const l of lines) { try { main.removePriceLine(l) } catch { /* gone */ } } lines = [] }
      const run = (force = false) => {
        raf = 0
        const r = analysisRange(ts.getVisibleLogicalRange(), lastBars.length, ind.period)
        const f = r ? autoFib(lastBars, r.from, r.to) : null
        const key = f ? `${f.swingHigh.index}:${f.swingHigh.price}:${f.swingLow.index}:${f.swingLow.price}:${colour}` : ''
        if (!force && key === sig) return
        sig = key
        clear()
        if (!f) return
        lines = f.levels.map((lv) => main.createPriceLine({
          price: lv.price, color: withAlpha(colour, lv.ratio === 0 || lv.ratio === 1 ? 0.95 : 0.6), lineWidth: 1,
          lineStyle: lv.ratio === 0 || lv.ratio === 1 ? LineStyle.Solid : LineStyle.Dashed, axisLabelVisible: true, title: String(lv.ratio),
        }))
      }
      const onRange = () => { if (!raf) raf = requestAnimationFrame(() => run()) }
      if (!(ind.period > 0)) ts.subscribeVisibleLogicalRangeChange(onRange)
      paint = (c) => { colour = c; if (lastBars.length) run(true) }
      setData = () => run()
      dispose = () => { if (raf) cancelAnimationFrame(raf); try { ts.unsubscribeVisibleLogicalRangeChange(onRange) } catch { /* disposed */ } clear() }
      break
    }
    case 'bb': {
      const u = reg(chart.addSeries(LineSeries, lineOpts(col0, 1)))
      const l = reg(chart.addSeries(LineSeries, lineOpts(col0, 1)))
      const m = reg(chart.addSeries(LineSeries, { ...lineOpts(col0, 1), lineStyle: LineStyle.Dashed }))
      leg(`${name} upper`, col0, u); leg(`${name} lower`, col0, l)
      paint = (c) => { for (const s of [u, l, m]) opt(s, { color: c }); for (const it of legend) it.color = c }
      setData = (b) => {
        const t = b.map((x) => x.t)
        const r = bollinger(b.map((x) => x.c), ind.period, ind.period2 ?? 2)
        u.setData(toLine(t, r.upper)); l.setData(toLine(t, r.lower)); m.setData(toLine(t, r.mid))
      }
      break
    }
    case 'vwap': {
      const s = reg(chart.addSeries(LineSeries, lineOpts(col0)))
      leg('VWAP', col0, s)
      paint = (c) => { opt(s, { color: c }); legend[0].color = c }
      setData = (b) => s.setData(toLine(b.map((x) => x.t), vwap(b)))
      break
    }
    case 'supertrend': {
      const s = reg(chart.addSeries(LineSeries, lineOpts(col0)))
      leg(`Supertrend ${ind.period}`, col0, s)
      dataColoured = true
      let pal = p
      paint = (c, pp) => { pal = pp; opt(s, { color: c }); legend[0].color = c }
      setData = (b) => {
        const st = supertrend(b, ind.period, ind.period2 ?? 3)
        s.setData(b.map((x, i) => (st.line[i] == null ? { time: x.t as UTCTimestamp } : { time: x.t as UTCTimestamp, value: st.line[i] as number, color: trendColor(pal, st.dir[i] === 1) })))
      }
      break
    }
    case 'volume': {
      const h = reg(chart.addSeries(HistogramSeries, { priceFormat: { type: 'volume' }, priceScaleId: VOLUME_SCALE_ID, priceLineVisible: false, lastValueVisible: false }))
      h.priceScale().applyOptions({ scaleMargins: VOLUME_MARGINS, visible: false })
      const ma = reg(chart.addSeries(LineSeries, { ...lineOpts(col0, 1), priceScaleId: VOLUME_SCALE_ID }))
      leg(`Vol ${ind.period}`, col0, ma, true)
      dataColoured = true
      let pal = p
      paint = (c, pp) => { pal = pp; opt(ma, { color: c }); legend[0].color = c }
      setData = (b) => {
        h.setData(b.map((c) => ({ time: c.t as UTCTimestamp, value: c.v, color: volumeColor(pal, c.c >= c.o) })))
        ma.setData(toLine(b.map((x) => x.t), sma(b.map((x) => x.v), ind.period)))
      }
      break
    }
    case 'rsi': {
      const pane = chart.addPane()
      const s = reg(pane.addSeries(LineSeries, { ...lineOpts(col0), lastValueVisible: true }))
      s.priceScale().applyOptions({ scaleMargins: oscMargins })
      const g = guideColors(p)
      const hi = s.createPriceLine({ price: 70, color: g.over, lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: false })
      const lo = s.createPriceLine({ price: 30, color: g.under, lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: false })
      leg(name, col0, s)
      paint = (c, pp) => {
        opt(s, { color: c }); legend[0].color = c
        const gg = guideColors(pp)
        try { hi.applyOptions({ color: gg.over }); lo.applyOptions({ color: gg.under }) } catch { /* removed */ }
      }
      setData = (b) => s.setData(toLine(b.map((x) => x.t), rsi(b.map((x) => x.c), ind.period)))
      break
    }
    case 'macd': {
      const pane = chart.addPane()
      const h = reg(pane.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false }))
      h.priceScale().applyOptions({ scaleMargins: oscMargins })
      const l = reg(pane.addSeries(LineSeries, lineOpts(col0)))
      const sg = reg(pane.addSeries(LineSeries, lineOpts(signalColor(p))))
      leg('MACD', col0, l); leg('Signal', signalColor(p), sg)
      dataColoured = true
      let pal = p
      paint = (c, pp) => { pal = pp; opt(l, { color: c }); opt(sg, { color: signalColor(pp) }); legend[0].color = c; legend[1].color = signalColor(pp) }
      setData = (b) => {
        const t = b.map((x) => x.t)
        const m = macd(b.map((x) => x.c), ind.period, ind.period2 ?? 26, 9)
        h.setData(t.map((tt, i) => (m.hist[i] == null ? { time: tt as UTCTimestamp } : { time: tt as UTCTimestamp, value: m.hist[i] as number, color: histColor(pal, (m.hist[i] as number) >= 0) })))
        l.setData(toLine(t, m.line)); sg.setData(toLine(t, m.signal))
      }
      break
    }
    case 'atr': {
      const pane = chart.addPane()
      const s = reg(pane.addSeries(LineSeries, { ...lineOpts(col0), lastValueVisible: true }))
      s.priceScale().applyOptions({ scaleMargins: oscMargins })
      leg(name, col0, s)
      paint = (c) => { opt(s, { color: c }); legend[0].color = c }
      setData = (b) => s.setData(toLine(b.map((x) => x.t), atr(b, ind.period)))
      break
    }
  }
  // paint() keeps closure state (palette for per-bar colours) in sync with the creation palette
  paint(col0, p)
  return {
    id: ind.id, series, legend, dispose: () => dispose?.(),
    setData: (bars) => { lastBars = bars; setData(bars) },
    recolor: (next, pp) => {
      paint(indicatorColor(next.kind, next.color, pp), pp)
      if (dataColoured && lastBars.length) { try { setData(lastBars) } catch { /* removed */ } }
    },
  }
}

/** Remove indicator series and any panes left over (pane 0 = main chart is never removed). */
export function destroyIndicators(chart: IChartApi, handles: IndicatorHandle[]): void {
  for (const h of handles) { try { h.dispose?.() } catch { /* ignore */ } }
  for (const h of handles) for (const s of h.series) { try { chart.removeSeries(s) } catch { /* already gone */ } }
  try { while (chart.panes().length > 1) chart.removePane(chart.panes().length - 1) } catch { /* ignore */ }
}

/** Distribute pane heights: main pane dominates, oscillator panes share the rest. */
export function layoutPanes(chart: IChartApi): void {
  const ps = chart.panes()
  if (ps.length < 2) return
  ps[0].setStretchFactor(Math.max(2.2, 6 - (ps.length - 1) * 1.2))
  for (let i = 1; i < ps.length; i++) ps[i].setStretchFactor(1)
}
