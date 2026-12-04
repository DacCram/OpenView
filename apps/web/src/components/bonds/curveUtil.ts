import type { SpreadStatus, YieldPoint } from '../../lib/apiV2'

export const TENORS = ['1M', '3M', '6M', '1Y', '2Y', '5Y', '10Y', '20Y', '30Y'] as const

/** Contract: bps<0 Inverted, 0<=bps<25 Flat, else Normal. */
export function classifySpread(bps: number | null | undefined): SpreadStatus | null {
  if (bps == null || !isFinite(bps)) return null
  return bps < 0 ? 'Inverted' : bps < 25 ? 'Flat' : 'Normal'
}

/** Spread status is conveyed by text (green/red are reserved for price performance); only 'Inverted' gets the amber warning tone. */
export const spreadColor = (s: SpreadStatus | null): string => (s === 'Inverted' ? 'rgb(var(--amber))' : s === 'Flat' ? 'rgb(var(--ink-2))' : 'rgb(var(--ink-3))')

/** Difference in basis points between two percent yields, rounded to 0.1 bp. */
export function bpsDiff(a: number | null | undefined, b: number | null | undefined): number | null {
  if (a == null || b == null || !isFinite(a) || !isFinite(b)) return null
  return Math.round((a - b) * 1000) / 10
}

export function fmtBps(v: number | null | undefined, unit = false): string {
  if (v == null || !isFinite(v)) return '—'
  const n = Math.round(v)
  return `${n > 0 ? '+' : ''}${n}${unit ? ' bps' : ''}`
}

export const fmtYield = (v: number | null | undefined): string => (v == null || !isFinite(v) ? '—' : `${v.toFixed(2)}%`)

/** Yield/spread changes are market moves (rate up/down): neutral ink for flat, gain/loss colour for the sign like any price delta. */
export const bpsClass = (v: number | null | undefined): string => (v == null || v === 0 ? 'text-ink-3' : v > 0 ? 'text-gain' : 'text-loss')

export type CurveRef = 'm1Ago' | 'y1Ago'
export const REF_LABEL: Record<CurveRef, string> = { m1Ago: '1M ago', y1Ago: '1Y ago' }

/** e.g. "10Y +12 bps vs 1M ago". */
export function curveShiftSummary(curve: YieldPoint[], tenor: string, ref: CurveRef): string | null {
  const p = curve.find((c) => c.tenor === tenor)
  const d = p ? bpsDiff(p.current, p[ref]) : null
  return d == null ? null : `${tenor} ${fmtBps(d, true)} vs ${REF_LABEL[ref]}`
}

/** Overall steepening/flattening read from 2Y and 10Y moves vs a reference. */
export function curveShiftVerdict(curve: YieldPoint[], ref: CurveRef): string | null {
  const t2 = curve.find((c) => c.tenor === '2Y'), t10 = curve.find((c) => c.tenor === '10Y')
  if (!t2 || !t10) return null
  const now = bpsDiff(t10.current, t2.current), then = bpsDiff(t10[ref], t2[ref])
  if (now == null || then == null) return null
  const d = now - then
  if (Math.abs(d) < 2) return 'Curve broadly unchanged'
  return d > 0 ? `Curve steepening (2s10s ${fmtBps(d, true)})` : `Curve flattening (2s10s ${fmtBps(d, true)})`
}

export const hasCurve = (c: YieldPoint[] | undefined): c is YieldPoint[] => !!c && c.filter((p) => p.current != null).length >= 2
