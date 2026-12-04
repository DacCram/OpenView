/** Pure ranking + series helpers for the comps modal (unit tested in compLogic.test.ts). */
import type { Dossier } from '../../lib/apiV2'
import { fmtBig, fmtDec, fmtPctPlain, fmtPctSigned } from '../../lib/dossierLogic'

export type Direction = 'lower' | 'higher'
export interface MetricDef {
  id: string; label: string; dir: Direction
  /** when true, zero/negative values are not meaningful ("lower is better" must not reward a negative P/E) */
  positiveOnly?: boolean
  get: (d: Dossier, oneYear: number | null) => number | null
  fmt: (n: number | null) => string
}
export const METRICS: MetricDef[] = [
  { id: 'pe', label: 'P/E (TTM)', dir: 'lower', positiveOnly: true, get: (d) => d.stats.pe, fmt: (n) => fmtDec(n) },
  { id: 'fpe', label: 'Forward P/E', dir: 'lower', positiveOnly: true, get: (d) => d.stats.forwardPe, fmt: (n) => fmtDec(n) },
  { id: 'peg', label: 'PEG', dir: 'lower', positiveOnly: true, get: (d) => d.stats.peg, fmt: (n) => fmtDec(n) },
  { id: 'evebitda', label: 'EV / EBITDA', dir: 'lower', positiveOnly: true, get: (d) => d.stats.evEbitda, fmt: (n) => fmtDec(n) },
  { id: 'ps', label: 'Price / Sales', dir: 'lower', positiveOnly: true, get: (d) => d.stats.priceSales, fmt: (n) => fmtDec(n) },
  { id: 'gm', label: 'Gross margin', dir: 'higher', get: (d) => d.stats.grossMargin, fmt: (n) => fmtPctPlain(n) },
  { id: 'om', label: 'Operating margin', dir: 'higher', get: (d) => d.stats.operatingMargin, fmt: (n) => fmtPctPlain(n) },
  { id: 'nm', label: 'Net margin', dir: 'higher', get: (d) => d.stats.netMargin, fmt: (n) => fmtPctPlain(n) },
  { id: 'rg', label: 'Revenue growth (YoY)', dir: 'higher', get: (d) => d.stats.revenueGrowth, fmt: (n) => fmtPctPlain(n) },
  { id: 'roe', label: 'ROE', dir: 'higher', get: (d) => d.stats.roe, fmt: (n) => fmtPctPlain(n) },
  { id: 'de', label: 'Debt / Equity', dir: 'lower', get: (d) => d.stats.debtEquity, fmt: (n) => fmtDec(n) },
  { id: 'dy', label: 'Dividend yield', dir: 'higher', get: (d) => d.stats.dividendYield, fmt: (n) => fmtPctPlain(n) },
  { id: 'r1y', label: '1Y return', dir: 'higher', get: (d, oneYear) => d.performance['1Y'] ?? oneYear, fmt: (n) => fmtPctSigned(n) },
]
export const CONTEXT_ROWS: { id: string; label: string; get: (d: Dossier) => string }[] = [
  { id: 'mc', label: 'Market cap', get: (d) => fmtBig(d.stats.marketCap) },
]

const ok = (n: number | null | undefined): n is number => n != null && typeof n === 'number' && isFinite(n)

/**
 * Indices of the best value(s) in a row. Nulls are ignored; with fewer than two comparable values nothing is highlighted;
 * exact ties all win (and a row where every value ties highlights nothing).
 */
export function bestIndices(values: (number | null | undefined)[], dir: Direction, positiveOnly = false): number[] {
  const cand: { i: number; v: number }[] = []
  values.forEach((v, i) => { if (ok(v) && (!positiveOnly || v > 0)) cand.push({ i, v }) })
  if (cand.length < 2) return []
  const best = cand.reduce((a, c) => (dir === 'lower' ? Math.min(a, c.v) : Math.max(a, c.v)), dir === 'lower' ? Infinity : -Infinity)
  const winners = cand.filter((c) => c.v === best).map((c) => c.i)
  return winners.length === cand.length ? [] : winners
}

/** Rows of the comparison table with the winning column indices. */
export function rankTable(dossiers: (Dossier | null | undefined)[], oneYear: (number | null)[] = []): { metric: MetricDef; values: (number | null)[]; best: number[] }[] {
  return METRICS.map((metric) => {
    const values = dossiers.map((d, i) => (d ? metric.get(d, oneYear[i] ?? null) : null))
    return { metric, values, best: bestIndices(values, metric.dir, metric.positiveOnly) }
  })
}

/** {t,c} closes -> % change vs the first close. */
export function normalise(points: { t: number; c: number }[]): { t: number; pct: number }[] {
  const base = points.find((p) => ok(p.c) && p.c !== 0)
  if (!base) return []
  return points.filter((p) => ok(p.c)).map((p) => ({ t: p.t, pct: (p.c / base.c - 1) * 100 }))
}
/** Value at (or immediately before) time t via binary search; null before the first point or after the last by > `tol` seconds. */
export function valueAtTime(points: { t: number; pct: number }[], t: number, tol = 6 * 86400): number | null {
  if (!points.length) return null
  if (t < points[0].t - tol || t > points[points.length - 1].t + tol) return null
  let lo = 0, hi = points.length - 1
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (points[m].t <= t) lo = m; else hi = m - 1 }
  return points[lo].pct
}
export const totalReturn = (points: { t: number; c: number }[]): number | null => {
  const n = normalise(points)
  return n.length ? n[n.length - 1].pct : null
}
