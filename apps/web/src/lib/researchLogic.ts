/**
 * Pure logic for the v4 research panel (components/research/**). No React, no DOM - everything here is unit-tested.
 * Honest-data rule: every function returns null instead of guessing when an input is missing or meaningless.
 */
import type { Estimates, EstRow, SnapshotKey, Targets } from './apiV4'

export const DASH = '—'
const MINUS = '−'
export const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

// ------------------------------------------------------------------ number formatting
/** "1.23B", "45.6M", "456M", "8.20K", "-2.50B". Three significant digits above 1K. null/NaN -> "—". */
export function compactNumber(n: number | null | undefined): string {
  if (!isNum(n)) return DASH
  const a = Math.abs(n)
  const sign = n < 0 ? '-' : ''
  const scaled = (v: number, suffix: string): string => {
    const d = v < 10 ? 2 : v < 100 ? 1 : 0
    return `${sign}${v.toFixed(d)}${suffix}`
  }
  if (a >= 1e12) return scaled(a / 1e12, 'T')
  if (a >= 1e9) return scaled(a / 1e9, 'B')
  if (a >= 1e6) return scaled(a / 1e6, 'M')
  if (a >= 1e3) return scaled(a / 1e3, 'K')
  return `${sign}${Number(a.toFixed(2))}`
}

/** Full-precision value for hover titles: "1,234,567,890". */
export function fullNumber(n: number | null | undefined, maxDecimals = 2): string {
  if (!isNum(n)) return DASH
  return n.toLocaleString('en-US', { maximumFractionDigits: maxDecimals })
}

/** EPS / per-share figure: "2.34", "-0.45". */
export const fmtEps = (n: number | null | undefined): string => (isNum(n) ? n.toFixed(2) : DASH)
/** Multiples: "24.3x" (null for non-positive earnings handled by callers). */
export const fmtMultiple = (n: number | null | undefined, digits = 1): string => (isNum(n) ? `${n.toFixed(digits)}x` : DASH)
/** Plain percent "12.3%"; `signed` adds "+" for positives. */
export function fmtPercent(n: number | null | undefined, digits = 1, signed = false): string {
  if (!isNum(n)) return DASH
  return `${signed && n > 0 ? '+' : ''}${n.toFixed(digits)}%`
}
/** Money with symbol: "$187.32". */
export const fmtMoney = (n: number | null | undefined, digits = 2, symbol = '$'): string =>
  (isNum(n) ? `${n < 0 ? '-' : ''}${symbol}${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}` : DASH)

/** Sign class for performance numbers. */
export const dirOf = (n: number | null | undefined): 'up' | 'down' | 'flat' => (!isNum(n) || n === 0 ? 'flat' : n > 0 ? 'up' : 'down')

// ------------------------------------------------------------------ valuation maths (live-price aware)
/** Forward P/E = price / EPS. Null when EPS is missing or <= 0 (a multiple of negative earnings is meaningless). */
export function forwardPe(price: number | null | undefined, epsAvg: number | null | undefined): number | null {
  if (!isNum(price) || !isNum(epsAvg) || epsAvg <= 0 || price <= 0) return null
  return price / epsAvg
}
/**
 * Forward P/S = marketCap / revenue. `priceRatio` = livePrice / priceAtSnapshot rescales the (possibly stale) market cap
 * to the live quote. Null on missing / non-positive inputs.
 */
export function forwardPs(marketCap: number | null | undefined, revenueAvg: number | null | undefined, priceRatio = 1): number | null {
  if (!isNum(marketCap) || !isNum(revenueAvg) || revenueAvg <= 0 || marketCap <= 0) return null
  if (!isNum(priceRatio) || priceRatio <= 0) return null
  return (marketCap * priceRatio) / revenueAvg
}
/** Forward PEG = forward P/E / expected EPS growth (%). Needs positive growth; else null. */
export function forwardPeg(fwdPe: number | null | undefined, epsGrowthPct: number | null | undefined): number | null {
  if (!isNum(fwdPe) || !isNum(epsGrowthPct) || epsGrowthPct <= 0 || fwdPe <= 0) return null
  return fwdPe / epsGrowthPct
}
/** Implied net income = EPS x shares; shares derived as marketCap / price (both at the snapshot). Null if anything is missing. */
export function impliedNetIncome(epsAvg: number | null | undefined, marketCap: number | null | undefined, snapshotPrice: number | null | undefined): number | null {
  if (!isNum(epsAvg) || !isNum(marketCap) || !isNum(snapshotPrice) || snapshotPrice <= 0 || marketCap <= 0) return null
  return epsAvg * (marketCap / snapshotPrice)
}
/** (target / price - 1) * 100. */
export function upsidePct(price: number | null | undefined, target: number | null | undefined): number | null {
  if (!isNum(price) || !isNum(target) || price <= 0) return null
  return (target / price - 1) * 100
}
/** (actual - estimate) / |estimate| * 100. Null when the estimate is 0 / missing. */
export function surprisePct(actual: number | null | undefined, estimate: number | null | undefined): number | null {
  if (!isNum(actual) || !isNum(estimate) || estimate === 0) return null
  return ((actual - estimate) / Math.abs(estimate)) * 100
}

export interface LiveEstRow {
  forwardPe: number | null; forwardPs: number | null; peg: number | null; netIncome: number | null
  netIncomeImplied: boolean
}
/**
 * Re-derives the price-dependent columns of an estimate row from the live price, falling back to the server values
 * only where a client recompute is impossible (never invents numbers).
 */
export function liveEstRow(row: EstRow, livePrice: number | null | undefined, snapshotPrice: number | null | undefined, marketCap: number | null | undefined): LiveEstRow {
  const eps = row.eps?.avg ?? null
  const rev = row.revenue?.avg ?? null
  const live = isNum(livePrice) && livePrice > 0
  const fwdPe = live ? forwardPe(livePrice, eps) : row.forwardPe
  const ratio = live && isNum(snapshotPrice) && snapshotPrice > 0 ? livePrice / snapshotPrice : 1
  const ps = forwardPs(marketCap, rev, ratio) ?? (isNum(row.forwardPs) ? row.forwardPs * ratio : null)
  let peg: number | null
  if (!live) peg = row.peg
  else {
    const g = forwardPeg(fwdPe, row.eps?.yoyPct)
    // server PEG may use another growth basis: rescale it by the P/E move rather than dropping it
    peg = g ?? (isNum(row.peg) && isNum(row.forwardPe) && row.forwardPe > 0 && isNum(fwdPe) ? row.peg * (fwdPe / row.forwardPe) : null)
  }
  const ni = row.netIncome ?? impliedNetIncome(eps, marketCap, snapshotPrice)
  return { forwardPe: fwdPe ?? null, forwardPs: ps, peg, netIncome: ni, netIncomeImplied: true }
}

// ------------------------------------------------------------------ target spectrum
export type SpectrumEdge = 'below' | 'above' | null
export interface Spectrum {
  low: number; high: number
  /** 0..1 along the track (low = 0, high = 1). Always clamped. */
  pos: { price: number | null; mean: number | null; median: number | null }
  /** price outside [low, high]: which side (pin is drawn at the edge). */
  edge: SpectrumEdge
  /** the raw (unclamped) position of the price, may be <0 or >1; useful for how far outside it is. */
  rawPricePos: number | null
}
const clamp01 = (n: number): number => Math.min(1, Math.max(0, n))
/** Positions of price / mean / median along the low..high track. Null when low/high are unusable. */
export function targetSpectrum(t: Pick<Targets, 'low' | 'high' | 'mean' | 'median'> & { price: number | null | undefined }): Spectrum | null {
  const { low, high } = t
  if (!isNum(low) || !isNum(high) || high < low) return null
  const span = high - low
  const at = (v: number | null | undefined): number | null => (!isNum(v) ? null : span === 0 ? 0.5 : (v - low) / span)
  const rawPrice = at(t.price)
  const mean = at(t.mean)
  const median = at(t.median)
  return {
    low, high,
    pos: { price: rawPrice == null ? null : clamp01(rawPrice), mean: mean == null ? null : clamp01(mean), median: median == null ? null : clamp01(median) },
    edge: rawPrice == null ? null : rawPrice < 0 ? 'below' : rawPrice > 1 ? 'above' : null,
    rawPricePos: rawPrice,
  }
}

/**
 * Nudges label centres apart so neighbours are at least `minGap` px apart, keeping every centre inside [min, max].
 * Input order is preserved in the output. Simple forward/backward relaxation - good enough for 2-4 labels.
 */
export function spreadLabels(centers: readonly number[], minGap: number, min: number, max: number): number[] {
  const idx = centers.map((c, i) => ({ c: Math.min(max, Math.max(min, c)), i })).sort((a, b) => a.c - b.c)
  if (!idx.length) return []
  for (let pass = 0; pass < 8; pass++) {
    for (let k = 1; k < idx.length; k++) {
      const gap = idx[k].c - idx[k - 1].c
      if (gap < minGap) { const push = (minGap - gap) / 2; idx[k - 1].c -= push; idx[k].c += push }
    }
    // keep inside bounds
    for (let k = 0; k < idx.length; k++) idx[k].c = Math.min(max, Math.max(min, idx[k].c))
    for (let k = idx.length - 2; k >= 0; k--) if (idx[k + 1].c - idx[k].c < minGap) idx[k].c = Math.max(min, idx[k + 1].c - minGap)
    for (let k = 1; k < idx.length; k++) if (idx[k].c - idx[k - 1].c < minGap) idx[k].c = Math.min(max, idx[k - 1].c + minGap)
  }
  const out = new Array<number>(centers.length)
  for (const { c, i } of idx) out[i] = c
  return out
}

export interface RatingSegment { key: 'strongBuy' | 'buy' | 'hold' | 'sell' | 'strongSell'; label: string; count: number; frac: number }
export const RATING_LABELS: Record<RatingSegment['key'], string> = { strongBuy: 'Strong buy', buy: 'Buy', hold: 'Hold', sell: 'Sell', strongSell: 'Strong sell' }
/** Consensus bar segments in display order with their fraction of the total; total 0 -> all fractions 0. */
export function ratingSegments(r: Pick<Targets['rating'], RatingSegment['key']>): { total: number; segments: RatingSegment[] } {
  const keys: RatingSegment['key'][] = ['strongBuy', 'buy', 'hold', 'sell', 'strongSell']
  const counts = keys.map((k) => (isNum(r[k]) && r[k] > 0 ? r[k] : 0))
  const total = counts.reduce((a, b) => a + b, 0)
  return { total, segments: keys.map((key, i) => ({ key, label: RATING_LABELS[key], count: counts[i], frac: total ? counts[i] / total : 0 })) }
}
/** Rating-mean (1 = strong buy .. 5 = strong sell, Yahoo/Finnhub style) -> label. */
export function ratingLabelFromMean(mean: number | null | undefined): string | null {
  if (!isNum(mean)) return null
  if (mean <= 1.5) return 'Strong buy'
  if (mean <= 2.5) return 'Buy'
  if (mean <= 3.5) return 'Hold'
  if (mean <= 4.5) return 'Sell'
  return 'Strong sell'
}

// ------------------------------------------------------------------ dates & countdown
export interface CountdownParts { past: boolean; days: number; hours: number; minutes: number; seconds: number; totalSec: number }
/** Splits |target - now| into d/h/m/s. `target` and `now` are unix seconds. */
export function countdownParts(targetSec: number | null | undefined, nowSec: number = Date.now() / 1000): CountdownParts | null {
  if (!isNum(targetSec)) return null
  const diff = Math.trunc(targetSec - nowSec)
  const t = Math.abs(diff)
  return { past: diff < 0, days: Math.floor(t / 86400), hours: Math.floor((t % 86400) / 3600), minutes: Math.floor((t % 3600) / 60), seconds: t % 60, totalSec: t }
}
/** "12d 4h" (>=1 day), "4h 12m" (>=1 h), "12m 30s" (<1 h); "12d 4h ago" when past. Null in -> "—". */
export function formatCountdown(p: CountdownParts | null): string {
  if (!p) return DASH
  const body = p.days >= 1 ? `${p.days}d ${p.hours}h` : p.hours >= 1 ? `${p.hours}h ${p.minutes}m` : `${p.minutes}m ${p.seconds}s`
  return p.past ? `${body} ago` : body
}
/** "Fri, Jan 30, 2026" in UTC (dates from the API are day-resolution unix seconds). */
export function fmtDay(sec: number | null | undefined): string {
  if (!isNum(sec)) return DASH
  return new Date(sec * 1000).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}
/** "Jan 30" (no year) for table cells. */
export function fmtDayShort(sec: number | null | undefined): string {
  if (!isNum(sec)) return DASH
  return new Date(sec * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}
/** ISO date (YYYY-MM-DD...) -> "Dec 2025". Invalid -> the raw string. */
export function fmtPeriod(iso: string | null | undefined): string {
  if (!iso) return DASH
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T00:00:00Z` : iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })
}
/** ISO date -> "Jan 30, 2026". */
export function fmtIsoDay(iso: string | null | undefined): string {
  if (!iso) return DASH
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T00:00:00Z` : iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}
export const EARNINGS_TIME_LABEL: Record<'bmo' | 'amc', string> = { bmo: 'Before market open', amc: 'After market close' }

// ------------------------------------------------------------------ small series helpers
export interface SparkBar { i: number; /** 0..1 height as a fraction of the axis half/extent */ frac: number; neg: boolean; value: number | null }
/**
 * Bars for an inline spark series. `values` are in display order (chronological, oldest first).
 * Positive-only series sit on the baseline; mixed series put the zero line proportionally (see `zero`: 0 = top .. 1 = bottom).
 * `frac` is measured against the series' largest magnitude so bars are comparable.
 */
export function sparkBars(values: readonly (number | null | undefined)[]): { bars: SparkBar[]; zero: number } {
  const nums = values.filter(isNum)
  if (!nums.length) return { bars: values.map((_, i) => ({ i, frac: 0, neg: false, value: null })), zero: 1 }
  const max = Math.max(0, ...nums)
  const min = Math.min(0, ...nums)
  const span = max - min || 1
  const zero = max / span
  return {
    zero,
    bars: values.map((v, i) => (isNum(v) ? { i, frac: Math.abs(v) / span, neg: v < 0, value: v } : { i, frac: 0, neg: false, value: null })),
  }
}

/** YoY % from two values; null when the base is 0 / missing. Uses |base| so a loss narrowing shows as positive. */
export function yoyPct(cur: number | null | undefined, prev: number | null | undefined): number | null {
  if (!isNum(cur) || !isNum(prev) || prev === 0) return null
  return ((cur - prev) / Math.abs(prev)) * 100
}

export type Revision = Estimates['revisions'][number]
/** Trend points oldest -> newest: 90d, 60d, 30d, 7d ago, current. Null members stay null (the line breaks, never interpolates). */
export function revisionTrend(trend: Revision['trend']): { label: string; value: number | null }[] {
  return [
    { label: '90d ago', value: trend.d90 }, { label: '60d ago', value: trend.d60 }, { label: '30d ago', value: trend.d30 },
    { label: '7d ago', value: trend.d7 }, { label: 'Now', value: trend.current },
  ].map((p) => ({ ...p, value: isNum(p.value) ? p.value : null }))
}
/** Net revisions (up - down); null when either side is missing. */
export const netRevisions = (up: number | null | undefined, down: number | null | undefined): number | null => (isNum(up) && isNum(down) ? up - down : null)

/** Matches a revision block to an estimate row by period code or label; falls back to null. */
export function findRevisionFor(row: EstRow, revisions: readonly Revision[]): Revision | null {
  const p = row.period.toLowerCase()
  const l = row.label.toLowerCase()
  return revisions.find((r) => { const rp = r.period.toLowerCase(); return rp === p || rp === l }) ?? null
}

/** Insider buy/sell balance in -1..1 from buy and sell counts (or values); null when there is no activity. */
export function insiderBias(buys: number | null | undefined, sells: number | null | undefined): number | null {
  const b = isNum(buys) && buys > 0 ? buys : 0
  const s = isNum(sells) && sells > 0 ? sells : 0
  return b + s === 0 ? null : (b - s) / (b + s)
}

// ------------------------------------------------------------------ snapshot grid
export type SnapKind = 'num1' | 'num2' | 'x' | 'pct' | 'perf' | 'compact'
export interface SnapField { key: SnapshotKey; label: string; kind: SnapKind; hint?: string }
export interface SnapGroup { title: string; fields: SnapField[] }
export const SNAPSHOT_GROUPS: SnapGroup[] = [
  { title: 'Valuation', fields: [
    { key: 'pe', label: 'P/E', kind: 'x' }, { key: 'forwardPe', label: 'Fwd P/E', kind: 'x' }, { key: 'peg', label: 'PEG', kind: 'num2' },
    { key: 'ps', label: 'P/S', kind: 'x' }, { key: 'pb', label: 'P/B', kind: 'x' }, { key: 'evEbitda', label: 'EV/EBITDA', kind: 'x' },
  ] },
  { title: 'Profitability', fields: [
    { key: 'roePct', label: 'ROE', kind: 'pct' }, { key: 'grossMarginPct', label: 'Gross margin', kind: 'pct' },
    { key: 'operatingMarginPct', label: 'Operating margin', kind: 'pct' }, { key: 'netMarginPct', label: 'Net margin', kind: 'pct' },
    { key: 'debtToEquity', label: 'Debt/Eq', kind: 'num2' },
  ] },
  { title: 'Trading', fields: [
    { key: 'marketCap', label: 'Market cap', kind: 'compact' }, { key: 'beta', label: 'Beta', kind: 'num2' },
    { key: 'shortFloatPct', label: 'Short float', kind: 'pct' }, { key: 'relVolume', label: 'Rel volume', kind: 'x' },
    { key: 'avgVolume', label: 'Avg volume', kind: 'compact' }, { key: 'sharesFloat', label: 'Float', kind: 'compact' },
    { key: 'atr14', label: 'ATR (14)', kind: 'num2' }, { key: 'atrPct', label: 'ATR %', kind: 'pct' }, { key: 'rsi14', label: 'RSI (14)', kind: 'num1' },
  ] },
  { title: 'Trend', fields: [
    { key: 'sma20Pct', label: 'vs SMA20', kind: 'perf' }, { key: 'sma50Pct', label: 'vs SMA50', kind: 'perf' }, { key: 'sma200Pct', label: 'vs SMA200', kind: 'perf' },
    { key: 'from52wHighPct', label: 'vs 52W high', kind: 'perf' }, { key: 'from52wLowPct', label: 'vs 52W low', kind: 'perf' },
  ] },
  { title: 'Performance', fields: [
    { key: 'perf1w', label: '1 week', kind: 'perf' }, { key: 'perf1m', label: '1 month', kind: 'perf' }, { key: 'perf3m', label: '3 months', kind: 'perf' },
    { key: 'perf6m', label: '6 months', kind: 'perf' }, { key: 'perfYtd', label: 'Year to date', kind: 'perf' }, { key: 'perf1y', label: '1 year', kind: 'perf' },
  ] },
]
/** Formats a snapshot value for its kind; 'perf' is signed. Null -> "—". */
export function fmtSnap(kind: SnapKind, v: number | null | undefined): string {
  if (!isNum(v)) return DASH
  switch (kind) {
    case 'num1': return v.toFixed(1)
    case 'num2': return v.toFixed(2)
    case 'x': return `${v.toFixed(2)}x`
    case 'pct': return `${v.toFixed(2)}%`
    case 'perf': return `${v > 0 ? '+' : v < 0 ? MINUS : ''}${Math.abs(v).toFixed(2)}%`
    case 'compact': return compactNumber(v)
  }
}

// ------------------------------------------------------------------ financial statement display order
export const KEY_LINES: ReadonlySet<string> = new Set(['totalRevenue', 'grossProfit', 'operatingIncome', 'netIncome', 'freeCashFlow', 'totalCash', 'totalDebt'])
export const PER_SHARE_LINES: ReadonlySet<string> = new Set(['dilutedEps', 'basicEps', 'eps'])
const FIN_ORDER: Record<'income' | 'balance' | 'cashflow', string[]> = {
  income: ['totalRevenue', 'grossProfit', 'operatingIncome', 'ebitda', 'netIncome', 'dilutedEps'],
  balance: ['totalCash', 'totalDebt', 'totalAssets', 'totalLiabilities', 'stockholdersEquity'],
  cashflow: ['operatingCashFlow', 'capitalExpenditure', 'freeCashFlow', 'shareRepurchases', 'dividendsPaid'],
}
/** Stable display order: the contract's required keys first (in finance order), then any extras in server order. */
export function orderLines<T extends { key: string }>(statement: 'income' | 'balance' | 'cashflow', lines: readonly T[]): T[] {
  const rank = (k: string): number => { const i = FIN_ORDER[statement].indexOf(k); return i < 0 ? 999 : i }
  return lines.map((l, i) => ({ l, i })).sort((a, b) => rank(a.l.key) - rank(b.l.key) || a.i - b.i).map((x) => x.l)
}

// ------------------------------------------------------------------ grade metric formatting
/** Formats a factor-metric value by its key: *Pct / perf* -> percent, valuation multiples -> "x", otherwise 2 decimals. */
export function fmtMetricValue(key: string, v: number | null | undefined): string {
  if (!isNum(v)) return DASH
  if (/Pct$|^perf|^netRevisions/i.test(key)) return key.startsWith('netRevisions') ? v.toFixed(0) : `${v.toFixed(1)}%`
  if (/^(forwardPe|pe|ps|pb|evEbitda)$/.test(key)) return `${v.toFixed(1)}x`
  return v.toFixed(2)
}
/** "62nd" style ordinal for a percentile (rounded). */
export function ordinal(n: number | null | undefined): string {
  if (!isNum(n)) return DASH
  const r = Math.round(n)
  const s = ['th', 'st', 'nd', 'rd'], v = r % 100
  return `${r}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`
}
