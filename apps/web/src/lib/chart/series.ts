import {
  AreaSeries, BarSeries, CandlestickSeries, LineSeries,
  type IChartApi, type ISeriesApi, type SeriesType, type UTCTimestamp,
} from 'lightweight-charts'
import type { CandleV4 as Candle } from '../apiV4'
import { heikinAshi } from './transforms'
import type { ChartPalette } from '../theme'
import { areaOptionsFromPalette, barOptionsFromPalette, candleOptionsFromPalette, EXT_ALPHA, extBarColors, lineOptionsFromPalette, mainSeriesOptions, withAlpha } from './chartTheme'
import type { ChartType } from './intervals'

/** Sort, drop null rows, de-duplicate timestamps (last wins). */
export function cleanCandles(raw: Candle[]): Candle[] {
  const out: Candle[] = []
  for (const c of [...raw].sort((a, b) => a.t - b.t)) {
    if (c.c == null || c.o == null || !Number.isFinite(c.c)) continue
    if (out.length && out[out.length - 1].t === c.t) out[out.length - 1] = c
    else out.push(c)
  }
  return out
}

export const isLineType = (t: ChartType): boolean => t === 'area' || t === 'line'

/** Create the main price series coloured from the active chart palette (re-colour later with `applyMainSeriesTheme`). */
export function createMainSeries(chart: IChartApi, ctype: ChartType, p: ChartPalette): ISeriesApi<SeriesType> {
  const base = { lastValueVisible: true, priceLineVisible: true }
  if (ctype === 'area') return chart.addSeries(AreaSeries, { ...base, ...areaOptionsFromPalette(p), lineWidth: 2 })
  if (ctype === 'line') return chart.addSeries(LineSeries, { ...base, ...lineOptionsFromPalette(p), lineWidth: 2 })
  if (ctype === 'bar') return chart.addSeries(BarSeries, { ...base, ...barOptionsFromPalette(p) })
  return chart.addSeries(CandlestickSeries, { ...base, ...candleOptionsFromPalette(p, ctype === 'hollow') })
}

/** Push a new palette into an existing main series (no re-creation, keeps data/zoom). */
export function applyMainSeriesTheme(series: ISeriesApi<SeriesType>, ctype: ChartType, p: ChartPalette): void {
  try { series.applyOptions(mainSeriesOptions(ctype, p) as never) } catch { /* series removed */ }
}

/**
 * Main-series data for a chart type. Bars flagged `ext` (pre/after market) get dimmed per-point colours when a palette is given.
 * Heikin-Ashi is computed over the whole series; the `ext` flag of each source bar is preserved.
 */
export function toMainData(ctype: ChartType, bars: Candle[], pal?: ChartPalette) {
  const src = ctype === 'heikin' ? heikinAshi(bars) : bars
  if (isLineType(ctype)) {
    return src.map((c) => (pal && c.ext
      ? { time: c.t as UTCTimestamp, value: c.c, ...(ctype === 'area' ? { lineColor: withAlpha(pal.line, EXT_ALPHA) } : { color: withAlpha(pal.line, EXT_ALPHA) }) }
      : { time: c.t as UTCTimestamp, value: c.c }))
  }
  return src.map((c) => {
    const base = { time: c.t as UTCTimestamp, open: c.o, high: c.h, low: c.l, close: c.c }
    if (!pal || !c.ext) return base
    const x = extBarColors(pal, c.c >= c.o, ctype === 'hollow')
    return ctype === 'bar' ? { ...base, color: x.color } : { ...base, ...x }
  })
}
