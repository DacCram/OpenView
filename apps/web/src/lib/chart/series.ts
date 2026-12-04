import {
  AreaSeries, BarSeries, CandlestickSeries, LineSeries,
  type IChartApi, type ISeriesApi, type SeriesType, type UTCTimestamp,
} from 'lightweight-charts'
import type { Candle } from '../api'
import { heikinAshi } from '../indicators'
import { GAIN, LOSS } from './indicatorSeries'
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

export function createMainSeries(chart: IChartApi, ctype: ChartType, upTrend: boolean): ISeriesApi<SeriesType> {
  const base = { lastValueVisible: true, priceLineVisible: true }
  if (ctype === 'area') {
    return chart.addSeries(AreaSeries, { ...base, lineColor: upTrend ? GAIN : LOSS, topColor: upTrend ? 'rgba(0,230,118,.28)' : 'rgba(255,77,94,.28)', bottomColor: 'rgba(0,0,0,0)', lineWidth: 2 })
  }
  if (ctype === 'line') return chart.addSeries(LineSeries, { ...base, color: '#38E1FF', lineWidth: 2 })
  if (ctype === 'bar') return chart.addSeries(BarSeries, { ...base, upColor: GAIN, downColor: LOSS })
  const hollow = ctype === 'hollow'
  return chart.addSeries(CandlestickSeries, {
    ...base, upColor: hollow ? 'rgba(0,0,0,0)' : GAIN, downColor: LOSS,
    borderUpColor: GAIN, borderDownColor: LOSS, wickUpColor: GAIN, wickDownColor: LOSS, borderVisible: true,
  })
}

export function toMainData(ctype: ChartType, bars: Candle[]) {
  if (isLineType(ctype)) return bars.map((c) => ({ time: c.t as UTCTimestamp, value: c.c }))
  const src = ctype === 'heikin' ? heikinAshi(bars) : bars
  return src.map((c) => ({ time: c.t as UTCTimestamp, open: c.o, high: c.h, low: c.l, close: c.c }))
}
