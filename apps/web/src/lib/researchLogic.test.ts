import { describe, expect, it } from 'vitest'
import type { EstRow } from './apiV4'
import {
  compactNumber, countdownParts, findRevisionFor, fmtDay, fmtEps, fmtIsoDay, fmtMoney, fmtPercent, fmtPeriod, fmtSnap, forwardPe, forwardPeg, forwardPs,
  formatCountdown, fullNumber, impliedNetIncome, insiderBias, liveEstRow, netRevisions, orderLines, ratingLabelFromMean, ratingSegments, revisionTrend,
  sparkBars, spreadLabels, surprisePct, targetSpectrum, upsidePct, yoyPct, SNAPSHOT_GROUPS,
} from './researchLogic'

describe('compactNumber / fullNumber', () => {
  it('three significant digits', () => {
    expect(compactNumber(1.234e9)).toBe('1.23B')
    expect(compactNumber(12.34e9)).toBe('12.3B')
    expect(compactNumber(123.4e9)).toBe('123B')
    expect(compactNumber(456e6)).toBe('456M')
    expect(compactNumber(45.6e6)).toBe('45.6M')
    expect(compactNumber(4.62e12)).toBe('4.62T')
    expect(compactNumber(8200)).toBe('8.20K')
  })
  it('sign, small numbers, null', () => {
    expect(compactNumber(-2.5e9)).toBe('-2.50B')
    expect(compactNumber(42)).toBe('42')
    expect(compactNumber(2.345)).toBe('2.35')
    expect(compactNumber(0)).toBe('0')
    expect(compactNumber(null)).toBe('—')
    expect(compactNumber(NaN)).toBe('—')
  })
  it('full value', () => {
    expect(fullNumber(1234567890)).toBe('1,234,567,890')
    expect(fullNumber(-12.345)).toBe('-12.35')
    expect(fullNumber(undefined)).toBe('—')
  })
  it('misc formatters', () => {
    expect(fmtEps(2.345)).toBe('2.35')
    expect(fmtEps(null)).toBe('—')
    expect(fmtPercent(12.34)).toBe('12.3%')
    expect(fmtPercent(5, 1, true)).toBe('+5.0%')
    expect(fmtPercent(-5, 1, true)).toBe('-5.0%')
    expect(fmtMoney(1234.5)).toBe('$1,234.50')
    expect(fmtMoney(-3)).toBe('-$3.00')
    expect(fmtMoney(null)).toBe('—')
  })
})

describe('forward multiples', () => {
  it('forward P/E tracks the live price', () => {
    expect(forwardPe(200, 8)).toBe(25)
    expect(forwardPe(210, 8)).toBeCloseTo(26.25)
  })
  it('null for non-positive EPS or missing data', () => {
    expect(forwardPe(100, 0)).toBeNull()
    expect(forwardPe(100, -2)).toBeNull()
    expect(forwardPe(null, 5)).toBeNull()
    expect(forwardPe(100, null)).toBeNull()
    expect(forwardPe(0, 5)).toBeNull()
  })
  it('forward PEG', () => {
    expect(forwardPeg(30, 15)).toBe(2)
    expect(forwardPeg(30, 0)).toBeNull()
    expect(forwardPeg(30, -4)).toBeNull()
    expect(forwardPeg(null, 10)).toBeNull()
    expect(forwardPeg(-5, 10)).toBeNull()
  })
  it('forward P/S rescales market cap by the live price ratio', () => {
    expect(forwardPs(1000, 100)).toBe(10)
    expect(forwardPs(1000, 100, 1.1)).toBeCloseTo(11)
    expect(forwardPs(1000, 0)).toBeNull()
    expect(forwardPs(null, 100)).toBeNull()
    expect(forwardPs(1000, 100, 0)).toBeNull()
  })
  it('implied net income = eps x shares', () => {
    expect(impliedNetIncome(2, 1_000_000_000, 100)).toBe(20_000_000)
    expect(impliedNetIncome(2, null, 100)).toBeNull()
    expect(impliedNetIncome(2, 1e9, 0)).toBeNull()
  })
  it('upside / surprise', () => {
    expect(upsidePct(100, 125)).toBe(25)
    expect(upsidePct(100, 80)).toBeCloseTo(-20)
    expect(upsidePct(0, 80)).toBeNull()
    expect(upsidePct(100, null)).toBeNull()
    expect(surprisePct(1.1, 1)).toBeCloseTo(10)
    expect(surprisePct(0.9, 1)).toBeCloseTo(-10)
    expect(surprisePct(-0.5, -1)).toBeCloseTo(50)
    expect(surprisePct(1, 0)).toBeNull()
    expect(surprisePct(null, 1)).toBeNull()
  })
  it('yoy uses |base| so a narrowing loss is positive', () => {
    expect(yoyPct(110, 100)).toBeCloseTo(10)
    expect(yoyPct(-5, -10)).toBeCloseTo(50)
    expect(yoyPct(1, 0)).toBeNull()
  })
})

describe('liveEstRow', () => {
  const row: EstRow = {
    period: '0y', label: 'FY2026', endDate: null,
    revenue: { low: 90, avg: 100, high: 110, yoyPct: 10, analysts: 20 },
    eps: { low: 3.5, avg: 4, high: 4.5, yoyPct: 20, analysts: 22 },
    netIncome: null, forwardPe: 25, forwardPs: 10, peg: 1.25,
  }
  it('recomputes from live price', () => {
    const r = liveEstRow(row, 120, 100, 1000)
    expect(r.forwardPe).toBe(30)
    expect(r.forwardPs).toBeCloseTo(12)
    expect(r.peg).toBeCloseTo(1.5)
    expect(r.netIncome).toBeCloseTo(40) // eps 4 x (1000/100) shares
    expect(r.netIncomeImplied).toBe(true)
  })
  it('falls back to server values with no live price', () => {
    const r = liveEstRow(row, null, null, null)
    expect(r.forwardPe).toBe(25)
    expect(r.forwardPs).toBe(10)
    expect(r.peg).toBe(1.25)
    expect(r.netIncome).toBeNull()
  })
  it('negative EPS gives null P/E, never a number', () => {
    const neg = { ...row, eps: { low: -1, avg: -0.5, high: 0, yoyPct: null, analysts: 3 }, forwardPe: null, peg: null }
    const r = liveEstRow(neg, 50, 50, 500)
    expect(r.forwardPe).toBeNull()
    expect(r.peg).toBeNull()
  })
  it('rescales a server PEG that uses a different growth basis', () => {
    const noG = { ...row, eps: { ...row.eps!, yoyPct: null } }
    const r = liveEstRow(noG, 125, 100, 1000)
    expect(r.peg).toBeCloseTo(1.25 * (31.25 / 25))
  })
  it('prefers server netIncome when present', () => {
    expect(liveEstRow({ ...row, netIncome: 77 }, 120, 100, 1000).netIncome).toBe(77)
  })
})

describe('targetSpectrum', () => {
  it('positions price / mean / median inside the range', () => {
    const s = targetSpectrum({ low: 100, high: 200, mean: 150, median: 140, price: 120 })!
    expect(s.pos.price).toBeCloseTo(0.2)
    expect(s.pos.mean).toBeCloseTo(0.5)
    expect(s.pos.median).toBeCloseTo(0.4)
    expect(s.edge).toBeNull()
  })
  it('clamps and flags a price below the low target', () => {
    const s = targetSpectrum({ low: 100, high: 200, mean: 150, median: 150, price: 80 })!
    expect(s.pos.price).toBe(0)
    expect(s.edge).toBe('below')
    expect(s.rawPricePos).toBeCloseTo(-0.2)
  })
  it('clamps and flags a price above the high target', () => {
    const s = targetSpectrum({ low: 100, high: 200, mean: 150, median: 150, price: 260 })!
    expect(s.pos.price).toBe(1)
    expect(s.edge).toBe('above')
  })
  it('boundary price is inside', () => {
    expect(targetSpectrum({ low: 100, high: 200, mean: 150, median: 150, price: 100 })!.edge).toBeNull()
    expect(targetSpectrum({ low: 100, high: 200, mean: 150, median: 150, price: 200 })!.edge).toBeNull()
  })
  it('degenerate range centres everything', () => {
    const s = targetSpectrum({ low: 100, high: 100, mean: 100, median: 100, price: 100 })!
    expect(s.pos.price).toBe(0.5)
    expect(s.edge).toBeNull()
  })
  it('unusable input -> null; missing optional parts stay null', () => {
    expect(targetSpectrum({ low: null, high: 200, mean: 1, median: 1, price: 1 })).toBeNull()
    expect(targetSpectrum({ low: 200, high: 100, mean: 1, median: 1, price: 1 })).toBeNull()
    const s = targetSpectrum({ low: 100, high: 200, mean: null, median: null, price: null })!
    expect(s.pos.mean).toBeNull()
    expect(s.pos.price).toBeNull()
    expect(s.edge).toBeNull()
  })
  it('mean outside the range is clamped', () => {
    expect(targetSpectrum({ low: 100, high: 200, mean: 250, median: 150, price: 150 })!.pos.mean).toBe(1)
  })
})

describe('spreadLabels', () => {
  it('leaves well-spaced labels alone', () => {
    expect(spreadLabels([50, 200], 60, 0, 300)).toEqual([50, 200])
  })
  it('pushes overlapping labels apart, keeps input order', () => {
    const out = spreadLabels([150, 140], 60, 0, 400)
    expect(out[0] - out[1]).toBeGreaterThanOrEqual(59.9)
    expect(out[1]).toBeLessThan(out[0])
  })
  it('respects bounds', () => {
    const out = spreadLabels([2, 4], 60, 30, 300)
    expect(Math.min(...out)).toBeGreaterThanOrEqual(30)
    expect(Math.abs(out[0] - out[1])).toBeGreaterThanOrEqual(59.9)
    const hi = spreadLabels([298, 299], 60, 30, 300)
    expect(Math.max(...hi)).toBeLessThanOrEqual(300)
    expect(Math.abs(hi[0] - hi[1])).toBeGreaterThanOrEqual(59.9)
  })
  it('empty', () => { expect(spreadLabels([], 10, 0, 100)).toEqual([]) })
})

describe('rating consensus', () => {
  it('segments with fractions', () => {
    const { total, segments } = ratingSegments({ strongBuy: 10, buy: 20, hold: 10, sell: 0, strongSell: 0 })
    expect(total).toBe(40)
    expect(segments.map((s) => s.key)).toEqual(['strongBuy', 'buy', 'hold', 'sell', 'strongSell'])
    expect(segments[1].frac).toBeCloseTo(0.5)
    expect(segments.reduce((a, s) => a + s.frac, 0)).toBeCloseTo(1)
  })
  it('empty ratings do not divide by zero', () => {
    const { total, segments } = ratingSegments({ strongBuy: 0, buy: 0, hold: 0, sell: 0, strongSell: 0 })
    expect(total).toBe(0)
    expect(segments.every((s) => s.frac === 0)).toBe(true)
  })
  it('mean -> label', () => {
    expect(ratingLabelFromMean(1.2)).toBe('Strong buy')
    expect(ratingLabelFromMean(2)).toBe('Buy')
    expect(ratingLabelFromMean(3)).toBe('Hold')
    expect(ratingLabelFromMean(4)).toBe('Sell')
    expect(ratingLabelFromMean(4.9)).toBe('Strong sell')
    expect(ratingLabelFromMean(null)).toBeNull()
  })
})

describe('countdown', () => {
  const now = 1_700_000_000
  it('splits into parts', () => {
    const p = countdownParts(now + 12 * 86400 + 4 * 3600 + 30 * 60 + 9, now)!
    expect(p).toMatchObject({ past: false, days: 12, hours: 4, minutes: 30, seconds: 9 })
  })
  it('formats by magnitude', () => {
    expect(formatCountdown(countdownParts(now + 12 * 86400 + 4 * 3600, now))).toBe('12d 4h')
    expect(formatCountdown(countdownParts(now + 4 * 3600 + 12 * 60, now))).toBe('4h 12m')
    expect(formatCountdown(countdownParts(now + 12 * 60 + 30, now))).toBe('12m 30s')
    expect(formatCountdown(countdownParts(now, now))).toBe('0m 0s')
  })
  it('past', () => {
    const p = countdownParts(now - 2 * 86400 - 3600, now)!
    expect(p.past).toBe(true)
    expect(formatCountdown(p)).toBe('2d 1h ago')
  })
  it('null', () => {
    expect(countdownParts(null, now)).toBeNull()
    expect(formatCountdown(null)).toBe('—')
  })
})

describe('dates', () => {
  it('formats in UTC', () => {
    expect(fmtDay(Date.UTC(2026, 0, 30) / 1000)).toBe('Fri, Jan 30, 2026')
    expect(fmtPeriod('2025-12-31')).toBe('Dec 2025')
    expect(fmtPeriod(null)).toBe('—')
    expect(fmtPeriod('garbage')).toBe('garbage')
    expect(fmtIsoDay('2026-01-30')).toBe('Jan 30, 2026')
    expect(fmtDay(null)).toBe('—')
  })
})

describe('sparkBars', () => {
  it('positive series sits on the baseline', () => {
    const { bars, zero } = sparkBars([1, 2, 4])
    expect(zero).toBe(1)
    expect(bars.map((b) => b.frac)).toEqual([0.25, 0.5, 1])
    expect(bars.every((b) => !b.neg)).toBe(true)
  })
  it('mixed series puts zero proportionally and flags negatives', () => {
    const { bars, zero } = sparkBars([3, -1, 1])
    expect(zero).toBeCloseTo(0.75)
    expect(bars[1].neg).toBe(true)
    expect(bars[1].frac).toBeCloseTo(0.25)
  })
  it('all negative -> zero line at the top', () => {
    const { zero, bars } = sparkBars([-2, -4])
    expect(zero).toBe(0)
    expect(bars[1].frac).toBe(1)
  })
  it('null gaps and empty', () => {
    const { bars } = sparkBars([null, 2, undefined])
    expect(bars[0].value).toBeNull()
    expect(bars[0].frac).toBe(0)
    expect(sparkBars([null, null]).bars.every((b) => b.frac === 0)).toBe(true)
    expect(sparkBars([]).bars).toEqual([])
  })
})

describe('revisions', () => {
  it('trend is chronological with nulls preserved', () => {
    const t = revisionTrend({ current: 5, d7: 4.9, d30: null, d60: 4.5, d90: 4 })
    expect(t.map((p) => p.value)).toEqual([4, 4.5, null, 4.9, 5])
    expect(t[4].label).toBe('Now')
  })
  it('net revisions', () => {
    expect(netRevisions(5, 2)).toBe(3)
    expect(netRevisions(null, 2)).toBeNull()
  })
  it('matches rows by period code or label', () => {
    const row = { period: '0y', label: 'FY2026' } as EstRow
    const rev = { up7d: 1, up30d: 2, down7d: 0, down30d: 0, trend: { current: 1, d7: 1, d30: 1, d60: 1, d90: 1 } }
    expect(findRevisionFor(row, [{ period: '+1y', ...rev }, { period: '0y', ...rev }])?.period).toBe('0y')
    expect(findRevisionFor(row, [{ period: 'fy2026', ...rev }])?.period).toBe('fy2026')
    expect(findRevisionFor(row, [{ period: 'Q1', ...rev }])).toBeNull()
  })
  it('insider bias', () => {
    expect(insiderBias(3, 1)).toBe(0.5)
    expect(insiderBias(0, 4)).toBe(-1)
    expect(insiderBias(0, 0)).toBeNull()
    expect(insiderBias(null, null)).toBeNull()
  })
})

describe('snapshot + statements', () => {
  it('formats by kind', () => {
    expect(fmtSnap('x', 24.567)).toBe('24.57x')
    expect(fmtSnap('pct', 12.345)).toBe('12.35%')
    expect(fmtSnap('perf', 3.2)).toBe('+3.20%')
    expect(fmtSnap('perf', -3.2)).toBe('−3.20%')
    expect(fmtSnap('perf', 0)).toBe('0.00%')
    expect(fmtSnap('compact', 2.5e12)).toBe('2.50T')
    expect(fmtSnap('num1', 55.55)).toBe('55.5')
    expect(fmtSnap('num2', null)).toBe('—')
  })
  it('snapshot groups cover every field once', () => {
    const keys = SNAPSHOT_GROUPS.flatMap((g) => g.fields.map((f) => f.key))
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys.length).toBe(31)
  })
  it('orderLines puts required keys first in finance order, extras after', () => {
    const lines = [{ key: 'netIncome' }, { key: 'extra' }, { key: 'totalRevenue' }, { key: 'ebitda' }, { key: 'grossProfit' }]
    expect(orderLines('income', lines).map((l) => l.key)).toEqual(['totalRevenue', 'grossProfit', 'ebitda', 'netIncome', 'extra'])
  })
})

import { fmtMetricValue, ordinal } from './researchLogic'
describe('grade metric formatting', () => {
  it('formats by key family', () => {
    expect(fmtMetricValue('grossMarginPct', 61.234)).toBe('61.2%')
    expect(fmtMetricValue('perf3m', -4.56)).toBe('-4.6%')
    expect(fmtMetricValue('forwardPe', 24.44)).toBe('24.4x')
    expect(fmtMetricValue('evEbitda', 12)).toBe('12.0x')
    expect(fmtMetricValue('peg', 1.456)).toBe('1.46')
    expect(fmtMetricValue('netRevisions30d', 3)).toBe('3')
    expect(fmtMetricValue('peg', null)).toBe('—')
  })
  it('ordinals', () => {
    expect(ordinal(1)).toBe('1st')
    expect(ordinal(2)).toBe('2nd')
    expect(ordinal(3)).toBe('3rd')
    expect(ordinal(11)).toBe('11th')
    expect(ordinal(12)).toBe('12th')
    expect(ordinal(13)).toBe('13th')
    expect(ordinal(21)).toBe('21st')
    expect(ordinal(62.4)).toBe('62nd')
    expect(ordinal(100)).toBe('100th')
    expect(ordinal(null)).toBe('—')
  })
})
