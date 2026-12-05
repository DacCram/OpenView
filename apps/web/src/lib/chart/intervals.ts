import type { Interval } from '../api'

/** UI intervals. 3m / 30m / 2h do not exist on the API and are resampled client-side from 1m / 15m / 1h. */
export type ChartInterval = '1m' | '3m' | '5m' | '15m' | '30m' | '1h' | '2h' | '4h' | '1d' | '1w' | '1mo'

export interface IntervalDef {
  id: ChartInterval
  label: string
  /** API interval actually requested */
  api: Interval
  /** bar length in seconds (as displayed) */
  secs: number
  /** true when bars must be resampled client-side from the `api` interval */
  resample: boolean
}

export const INTERVALS: IntervalDef[] = [
  { id: '1m', label: '1m', api: '1m', secs: 60, resample: false },
  { id: '3m', label: '3m', api: '1m', secs: 180, resample: true },
  { id: '5m', label: '5m', api: '5m', secs: 300, resample: false },
  { id: '15m', label: '15m', api: '15m', secs: 900, resample: false },
  { id: '30m', label: '30m', api: '15m', secs: 1800, resample: true },
  { id: '1h', label: '1H', api: '1h', secs: 3600, resample: false },
  { id: '2h', label: '2H', api: '1h', secs: 7200, resample: true },
  { id: '4h', label: '4H', api: '4h', secs: 14400, resample: false },
  { id: '1d', label: '1D', api: '1d', secs: 86400, resample: false },
  { id: '1w', label: '1W', api: '1w', secs: 604800, resample: false },
  { id: '1mo', label: '1M', api: '1mo', secs: 2592000, resample: false },
]
export const FAV_INTERVALS: ChartInterval[] = ['1m', '5m', '15m', '1h', '4h', '1d', '1w', '1mo']
export const EXTRA_INTERVALS: ChartInterval[] = ['3m', '30m', '2h']
/** Number keys 1..6 on the chart page. */
export const HOTKEY_INTERVALS: ChartInterval[] = ['1m', '5m', '15m', '1h', '1d', '1w']
/** Extended-hours bars only exist on intraday intervals. */
export const supportsExtended = (id: ChartInterval): boolean => intervalDef(id).secs < 86400

const BY_ID = new Map(INTERVALS.map((d) => [d.id, d]))
export const intervalDef = (id: ChartInterval): IntervalDef => BY_ID.get(id) ?? BY_ID.get('1d')!
export const isIntervalId = (v: unknown): v is ChartInterval => typeof v === 'string' && BY_ID.has(v as ChartInterval)
/** Daily and above: timestamps are dates, time-of-day is hidden. */
export const isDailyPlus = (id: ChartInterval): boolean => intervalDef(id).secs >= 86400

export type ChartType = 'candles' | 'hollow' | 'heikin' | 'area' | 'line' | 'bar'
export const CHART_TYPES: { id: ChartType; label: string }[] = [
  { id: 'candles', label: 'Candles' },
  { id: 'hollow', label: 'Hollow candles' },
  { id: 'heikin', label: 'Heikin-Ashi' },
  { id: 'area', label: 'Area' },
  { id: 'line', label: 'Line' },
  { id: 'bar', label: 'Bars' },
]
export const isChartType = (v: unknown): v is ChartType => CHART_TYPES.some((t) => t.id === v)
