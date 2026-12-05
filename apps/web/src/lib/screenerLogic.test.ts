import { describe, expect, it } from 'vitest'
import type { ScreenerRowV4 } from './apiV4'
import {
  COLUMNS, DEFAULT_COLS, DEFAULT_SORT, PRESETS, applyFilters, capBandOf, csvEscape, defaultState, describeFilters, emptyFilters, matchPreset,
  mergeRows, normalizeCols, normalizeTicker, parseScreenQuery, serializeScreen, setRange, sortRows, toCsv, toggleSort, type ScreenState,
} from './screenerLogic'

const row = (o: Partial<ScreenerRowV4> & { symbol: string }): ScreenerRowV4 => ({
  name: o.symbol + ' Inc', sector: 'Technology', country: 'US', region: 'US', exchange: 'NMS', currency: 'USD', price: 100, changePct: 0, marketCap: 50e9,
  pe: 20, forwardPe: 18, peg: 1.5, ps: 5, revenueGrowthPct: 10, earningsGrowthPct: 12, grossMarginPct: 50, operatingMarginPct: 25, netMarginPct: 18, roePct: 20,
  dividendYieldPct: 1, perf1w: 1, perf1m: 2, perf3m: 5, perf6m: 8, perfYtd: 10, perf1y: 15, rsi14: 50, sma20: null, sma50: null, sma200: null,
  priceVsSma50Pct: null, priceVsSma200Pct: null, relVolume: 1, pctFrom52wHigh: -3, pctFrom52wLow: 40, rangePos52w: 80, beta: 1, epsRev30dPct: null,
  spark: [1, 2, 3], grades: null, indices: ['sp500'], ...o,
})

const ROWS = [
  row({ symbol: 'AAA', marketCap: 300e9, pe: 15, forwardPe: 14, netMarginPct: 20, rsi14: 25, region: 'US', sector: 'Technology', grades: { valuation: 'B', growth: 'A', profitability: 'A', momentum: 'C', revisions: null, overall: 'A-' } }),
  row({ symbol: 'BBB', marketCap: 5e9, pe: 40, forwardPe: 30, netMarginPct: 3, rsi14: 70, region: 'UK', sector: 'Healthcare', indices: ['ftse'], pctFrom52wHigh: -20, grades: { valuation: 'D', growth: 'C', profitability: 'C', momentum: 'D', revisions: null, overall: 'C' } }),
  row({ symbol: 'CCC', marketCap: null, pe: null, forwardPe: null, rsi14: null, region: 'Asia', sector: null, indices: [] }),
  row({ symbol: 'DDD', marketCap: 50e9, pe: 18, forwardPe: 16, dividendYieldPct: 4, region: 'EU', sector: 'Utilities', indices: ['ndx', 'sp500'], pctFrom52wHigh: 2 }),
]
const syms = (rs: ScreenerRowV4[]) => rs.map((r) => r.symbol)

describe('filters', () => {
  it('market cap range is in $ billions and nulls fail an active range', () => {
    const f = setRange(emptyFilters(), 'cap', { min: 10 })
    expect(syms(applyFilters(ROWS, f))).toEqual(['AAA', 'DDD'])
    expect(syms(applyFilters(ROWS, setRange(emptyFilters(), 'cap', { max: 10 })))).toEqual(['BBB'])
  })
  it('P/E and forward P/E ranges, inclusive bounds', () => {
    const f = setRange(setRange(emptyFilters(), 'pe', { min: 15, max: 18 }), 'fpe', { max: 16 })
    expect(syms(applyFilters(ROWS, f))).toEqual(['AAA', 'DDD'])
  })
  it('sector, region and index sets are OR within a set and AND across sets', () => {
    const f = { ...emptyFilters(), sectors: ['Technology', 'Healthcare'], regions: ['US', 'UK'] as ('US' | 'UK')[] }
    expect(syms(applyFilters(ROWS, f))).toEqual(['AAA', 'BBB'])
    expect(syms(applyFilters(ROWS, { ...emptyFilters(), indices: ['ndx'] }))).toEqual(['DDD'])
    expect(syms(applyFilters(ROWS, { ...emptyFilters(), indices: ['ftse', 'ndx'] }))).toEqual(['BBB', 'DDD'])
  })
  it('52W distance filters ignore the sign of the upstream field', () => {
    expect(syms(applyFilters(ROWS, setRange(emptyFilters(), 'offhi', { max: 5 })))).toEqual(['AAA', 'CCC', 'DDD'])
  })
  it('text search matches ticker prefix or name', () => {
    expect(syms(applyFilters(ROWS, { ...emptyFilters(), q: 'bb' }))).toEqual(['BBB'])
    expect(syms(applyFilters(ROWS, { ...emptyFilters(), q: 'inc' }))).toHaveLength(4)
  })
  it('capBandOf recognises bands', () => {
    expect(capBandOf({ min: 10, max: 200 })).toBe('large')
    expect(capBandOf({ min: 1 })).toBe('custom')
    expect(capBandOf(undefined)).toBe('any')
  })
})

describe('presets', () => {
  it('oversold keeps RSI <= 30 only', () => {
    const p = PRESETS.find((x) => x.id === 'oversold')!
    expect(syms(applyFilters(ROWS, p.filters))).toEqual(['AAA'])
  })
  it('value requires positive P/E <= 20, fwd P/E <= 18 and net margin >= 5', () => {
    const p = PRESETS.find((x) => x.id === 'value')!
    expect(syms(applyFilters(ROWS, p.filters))).toEqual(['AAA', 'DDD'])
  })
  it('dividends and near-high behave', () => {
    expect(syms(applyFilters(ROWS, PRESETS.find((x) => x.id === 'dividends')!.filters))).toEqual(['DDD'])
    expect(syms(applyFilters(ROWS, PRESETS.find((x) => x.id === 'near-high')!.filters))).toEqual(['AAA', 'CCC', 'DDD'])
  })
  it('AI & semis is a ticker basket', () => {
    const p = PRESETS.find((x) => x.id === 'ai')!
    expect(applyFilters([row({ symbol: 'NVDA' }), row({ symbol: 'KO' })], p.filters).map((r) => r.symbol)).toEqual(['NVDA'])
  })
  it('matchPreset round-trips every preset and every preset has a formula', () => {
    for (const p of PRESETS) { expect(matchPreset(p.filters)?.id).toBe(p.id); expect(p.formula.length).toBeGreaterThan(10) }
    expect(matchPreset(emptyFilters())).toBeNull()
  })
})

describe('describeFilters', () => {
  it('reads as plain English', () => {
    let f = setRange(emptyFilters(), 'cap', { min: 10 })
    f = setRange(f, 'pe', { min: 0, max: 20 })
    f = { ...f, sectors: ['Technology', 'Healthcare'] }
    expect(describeFilters(f)).toEqual(['sector Healthcare or Technology', 'market cap at least $10B', 'P/E 0 to 20'])
    expect(describeFilters(emptyFilters())).toEqual([])
  })
})

describe('sorting', () => {
  it('sorts numerically desc with nulls last in both directions', () => {
    expect(syms(sortRows(ROWS, [{ key: 'marketCap', dir: 'desc' }]))).toEqual(['AAA', 'DDD', 'BBB', 'CCC'])
    expect(syms(sortRows(ROWS, [{ key: 'marketCap', dir: 'asc' }]))).toEqual(['BBB', 'DDD', 'AAA', 'CCC'])
  })
  it('secondary key breaks ties', () => {
    const rs = [row({ symbol: 'A', sector: 'X', pe: 30 }), row({ symbol: 'B', sector: 'X', pe: 10 }), row({ symbol: 'C', sector: 'W', pe: 99 })]
    expect(syms(sortRows(rs, [{ key: 'sector', dir: 'asc' }, { key: 'pe', dir: 'asc' }]))).toEqual(['C', 'B', 'A'])
  })
  it('sorts grades by quality, ungraded last', () => {
    expect(syms(sortRows(ROWS, [{ key: 'grade', dir: 'desc' }]))).toEqual(['AAA', 'BBB', 'CCC', 'DDD'])
  })
  it('pins float to the top in pin order', () => {
    expect(syms(sortRows(ROWS, [{ key: 'marketCap', dir: 'desc' }], ['BBB', 'CCC']))).toEqual(['BBB', 'CCC', 'AAA', 'DDD'])
  })
  it('toggleSort: plain click replaces/flips, shift adds, flips, then removes', () => {
    let s = toggleSort(DEFAULT_SORT, 'pe', false)
    expect(s).toEqual([{ key: 'pe', dir: 'desc' }])
    s = toggleSort(s, 'pe', false)
    expect(s).toEqual([{ key: 'pe', dir: 'asc' }])
    s = toggleSort(s, 'sector', true)
    expect(s).toEqual([{ key: 'pe', dir: 'asc' }, { key: 'sector', dir: 'asc' }])
    s = toggleSort(s, 'sector', true)
    expect(s[1]).toEqual({ key: 'sector', dir: 'desc' })
    s = toggleSort(s, 'sector', true)
    expect(s).toEqual([{ key: 'pe', dir: 'asc' }])
    expect(toggleSort([{ key: 'pe', dir: 'asc' }], 'pe', true)).toEqual(DEFAULT_SORT)
  })
})

describe('URL round-trip', () => {
  it('default state serialises to an empty query', () => {
    expect(serializeScreen(defaultState())).toBe('')
    expect(parseScreenQuery('')).toEqual(defaultState())
  })
  it('restores the exact screen', () => {
    let f = setRange(emptyFilters(), 'cap', { min: 10, max: 2000 })
    f = setRange(f, 'pe', { max: 25.5 })
    f = setRange(f, 'p3m', { min: -5 })
    f = { ...f, sectors: ['Consumer, Cyclical', 'Technology'], regions: ['UK', 'US'], indices: ['sp500'], symbols: ['NVDA', 'AMD'], q: 'chip & co' }
    const st: ScreenState = {
      filters: f, sort: [{ key: 'pe', dir: 'asc' }, { key: 'sector', dir: 'desc' }], cols: normalizeCols(['symbol', 'price', 'pe', 'spark']),
      view: 'heat', heat: { index: 'ftse', period: 'ytd' },
    }
    const q = serializeScreen(st)
    const back = parseScreenQuery(q)
    expect(back).toEqual({ ...st, filters: { ...st.filters, regions: ['US', 'UK'], symbols: ['AMD', 'NVDA'] } })
    expect(serializeScreen(back)).toBe(q)
    expect(parseScreenQuery('?' + q)).toEqual(back)
  })
  it('ignores junk', () => {
    const st = parseScreenQuery('pe=abc&sort=nope.up&view=zzz&reg=Mars&cols=foo&cap=..&hp=9d')
    expect(st).toEqual(defaultState())
  })
  it('preset query matches the preset', () => {
    for (const p of PRESETS) {
      const st = parseScreenQuery(serializeScreen({ ...defaultState(), filters: p.filters, sort: p.sort }))
      expect(matchPreset(st.filters)?.id).toBe(p.id)
    }
  })
})

describe('columns', () => {
  it('normalizeCols keeps symbol first, drops unknown, falls back to defaults', () => {
    expect(normalizeCols(['pe', 'bogus', 'symbol', 'price', 'pe'])).toEqual(['symbol', 'pe', 'price'])
    expect(normalizeCols([])).toEqual([...DEFAULT_COLS])
    expect(normalizeCols(null)).toEqual([...DEFAULT_COLS])
  })
  it('every column key is unique', () => {
    expect(new Set(COLUMNS.map((c) => c.key)).size).toBe(COLUMNS.length)
  })
})

describe('CSV', () => {
  it('escapes commas, quotes and newlines and guards formulas', () => {
    expect(csvEscape('a,b')).toBe('"a,b"')
    expect(csvEscape('say "hi"')).toBe('"say ""hi"""')
    expect(csvEscape('two\nlines')).toBe('"two\nlines"')
    expect(csvEscape('=SUM(A1)')).toBe("'=SUM(A1)")
    expect(csvEscape(null)).toBe('')
    expect(csvEscape(1.5)).toBe('1.5')
    expect(csvEscape(NaN)).toBe('')
  })
  it('exports only the visible columns of the given rows', () => {
    const rs = [row({ symbol: 'A', name: 'Smith, "Jones" & Co', price: 12.5, pe: null })]
    const csv = toCsv(rs, ['symbol', 'price', 'pe', 'spark', 'changePct'])
    expect(csv).toBe('Symbol,Name,Price,P/E,1D (%)\r\nA,"Smith, ""Jones"" & Co",12.5,,0\r\n')
  })
  it('exports the grade letter and raw market cap', () => {
    const csv = toCsv([ROWS[0]], ['symbol', 'grade', 'marketCap'])
    expect(csv.split('\r\n')[1]).toBe('AAA,AAA Inc,A-,300000000000')
  })
})

describe('misc', () => {
  it('mergeRows keeps the server row on duplicates', () => {
    const m = mergeRows([row({ symbol: 'A', price: 1 })], [row({ symbol: 'a', price: 2 }), row({ symbol: 'B' })])
    expect(m.map((r) => r.symbol)).toEqual(['A', 'B'])
    expect(m[0].price).toBe(1)
  })
  it('normalizeTicker', () => {
    expect(normalizeTicker(' nvda ')).toBe('NVDA')
    expect(normalizeTicker('bp.l')).toBe('BP.L')
    expect(normalizeTicker('btc-usd')).toBe('BTC-USD')
  })
})
