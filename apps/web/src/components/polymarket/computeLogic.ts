import type { Chip, ComputeResponse } from '../../lib/apiV4'
import { fmtCompact } from '../../lib/format'
import { niceTicks, scaleLinear } from '../../lib/svg'

export const CHIPS: Chip[] = ['B300', 'B200', 'H200', 'H100']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** '2026-12' -> 'Dec 2026'. Unparseable input is returned unchanged. */
export function monthLabel(m: string): string {
  const x = /^(\d{4})-(\d{2})$/.exec(m)
  return x && MONTHS[+x[2] - 1] ? `${MONTHS[+x[2] - 1]} ${x[1]}` : m
}
/** '2026-12' -> 'Dec 26' (axis labels). */
export function monthShort(m: string): string {
  const x = /^(\d{4})-(\d{2})$/.exec(m)
  return x && MONTHS[+x[2] - 1] ? `${MONTHS[+x[2] - 1]} ${x[1].slice(2)}` : m
}

export const availableChips = (available: Partial<Record<Chip, string[]>> | undefined): Chip[] => CHIPS.filter((c) => (available?.[c]?.length ?? 0) > 0)
export const monthsFor = (available: Partial<Record<Chip, string[]>> | undefined, chip: Chip): string[] => [...(available?.[chip] ?? [])].sort()

/** Keep the user's chip/month when they exist; otherwise the first available chip and the closest month. */
export function resolveSelection(available: Partial<Record<Chip, string[]>> | undefined, chip: Chip, month: string): { chip: Chip; month: string } {
  const chips = availableChips(available)
  if (!chips.length) return { chip, month }
  const c = chips.includes(chip) ? chip : chips[0]
  const months = monthsFor(available, c)
  if (months.includes(month)) return { chip: c, month }
  const key = (m: string) => { const x = /^(\d{4})-(\d{2})$/.exec(m); return x ? +x[1] * 12 + +x[2] : 0 }
  const want = key(month)
  const nearest = months.reduce((best, m) => (Math.abs(key(m) - want) < Math.abs(key(best) - want) ? m : best), months[0])
  return { chip: c, month: nearest }
}

export const fmtUsd = (v: number | null | undefined, digits = 2): string => (v == null || !isFinite(v) ? '—' : `$${v.toFixed(digits)}`)
export const fmtVolume = (v: number | null | undefined): string => (v == null || !isFinite(v) ? '—' : `$${fmtCompact(v)}`)
/** Probability change as percentage points. The API sends fractions (0.02 = 2pp); values beyond +-1 can only already be pp. */
export const toPp = (v: number | null | undefined): number | null => (v == null || !isFinite(v) ? null : Math.abs(v) <= 1 ? v * 100 : v)
export function fmtPp(v: number | null | undefined): string {
  const pp = toPp(v)
  if (pp == null) return '—'
  const r = Math.round(pp * 10) / 10
  return `${r > 0 ? '+' : r < 0 ? '-' : ''}${Math.abs(r).toFixed(1)} pp`
}
export const fmtProb = (p: number | null | undefined, digits = 0): string => (p == null || !isFinite(p) ? '—' : `${(p * 100).toFixed(digits)}%`)

/* ---------------- distribution histogram ---------------- */
export interface Bin { x0: number; x1: number; prob: number; label: string; tail: 'low' | 'high' | null }
export interface Histogram { bins: Bin[]; min: number; max: number }

const money = (v: number): string => `$${Number.isInteger(v) ? v : v.toFixed(2).replace(/0$/, '')}`

/** Distribution buckets -> drawable bins. Open-ended tails borrow the typical finite bucket width. */
export function buildHistogram(dist: ComputeResponse['distribution'] | undefined): Histogram | null {
  const rows = (dist ?? []).filter((r) => isFinite(r.prob))
  if (!rows.length) return null
  const widths = rows.filter((r) => r.lo != null && r.hi != null && r.hi > r.lo).map((r) => (r.hi as number) - (r.lo as number)).sort((a, b) => a - b)
  const step = widths.length ? widths[Math.floor(widths.length / 2)] : null
  if (step == null) return null
  const bins: Bin[] = rows.map((r) => {
    if (r.lo == null && r.hi != null) return { x0: r.hi - step, x1: r.hi, prob: r.prob, label: `Under ${money(r.hi)}`, tail: 'low' as const }
    if (r.hi == null && r.lo != null) return { x0: r.lo, x1: r.lo + step, prob: r.prob, label: `${money(r.lo)} and above`, tail: 'high' as const }
    return { x0: r.lo as number, x1: r.hi as number, prob: r.prob, label: `${money(r.lo as number)} to ${money(r.hi as number)}`, tail: null }
  }).filter((b) => isFinite(b.x0) && isFinite(b.x1) && b.x1 > b.x0).sort((a, b) => a.x0 - b.x0)
  if (!bins.length) return null
  return { bins, min: bins[0].x0, max: bins[bins.length - 1].x1 }
}
/** 0..1 position of a price along the histogram's x axis (clamped). */
export function xFraction(price: number, h: Pick<Histogram, 'min' | 'max'>): number {
  return h.max === h.min ? 0.5 : Math.min(1, Math.max(0, (price - h.min) / (h.max - h.min)))
}
export const modeBinIndex = (h: Histogram): number => h.bins.reduce((best, b, i, a) => (b.prob > a[best].prob ? i : best), 0)

/* ---------------- forward curve ---------------- */
export interface CurvePoint { month: string; x: number; y: number | null; value: number | null; current: boolean }
export interface CurveGeo { points: CurvePoint[]; yTicks: { v: number; y: number }[]; yMin: number; yMax: number }

/** Term structure geometry: months on x (even spacing), implied $/GPU-hr on y with a padded domain. null when nothing can be drawn. */
export function curveGeometry(curve: ComputeResponse['curve'] | undefined, currentMonth: string, w: number, h: number, pad = { l: 40, r: 12, t: 14, b: 22 }): CurveGeo | null {
  const rows = [...(curve ?? [])].sort((a, b) => a.month.localeCompare(b.month))
  const vals = rows.map((r) => r.impliedPrice).filter((v): v is number => v != null && isFinite(v))
  if (rows.length < 2 || vals.length < 1) return null
  let lo = Math.min(...vals), hi = Math.max(...vals)
  const span = hi - lo || Math.max(0.1, hi * 0.1)
  lo -= span * 0.15; hi += span * 0.15
  if (lo > 0 && lo - span * 0.15 < 0) lo = 0
  const sy = scaleLinear(hi, lo, pad.t, h - pad.b)
  const sx = (i: number) => pad.l + (rows.length === 1 ? 0.5 : i / (rows.length - 1)) * (w - pad.l - pad.r)
  const points = rows.map((r, i) => ({ month: r.month, x: sx(i), y: r.impliedPrice != null && isFinite(r.impliedPrice) ? sy(r.impliedPrice) : null, value: r.impliedPrice ?? null, current: r.month === currentMonth }))
  return { points, yTicks: niceTicks(lo, hi, 3).map((v) => ({ v, y: sy(v) })), yMin: lo, yMax: hi }
}
/** Which month labels to print along the axis so they never collide (every `n`-th, always incl. the current month). */
export function axisLabelIndexes(points: CurvePoint[], maxLabels: number): Set<number> {
  const n = points.length
  const step = Math.max(1, Math.ceil(n / Math.max(1, maxLabels)))
  const out = new Set<number>()
  for (let i = 0; i < n; i += step) out.add(i)
  const cur = points.findIndex((p) => p.current)
  if (cur >= 0) { for (const i of [...out]) if (i !== cur && Math.abs(i - cur) < Math.ceil(step / 2 + 0.5)) out.delete(i); out.add(cur) }
  return out
}
