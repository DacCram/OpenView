import { describe, expect, it } from 'vitest'
import { volumeProfile, type Bar } from './index'

const b = (t: number, o: number, h: number, l: number, c: number, v: number): Bar => ({ t, o, h, l, c, v })

describe('volumeProfile (VPVR)', () => {
  const bars = [
    b(1, 10, 12, 10, 12, 100), // up, spans rows 0-1
    b(2, 14, 14, 12, 12, 200), // down, spans rows 2-3
    b(3, 12.5, 12.5, 12.5, 12.5, 500), // up, zero range -> row 2
  ]
  const vp = volumeProfile(bars, 0, 2, 4, 70)!

  it('builds equal-height price bins covering the low..high range', () => {
    expect(vp.bins).toHaveLength(4)
    expect(vp.low).toBe(10); expect(vp.high).toBe(14)
    vp.bins.forEach((x, i) => { expect(x.lo).toBeCloseTo(10 + i, 9); expect(x.hi).toBeCloseTo(11 + i, 9) })
  })
  it('apportions volume by price overlap and conserves total volume', () => {
    expect(vp.bins.map((x) => x.total)).toEqual([50, 50, 600, 100])
    expect(vp.totalVolume).toBe(800)
  })
  it('splits up/down volume by candle direction', () => {
    expect(vp.bins[2].up).toBe(500); expect(vp.bins[2].down).toBe(100)
    expect(vp.bins[0].up).toBe(50); expect(vp.bins[3].down).toBe(100)
  })
  it('finds the Point of Control', () => { expect(vp.poc).toBe(2) })
  it('value area stops at the POC row when it already holds 70% of volume', () => {
    expect(vp.vaLow).toBe(12); expect(vp.vaHigh).toBe(13)
  })

  const ladder = [10, 11, 12, 13, 14].map((p, i) => b(i, p, p, p, p, [100, 200, 300, 200, 100][i]))
  it('expands the value area around the POC, adding the heavier side first', () => {
    const v = volumeProfile(ladder, 0, 4, 5, 70)!
    expect(v.bins.map((x) => x.total)).toEqual([100, 200, 300, 200, 100])
    expect(v.poc).toBe(2)
    expect(v.vaLow).toBeCloseTo(10, 9); expect(v.vaHigh).toBeCloseTo(14, 9)
    const narrow = volumeProfile(ladder, 0, 4, 5, 50)!
    expect(narrow.vaLow).toBeCloseTo(11.6, 9); expect(narrow.vaHigh).toBeCloseTo(14, 9)
  })
  it('only uses the requested index range (clamped)', () => {
    const v = volumeProfile(bars, 1, 99, 4)!
    expect(v.low).toBe(12); expect(v.high).toBe(14); expect(v.totalVolume).toBe(700)
  })
  it('handles flat price, empty, zero volume and NaN bars', () => {
    const flat = volumeProfile([b(1, 5, 5, 5, 5, 10), b(2, 5, 5, 5, 5, 30)], 0, 1, 24)!
    expect(flat.bins).toHaveLength(1); expect(flat.bins[0].total).toBe(40); expect(flat.poc).toBe(0)
    expect(volumeProfile([], 0, 0)).toBeNull()
    expect(volumeProfile([b(1, 1, 2, 1, 2, 0)])).toBeNull()
    expect(volumeProfile([b(1, 1, NaN, 1, 2, 10)])).toBeNull()
    expect(volumeProfile(bars, 2, 1)).toBeNull()
  })
})
