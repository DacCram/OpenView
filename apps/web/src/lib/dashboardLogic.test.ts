import { describe, expect, it } from 'vitest'
import { heatFill, heatStep, layoutSectors, squarify } from './treemap'
import { barLayout, barTotal, compactTiers, fmtCoupon, fmtIsoDate, fmtSpreadBps, filterIssuers, filterTiers, issuerIsIG, issuerSub, ratingIsIG, sortBy, sourceLine } from '../components/bonds/corpUtil'
import { countdown, dayDiff, isUpcoming, shortMacroTitle, fmtDayHeading, fmtEventDate, groupByDay, mergeEvents } from '../components/events/eventsUtil'
import type { BondIssuer, CreditTier } from './apiV2'

const area = (r: { w: number; h: number }) => r.w * r.h
const overlap = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))

describe('squarify', () => {
  const rect = { x: 10, y: 20, w: 400, h: 250 }
  const items = [6, 6, 4, 3, 2, 2, 1].map((v, i) => ({ id: `n${i}`, value: v }))
  const out = squarify(items, rect)
  it('places every positive item inside the rect, areas proportional to value, filling it', () => {
    expect(out).toHaveLength(7)
    const total = items.reduce((a, i) => a + i.value, 0)
    for (const t of out) {
      expect(t.x).toBeGreaterThanOrEqual(rect.x - 1e-6); expect(t.y).toBeGreaterThanOrEqual(rect.y - 1e-6)
      expect(t.x + t.w).toBeLessThanOrEqual(rect.x + rect.w + 1e-6); expect(t.y + t.h).toBeLessThanOrEqual(rect.y + rect.h + 1e-6)
      expect(area(t) / area(rect)).toBeCloseTo(t.value / total, 6)
    }
    expect(out.reduce((a, t) => a + area(t), 0)).toBeCloseTo(area(rect), 4)
  })
  it('does not overlap', () => {
    for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) expect(overlap(out[i], out[j])).toBeLessThan(1e-6)
  })
  it('keeps aspect ratios reasonable and is deterministic', () => {
    for (const t of out) expect(Math.max(t.w / t.h, t.h / t.w)).toBeLessThan(4)
    expect(squarify(items, rect)).toEqual(out)
  })
  it('drops zero/negative/NaN and handles empty / degenerate rects', () => {
    expect(squarify([{ id: 'a', value: 0 }, { id: 'b', value: -1 }, { id: 'c', value: NaN }], rect)).toEqual([])
    expect(squarify([], rect)).toEqual([])
    expect(squarify(items, { x: 0, y: 0, w: 0, h: 10 })).toEqual([])
    const one = squarify([{ id: 'a', value: 5 }], rect)
    expect(one[0]).toMatchObject({ x: 10, y: 20, w: 400, h: 250 })
  })
  it('carries data through', () => { expect(squarify([{ id: 'a', value: 1, data: { s: 1 } }], rect)[0].data).toEqual({ s: 1 }) })
})

describe('layoutSectors', () => {
  const rows = [
    { id: 'AAPL', sector: 'Tech', value: 3000, data: 1 }, { id: 'MSFT', sector: 'Tech', value: 2800, data: 2 },
    { id: 'XOM', sector: 'Energy', value: 500, data: 3 }, { id: 'JPM', sector: 'Financials', value: 600, data: 4 },
    { id: 'NOV', sector: null, value: 100, data: 5 }, { id: 'BAD', sector: 'Tech', value: null, data: 6 },
  ]
  const res = layoutSectors(rows, { x: 0, y: 0, w: 600, h: 400 }, { header: 16, gap: 2 })
  it('groups by sector, ignores rows without cap, null sector => Other', () => {
    expect(res.map((s) => s.name).sort()).toEqual(['Energy', 'Financials', 'Other', 'Tech'])
    expect(res.flatMap((s) => s.tiles).map((t) => t.id)).not.toContain('BAD')
  })
  it('tiles stay inside their sector rect, below the header', () => {
    for (const s of res) for (const t of s.tiles) {
      expect(t.x).toBeGreaterThanOrEqual(s.rect.x - 1e-6); expect(t.y).toBeGreaterThanOrEqual(s.rect.y - 1e-6)
      expect(t.x + t.w).toBeLessThanOrEqual(s.rect.x + s.rect.w + 1e-6); expect(t.y + t.h).toBeLessThanOrEqual(s.rect.y + s.rect.h + 1e-6)
    }
    const tech = res.find((s) => s.name === 'Tech')!
    expect(tech.inner.y).toBeGreaterThan(tech.rect.y)
  })
  it('sector area follows total market cap', () => {
    const tech = res.find((s) => s.name === 'Tech')!, en = res.find((s) => s.name === 'Energy')!
    expect(area(tech.rect) / area(en.rect)).toBeCloseTo(5800 / 500, 4)
  })
})

describe('heat scale', () => {
  it('neutral band and monotonic levels', () => {
    expect(heatStep(0.05)).toEqual({ sign: 0, level: 0 })
    expect(heatStep(null)).toEqual({ sign: 0, level: 0 })
    expect(heatStep(0.2)).toEqual({ sign: 1, level: 1 })
    expect(heatStep(-0.7).level).toBe(2)
    expect(heatStep(1.2).level).toBe(3)
    expect(heatStep(2.4).level).toBe(4)
    expect(heatStep(9).level).toBe(5)
    expect(heatStep(-9).sign).toBe(-1)
  })
  it('uses theme vars', () => {
    expect(heatFill(3).background).toContain('--gain')
    expect(heatFill(-3).background).toContain('--loss')
    expect(heatFill(0).background).toContain('--ink')
    expect(heatFill(5).strong).toBe(true)
    expect(heatFill(0.3).strong).toBe(false)
  })
})

describe('bond bar scaling', () => {
  it('widest row fills the track; split is treasury : spread', () => {
    const b = barLayout(4.4, 124.7, barTotal(4.4, 124.7))
    expect(b.totalPct).toBeCloseTo(100, 6)
    expect(b.treasuryPct + b.spreadPct).toBeCloseTo(100, 6)
    expect(b.treasuryPct / b.spreadPct).toBeCloseTo(4.4 / 1.247, 6)
  })
  it('length is proportional to yield relative to the max', () => {
    const max = 8
    const a = barLayout(4, 100, max) // 5% of 8%
    expect(a.totalPct).toBeCloseTo(62.5, 6)
    expect(a.treasuryPct).toBeCloseTo(50, 6); expect(a.spreadPct).toBeCloseTo(12.5, 6)
  })
  it('handles nulls, zero max, tiny spreads and never exceeds the track', () => {
    expect(barLayout(null, null, 5)).toEqual({ treasuryPct: 0, spreadPct: 0, totalPct: 0 })
    expect(barLayout(4, 50, 0).totalPct).toBe(0)
    const tiny = barLayout(4.5, 1, 4.51)
    expect(tiny.spreadPct).toBeGreaterThanOrEqual(1.2)
    const over = barLayout(5, 200, 3)
    expect(over.treasuryPct + over.spreadPct).toBeLessThanOrEqual(100 + 1e-6)
  })
})

describe('bond formatting', () => {
  it('coupon / date / spread', () => {
    expect(fmtCoupon(6.55)).toBe('6.55%'); expect(fmtCoupon(null)).toBeNull()
    expect(fmtIsoDate('2036-11-15')).toBe('Nov 15, 2036'); expect(fmtIsoDate('2036-11-15T00:00:00Z')).toBe('Nov 15, 2036')
    expect(fmtIsoDate('junk')).toBeNull(); expect(fmtIsoDate(null)).toBeNull()
    expect(fmtSpreadBps(124.66)).toBe('124.7 bps'); expect(fmtSpreadBps(null)).toBe('—')
  })
  it('issuer sublabel', () => {
    expect(issuerSub({ coupon: 6.55, maturity: '2036-11-15', rating: null })).toBe('6.55% · Nov 15, 2036')
    expect(issuerSub({ coupon: 6.55, maturity: '2036-11-15', rating: 'A2' })).toBe('6.55% · Nov 15, 2036 · A2')
    expect(issuerSub({ coupon: null, maturity: null, rating: null })).toBe('')
  })
  it('ratings classify IG/HY', () => {
    for (const r of ['AAA', 'AA+', 'A-', 'BBB-', 'Baa3', 'A2', 'Aa1']) expect(ratingIsIG(r)).toBe(true)
    for (const r of ['BB+', 'B', 'CCC', 'Ba1', 'B2', 'Caa1']) expect(ratingIsIG(r)).toBe(false)
    expect(ratingIsIG(null)).toBeNull(); expect(ratingIsIG('NR')).toBeNull()
    expect(issuerIsIG({ rating: null, gSpreadBps: 120 })).toBe(true); expect(issuerIsIG({ rating: null, gSpreadBps: 520 })).toBe(false)
  })
  const mk = (id: CreditTier['id'], y: number | null): CreditTier => ({ id, name: id, yield: y, oasBps: 100, treasuryYield: 4, changeBps: 0 })
  const tiers = [mk('IG', 5), mk('AAA', 4.5), mk('AA', 4.7), mk('A', 4.9), mk('BBB', 5.4), mk('HY', 7.2)]
  it('filters tiers & issuers; sorts', () => {
    expect(filterTiers(tiers, 'ig').map((t) => t.id)).toEqual(['IG', 'AAA', 'AA', 'A', 'BBB'])
    expect(filterTiers(tiers, 'hy').map((t) => t.id)).toEqual(['HY'])
    expect(filterTiers(tiers, 'etf')).toEqual([])
    expect(filterTiers([mk('A', null)], 'all')).toEqual([])
    const iss = [{ rating: 'A', gSpreadBps: 100 }, { rating: 'BB', gSpreadBps: 300 }] as BondIssuer[]
    expect(filterIssuers(iss, 'ig')).toHaveLength(1); expect(filterIssuers(iss, 'hy')[0].rating).toBe('BB'); expect(filterIssuers(iss, 'all')).toHaveLength(2)
    expect(sortBy(tiers, 'yield', (t) => t.yield, (t) => t.oasBps)[0].id).toBe('HY')
    expect(sortBy(tiers, null, (t) => t.yield, (t) => t.oasBps)).toBe(tiers)
  })
  it('compact tiers pick the 5 investment-grade rungs', () => {
    expect(compactTiers(tiers).map((t) => t.id)).toEqual(['IG', 'AAA', 'AA', 'A', 'BBB'])
    expect(compactTiers([])).toEqual([])
  })
  it('source line only states what is reported', () => {
    const l = sourceLine({ tiers, etfs: [], issuers: [], sources: [{ name: 'ICE BofA indices via FRED', status: 'ok' }, { name: 'FINRA TRACE', status: 'blocked' }] })
    expect(l).toContain('Source: ICE BofA indices via FRED'); expect(l).toContain('issuer-level bond quotes unavailable')
    expect(sourceLine({ tiers: [], etfs: [], issuers: [], sources: [] })).toContain('No bond sources')
  })
})

describe('event radar logic', () => {
  const now = new Date(2026, 11, 4, 15, 0).getTime() // Dec 4 2026 local
  const sec = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) / 1000
  it('day diff / countdown', () => {
    expect(dayDiff(sec(2026, 12, 4), now)).toBe(0)
    expect(dayDiff(sec(2026, 12, 9), now)).toBe(5)
    expect(dayDiff(sec(2026, 12, 3), now)).toBe(-1)
    expect(countdown(0)).toBe('today'); expect(countdown(1)).toBe('tomorrow'); expect(countdown(5)).toBe('in 5 days')
    expect(countdown(21)).toBe('in 3 weeks'); expect(countdown(90)).toBe('in 3 months'); expect(countdown(-2)).toBe('2d ago')
  })
  it('formats dates in UTC', () => { expect(fmtEventDate(sec(2026, 12, 9))).toBe('Dec 9'); expect(fmtDayHeading(sec(2026, 12, 9))).toBe('Wed, Dec 9') })
  const res = {
    earnings: [{ symbol: 'NVDA', name: 'NVIDIA', date: sec(2026, 12, 11), time: 'amc' as const, epsEstimate: 1.2 }, { symbol: 'OLD', name: null, date: sec(2026, 12, 1), time: null, epsEstimate: null }],
    macro: [{ date: sec(2026, 12, 9), title: 'FOMC rate decision', region: 'US' as const, kind: 'fomc', source: 'x' }, { date: sec(2026, 12, 11), title: 'BoE MPC', region: 'UK' as const, kind: 'boe', source: 'y' }],
  }
  it('merges, drops past, sorts, limits', () => {
    const m = mergeEvents(res, now)
    expect(m.map((e) => e.title)).toEqual(['FOMC rate decision', 'BoE MPC', 'NVDA earnings'])
    expect(m[2]).toMatchObject({ kind: 'earnings', symbol: 'NVDA' })
    expect(mergeEvents(res, now, 2)).toHaveLength(2)
    expect(mergeEvents(null, now)).toEqual([])
  })
  it('drops events already past, keeps date-only placeholders through the UTC day', () => {
    const t = Date.UTC(2026, 11, 4, 14, 0) // 14:00 UTC
    const at = (h: number, m = 0) => Date.UTC(2026, 11, 4, h, m) / 1000
    expect(isUpcoming(at(13, 30), t)).toBe(false) // 08:30 ET release already out
    expect(isUpcoming(at(19, 0), t)).toBe(true) // later today
    expect(isUpcoming(at(12), t)).toBe(true) // 12:00 UTC placeholder, same UTC day
    expect(isUpcoming(Date.UTC(2026, 11, 3, 12) / 1000, t)).toBe(false)
    expect(isUpcoming(at(12), Date.UTC(2026, 11, 5, 0, 1))).toBe(false)
  })
  it('shortens known macro kinds', () => {
    expect(shortMacroTitle('NFP', 'US Nonfarm Payrolls / Employment Situation (Nov 2026)')).toBe('Nonfarm Payrolls (Nov 2026)')
    expect(shortMacroTitle('FOMC', 'FOMC Rate Decision + Projections (Dec 8-9)')).toBe('FOMC rate decision')
    expect(shortMacroTitle('xyz', 'Whatever')).toBe('Whatever')
  })
  it('groups by day', () => {
    const g = groupByDay(mergeEvents(res, now))
    expect(g).toHaveLength(2); expect(g[1].events).toHaveLength(2)
  })
})
