import type { SpreadStats } from '../../lib/apiV4'

export type Regime = 'tight' | 'normal' | 'elevated' | 'stressed'
export interface RegimeInfo { id: Regime; label: string }

/**
 * Where today's spread sits in its own history (percentile of the selected window):
 * below 20 tight, 20 to 60 normal, 60 to 85 elevated, 85 and above stressed. A reading of the window, not a forecast.
 */
export function spreadRegime(percentile: number | null | undefined): RegimeInfo | null {
  if (percentile == null || !Number.isFinite(percentile)) return null
  if (percentile < 20) return { id: 'tight', label: 'Tight' }
  if (percentile < 60) return { id: 'normal', label: 'Normal' }
  if (percentile < 85) return { id: 'elevated', label: 'Elevated' }
  return { id: 'stressed', label: 'Stressed' }
}

export function ordinal(n: number): string {
  const r = Math.round(n), m100 = r % 100, m10 = r % 10
  const suf = m100 >= 11 && m100 <= 13 ? 'th' : m10 === 1 ? 'st' : m10 === 2 ? 'nd' : m10 === 3 ? 'rd' : 'th'
  return `${r}${suf}`
}

/** Percentile (0..100, mid-rank for ties) of `v` among the points; null when there are none. */
export function percentileOfPoints(points: readonly { bps: number }[], v: number): number | null {
  const xs = points.map((p) => p.bps).filter((x) => Number.isFinite(x))
  if (!xs.length || !Number.isFinite(v)) return null
  let less = 0, eq = 0
  for (const x of xs) { if (x < v) less++; else if (x === v) eq++ }
  return ((less + 0.5 * eq) / xs.length) * 100
}

/** Stats from raw points, used only when the server omits them. */
export function statsFromPoints(points: readonly { bps: number }[]): SpreadStats {
  const xs = points.map((p) => p.bps).filter((x) => Number.isFinite(x))
  if (!xs.length) return { current: null, avg: null, min: null, max: null, percentile: null }
  const cur = xs[xs.length - 1]
  return { current: cur, avg: xs.reduce((a, b) => a + b, 0) / xs.length, min: Math.min(...xs), max: Math.max(...xs), percentile: percentileOfPoints(points, cur) }
}

export const fmtBpsPlain = (v: number | null | undefined): string => (v == null || !Number.isFinite(v) ? '—' : `${Math.round(v)} bps`)

/** One sentence for the readout, e.g. "HY OAS is at the 31st percentile of the last 5 years: tight to normal." */
export function regimeSentence(label: string, windowLabel: string, s: SpreadStats): string | null {
  const reg = spreadRegime(s.percentile)
  if (!reg || s.percentile == null) return null
  return `${label} is at the ${ordinal(s.percentile)} percentile of the last ${windowLabel}, a ${reg.label.toLowerCase()} reading.`
}
