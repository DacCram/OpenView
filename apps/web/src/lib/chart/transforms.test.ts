import { describe, expect, it } from 'vitest'
import { THEMES } from '../theme'
import type { CandleV4 } from '../apiV4'
import { EXT_ALPHA } from './chartTheme'
import { toMainData } from './series'
import { heikinAshi } from './transforms'

const c = (t: number, o: number, h: number, l: number, cl: number, ext?: boolean): CandleV4 => ({ t, o, h, l, c: cl, v: 10, ...(ext ? { ext: true } : {}) })
const pal = THEMES.paper.chart

describe('heikinAshi transform', () => {
  const src = [c(1, 10, 12, 9, 11), c(2, 11, 13, 10, 12, true)]
  const ha = heikinAshi(src)
  it('chains HA open/close and bounds high/low', () => {
    expect(ha[0]).toMatchObject({ o: 10.5, c: 10.5, h: 12, l: 9 })
    expect(ha[1]).toMatchObject({ o: 10.5, c: 11.5, h: 13, l: 10 })
  })
  it('keeps extra fields (ext) and does not mutate the input', () => {
    expect(ha[1].ext).toBe(true)
    expect(src[0]).toMatchObject({ o: 10, c: 11 })
  })
  it('empty in, empty out', () => expect(heikinAshi([])).toEqual([]))
})

describe('toMainData extended-hours shading', () => {
  const bars = [c(1, 10, 12, 9, 11), c(2, 11, 13, 10, 10.5, true)]
  it('regular bars are plain OHLC; ext bars get dimmed per-point colours', () => {
    const d = toMainData('candles', bars, pal) as Record<string, unknown>[]
    expect(d[0]).toEqual({ time: 1, open: 10, high: 12, low: 9, close: 11 })
    expect(String(d[1].color)).toContain(String(EXT_ALPHA))
    expect(String(d[1].borderColor)).toContain(String(EXT_ALPHA))
    expect(String(d[1].wickColor)).toContain(String(EXT_ALPHA))
  })
  it('hollow ext up-bars keep a transparent body', () => {
    const d = toMainData('hollow', [c(1, 10, 12, 9, 11, true)], pal) as Record<string, unknown>[]
    expect(d[0].color).toBe('rgba(0,0,0,0)')
  })
  it('line/area/bar types shade ext points too', () => {
    expect(toMainData('line', bars, pal)[1]).toHaveProperty('color')
    expect(toMainData('area', bars, pal)[1]).toHaveProperty('lineColor')
    expect(toMainData('bar', bars, pal)[1]).toHaveProperty('color')
    expect(toMainData('line', bars, pal)[0]).toEqual({ time: 1, value: 11 })
  })
  it('without a palette nothing is shaded; heikin keeps ext', () => {
    expect(toMainData('candles', bars)[1]).toEqual({ time: 2, open: 11, high: 13, low: 10, close: 10.5 })
    expect(toMainData('heikin', bars, pal)[1]).toHaveProperty('color')
  })
})
