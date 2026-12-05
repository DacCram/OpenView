import type { Targets } from '../apiV4'

export interface TargetLine { kind: 'low' | 'mean' | 'high'; label: string; price: number; upsidePct: number | null }

const money = (n: number): string => `$${n >= 1000 ? n.toLocaleString('en-US', { maximumFractionDigits: 0 }) : n.toFixed(2)}`
export const fmtUpside = (p: number): string => `${p >= 0 ? '+' : ''}${p.toFixed(1)}%`

/**
 * Wall Street 12-month price targets as drawable lines: Low / Mean / High, skipping missing values.
 * Upside is measured against `ref` (the live/last price, falling back to the research price). Returns [] when nothing usable.
 */
export function targetLines(t: Pick<Targets, 'low' | 'mean' | 'high' | 'price'> | null | undefined, ref?: number | null): TargetLine[] {
  if (!t) return []
  const base = ref != null && ref > 0 ? ref : t.price != null && t.price > 0 ? t.price : null
  const out: TargetLine[] = []
  const add = (kind: TargetLine['kind'], name: string, v: number | null) => {
    if (v == null || !Number.isFinite(v) || v <= 0) return
    const upsidePct = base ? ((v - base) / base) * 100 : null
    out.push({ kind, label: `${name} ${money(v)}${upsidePct != null ? ` ${fmtUpside(upsidePct)}` : ''}`, price: v, upsidePct })
  }
  add('high', 'High', t.high)
  add('mean', 'Mean', t.mean)
  add('low', 'Low', t.low)
  return out
}
