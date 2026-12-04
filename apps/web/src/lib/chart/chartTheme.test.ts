import { describe, expect, it } from 'vitest'
import { THEME_IDS, THEMES } from '../theme'
import {
  alertColor, areaOptionsFromPalette, candleOptionsFromPalette, chartOptionsFromPalette, compareColorFor, guideColors, histColor,
  indicatorColor, isDefaultIndicatorColor, isTransparent, mainSeriesOptions, volumeColor, withAlpha,
} from './chartTheme'
import { INDICATOR_DEFAULTS } from '../indicators'

describe('withAlpha / isTransparent', () => {
  it('converts hex and rgb forms', () => {
    expect(withAlpha('#0E9F6E', 0.5)).toBe('rgba(14,159,110,0.5)')
    expect(withAlpha('#fff', 0.1)).toBe('rgba(255,255,255,0.1)')
    expect(withAlpha('rgba(10, 20, 30, 0.9)', 0.25)).toBe('rgba(10,20,30,0.25)')
    expect(withAlpha('var(--x)', 0.3)).toBe('var(--x)')
  })
  it('detects fully transparent backgrounds', () => {
    expect(isTransparent('rgba(0,0,0,0)')).toBe(true)
    expect(isTransparent('transparent')).toBe(true)
    expect(isTransparent('#000')).toBe(false)
    expect(isTransparent('rgba(0,0,0,0.5)')).toBe(false)
  })
})

describe('chartOptionsFromPalette', () => {
  it.each(THEME_IDS)('%s: derives every canvas colour from the palette', (id) => {
    const p = THEMES[id].chart
    const o = chartOptionsFromPalette(p)
    expect(o.layout?.textColor).toBe(p.text)
    expect(o.grid?.horzLines?.color).toBe(p.grid)
    expect(o.grid?.vertLines?.color).toBe(p.grid)
    expect(o.crosshair?.vertLine?.color).toBe(p.crosshair)
    expect(o.crosshair?.horzLine?.labelBackgroundColor).toBe(p.crosshairLabel)
    expect(o.rightPriceScale?.borderColor).toBe(p.border)
    expect(o.timeScale?.borderColor).toBe(p.border)
    expect((o.layout?.background as { color: string }).color).toBe(isTransparent(p.bg) ? 'rgba(0,0,0,0)' : p.bg)
  })
  it('frost keeps a transparent canvas', () => {
    expect((chartOptionsFromPalette(THEMES.frost.chart).layout?.background as { color: string }).color).toBe('rgba(0,0,0,0)')
  })
  it('paper axis text stays readable on white', () => {
    expect(chartOptionsFromPalette(THEMES.paper.chart).layout?.textColor).toBe('#475569')
  })
})

describe('series colours', () => {
  const p = THEMES.paper.chart
  it('candles / hollow', () => {
    expect(candleOptionsFromPalette(p)).toMatchObject({ upColor: p.up, downColor: p.down, wickUpColor: p.upWick, borderDownColor: p.down })
    expect(candleOptionsFromPalette(p, true).upColor).toBe('rgba(0,0,0,0)')
    expect(mainSeriesOptions('hollow', p)).toMatchObject({ borderUpColor: p.up })
    expect(mainSeriesOptions('heikin', p)).toMatchObject({ upColor: p.up })
  })
  it('line / area / bar', () => {
    expect(mainSeriesOptions('line', p)).toEqual({ color: p.line })
    expect(areaOptionsFromPalette(p)).toEqual({ lineColor: p.line, topColor: p.areaTop, bottomColor: p.areaBottom })
    expect(mainSeriesOptions('bar', p)).toEqual({ upColor: p.up, downColor: p.down })
  })
  it('volume / histogram / guides / alert', () => {
    expect(volumeColor(p, true)).toBe(p.volUp)
    expect(volumeColor(p, false)).toBe(p.volDown)
    expect(histColor(p, true)).toBe('rgba(14,159,110,0.6)')
    expect(guideColors(p).over).toBe('rgba(220,38,38,0.55)')
    expect(alertColor(p)).toBe(p.series[0])
  })
})

describe('indicator + compare colours', () => {
  it('stock defaults follow the theme, user colours are kept', () => {
    const p = THEMES.paper.chart
    expect(indicatorColor('sma', INDICATOR_DEFAULTS.sma.color, p)).toBe(p.series[0])
    expect(indicatorColor('ema', INDICATOR_DEFAULTS.ema.color.toLowerCase(), p)).toBe(p.series[1])
    expect(indicatorColor('sma', '#123456', p)).toBe('#123456')
    expect(isDefaultIndicatorColor('rsi', INDICATOR_DEFAULTS.rsi.color)).toBe(true)
    expect(isDefaultIndicatorColor('rsi', '#000000')).toBe(false)
  })
  it('every stock default maps to a palette colour in every theme', () => {
    for (const id of THEME_IDS) for (const [k, d] of Object.entries(INDICATOR_DEFAULTS)) {
      expect(THEMES[id].chart.series).toContain(indicatorColor(k, d.color, THEMES[id].chart))
    }
  })
  it('compare colours are distinct for 5 symbols', () => {
    for (const id of THEME_IDS) {
      const cs = [0, 1, 2, 3, 4].map((i) => compareColorFor(THEMES[id].chart, i))
      expect(new Set(cs).size).toBe(5)
    }
  })
})
