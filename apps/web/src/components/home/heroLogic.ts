import type { CandleV4 } from '../../lib/apiV4'

export type HeroRange = '1D' | '5D' | '1M' | '3M' | '6M' | 'YTD' | '1Y'
export interface RangeCfg { id: HeroRange; interval: string; range: string; prepost: boolean; since: string; intraday: boolean }
export const HERO_RANGES: RangeCfg[] = [
  { id: '1D', interval: '5m', range: '1d', prepost: true, since: 'Today', intraday: true },
  { id: '5D', interval: '15m', range: '5d', prepost: false, since: 'Past 5 days', intraday: true },
  { id: '1M', interval: '1d', range: '1mo', prepost: false, since: 'Past month', intraday: false },
  { id: '3M', interval: '1d', range: '3mo', prepost: false, since: 'Past 3 months', intraday: false },
  { id: '6M', interval: '1d', range: '6mo', prepost: false, since: 'Past 6 months', intraday: false },
  { id: 'YTD', interval: '1d', range: 'ytd', prepost: false, since: 'Year to date', intraday: false },
  { id: '1Y', interval: '1d', range: '1y', prepost: false, since: 'Past year', intraday: false },
]
export const rangeCfg = (id: HeroRange): RangeCfg => HERO_RANGES.find((r) => r.id === id) ?? HERO_RANGES[0]

export interface Change { abs: number; pct: number | null }
/** Change of `price` against `base` (null when base is missing/zero). */
export function changeVs(price: number | null | undefined, base: number | null | undefined): Change | null {
  if (price == null || base == null || !isFinite(price) || !isFinite(base) || base === 0) return null
  return { abs: price - base, pct: ((price - base) / base) * 100 }
}

/**
 * Baseline for the figures: previous close for 1D (matches the exchange's day change), otherwise the first close of the range.
 * Falls back to the first candle when the quote has no previous close.
 */
export function baselineFor(range: HeroRange, candles: { c: number }[], prevClose: number | null | undefined): number | null {
  if (range === '1D' && prevClose != null && isFinite(prevClose) && prevClose > 0) return prevClose
  return candles.length ? candles[0].c : null
}

export function rangeExtremes(candles: { c: number }[]): { low: number; high: number } | null {
  if (!candles.length) return null
  let low = Infinity, high = -Infinity
  for (const k of candles) { if (k.c < low) low = k.c; if (k.c > high) high = k.c }
  return { low, high }
}

/** Candles flagged as pre/after-market (`ext`) -> {time, value:1|0} for the shaded band; empty when none. */
export function extBand(candles: CandleV4[]): { time: number; value: number }[] {
  return candles.some((k) => k.ext) ? candles.map((k) => ({ time: k.t, value: k.ext ? 1 : 0 })) : []
}

/** Time label for the hovered point: time of day for intraday, date otherwise. */
export function hoverLabel(t: number, intraday: boolean): string {
  const d = new Date(t * 1000)
  return intraday
    ? d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}
