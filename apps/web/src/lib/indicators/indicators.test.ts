import { describe, expect, it } from 'vitest'
import { atr, bollinger, ema, heikinAshi, macd, rsi, sma, supertrend, trueRange, vwap, type Bar, type Series } from './index'

/** Compare a series to expected values; null must match null, numbers within `digits` decimals. */
function expectSeries(actual: Series, expected: (number | null)[], digits = 6) {
  expect(actual).toHaveLength(expected.length)
  expected.forEach((e, i) => {
    if (e === null) expect(actual[i], `index ${i}`).toBeNull()
    else {
      expect(actual[i], `index ${i}`).not.toBeNull()
      expect(actual[i] as number, `index ${i}`).toBeCloseTo(e, digits)
    }
  })
}
const bar = (t: number, o: number, h: number, l: number, c: number, v = 100): Bar => ({ t, o, h, l, c, v })
const noNaN = (s: Series) => s.every((x) => x === null || Number.isFinite(x))

describe('sma', () => {
  it('computes a rolling mean with null warm-up', () => {
    expectSeries(sma([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4])
  })
  it('period 1 returns the input', () => expectSeries(sma([4, 5, 6], 1), [4, 5, 6]))
  it('handles short and empty input', () => {
    expect(sma([], 3)).toEqual([])
    expectSeries(sma([1, 2], 3), [null, null])
  })
  it('flat prices give flat average', () => expectSeries(sma([7, 7, 7, 7], 2), [null, 7, 7, 7]))
  it('rejects invalid period', () => expectSeries(sma([1, 2, 3], 0), [null, null, null]))
  it('does not let NaN poison later windows', () => {
    expectSeries(sma([1, 2, NaN, 4, 5, 6], 2), [null, 1.5, null, null, 4.5, 5.5])
  })
  it('does not drift on long series', () => {
    const v = Array.from({ length: 5000 }, (_, i) => 0.1 + (i % 7) * 0.3)
    const out = sma(v, 20)
    const last = v.slice(-20).reduce((a, b) => a + b, 0) / 20
    expect(out[out.length - 1] as number).toBeCloseTo(last, 9)
  })
})

describe('ema', () => {
  it('seeds with SMA then applies k = 2/(n+1)', () => {
    // period 3: k = 0.5, seed = mean(2,4,6) = 4, then 8*.5+4*.5 = 6, 10*.5+6*.5 = 8
    expectSeries(ema([2, 4, 6, 8, 10], 3), [null, null, 4, 6, 8])
  })
  it('handles short, empty and invalid input', () => {
    expect(ema([], 3)).toEqual([])
    expectSeries(ema([1, 2], 3), [null, null])
    expectSeries(ema([1, 2, 3], 0), [null, null, null])
  })
  it('flat prices stay flat', () => expectSeries(ema([5, 5, 5, 5, 5], 3), [null, null, 5, 5, 5]))
  it('skips NaN without poisoning state', () => {
    // finite values 1,3 seed (period 2) at index 2 -> 2; then 5*(2/3)+2*(1/3) = 4
    expectSeries(ema([1, NaN, 3, 5], 2), [null, null, 2, 4])
  })
})

describe('bollinger', () => {
  it('uses population stdev around the SMA', () => {
    const { mid, upper, lower } = bollinger([1, 2, 3, 4, 5], 3, 2)
    const sd = Math.sqrt(2 / 3)
    expectSeries(mid, [null, null, 2, 3, 4])
    expectSeries(upper, [null, null, 2 + 2 * sd, 3 + 2 * sd, 4 + 2 * sd])
    expectSeries(lower, [null, null, 2 - 2 * sd, 3 - 2 * sd, 4 - 2 * sd])
  })
  it('collapses bands to the mean on flat prices', () => {
    const { mid, upper, lower } = bollinger([3, 3, 3, 3, 3], 3, 2)
    expectSeries(upper, mid, 9)
    expectSeries(lower, mid, 9)
  })
  it('handles short, empty input and NaN', () => {
    expect(bollinger([], 20).mid).toEqual([])
    const s = bollinger([1, 2], 20)
    expectSeries(s.upper, [null, null])
    const n = bollinger([1, 2, NaN, 4, 5, 6], 2, 2)
    expect(noNaN(n.upper) && noNaN(n.lower) && noNaN(n.mid)).toBe(true)
    expectSeries(n.mid, [null, 1.5, null, null, 4.5, 5.5])
  })
})

describe('vwap', () => {
  it('is cumulative typical price x volume within a UTC day', () => {
    const bars = [bar(0, 10, 12, 8, 10, 100), bar(60, 10, 15, 9, 12, 300)]
    // tp0 = 10, tp1 = 12 -> (10*100 + 12*300) / 400 = 11.5
    expectSeries(vwap(bars), [10, 11.5])
  })
  it('resets at the UTC day boundary', () => {
    const bars = [bar(0, 10, 12, 8, 10, 100), bar(86400, 30, 33, 27, 30, 10)]
    expectSeries(vwap(bars), [10, 30])
  })
  it('falls back to typical price on zero volume', () => {
    expectSeries(vwap([bar(0, 20, 20, 20, 20, 0), bar(60, 30, 33, 27, 30, 10)]), [20, 30])
  })
  it('empty input and NaN bars', () => {
    expect(vwap([])).toEqual([])
    const out = vwap([bar(0, 10, 12, 8, 10, 100), bar(60, 1, NaN, 1, 1, 5), bar(120, 10, 12, 8, 10, 100)])
    expectSeries(out, [10, null, 10])
  })
})

describe('trueRange / atr', () => {
  const bars = [bar(0, 9, 10, 8, 9), bar(1, 9, 11, 9, 10), bar(2, 10, 13, 10, 12), bar(3, 12, 12, 9, 10)]
  it('true range accounts for gaps vs previous close', () => {
    expect(trueRange(bars)).toEqual([2, 2, 3, 3])
    expect(trueRange([bar(0, 9, 10, 8, 10), bar(1, 19, 20, 18, 19)])).toEqual([2, 10])
  })
  it("Wilder's ATR seeds with mean TR then smooths", () => {
    // period 2: (2+2)/2 = 2; (2*1+3)/2 = 2.5; (2.5*1+3)/2 = 2.75
    expectSeries(atr(bars, 2), [null, 2, 2.5, 2.75])
  })
  it('handles short, empty, invalid and flat input', () => {
    expect(atr([], 14)).toEqual([])
    expectSeries(atr(bars.slice(0, 2), 5), [null, null])
    expectSeries(atr(bars, 0), [null, null, null, null])
    const flat = Array.from({ length: 5 }, (_, i) => bar(i, 5, 5, 5, 5))
    expectSeries(atr(flat, 3), [null, null, 0, 0, 0])
  })
  it('NaN bars do not poison ATR', () => {
    const b = [...bars, bar(4, 10, NaN, 9, 10), bar(5, 10, 12, 9, 11), bar(6, 11, 13, 10, 12)]
    expect(noNaN(atr(b, 2))).toBe(true)
  })
})

describe('rsi', () => {
  it('matches the classic Wilder 14-period reference series', () => {
    const closes = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46.0, 46.03, 46.41, 46.22, 45.64]
    const out = rsi(closes, 14)
    expect(out.slice(0, 14).every((x) => x === null)).toBe(true)
    const expected = [70.464135, 66.249619, 66.480942, 69.346853, 66.294713, 57.915021]
    expected.forEach((e, i) => expect(out[14 + i] as number).toBeCloseTo(e, 4))
  })
  it('small hand-computed case', () => {
    // period 2: gains 1,1 -> RSI 100; then -1: g=.5, l=.5 -> 50
    expectSeries(rsi([10, 11, 12, 11], 2), [null, null, 100, 50])
  })
  it('is 100 for strictly rising and 0 for strictly falling prices', () => {
    expect((rsi([1, 2, 3, 4, 5, 6], 3)[5])).toBe(100)
    expect((rsi([6, 5, 4, 3, 2, 1], 3)[5])).toBe(0)
  })
  it('is neutral (50) for flat prices, never NaN', () => {
    const out = rsi([5, 5, 5, 5, 5, 5], 3)
    expectSeries(out, [null, null, null, 50, 50, 50])
  })
  it('handles short, empty and invalid input', () => {
    expect(rsi([], 14)).toEqual([])
    expectSeries(rsi([1, 2, 3], 14), [null, null, null])
    expectSeries(rsi([1, 2, 3], 0), [null, null, null])
  })
  it('skips NaN values without poisoning', () => {
    const out = rsi([10, 11, NaN, 12, 11, 12], 2)
    expect(noNaN(out)).toBe(true)
    // finite sequence 10,11,12,11,12 behaves as rsi([10,11,12,11,12],2)
    const ref = rsi([10, 11, 12, 11, 12], 2)
    expect(out[3]).toBeCloseTo(ref[2] as number, 9)
    expect(out[4]).toBeCloseTo(ref[3] as number, 9)
    expect(out[5]).toBeCloseTo(ref[4] as number, 9)
  })
})

describe('macd', () => {
  it('constant-slope series gives constant MACD line and zero histogram', () => {
    // ema2 - ema3 on 1..6 is 0.5 from index 2; signal is 0.5 from index 3
    const r = macd([1, 2, 3, 4, 5, 6], 2, 3, 2)
    expectSeries(r.line, [null, null, 0.5, 0.5, 0.5, 0.5])
    expectSeries(r.signal, [null, null, null, 0.5, 0.5, 0.5])
    expectSeries(r.hist, [null, null, null, 0, 0, 0])
  })
  it('matches hand-computed values on an irregular series', () => {
    const r = macd([1, 3, 2, 5, 4, 6, 8], 2, 3, 2)
    expectSeries(r.line, [null, null, 0, 0.5, 0.25, 0.458333, 0.673611])
    expectSeries(r.signal, [null, null, null, 0.25, 0.25, 0.388889, 0.578704])
    expectSeries(r.hist, [null, null, null, 0.25, 0, 0.069444, 0.094907])
  })
  it('handles short, empty and flat input', () => {
    const e = macd([])
    expect(e.line).toEqual([]); expect(e.signal).toEqual([]); expect(e.hist).toEqual([])
    expect(macd([1, 2, 3]).line.every((x) => x === null)).toBe(true)
    const f = macd(new Array(40).fill(9))
    expect(f.line[39]).toBeCloseTo(0, 12); expect(f.hist[39]).toBeCloseTo(0, 12)
  })
  it('default params warm up at index 25 (line) and 33 (signal)', () => {
    const v = Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i / 4) * 5)
    const r = macd(v)
    expect(r.line.findIndex((x) => x != null)).toBe(25)
    expect(r.signal.findIndex((x) => x != null)).toBe(33)
  })
  it('NaN input does not poison the output', () => {
    const v = Array.from({ length: 50 }, (_, i) => 100 + i)
    v[10] = NaN
    const r = macd(v)
    expect(noNaN(r.line) && noNaN(r.signal) && noNaN(r.hist)).toBe(true)
  })
})

describe('supertrend', () => {
  // rising bars (c = 10,12,..,16) then a crash bar
  const bars = [
    bar(0, 10, 11, 9, 10), bar(1, 12, 13, 11, 12), bar(2, 14, 15, 13, 14), bar(3, 16, 17, 15, 16), bar(4, 10, 17, 3, 4),
  ]
  it('follows the lower band in an uptrend and flips to the upper band on a close below it', () => {
    const { line, dir } = supertrend(bars, 2, 1)
    // ATR(2): [null, 2.5, 2.75, 2.875, 8.4375]
    expectSeries(line, [null, 9.5, 11.25, 13.125, 18.4375])
    expect(dir).toEqual([0, 1, 1, 1, -1])
  })
  it('handles short, empty and flat input', () => {
    expect(supertrend([]).line).toEqual([])
    expect(supertrend(bars.slice(0, 3), 10, 3).line.every((x) => x === null)).toBe(true)
    const flat = Array.from({ length: 6 }, (_, i) => bar(i, 5, 5, 5, 5))
    const f = supertrend(flat, 3, 3)
    expectSeries(f.line, [null, null, 5, 5, 5, 5])
    expect(noNaN(f.line)).toBe(true)
  })
  it('NaN bars do not produce NaN output', () => {
    const b = [...bars, bar(5, 4, NaN, 3, 5), bar(6, 5, 6, 4, 5), bar(7, 5, 7, 4, 6), bar(8, 6, 8, 5, 7)]
    expect(noNaN(supertrend(b, 2, 1).line)).toBe(true)
  })
})

describe('heikinAshi', () => {
  it('seeds first bar and chains open from previous HA open/close', () => {
    const out = heikinAshi([bar(0, 10, 14, 8, 12, 5), bar(1, 12, 16, 11, 15, 7)])
    expect(out[0]).toEqual({ t: 0, o: 11, h: 14, l: 8, c: 11, v: 5 })
    // c = (12+16+11+15)/4 = 13.5, o = (11+11)/2 = 11, h = max(16,11,13.5), l = min(11,11,13.5)
    expect(out[1]).toEqual({ t: 1, o: 11, h: 16, l: 11, c: 13.5, v: 7 })
  })
  it('flat bars stay flat; empty input is empty', () => {
    expect(heikinAshi([])).toEqual([])
    const out = heikinAshi([bar(0, 5, 5, 5, 5), bar(1, 5, 5, 5, 5)])
    expect(out.every((b) => b.o === 5 && b.h === 5 && b.l === 5 && b.c === 5)).toBe(true)
  })
  it('HA high/low always bound open and close', () => {
    const src = Array.from({ length: 30 }, (_, i) => { const c = 100 + Math.sin(i) * 5; return bar(i, c - 1, c + 2, c - 2, c) })
    for (const b of heikinAshi(src)) {
      expect(b.h).toBeGreaterThanOrEqual(Math.max(b.o, b.c))
      expect(b.l).toBeLessThanOrEqual(Math.min(b.o, b.c))
    }
  })
})
