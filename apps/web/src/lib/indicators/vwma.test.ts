import { describe, expect, it } from 'vitest'
import { vwma, type Bar } from './index'

const bar = (t: number, c: number, v: number): Bar => ({ t, o: c, h: c, l: c, c, v })

describe('vwma', () => {
  it('weights closes by volume over the window, null during warm-up', () => {
    const r = vwma([bar(1, 10, 1), bar(2, 11, 2), bar(3, 12, 3)], 2)
    expect(r[0]).toBeNull()
    expect(r[1]).toBeCloseTo(32 / 3, 9)
    expect(r[2]).toBeCloseTo(58 / 5, 9)
  })
  it('equals the SMA when volume is constant', () => {
    const r = vwma([bar(1, 2, 5), bar(2, 4, 5), bar(3, 9, 5)], 3)
    expect(r[2]).toBeCloseTo(5, 9)
  })
  it('falls back to the plain mean on zero-volume windows (indices, FX)', () => {
    const r = vwma([bar(1, 10, 0), bar(2, 20, 0)], 2)
    expect(r[1]).toBe(15)
  })
  it('handles empty, short and invalid input; NaN bars give null not NaN', () => {
    expect(vwma([], 5)).toEqual([])
    expect(vwma([bar(1, 1, 1)], 3)).toEqual([null])
    expect(vwma([bar(1, 1, 1), bar(2, 2, 2)], 0)).toEqual([null, null])
    const r = vwma([bar(1, 1, 1), bar(2, NaN, 1), bar(3, 3, 1), bar(4, 4, 1)], 2)
    expect(r).toEqual([null, null, null, 3.5])
  })
})
