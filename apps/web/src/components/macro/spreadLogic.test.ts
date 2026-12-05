import { describe, expect, it } from 'vitest'
import { ordinal, percentileOfPoints, regimeSentence, spreadRegime, statsFromPoints } from './spreadLogic'

describe('spreadRegime', () => {
  it('uses the documented cut-offs', () => {
    expect(spreadRegime(0)?.id).toBe('tight')
    expect(spreadRegime(19.9)?.id).toBe('tight')
    expect(spreadRegime(20)?.id).toBe('normal')
    expect(spreadRegime(59.9)?.id).toBe('normal')
    expect(spreadRegime(60)?.id).toBe('elevated')
    expect(spreadRegime(84.9)?.id).toBe('elevated')
    expect(spreadRegime(85)?.id).toBe('stressed')
    expect(spreadRegime(null)).toBeNull()
  })
})
describe('percentiles and stats', () => {
  const pts = [100, 120, 140, 160, 180].map((bps) => ({ bps }))
  it('mid-rank percentile', () => {
    expect(percentileOfPoints(pts, 140)).toBe(50)
    expect(percentileOfPoints(pts, 90)).toBe(0)
    expect(percentileOfPoints(pts, 999)).toBe(100)
    expect(percentileOfPoints([], 1)).toBeNull()
  })
  it('statsFromPoints uses the last point as current', () => {
    const s = statsFromPoints(pts)
    expect(s).toMatchObject({ current: 180, avg: 140, min: 100, max: 180 })
    expect(s.percentile).toBe(90)
    expect(statsFromPoints([]).current).toBeNull()
  })
})
describe('text', () => {
  it('ordinals', () => { expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 31, 90].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '31st', '90th']) })
  it('sentence', () => {
    expect(regimeSentence('HY spread', '5 years', { current: 300, avg: 380, min: 250, max: 1100, percentile: 31 })).toBe('HY spread is at the 31st percentile of the last 5 years, a normal reading.')
    expect(regimeSentence('HY', '1 year', { current: null, avg: null, min: null, max: null, percentile: null })).toBeNull()
  })
})
