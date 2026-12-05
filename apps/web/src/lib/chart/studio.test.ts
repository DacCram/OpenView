import { describe, expect, it } from 'vitest'
import { aliasMatch, resolveSymbolAlias, BENCHMARKS } from './aliases'
import { fetchRangeFor, RANGE_IDS } from './ranges'
import { resampleCandles } from './resample'
import { targetLines } from './priceTargets'
import { analysisRange, visibleIndexRange } from './visibleRange'
import { HOTKEY_INTERVALS, FAV_INTERVALS, supportsExtended } from './intervals'
import { normalizePrefs } from '../chartPrefs'

describe('visible range mapping', () => {
  it('rounds inwards and clamps to the data', () => {
    expect(visibleIndexRange({ from: -5.5, to: 120.2 }, 100)).toEqual({ from: 0, to: 99 })
    expect(visibleIndexRange({ from: 10.2, to: 20.9 }, 100)).toEqual({ from: 11, to: 20 })
    expect(visibleIndexRange({ from: 200, to: 300 }, 100)).toBeNull()
    expect(visibleIndexRange(null, 100)).toBeNull()
    expect(visibleIndexRange({ from: 0, to: 5 }, 0)).toBeNull()
  })
  it('lookback wins over the visible range; unknown view means everything', () => {
    expect(analysisRange({ from: 10, to: 20 }, 100, 30)).toEqual({ from: 70, to: 99 })
    expect(analysisRange({ from: 10, to: 20 }, 100, 0)).toEqual({ from: 10, to: 20 })
    expect(analysisRange(null, 50)).toEqual({ from: 0, to: 49 })
    expect(analysisRange(null, 0)).toBeNull()
  })
})

describe('compare aliases', () => {
  it('resolves index and crypto nicknames', () => {
    expect(resolveSymbolAlias('spx')).toBe('^GSPC')
    expect(resolveSymbolAlias(' Nasdaq ')).toBe('^IXIC')
    expect(resolveSymbolAlias('s&p 500')).toBe('^GSPC')
    expect(resolveSymbolAlias('ftse 100')).toBe('^FTSE')
    expect(resolveSymbolAlias('btc')).toBe('BTC-USD')
    expect(resolveSymbolAlias('nvda')).toBe('NVDA')
    expect(resolveSymbolAlias('')).toBe('')
  })
  it('aliasMatch is null for plain tickers and named for aliases', () => {
    expect(aliasMatch('AAPL')).toBeNull()
    expect(aliasMatch('SPX')).toEqual({ symbol: '^GSPC', name: 'S&P 500' })
  })
  it('benchmark list has the required indices and sector ETFs', () => {
    const s = BENCHMARKS.map((x) => x.symbol)
    for (const need of ['^GSPC', '^IXIC', '^FTSE', 'XLK', 'XLF', 'XLE', 'XLV', 'XLI', 'SMH', 'SOXX']) expect(s).toContain(need)
  })
})

describe('price targets', () => {
  it('builds High/Mean/Low lines with upside vs the reference price', () => {
    const l = targetLines({ low: 150, mean: 220, high: 300, price: 200 }, 200)
    expect(l.map((x) => x.kind)).toEqual(['high', 'mean', 'low'])
    expect(l[1].label).toBe('Mean $220.00 +10.0%')
    expect(l[2].upsidePct).toBeCloseTo(-25, 9)
  })
  it('skips missing values and hides entirely when there are none', () => {
    expect(targetLines({ low: null, mean: 12, high: null, price: null }, null).map((x) => x.kind)).toEqual(['mean'])
    expect(targetLines({ low: null, mean: null, high: null, price: 10 }, 10)).toEqual([])
    expect(targetLines(null)).toEqual([])
  })
})

describe('chart studio config', () => {
  it('offers every requested range and keys 1-6', () => {
    expect(RANGE_IDS).toEqual(['1D', '5D', '1M', '3M', '6M', 'YTD', '1Y', '5Y', 'All'])
    expect(HOTKEY_INTERVALS).toEqual(['1m', '5m', '15m', '1h', '1d', '1w'])
    expect(FAV_INTERVALS).toEqual(expect.arrayContaining(['1m', '5m', '15m', '1h', '4h', '1d', '1w', '1mo']))
  })
  it('uses the exact ytd range when an intraday interval can cover it', () => {
    const now = Date.UTC(2026, 5, 15) / 1000
    expect(fetchRangeFor('1h', 'YTD', now)).toBe('ytd')
    expect(fetchRangeFor('1d', 'YTD', now)).toBe('2y')
  })
  it('extended hours only apply to intraday intervals', () => {
    expect(supportsExtended('5m')).toBe(true)
    expect(supportsExtended('1d')).toBe(false)
  })
  it('resampling keeps ext only when every source bar is extended', () => {
    const bar = (t: number, ext?: boolean) => ({ t, o: 1, h: 2, l: 0.5, c: 1.5, v: 1, ...(ext ? { ext: true as const } : {}) })
    expect(resampleCandles([bar(0, true), bar(60, true)], 180)[0].ext).toBe(true)
    expect(resampleCandles([bar(0, true), bar(60)], 180)[0].ext).toBeUndefined()
  })
  it('prefs gain targets/research flags with safe defaults', () => {
    expect(normalizePrefs({})).toMatchObject({ targets: false, research: false, extended: false })
    expect(normalizePrefs({ targets: true, research: true })).toMatchObject({ targets: true, research: true })
  })
})
