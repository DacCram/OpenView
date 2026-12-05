import { describe, expect, it } from 'vitest'
import { axisLabelIndexes, availableChips, buildHistogram, curveGeometry, fmtPp, fmtProb, fmtUsd, modeBinIndex, monthLabel, monthShort, monthsFor, resolveSelection, toPp, xFraction } from './computeLogic'

describe('months', () => {
  it('formats', () => { expect(monthLabel('2026-12')).toBe('Dec 2026'); expect(monthShort('2028-03')).toBe('Mar 28'); expect(monthLabel('x')).toBe('x') })
})
describe('selection', () => {
  const av = { B300: ['2027-01', '2026-12', '2027-02'], H100: ['2026-12'] }
  it('keeps valid selections; sorts months', () => {
    expect(monthsFor(av, 'B300')).toEqual(['2026-12', '2027-01', '2027-02'])
    expect(resolveSelection(av, 'B300', '2027-01')).toEqual({ chip: 'B300', month: '2027-01' })
  })
  it('falls back to the nearest month, and to the first available chip', () => {
    expect(resolveSelection(av, 'B300', '2030-01')).toEqual({ chip: 'B300', month: '2027-02' })
    expect(resolveSelection(av, 'H200', '2026-12')).toEqual({ chip: 'B300', month: '2026-12' })
  })
  it('only lists chips that exist, in canonical order', () => expect(availableChips({ H100: ['2026-12'], B300: ['2026-12'], B200: [] })).toEqual(['B300', 'H100']))
  it('leaves things alone when nothing is available', () => expect(resolveSelection({}, 'B300', '2026-12')).toEqual({ chip: 'B300', month: '2026-12' }))
})
describe('formatters', () => {
  it('formats money, probability and pp (fractions or pp)', () => {
    expect(fmtUsd(2.4567)).toBe('$2.46'); expect(fmtUsd(null)).toBe('—'); expect(fmtProb(0.347)).toBe('35%')
    expect(toPp(0.02)).toBeCloseTo(2); expect(toPp(5)).toBe(5)
    expect(fmtPp(0.031)).toBe('+3.1 pp'); expect(fmtPp(-0.004)).toBe('-0.4 pp'); expect(fmtPp(null)).toBe('—')
  })
})
describe('buildHistogram', () => {
  const dist = [{ lo: null, hi: 2, prob: 0.1 }, { lo: 2, hi: 2.5, prob: 0.3 }, { lo: 2.5, hi: 3, prob: 0.4 }, { lo: 3, hi: null, prob: 0.2 }]
  const h = buildHistogram(dist)!
  it('gives the tails the typical bucket width', () => {
    expect(h.bins).toHaveLength(4)
    expect(h.bins[0]).toMatchObject({ x0: 1.5, x1: 2, tail: 'low', label: 'Under $2' })
    expect(h.bins[3]).toMatchObject({ x0: 3, x1: 3.5, tail: 'high', label: '$3 and above' })
    expect(h.min).toBe(1.5); expect(h.max).toBe(3.5)
  })
  it('marks the modal bin and positions prices', () => {
    expect(modeBinIndex(h)).toBe(2)
    expect(xFraction(2.5, h)).toBeCloseTo(0.5); expect(xFraction(0, h)).toBe(0); expect(xFraction(99, h)).toBe(1)
  })
  it('returns null for empty or unusable input', () => {
    expect(buildHistogram([])).toBeNull(); expect(buildHistogram(undefined)).toBeNull(); expect(buildHistogram([{ lo: null, hi: 1, prob: 1 }])).toBeNull()
  })
})
describe('curveGeometry', () => {
  const curve = [{ month: '2026-12', impliedPrice: 2.0, impliedMedian: 2, slug: 'a' }, { month: '2027-01', impliedPrice: null, impliedMedian: null, slug: 'b' }, { month: '2027-02', impliedPrice: 3.0, impliedMedian: 3, slug: 'c' }]
  const g = curveGeometry(curve, '2027-02', 300, 120)!
  it('spaces months evenly inside the padding and flags the current month', () => {
    expect(g.points.map((p) => p.x)).toEqual([40, 40 + (300 - 52) / 2, 288])
    expect(g.points.map((p) => p.current)).toEqual([false, false, true])
  })
  it('leaves a gap for months without a price and puts higher prices higher up (smaller y)', () => {
    expect(g.points[1].y).toBeNull()
    expect(g.points[2].y!).toBeLessThan(g.points[0].y!)
    expect(g.yTicks.length).toBeGreaterThan(0)
  })
  it('needs at least two months and one price', () => {
    expect(curveGeometry(curve.slice(0, 1), '2026-12', 300, 120)).toBeNull()
    expect(curveGeometry([{ ...curve[1] }, { ...curve[1], month: '2027-03' }], '', 300, 120)).toBeNull()
  })
  it('always labels the current month and thins the rest', () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ month: `2026-${String(i + 1)}`, impliedPrice: i, impliedMedian: i, slug: '' }))
    const geo = curveGeometry(many, many[7].month, 400, 100)!
    const idx = axisLabelIndexes(geo.points, 6)
    expect(idx.has(geo.points.findIndex((p) => p.current))).toBe(true)
    expect(idx.size).toBeLessThanOrEqual(8)
  })
})
