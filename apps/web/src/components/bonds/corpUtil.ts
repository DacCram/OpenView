import type { BondIssuer, CorporateBonds, CreditTier } from '../../lib/apiV2'

export interface BarLayout { treasuryPct: number; spreadPct: number; totalPct: number }

/**
 * Two-tone bar geometry. Widths are percentages of the TRACK; the whole bar is proportional to (treasury + spread)
 * relative to `maxYield` (the largest yield in the list), and the split is treasury : spread.
 */
export function barLayout(treasuryYield: number | null | undefined, spreadBps: number | null | undefined, maxYield: number): BarLayout {
  const t = treasuryYield != null && isFinite(treasuryYield) ? Math.max(0, treasuryYield) : 0
  const s = spreadBps != null && isFinite(spreadBps) ? Math.max(0, spreadBps / 100) : 0
  if (!(maxYield > 0) || t + s <= 0) return { treasuryPct: 0, spreadPct: 0, totalPct: 0 }
  const scale = 100 / maxYield
  let tp = t * scale, sp = s * scale
  const total = Math.min(100, tp + sp)
  if (tp + sp > 100) { const k = 100 / (tp + sp); tp *= k; sp *= k }
  // keep a tiny spread visible when it exists
  if (s > 0 && sp < 1.2) { tp = Math.max(0, tp - (1.2 - sp)); sp = 1.2 }
  return { treasuryPct: tp, spreadPct: sp, totalPct: total }
}

/** Treasury + spread, in percent points. */
export const barTotal = (treasury: number | null | undefined, bps: number | null | undefined): number => Math.max(0, treasury ?? 0) + Math.max(0, (bps ?? 0) / 100)
export const maxOf = (vals: (number | null | undefined)[]): number => Math.max(0, ...vals.filter((v): v is number => v != null && isFinite(v)))

export const fmtYieldPct = (v: number | null | undefined): string => (v == null || !isFinite(v) ? '—' : `${v.toFixed(2)}%`)
export const fmtCoupon = (c: number | null | undefined): string | null => (c == null || !isFinite(c) ? null : `${c.toFixed(2)}%`)
export const fmtSpreadBps = (bps: number | null | undefined): string => (bps == null || !isFinite(bps) ? '—' : `${bps.toFixed(1)} bps`)

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** ISO date (YYYY-MM-DD[...]) -> "Nov 15, 2036" without timezone shifts. null on bad input. */
export function fmtIsoDate(iso: string | null | undefined): string | null {
  const m = iso ? /^(\d{4})-(\d{2})-(\d{2})/.exec(iso) : null
  if (!m) return null
  const mo = Number(m[2]) - 1
  if (mo < 0 || mo > 11) return null
  return `${MON[mo]} ${Number(m[3])}, ${m[1]}`
}

/** "6.55% · Nov 15, 2036" (+ " · A2" rating when present). */
export function issuerSub(b: Pick<BondIssuer, 'coupon' | 'maturity' | 'rating'>): string {
  return [fmtCoupon(b.coupon), fmtIsoDate(b.maturity), b.rating].filter(Boolean).join(' · ')
}

/** Rating string (S&P "BBB-", Moody's "Baa3", Fitch) -> true if investment grade; null when unknown. */
export function ratingIsIG(rating: string | null | undefined): boolean | null {
  if (!rating) return null
  const r = rating.trim()
  if (/^(AAA|AA|A|BBB)[+-]?$/i.test(r)) return true
  if (/^(Aaa|Aa[123]?|A[123]?|Baa[123]?)$/.test(r)) return true
  if (/^(BB|B|CCC|CC|C|D)[+-]?$/i.test(r) || /^(Ba|B|Caa|Ca|C)[123]?$/.test(r)) return false
  return null
}
/** Unknown rating: fall back to spread (>= 400 bps G-spread is conventionally high-yield territory). */
export const issuerIsIG = (b: Pick<BondIssuer, 'rating' | 'gSpreadBps'>): boolean => ratingIsIG(b.rating) ?? b.gSpreadBps < 400

export type CorpFilter = 'ig' | 'hy' | 'etf' | 'all'
export type CorpSort = 'yield' | 'spread' | null
export const TIER_LABEL: Record<CreditTier['id'], string> = { IG: 'IG Master', AAA: 'AAA', AA: 'AA', A: 'A', BBB: 'BBB', HY: 'High Yield' }
export const IG_TIERS: CreditTier['id'][] = ['IG', 'AAA', 'AA', 'A', 'BBB']
export const tierBucket = (id: CreditTier['id']): 'ig' | 'hy' => (id === 'HY' ? 'hy' : 'ig')

export function filterTiers(tiers: CreditTier[], f: CorpFilter): CreditTier[] {
  if (f === 'etf') return []
  const ok = tiers.filter((t) => t.yield != null)
  return f === 'all' ? ok : ok.filter((t) => tierBucket(t.id) === f)
}
export function filterIssuers(list: BondIssuer[], f: CorpFilter): BondIssuer[] {
  if (f === 'etf') return []
  if (f === 'all') return list
  return list.filter((b) => (f === 'ig') === issuerIsIG(b))
}
export function sortBy<T>(rows: T[], key: CorpSort, y: (r: T) => number | null, s: (r: T) => number | null): T[] {
  if (!key) return rows
  const g = key === 'yield' ? y : s
  return [...rows].sort((a, b) => (g(b) ?? -Infinity) - (g(a) ?? -Infinity))
}

/** Compact dashboard rows: issuers when present, else the quality ladder (never invented). */
export function compactTiers(tiers: CreditTier[], n = 5): CreditTier[] {
  const order: CreditTier['id'][] = ['IG', 'AAA', 'AA', 'A', 'BBB']
  return order.map((id) => tiers.find((t) => t.id === id)).filter((t): t is CreditTier => !!t && t.yield != null).slice(0, n)
}

/** Source line built only from reported source statuses. */
export function sourceLine(d: Pick<CorporateBonds, 'sources' | 'issuers' | 'etfs' | 'tiers'>): string {
  const ok = d.sources.filter((s) => s.status === 'ok').map((s) => s.name)
  const bad = d.sources.filter((s) => s.status === 'blocked' || s.status === 'error')
  const parts: string[] = []
  if (ok.length) parts.push(`Source: ${ok.join(' · ')}`)
  else if (d.tiers.length || d.etfs.length) parts.push('Source: upstream providers')
  else parts.push('No bond sources available right now')
  if (d.issuers.length === 0) parts.push('issuer-level bond quotes unavailable')
  for (const b of bad) if (!/finra|trace/i.test(b.name) || d.issuers.length > 0) parts.push(`${b.name} ${b.status === 'blocked' ? 'blocked' : 'unavailable'}`)
  return parts.join('; ')
}
