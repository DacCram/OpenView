import { describe, expect, it } from 'vitest'
import {
  analystNeedle, analystRatingFromMean, arcPath, countdownLabel, countShares, doyLabel, fmtBig, fmtPctSigned, fmtRel, levelNeedle,
  linePath, needleAngle, needleSegment, nearestByDoy, niceTicks, perfTint, rangePct, ratingLevel, relVolume, scaleLinear, sessionInfo,
  splitPrice, techNeedle, upsidePct, valueAtDoy,
} from './dossierLogic'

describe('compact number formatters', () => {
  it('formats T/B/M/K', () => {
    expect(fmtBig(4.62e12)).toBe('4.62T')
    expect(fmtBig(15.3e9)).toBe('15.30B')
    expect(fmtBig(120.5e6)).toBe('120.50M')
    expect(fmtBig(8200)).toBe('8.2K')
    expect(fmtBig(42)).toBe('42')
    expect(fmtBig(-2.5e9)).toBe('-2.50B')
  })
  it('null/NaN -> dash', () => {
    expect(fmtBig(null)).toBe('—')
    expect(fmtBig(NaN)).toBe('—')
    expect(fmtPctSigned(undefined)).toBe('—')
  })
  it('signed percent', () => {
    expect(fmtPctSigned(1.234)).toBe('+1.23%')
    expect(fmtPctSigned(-0.5)).toBe('-0.50%')
    expect(fmtPctSigned(0)).toBe('0.00%')
  })
  it('relative volume', () => {
    expect(relVolume(51, 100)).toBeCloseTo(0.51)
    expect(fmtRel(relVolume(51, 100))).toBe('0.51x')
    expect(relVolume(10, 0)).toBeNull()
    expect(relVolume(null, 5)).toBeNull()
  })
  it('splits price into whole + emphasised decimals', () => {
    expect(splitPrice(1234.5)).toEqual({ whole: '1,234.', dec: '50' })
    expect(splitPrice(0.1234)).toEqual({ whole: '0.', dec: '1234' })
    expect(splitPrice(null)).toEqual({ whole: '—', dec: '' })
  })
})

describe('earnings countdown / session / tints', () => {
  it('countdown', () => {
    expect(countdownLabel(59, null)).toBe('In 59 days')
    expect(countdownLabel(1, null)).toBe('Tomorrow')
    expect(countdownLabel(0, null)).toBe('Today')
    expect(countdownLabel(null, null)).toBe('—')
    expect(countdownLabel(null, 1_000_000 + 3 * 86400, 1_000_000)).toBe('In 3 days')
  })
  it('session', () => {
    expect(sessionInfo('REGULAR')).toEqual({ label: 'Market open', tone: 'open' })
    expect(sessionInfo('pre').label).toBe('Pre-market')
    expect(sessionInfo('POST').tone).toBe('ext')
    expect(sessionInfo('CLOSED').tone).toBe('closed')
    expect(sessionInfo(undefined).label).toBe('Closed')
  })
  it('perf tint stays in 6..18% alpha', () => {
    expect(perfTint(null)).toEqual({ sign: 0, alpha: 0 })
    expect(perfTint(0.1).alpha).toBeGreaterThanOrEqual(0.06)
    expect(perfTint(100).alpha).toBeCloseTo(0.18)
    expect(perfTint(-12).sign).toBe(-1)
    expect(perfTint(5).alpha).toBeLessThan(perfTint(20).alpha)
  })
})

describe('gauge mapping', () => {
  it('tech score lands in the segment matching its summary', () => {
    expect(needleSegment(techNeedle(-1)!)).toBe(0)
    expect(needleSegment(techNeedle(-0.6)!)).toBe(0) // strong sell < -0.5
    expect(needleSegment(techNeedle(-0.3)!)).toBe(1) // sell
    expect(needleSegment(techNeedle(0)!)).toBe(2) // neutral
    expect(needleSegment(techNeedle(0.3)!)).toBe(3) // buy
    expect(needleSegment(techNeedle(0.8)!)).toBe(4) // strong buy
    expect(techNeedle(0)).toBeCloseTo(0)
    expect(techNeedle(null)).toBeNull()
  })
  it('analyst mean maps 1..5 to buy..sell', () => {
    expect(needleSegment(analystNeedle(1.2)!)).toBe(4)
    expect(needleSegment(analystNeedle(2)!)).toBe(3)
    expect(needleSegment(analystNeedle(3)!)).toBe(2)
    expect(needleSegment(analystNeedle(4)!)).toBe(1)
    expect(needleSegment(analystNeedle(4.8)!)).toBe(0)
    expect(analystRatingFromMean(1.9)).toBe('Buy')
    expect(analystRatingFromMean(null)).toBeNull()
  })
  it('levels and angles', () => {
    expect(ratingLevel('Strong Buy')).toBe(4)
    expect(ratingLevel('Neutral')).toBe(2)
    expect(levelNeedle(2)).toBeCloseTo(0)
    expect(needleAngle(-1)).toBe(-90)
    expect(needleAngle(0.5)).toBe(45)
    expect(needleAngle(9)).toBe(90)
  })
  it('arc path starts at left for -90 and ends right for +90', () => {
    const d = arcPath(100, 100, 80, -90, 90)
    expect(d.startsWith('M20.00 100.00')).toBe(true)
    expect(d.endsWith('180.00 100.00')).toBe(true)
  })
  it('count shares sum to 1', () => {
    const s = countShares({ strongBuy: 5, buy: 10, hold: 3, sell: 1, strongSell: 1 })
    expect(s.reduce((a, b) => a + b, 0)).toBeCloseTo(1)
    expect(s[4]).toBeCloseTo(0.25)
    expect(countShares(null)).toEqual([0, 0, 0, 0, 0])
  })
  it('range + upside', () => {
    expect(rangePct(5, 0, 10)).toBe(50)
    expect(rangePct(50, 0, 10)).toBe(100)
    expect(rangePct(5, 10, 10)).toBeNull()
    expect(upsidePct(120, 100)).toBeCloseTo(20)
    expect(upsidePct(null, 100)).toBeNull()
  })
})

describe('seasonals helpers', () => {
  const pts = [{ doy: 1, pct: 0 }, { doy: 11, pct: 10 }, { doy: 31, pct: -10 }]
  it('scale + path', () => {
    const sx = scaleLinear(1, 365, 0, 364)
    expect(sx(1)).toBe(0)
    expect(sx(365)).toBe(364)
    expect(linePath(pts, (d) => d, (p) => -p)).toBe('M1.0 0.0L11.0 -10.0L31.0 10.0')
  })
  it('interpolates by day-of-year', () => {
    expect(valueAtDoy(pts, 6)).toBeCloseTo(5)
    expect(valueAtDoy(pts, 21)).toBeCloseTo(0)
    expect(valueAtDoy(pts, 200)).toBeNull()
    expect(valueAtDoy(pts, 33)).toBeCloseTo(-10) // within tolerance of the last point
    expect(valueAtDoy([], 5)).toBeNull()
  })
  it('nearest point', () => {
    expect(nearestByDoy(pts, 14)?.doy).toBe(11)
    expect(nearestByDoy(pts, 25)?.doy).toBe(31)
    expect(nearestByDoy([], 1)).toBeNull()
  })
  it('labels + ticks', () => {
    expect(doyLabel(2026, 74)).toBe('Mar 15')
    const t = niceTicks(-3.2, 14.8)
    expect(t).toContain(0)
    expect(t[0]).toBeLessThanOrEqual(-3.2)
    expect(t[t.length - 1]).toBeGreaterThanOrEqual(14.8)
  })
})

import { shortExchange } from './dossierLogic'
describe('shortExchange', () => {
  it('normalises exchange names', () => {
    expect(shortExchange('NASDAQ Global Select')).toBe('NASDAQ')
    expect(shortExchange('New York Stock Exchange')).toBe('NYSE')
    expect(shortExchange('London Stock Exchange')).toBe('LSE')
    expect(shortExchange(null)).toBeNull()
  })
})
