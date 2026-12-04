import { describe, expect, it } from 'vitest'
import { areaPath, linePath, niceTicks, scaleLinear, seriesPoints } from './svg'
import { bpsDiff, classifySpread, curveShiftSummary, curveShiftVerdict, fmtBps } from '../components/bonds/curveUtil'
import { baseTicker, endsIn, fmtProb, fmtUsd, isBinary, limitPerKey, matchesTicker, splitMatched, topOutcomes, yesProbOf } from '../components/odds/oddsUtil'

describe('spread classification', () => {
  it('follows the contract thresholds', () => {
    expect(classifySpread(-0.1)).toBe('Inverted')
    expect(classifySpread(0)).toBe('Flat')
    expect(classifySpread(24.9)).toBe('Flat')
    expect(classifySpread(25)).toBe('Normal')
    expect(classifySpread(null)).toBeNull()
  })
})

describe('bps helpers', () => {
  it('diffs percent yields in bps', () => {
    expect(bpsDiff(4.25, 4.13)).toBe(12)
    expect(bpsDiff(4.25, null)).toBeNull()
    expect(fmtBps(12.4, true)).toBe('+12 bps')
    expect(fmtBps(-3)).toBe('-3')
    expect(fmtBps(undefined)).toBe('—')
  })
  const curve = [
    { tenor: '2Y', current: 4.0, m1Ago: 4.1, y1Ago: 3.0, changeBps: 1 },
    { tenor: '10Y', current: 4.4, m1Ago: 4.28, y1Ago: 4.0, changeBps: 2 },
  ]
  it('summarises curve shift', () => {
    expect(curveShiftSummary(curve, '10Y', 'm1Ago')).toBe('10Y +12 bps vs 1M ago')
    expect(curveShiftSummary(curve, '5Y', 'm1Ago')).toBeNull()
    expect(curveShiftVerdict(curve, 'm1Ago')).toMatch(/steepening/)
    expect(curveShiftVerdict(curve, 'y1Ago')).toMatch(/flattening/)
  })
})

describe('probability / volume / time formatting', () => {
  it('formats probabilities', () => {
    expect(fmtProb(0.634)).toBe('63%')
    expect(fmtProb(0.004)).toBe('<1%')
    expect(fmtProb(0.996)).toBe('>99%')
    expect(fmtProb(1)).toBe('100%')
    expect(fmtProb(0)).toBe('0%')
    expect(fmtProb(null)).toBe('—')
  })
  it('compacts dollars', () => {
    expect(fmtUsd(950)).toBe('$950')
    expect(fmtUsd(12_345)).toBe('$12.3K')
    expect(fmtUsd(1_200_000)).toBe('$1.2M')
    expect(fmtUsd(3_450_000_000)).toBe('$3.5B')
    expect(fmtUsd(null)).toBe('—')
  })
  it('formats ends-in', () => {
    expect(endsIn(1000, 1000)).toBe('Ended')
    expect(endsIn(1000 + 600, 1000)).toBe('10m')
    expect(endsIn(1000 + 7200, 1000)).toBe('2h')
    expect(endsIn(1000 + 86400 * 3, 1000)).toBe('3d')
    expect(endsIn(1000 + 86400 * 90, 1000)).toBe('3mo')
    expect(endsIn(null)).toBe('—')
  })
})

describe('outcomes', () => {
  const bin = { yesProb: 0.3, outcomes: [{ label: 'Yes', probability: 0.3 }, { label: 'No', probability: 0.7 }] }
  const multi = { yesProb: null, outcomes: [{ label: 'A', probability: 0.2 }, { label: 'B', probability: 0.5 }, { label: 'C', probability: 0.3 }] }
  it('detects binary and orders outcomes', () => {
    expect(isBinary(bin)).toBe(true)
    expect(isBinary(multi)).toBe(false)
    expect(yesProbOf({ yesProb: null, outcomes: bin.outcomes })).toBe(0.3)
    expect(topOutcomes(multi, 2).map((o) => o.label)).toEqual(['B', 'C'])
  })
})

describe('ticker match heuristic', () => {
  const mk = (title: string, tags: string[] = []) => ({ title, tags, slug: '' })
  it('matches ticker words and aliases, not substrings', () => {
    expect(matchesTicker(mk('Will NVDA close above $200?'), 'NVDA')).toBe(true)
    expect(matchesTicker(mk('Nvidia largest company by June?'), 'NVDA')).toBe(true)
    expect(matchesTicker(mk('Will Bitcoin hit $150k?'), 'BTC-USD')).toBe(true)
    expect(matchesTicker(mk('Fed cuts rates in March?', ['Economy']), 'NVDA')).toBe(false)
    expect(matchesTicker(mk('Will Amazon expand?'), 'AMD')).toBe(false)
    expect(matchesTicker(mk('x', ['nvda']), 'NVDA')).toBe(true)
    expect(matchesTicker(mk('anything'), undefined)).toBe(false)
  })
  it('splits preserving order', () => {
    const a = mk('NVDA up'), b = mk('Fed'), c = mk('Nvidia down')
    const s = splitMatched([b, a, c], 'NVDA')
    expect(s.matched).toEqual([a, c])
    expect(s.rest).toEqual([b])
    expect(baseTicker('^GSPC')).toBe('GSPC')
    expect(baseTicker('BTC-USD')).toBe('BTC')
  })
})

describe('svg path generators', () => {
  it('scales and handles degenerate domains', () => {
    expect(scaleLinear(0, 10, 0, 100)(5)).toBe(50)
    expect(scaleLinear(3, 3, 0, 100)(3)).toBe(50)
  })
  it('breaks lines at null points', () => {
    expect(linePath([{ x: 0, y: 1 }, { x: 1, y: 2 }, null, { x: 3, y: 4 }])).toBe('M0 1L1 2M3 4')
    expect(linePath([])).toBe('')
  })
  it('builds closed area paths', () => {
    expect(areaPath([{ x: 0, y: 5 }, { x: 10, y: 3 }], 20)).toBe('M0 5L10 3L10 20L0 20Z')
    expect(areaPath([{ x: 0, y: 5 }], 20)).toBe('')
  })
  it('generates nice ticks and series points', () => {
    expect(niceTicks(3.9, 4.6, 3)).toEqual([4, 4.2, 4.4, 4.6])
    expect(seriesPoints([1, null, 3], 0, 100, (v) => v)).toEqual([{ x: 0, y: 1 }, null, { x: 100, y: 3 }])
  })
})

describe('limitPerKey', () => {
  it('caps items per key preserving order', () => {
    const r = limitPerKey([{ k: 'a', n: 1 }, { k: 'a', n: 2 }, { k: 'a', n: 3 }, { k: 'b', n: 4 }], (x) => x.k, 2)
    expect(r.map((x) => x.n)).toEqual([1, 2, 4])
  })
})
