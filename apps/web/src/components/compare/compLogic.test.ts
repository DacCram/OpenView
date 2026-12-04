import { describe, expect, it } from 'vitest'
import type { Dossier } from '../../lib/apiV2'
import { bestIndices, normalise, rankTable, totalReturn, valueAtTime } from './compLogic'

const mk = (stats: Partial<Dossier['stats']>, r1y: number | null = null): Dossier => ({
  symbol: 'X', name: null, exchange: null, sector: null, industry: null, asOf: 0,
  stats: { marketCap: null, pe: null, forwardPe: null, peg: null, dividendYield: null, evEbitda: null, priceSales: null, priceBook: null, grossMargin: null, operatingMargin: null, netMargin: null, revenueGrowth: null, roe: null, debtEquity: null, beta: null, shortPctFloat: null, eps: null, high52w: null, low52w: null, avgVolume30d: null, nextEarnings: { date: null, daysUntil: null, epsEstimate: null, time: null }, ...stats },
  performance: { '1W': null, '1M': null, '3M': null, '6M': null, YTD: null, '1Y': r1y },
  seasonals: { series: [] }, technicals: null, analyst: null, news: [], filings: [],
})

describe('bestIndices', () => {
  it('lower is better and ignores nulls', () => {
    expect(bestIndices([30, null, 22, 41], 'lower')).toEqual([2])
  })
  it('higher is better', () => {
    expect(bestIndices([10, 25, 12], 'higher')).toEqual([1])
  })
  it('positive-only ignores negative ratios', () => {
    expect(bestIndices([-5, 20, 30], 'lower', true)).toEqual([1])
    expect(bestIndices([-5, 20], 'lower', true)).toEqual([]) // only one comparable value
  })
  it('needs two comparable values; ties all win; full ties highlight nothing', () => {
    expect(bestIndices([5, null, null], 'higher')).toEqual([])
    expect(bestIndices([5, 9, 9], 'higher')).toEqual([1, 2])
    expect(bestIndices([4, 4], 'higher')).toEqual([])
  })
  it('zero debt is a valid winner for lower-is-better D/E', () => {
    expect(bestIndices([0, 1.2, 0.5], 'lower')).toEqual([0])
  })
})

describe('rankTable', () => {
  it('picks winners per metric with the right direction', () => {
    const rows = rankTable([mk({ pe: 30, grossMargin: 70, debtEquity: 40 }, 20), mk({ pe: 20, grossMargin: 60, debtEquity: 10 }, 35)])
    const by = Object.fromEntries(rows.map((r) => [r.metric.id, r.best]))
    expect(by.pe).toEqual([1]) // lower
    expect(by.gm).toEqual([0]) // higher
    expect(by.de).toEqual([1]) // lower
    expect(by.r1y).toEqual([1])
    expect(by.roe).toEqual([]) // all null
  })
  it('falls back to the compare-series 1Y return when the dossier has none', () => {
    const rows = rankTable([mk({}, null), mk({}, null)], [12, 30])
    expect(rows.find((r) => r.metric.id === 'r1y')!.best).toEqual([1])
  })
})

describe('series helpers', () => {
  const pts = [{ t: 100, c: 50 }, { t: 200, c: 55 }, { t: 300, c: 40 }]
  it('normalises to percent vs first close', () => {
    normalise(pts).map((p) => p.pct).forEach((v, i) => expect(v).toBeCloseTo([0, 10, -20][i]))
    expect(totalReturn(pts)).toBeCloseTo(-20)
    expect(normalise([])).toEqual([])
  })
  it('looks up the value at a time', () => {
    const n = normalise(pts)
    expect(valueAtTime(n, 250)).toBeCloseTo(10)
    expect(valueAtTime(n, 300)).toBeCloseTo(-20)
    expect(valueAtTime(n, 99999999)).toBeNull()
    expect(valueAtTime(n, 100)).toBe(0)
  })
})
