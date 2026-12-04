import {
  AreaSeries, BarSeries, CandlestickSeries, LineSeries,
  type IChartApi, type ISeriesApi, type SeriesType, type UTCTimestamp,
} from 'lightweight-charts'
import type { Candle } from '../api'
import { heikinAshi } from '../indicators'
import type { ChartPalette } from '../theme'
import { areaOptionsFromPalette, barOptionsFromPalette, candleOptionsFromPalette, lineOptionsFromPalette, mainSeriesOptions } from './chartTheme'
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

export function toMainData(ctype: ChartType, bars: Candle[]) {
  if (isLineType(ctype)) return bars.map((c) => ({ time: c.t as UTCTimestamp, value: c.c }))
  const src = ctype === 'heikin' ? heikinAshi(bars) : bars
  return src.map((c) => ({ time: c.t as UTCTimestamp, open: c.o, high: c.h, low: c.l, close: c.c }))
}
