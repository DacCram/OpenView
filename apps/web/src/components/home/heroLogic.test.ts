import { describe, expect, it } from 'vitest'
import { HERO_RANGES, baselineFor, changeVs, extBand, rangeCfg, rangeExtremes } from './heroLogic'

describe('HERO_RANGES', () => {
  it('matches the spec intervals', () => {
    expect(HERO_RANGES.map((r) => r.id)).toEqual(['1D', '5D', '1M', '3M', '6M', 'YTD', '1Y'])
    expect(rangeCfg('1D')).toMatchObject({ interval: '5m', range: '1d', prepost: true })
    expect(rangeCfg('5D')).toMatchObject({ interval: '15m', range: '5d' })
    for (const id of ['1M', '3M', '6M', 'YTD', '1Y'] as const) expect(rangeCfg(id).interval).toBe('1d')
    expect(rangeCfg('YTD').range).toBe('ytd')
    expect(HERO_RANGES.filter((r) => r.prepost).map((r) => r.id)).toEqual(['1D'])
  })
})
describe('changeVs / baselineFor', () => {
  it('computes abs and pct, null for bad bases', () => {
    expect(changeVs(110, 100)).toEqual({ abs: 10, pct: 10 })
    expect(changeVs(90, 100)?.pct).toBeCloseTo(-10)
    expect(changeVs(1, 0)).toBeNull(); expect(changeVs(null, 5)).toBeNull()
  })
  it('1D uses the previous close, other ranges the first close', () => {
    const cs = [{ c: 50 }, { c: 60 }]
    expect(baselineFor('1D', cs, 55)).toBe(55)
    expect(baselineFor('1D', cs, null)).toBe(50)
    expect(baselineFor('1M', cs, 55)).toBe(50)
    expect(baselineFor('1M', [], 55)).toBeNull()
  })
})
describe('rangeExtremes / extBand', () => {
  it('finds low and high', () => { expect(rangeExtremes([{ c: 3 }, { c: 1 }, { c: 2 }])).toEqual({ low: 1, high: 3 }); expect(rangeExtremes([])).toBeNull() })
  it('flags extended-hours bars only when present', () => {
    const k = (t: number, ext?: boolean) => ({ t, o: 1, h: 1, l: 1, c: 1, v: 0, ext })
    expect(extBand([k(1), k(2)])).toEqual([])
    expect(extBand([k(1, true), k(2), k(3, true)]).map((x) => x.value)).toEqual([1, 0, 1])
  })
})
