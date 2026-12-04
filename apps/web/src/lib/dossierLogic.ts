/**
 * Pure helpers for the company dossier (formatters, gauge/needle mapping, seasonals geometry, tints).
 * Everything here is side-effect free so it can be unit tested (see dossierLogic.test.ts).
 */
import type { Rating } from './apiV2'

const DASH = '—'
const ok = (n: number | null | undefined): n is number => n != null && typeof n === 'number' && isFinite(n)

/** Compact big-number formatter: 4.62T / 15.30B / 120.5M / 8.2K. Null -> "—". */
export function fmtBig(n: number | null | undefined, digits = 2): string {
  if (!ok(n)) return DASH
  const a = Math.abs(n)
  const s = n < 0 ? '-' : ''
  if (a >= 1e12) return `${s}${(a / 1e12).toFixed(digits)}T`
  if (a >= 1e9) return `${s}${(a / 1e9).toFixed(digits)}B`
  if (a >= 1e6) return `${s}${(a / 1e6).toFixed(digits)}M`
  if (a >= 1e3) return `${s}${(a / 1e3).toFixed(1)}K`
  return `${s}${a.toFixed(0)}`
}
/** Plain fixed decimals, null -> "—". */
export const fmtDec = (n: number | null | undefined, d = 2): string => (ok(n) ? n.toFixed(d) : DASH)
/** Ratio such as P/E: "34.20" (null -> "—"). Negative ratios are shown as-is. */
export const fmtRatio = fmtDec
/** Percent value (already in %), no sign: "12.34%". */
export const fmtPctPlain = (n: number | null | undefined, d = 2): string => (ok(n) ? `${n.toFixed(d)}%` : DASH)
/** Percent value with explicit sign: "+1.20%" / "-3.40%". */
export function fmtPctSigned(n: number | null | undefined, d = 2): string {
  if (!ok(n)) return DASH
  return `${n > 0 ? '+' : ''}${n.toFixed(d)}%`
}
export function fmtSignedNum(n: number | null | undefined, d = 2): string {
  if (!ok(n)) return DASH
  return `${n > 0 ? '+' : ''}${n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}`
}
/** Relative volume "0.51x". */
export const fmtRel = (r: number | null | undefined): string => (ok(r) ? `${r.toFixed(2)}x` : DASH)
export function relVolume(volume: number | null | undefined, avg: number | null | undefined): number | null {
  if (!ok(volume) || !ok(avg) || avg <= 0) return null
  return volume / avg
}

/** Split a formatted price into whole part (with separators + the dot) and the decimals so the decimals can be emphasised. */
export function splitPrice(price: number | null | undefined, digits?: number): { whole: string; dec: string } {
  if (!ok(price)) return { whole: DASH, dec: '' }
  const d = digits ?? (Math.abs(price) >= 1 ? 2 : 4)
  const s = price.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })
  const i = s.lastIndexOf('.')
  if (i < 0) return { whole: s, dec: '' }
  return { whole: s.slice(0, i + 1), dec: s.slice(i + 1) }
}

/** Earnings countdown label from days-until (preferred) or a unix timestamp. */
export function countdownLabel(daysUntil: number | null | undefined, date: number | null | undefined, nowSec = Date.now() / 1000): string {
  let d: number | null = ok(daysUntil) ? daysUntil : null
  if (d == null && ok(date)) d = Math.ceil((date - nowSec) / 86400)
  if (d == null) return DASH
  if (d < 0) return `${Math.abs(d)} day${Math.abs(d) === 1 ? '' : 's'} ago`
  if (d === 0) return 'Today'
  if (d === 1) return 'Tomorrow'
  return `In ${d} days`
}
export function fmtDateShort(ts: number | null | undefined): string {
  if (!ok(ts)) return DASH
  return new Date(ts * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

export type SessionTone = 'open' | 'ext' | 'closed'
/** quote.marketState (yfinance: REGULAR/PRE/POST/PREPRE/POSTPOST/CLOSED, other feeds: open/closed) -> label + tone. */
export function sessionInfo(state: string | null | undefined): { label: string; tone: SessionTone } {
  const s = (state ?? '').toUpperCase()
  if (s === 'REGULAR' || s === 'OPEN') return { label: 'Market open', tone: 'open' }
  if (s === 'PRE' || s === 'PREPRE') return { label: 'Pre-market', tone: 'ext' }
  if (s === 'POST' || s === 'POSTPOST') return { label: 'After-hours', tone: 'ext' }
  return { label: 'Closed', tone: 'closed' }
}

/** Performance tile tint: sign + magnitude -> alpha 0.06..0.18 (saturates at +/-25%). */
export function perfTint(pct: number | null | undefined): { sign: 1 | -1 | 0; alpha: number } {
  if (!ok(pct) || pct === 0) return { sign: 0, alpha: 0 }
  const m = Math.min(1, Math.abs(pct) / 25)
  return { sign: pct > 0 ? 1 : -1, alpha: +(0.06 + m * 0.12).toFixed(3) }
}

/* ---------------- gauges ---------------- */
export const RATING_LABELS: Rating[] = ['Strong Sell', 'Sell', 'Neutral', 'Buy', 'Strong Buy']

/** Piecewise-linear map of x over ascending `breaks` onto equal-width positions 0..1 (len(breaks)-1 segments). */
export function piecewise(x: number, breaks: number[]): number {
  const n = breaks.length - 1
  if (x <= breaks[0]) return 0
  if (x >= breaks[n]) return 1
  for (let i = 0; i < n; i++) {
    if (x <= breaks[i + 1]) return (i + (x - breaks[i]) / (breaks[i + 1] - breaks[i])) / n
  }
  return 1
}
/** Technicals score (-1..1, TradingView thresholds -.5/-.1/.1/.5) -> gauge value -1..1 where the 5 segments are equal width. */
export const techNeedle = (score: number | null | undefined): number | null =>
  ok(score) ? piecewise(Math.max(-1, Math.min(1, score)), [-1, -0.5, -0.1, 0.1, 0.5, 1]) * 2 - 1 : null
/** Analyst recommendationMean (1 = strong buy .. 5 = strong sell; segments at 1.5/2.5/3.5/4.5) -> gauge value -1..1. */
export const analystNeedle = (mean: number | null | undefined): number | null =>
  ok(mean) ? (1 - piecewise(Math.max(1, Math.min(5, mean)), [1, 1.5, 2.5, 3.5, 4.5, 5])) * 2 - 1 : null
/** Level index 0..4 (Strong Sell..Strong Buy) -> gauge value at that segment centre. */
export const levelNeedle = (level: number): number => (Math.max(0, Math.min(4, level)) + 0.5) / 5 * 2 - 1
export const ratingLevel = (r: Rating | string | null | undefined): number => Math.max(0, RATING_LABELS.indexOf(r as Rating))
/** Gauge value -1..1 -> segment index 0..4. */
export const needleSegment = (v: number): number => Math.max(0, Math.min(4, Math.floor(((v + 1) / 2) * 5)))
/** Needle rotation in degrees (-90 = hard left .. +90 = hard right). */
export const needleAngle = (v: number): number => Math.max(-1, Math.min(1, v)) * 90
export const analystRatingFromMean = (m: number | null | undefined): Rating | null => {
  if (!ok(m)) return null
  return m <= 1.5 ? 'Strong Buy' : m <= 2.5 ? 'Buy' : m <= 3.5 ? 'Neutral' : m <= 4.5 ? 'Sell' : 'Strong Sell'
}
/** Sentiment -> semantic colour token name. */
export const ratingTone = (r: Rating | string | null | undefined): 'gain' | 'loss' | 'neutral' =>
  r === 'Buy' || r === 'Strong Buy' ? 'gain' : r === 'Sell' || r === 'Strong Sell' ? 'loss' : 'neutral'

/** Annular arc path (center cx,cy; angles in degrees where -90 = left, 0 = up, +90 = right). */
export function arcPath(cx: number, cy: number, r: number, a0: number, a1: number): string {
  const pt = (a: number) => { const t = ((a - 90) * Math.PI) / 180; return [cx + r * Math.cos(t), cy + r * Math.sin(t)] as const }
  const [x0, y0] = pt(a0), [x1, y1] = pt(a1)
  return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`
}

/** Analyst counts -> proportional segments (strong sell .. strong buy order), each 0..1. */
export function countShares(c: { strongBuy: number; buy: number; hold: number; sell: number; strongSell: number } | null | undefined): number[] {
  if (!c) return [0, 0, 0, 0, 0]
  const arr = [c.strongSell, c.sell, c.hold, c.buy, c.strongBuy].map((x) => (ok(x) && x > 0 ? x : 0))
  const t = arr.reduce((a, b) => a + b, 0)
  return t ? arr.map((x) => x / t) : [0, 0, 0, 0, 0]
}
/** Position (0..100) of v within [lo, hi], clamped. */
export const rangePct = (v: number | null | undefined, lo: number | null | undefined, hi: number | null | undefined): number | null =>
  ok(v) && ok(lo) && ok(hi) && hi > lo ? Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100)) : null
export const upsidePct = (target: number | null | undefined, price: number | null | undefined): number | null =>
  ok(target) && ok(price) && price > 0 ? (target / price - 1) * 100 : null

/* ---------------- seasonals ---------------- */
export interface SeasonPoint { doy: number; pct: number }
export interface SeasonSeries { year: number; points: SeasonPoint[] }
export const MONTH_STARTS = [1, 32, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335] // non-leap day-of-year of the 1st
export const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** Linear scale factory. */
export const scaleLinear = (d0: number, d1: number, r0: number, r1: number) => (v: number): number =>
  d1 === d0 ? (r0 + r1) / 2 : r0 + ((v - d0) / (d1 - d0)) * (r1 - r0)

/** SVG path "M x y L x y ..." for points mapped through sx/sy (skips non-finite). */
export function linePath(points: SeasonPoint[], sx: (doy: number) => number, sy: (pct: number) => number): string {
  let d = ''
  for (const p of points) {
    if (!ok(p.doy) || !ok(p.pct)) continue
    d += `${d ? 'L' : 'M'}${sx(p.doy).toFixed(1)} ${sy(p.pct).toFixed(1)}`
  }
  return d
}
/** Value at `doy` by linear interpolation between neighbours; null when doy is outside the series (+tolerance days). */
export function valueAtDoy(points: SeasonPoint[], doy: number, tol = 4): number | null {
  if (!points.length) return null
  const first = points[0], last = points[points.length - 1]
  if (doy < first.doy - tol || doy > last.doy + tol) return null
  if (doy <= first.doy) return first.pct
  if (doy >= last.doy) return last.pct
  let lo = 0, hi = points.length - 1
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (points[m].doy <= doy) lo = m; else hi = m }
  const a = points[lo], b = points[hi]
  return b.doy === a.doy ? a.pct : a.pct + ((doy - a.doy) / (b.doy - a.doy)) * (b.pct - a.pct)
}
/** Nearest point by day-of-year. */
export function nearestByDoy(points: SeasonPoint[], doy: number): SeasonPoint | null {
  let best: SeasonPoint | null = null, bd = Infinity
  for (const p of points) { const d = Math.abs(p.doy - doy); if (d < bd) { bd = d; best = p } }
  return best
}
/** "Mar 14" for a given year/doy. */
export function doyLabel(year: number, doy: number): string {
  const d = new Date(Date.UTC(year, 0, 1) + (Math.max(1, Math.round(doy)) - 1) * 86400000)
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}
export const dayOfYear = (d: Date): number => Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 0)) / 86400000)
/** Rounded y-axis ticks covering [min,max] always including 0. */
export function niceTicks(min: number, max: number, count = 4): number[] {
  const lo = Math.min(0, min), hi = Math.max(0, max)
  const span = hi - lo || 1
  const raw = span / count
  const mag = Math.pow(10, Math.floor(Math.log10(raw)))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw
  const out: number[] = []
  let v = Math.floor(lo / step + 1e-9) * step
  for (let i = 0; i < 20; i++) { out.push(+v.toFixed(6)); if (v >= hi - 1e-9) break; v += step }
  return out
}

/** "NASDAQ Global Select" -> "NASDAQ", "New York Stock Exchange" -> "NYSE", "LSE"/"London..." -> "LSE", else first word (max 8 chars). */
export function shortExchange(ex: string | null | undefined): string | null {
  if (!ex) return null
  const u = ex.toUpperCase()
  if (u.includes('NASDAQ') || u === 'NMS' || u === 'NGM' || u === 'NCM') return 'NASDAQ'
  if (u.includes('NYSE') || u.includes('NEW YORK') || u === 'NYQ') return 'NYSE'
  if (u.includes('LONDON') || u === 'LSE' || u === 'LON') return 'LSE'
  if (u.includes('CRYPTO') || u.includes('CCC')) return 'Crypto'
  return u.split(/[\s,.-]+/)[0].slice(0, 8) || null
}
