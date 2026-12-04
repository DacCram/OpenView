import { HistogramSeries, LineSeries, LineStyle, type IChartApi, type ISeriesApi, type SeriesType, type UTCTimestamp } from 'lightweight-charts'
import type { Candle } from '../api'
import { atr, bollinger, ema, INDICATOR_LABEL, macd, rsi, sma, supertrend, vwap, type IndicatorInstance, type Series } from '../indicators'

export const GAIN = '#00E676'
export const LOSS = '#FF4D5E'

export interface LegendItem { label: string; color: string; series: ISeriesApi<SeriesType>; compact?: boolean }
export interface IndicatorHandle {
  id: string
  series: ISeriesApi<SeriesType>[]
  legend: LegendItem[]
  /** (Re)compute from bars and push into the existing series (no re-creation). */
  setData: (bars: Candle[]) => void
}

const toLine = (times: number[], s: Series) =>
  times.map((t, i) => (s[i] == null ? { time: t as UTCTimestamp } : { time: t as UTCTimestamp, value: s[i] as number }))

const lineOpts = (color: string, w: 1 | 2 = 2) => ({ color, lineWidth: w, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false })
const oscMargins = { top: 0.1, bottom: 0.1 }

/** Overlay scale id used by the volume histogram (own scale margins, bottom 22% of the main pane). */
export const VOLUME_SCALE_ID = 'ov-volume'
export const VOLUME_MARGINS = { top: 0.8, bottom: 0 }

/** Stable string describing everything that requires re-creating series (excludes data). */
export const indicatorsKey = (inds: IndicatorInstance[]): string =>
  inds.filter((i) => i.visible).map((i) => `${i.id}:${i.kind}:${i.period}:${i.period2 ?? ''}:${i.color}`).join('|')

export const indicatorLabel = (ind: IndicatorInstance): string =>
  `${INDICATOR_LABEL[ind.kind]}${ind.kind === 'vwap' ? '' : ' ' + ind.period}`

/**
 * Create the series for one indicator. Overlays (sma/ema/bb/vwap/supertrend/volume) live in the main pane;
 * oscillators (rsi/macd/atr) get their own pane. Volume is an overlay histogram with its own scale.
 */
export function createIndicator(chart: IChartApi, ind: IndicatorInstance): IndicatorHandle {
  const name = indicatorLabel(ind)
  const series: ISeriesApi<SeriesType>[] = []
  const legend: LegendItem[] = []
  const reg = <T extends ISeriesApi<SeriesType>>(s: T): T => { series.push(s); return s }
  const leg = (label: string, color: string, s: ISeriesApi<SeriesType>) => legend.push({ label, color, series: s })
  let setData: (bars: Candle[]) => void = () => undefined

  switch (ind.kind) {
    case 'sma': case 'ema': {
      const s = reg(chart.addSeries(LineSeries, lineOpts(ind.color)))
      leg(name, ind.color, s)
      setData = (b) => s.setData(toLine(b.map((x) => x.t), (ind.kind === 'sma' ? sma : ema)(b.map((x) => x.c), ind.period)))
      break
    }
    case 'bb': {
      const u = reg(chart.addSeries(LineSeries, lineOpts(ind.color, 1)))
      const l = reg(chart.addSeries(LineSeries, lineOpts(ind.color, 1)))
      const m = reg(chart.addSeries(LineSeries, { ...lineOpts(ind.color, 1), lineStyle: LineStyle.Dashed }))
      leg(`${name} upper`, ind.color, u); leg(`${name} lower`, ind.color, l)
      setData = (b) => {
        const t = b.map((x) => x.t)
        const r = bollinger(b.map((x) => x.c), ind.period, ind.period2 ?? 2)
        u.setData(toLine(t, r.upper)); l.setData(toLine(t, r.lower)); m.setData(toLine(t, r.mid))
      }
      break
    }
    case 'vwap': {
      const s = reg(chart.addSeries(LineSeries, lineOpts(ind.color)))
      leg('VWAP', ind.color, s)
      setData = (b) => s.setData(toLine(b.map((x) => x.t), vwap(b)))
      break
    }
    case 'supertrend': {
      const s = reg(chart.addSeries(LineSeries, lineOpts(ind.color)))
      leg(`Supertrend ${ind.period}`, ind.color, s)
      setData = (b) => {
        const st = supertrend(b, ind.period, ind.period2 ?? 3)
        s.setData(b.map((x, i) => (st.line[i] == null ? { time: x.t as UTCTimestamp } : { time: x.t as UTCTimestamp, value: st.line[i] as number, color: st.dir[i] === 1 ? GAIN : LOSS })))
      }
      break
    }
    case 'volume': {
      const h = reg(chart.addSeries(HistogramSeries, { priceFormat: { type: 'volume' }, priceScaleId: VOLUME_SCALE_ID, priceLineVisible: false, lastValueVisible: false }))
      h.priceScale().applyOptions({ scaleMargins: VOLUME_MARGINS, visible: false })
      const ma = reg(chart.addSeries(LineSeries, { ...lineOpts(ind.color, 1), priceScaleId: VOLUME_SCALE_ID }))
      legend.push({ label: `Vol ${ind.period}`, color: ind.color, series: ma, compact: true })
      setData = (b) => {
        h.setData(b.map((c) => ({ time: c.t as UTCTimestamp, value: c.v, color: c.c >= c.o ? 'rgba(0,230,118,.38)' : 'rgba(255,77,94,.38)' })))
        ma.setData(toLine(b.map((x) => x.t), sma(b.map((x) => x.v), ind.period)))
      }
      break
    }
    case 'rsi': {
      const pane = chart.addPane()
      const s = reg(pane.addSeries(LineSeries, { ...lineOpts(ind.color), lastValueVisible: true }))
      s.priceScale().applyOptions({ scaleMargins: oscMargins })
      s.createPriceLine({ price: 70, color: 'rgba(255,77,94,.5)', lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: false })
      s.createPriceLine({ price: 30, color: 'rgba(0,230,118,.5)', lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: false })
      leg(name, ind.color, s)
      setData = (b) => s.setData(toLine(b.map((x) => x.t), rsi(b.map((x) => x.c), ind.period)))
      break
    }
    case 'macd': {
      const pane = chart.addPane()
      const h = reg(pane.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false }))
      h.priceScale().applyOptions({ scaleMargins: oscMargins })
      const l = reg(pane.addSeries(LineSeries, lineOpts(ind.color)))
      const sg = reg(pane.addSeries(LineSeries, lineOpts('#FFB84D')))
      leg('MACD', ind.color, l); leg('Signal', '#FFB84D', sg)
      setData = (b) => {
        const t = b.map((x) => x.t)
        const m = macd(b.map((x) => x.c), ind.period, ind.period2 ?? 26, 9)
        h.setData(t.map((tt, i) => (m.hist[i] == null ? { time: tt as UTCTimestamp } : { time: tt as UTCTimestamp, value: m.hist[i] as number, color: (m.hist[i] as number) >= 0 ? 'rgba(0,230,118,.6)' : 'rgba(255,77,94,.6)' })))
        l.setData(toLine(t, m.line)); sg.setData(toLine(t, m.signal))
      }
      break
    }
    case 'atr': {
      const pane = chart.addPane()
      const s = reg(pane.addSeries(LineSeries, { ...lineOpts(ind.color), lastValueVisible: true }))
      s.priceScale().applyOptions({ scaleMargins: oscMargins })
      leg(name, ind.color, s)
      setData = (b) => s.setData(toLine(b.map((x) => x.t), atr(b, ind.period)))
      break
    }
  }
  return { id: ind.id, series, legend, setData }
}

/** Remove indicator series and any panes left over (pane 0 = main chart is never removed). */
export function destroyIndicators(chart: IChartApi, handles: IndicatorHandle[]): void {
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
