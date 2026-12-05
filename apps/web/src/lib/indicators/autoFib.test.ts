import { describe, expect, it } from 'vitest'
import { autoFib, fibLevels, findSwing, FIB_RATIOS, type Bar } from './index'

const b = (t: number, h: number, l: number): Bar => ({ t, o: l, h, l, c: h, v: 1 })

describe('auto fibonacci retracement', () => {
  const up = [b(0, 11, 9), b(1, 10, 8), b(2, 12, 9), b(3, 14, 11), b(4, 15, 13), b(5, 14, 12)]

  it('finds the swing high and low of the range', () => {
    const s = findSwing(up)!
    expect(s.high).toEqual({ index: 4, price: 15 })
    expect(s.low).toEqual({ index: 1, price: 8 })
  })
  it('uptrend (low before high): 0 sits at the high, 1 at the low', () => {
    const f = autoFib(up)!
    expect(f.direction).toBe('up')
    expect(f.levels.map((l) => l.ratio)).toEqual([...FIB_RATIOS])
    const price = (r: number) => f.levels.find((l) => l.ratio === r)!.price
    expect(price(0)).toBeCloseTo(15, 9)
    expect(price(0.236)).toBeCloseTo(13.348, 9)
    expect(price(0.382)).toBeCloseTo(12.326, 9)
    expect(price(0.5)).toBeCloseTo(11.5, 9)
    expect(price(0.618)).toBeCloseTo(10.674, 9)
    expect(price(0.786)).toBeCloseTo(9.498, 9)
    expect(price(1)).toBeCloseTo(8, 9)
  })
  it('downtrend (high before low): 0 sits at the low, 1 at the high', () => {
    const f = autoFib([b(0, 15, 13), b(1, 14, 11), b(2, 12, 8), b(3, 10, 9)])!
    expect(f.direction).toBe('down')
    expect(f.levels[0].price).toBeCloseTo(8, 9)
    expect(f.levels.find((l) => l.ratio === 0.5)!.price).toBeCloseTo(11.5, 9)
    expect(f.levels[6].price).toBeCloseTo(15, 9)
  })
  it('restricts to the visible index range', () => {
    const f = autoFib(up, 2, 5)!
    expect(f.swingLow).toEqual({ index: 2, price: 9 })
    expect(f.swingHigh).toEqual({ index: 4, price: 15 })
    expect(f.direction).toBe('up')
  })
  it('returns null for too few bars, a flat range or NaN data', () => {
    expect(autoFib([])).toBeNull()
    expect(autoFib([b(0, 5, 4)])).toBeNull()
    expect(autoFib([b(0, 5, 5), b(1, 5, 5)])).toBeNull()
    expect(autoFib([b(0, NaN, 1), b(1, 5, NaN)])).toBeNull()
  })
  it('fibLevels is monotonic from the end to the start of the swing', () => {
    const l = fibLevels(20, 10, 'up')
    for (let i = 1; i < l.length; i++) expect(l[i].price).toBeLessThan(l[i - 1].price)
  })
})
