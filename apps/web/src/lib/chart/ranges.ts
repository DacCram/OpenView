import type { Interval } from '../api'
import { intervalDef, type ChartInterval } from './intervals'

export type RangeId = '1D' | '5D' | '1M' | '3M' | '6M' | 'YTD' | '1Y' | '5Y' | 'All'
export type ApiRange = '1d' | '5d' | '1mo' | '3mo' | '6mo' | 'ytd' | '1y' | '2y' | '5y' | 'max'
export const RANGE_IDS: RangeId[] = ['1D', '5D', '1M', '3M', '6M', 'YTD', '1Y', '5Y', 'All']

export interface RangePreset {
  id: RangeId
  /** interval auto-selected when the range button is clicked */
  interval: ChartInterval
  /** `range` query param to fetch (a bit more than the window so the user can pan back) */
  fetch: ApiRange
  /** nominal window length in days; null = All / session-based / YTD handled in rangeWindow */
  days: number | null
}
export const RANGE_PRESETS: Record<RangeId, RangePreset> = {
  '1D': { id: '1D', interval: '5m', fetch: '5d', days: 1 },
  '5D': { id: '5D', interval: '15m', fetch: '1mo', days: 5 },
  '1M': { id: '1M', interval: '1h', fetch: '3mo', days: 30 },
  '3M': { id: '3M', interval: '1d', fetch: '1y', days: 91 },
  '6M': { id: '6M', interval: '1d', fetch: '1y', days: 182 },
  YTD: { id: 'YTD', interval: '1d', fetch: '2y', days: null },
  '1Y': { id: '1Y', interval: '1d', fetch: '2y', days: 365 },
  '5Y': { id: '5Y', interval: '1w', fetch: 'max', days: 1826 },
  All: { id: 'All', interval: '1w', fetch: 'max', days: null },
}
export const rangeToInterval = (id: RangeId): ChartInterval => RANGE_PRESETS[id].interval

const API_RANGE_DAYS: [ApiRange, number][] = [
  ['1d', 1], ['5d', 5], ['1mo', 31], ['3mo', 92], ['6mo', 183], ['1y', 366], ['2y', 731], ['5y', 1827], ['max', Infinity],
]
/** Max history the upstream serves per base interval (days). Mirrors the API's clamp. */
const MAX_DAYS: Partial<Record<Interval, number>> = { '1m': 5, '5m': 31, '15m': 31, '1h': 731, '4h': 731 }
export const maxDaysFor = (id: ChartInterval): number => MAX_DAYS[intervalDef(id).api] ?? Infinity

/** Calendar days spanned by a range window (YTD computed from `nowSec`; All = Infinity). */
export function rangeSpanDays(id: RangeId, nowSec: number): number {
  if (id === 'All') return Infinity
  if (id === 'YTD') return Math.max(1, (nowSec - ytdStart(nowSec)) / 86400)
  return RANGE_PRESETS[id].days as number
}

/** Can `interval` show the whole `id` window given upstream history limits? */
export function rangeCompatible(id: RangeId, interval: ChartInterval, nowSec = Date.now() / 1000): boolean {
  return rangeSpanDays(id, nowSec) <= maxDaysFor(interval)
}

/** `range` param to request for an interval, optionally so as to cover a selected range window. */
export function fetchRangeFor(interval: ChartInterval, rangeId?: RangeId | null, nowSec = Date.now() / 1000): ApiRange {
  if (rangeId && RANGE_PRESETS[rangeId].interval === interval) return RANGE_PRESETS[rangeId].fetch
  // intraday YTD: the API has an exact `ytd` range (cheaper than a rounded-up 1y/2y)
  if (rangeId === 'YTD' && Number.isFinite(maxDaysFor(interval)) && rangeCompatible('YTD', interval, nowSec)) return 'ytd'
  const base = DEFAULT_FETCH[interval]
  if (!rangeId) return base
  const need = rangeSpanDays(rangeId, nowSec) * 1.1
  const cover = (API_RANGE_DAYS.find(([, d]) => d >= need) ?? API_RANGE_DAYS[API_RANGE_DAYS.length - 1])[0]
  return API_RANGE_DAYS.findIndex(([r]) => r === cover) > API_RANGE_DAYS.findIndex(([r]) => r === base) ? cover : base
}
const DEFAULT_FETCH: Record<ChartInterval, ApiRange> = {
  '1m': '5d', '3m': '5d', '5m': '1mo', '15m': '1mo', '30m': '1mo', '1h': '1y', '2h': '1y', '4h': '2y', '1d': '5y', '1w': 'max', '1mo': 'max',
}

/** Bars shown by default (no range selected) so the chart opens at a readable zoom. */
export const DEFAULT_VISIBLE_BARS: Record<ChartInterval, number> = {
  '1m': 390, '3m': 260, '5m': 300, '15m': 260, '30m': 260, '1h': 260, '2h': 260, '4h': 240, '1d': 250, '1w': 260, '1mo': 120,
}

/** Jan 1 00:00 UTC of the year containing `nowSec`. */
export function ytdStart(nowSec: number): number {
  const y = new Date(nowSec * 1000).getUTCFullYear()
  return Date.UTC(y, 0, 1) / 1000
}

/** Start time of the most recent "session": walk back while gaps stay below `gapSecs`, never further than `capSecs`. */
export function lastSessionStart(times: number[], gapSecs: number, capSecs: number): number | null {
  if (!times.length) return null
  const last = times[times.length - 1]
  let start = last
  for (let i = times.length - 2; i >= 0; i--) {
    if (times[i + 1] - times[i] > gapSecs || last - times[i] > capSecs) break
    start = times[i]
  }
  return start
}

/** Start time of the n-th most recent distinct UTC day that has bars. */
export function nthLastDayStart(times: number[], n: number): number | null {
  if (!times.length) return null
  let days = 0, prevDay = -1, start: number | null = null
  for (let i = times.length - 1; i >= 0; i--) {
    const d = Math.floor(times[i] / 86400)
    if (d !== prevDay) { days++; prevDay = d; if (days > n) break }
    start = times[i]
  }
  return start
}

/** Minimum bars shown by the 1D button before it widens to the previous session. */
const MIN_1D_BARS = 24

/**
 * Exact visible time window for a range button, anchored on the latest bar.
 * Returns null for "All" (caller should fit content) or when there is no data.
 */
export function rangeWindow(id: RangeId, times: number[], barSecs: number): { from: number; to: number } | null {
  if (!times.length || id === 'All') return null
  const to = times[times.length - 1]
  let from: number | null
  if (id === '1D') {
    const gap = Math.max(barSecs * 12, 3 * 3600)
    from = lastSessionStart(times, gap, 86400)
    // just after the open there are only a handful of bars: include the previous session so the view is readable
    if (from != null && times.filter((t) => t >= from!).length < MIN_1D_BARS) {
      const f = from
      from = lastSessionStart(times.filter((t) => t < f), gap, 86400) ?? from
    }
  }
  else if (id === '5D') from = nthLastDayStart(times, 5)
  else if (id === 'YTD') from = ytdStart(to)
  else from = to - (RANGE_PRESETS[id].days as number) * 86400
  if (from == null) return null
  return { from: Math.max(from, times[0]), to }
}
