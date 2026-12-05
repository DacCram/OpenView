import { describe, expect, it } from 'vitest'
import { ALIASES, editDistance, mergeResults, resolveAlias, searchAliases } from './aliases'

describe('resolveAlias', () => {
  const cases: [string, string][] = [
    ['Google', 'GOOGL'], ['Alphabet', 'GOOGL'], ['Nvidia', 'NVDA'], ['Apple', 'AAPL'], ['Microsoft', 'MSFT'], ['Amazon', 'AMZN'],
    ['Meta', 'META'], ['Facebook', 'META'], ['Tesla', 'TSLA'], ['Bitcoin', 'BTC-USD'], ['Ethereum', 'ETH-USD'],
    ['S&P', '^GSPC'], ['S&P 500', '^GSPC'], ['SPX', '^GSPC'], ['Nasdaq', '^NDX'], ['Dow', '^DJI'], ['FTSE', '^FTSE'],
    ['Nikkei', '^N225'], ['DAX', '^GDAXI'], ['VIX', '^VIX'], ['Gold', 'GC=F'], ['Oil', 'CL=F'], ['WTI', 'CL=F'],
    ['Shell', 'SHEL.L'], ['AstraZeneca', 'AZN.L'], ['HSBC', 'HSBA.L'], ['BP', 'BP.L'], ['TSMC', 'TSM'], ['Broadcom', 'AVGO'],
    ['AMD', 'AMD'], ['Palantir', 'PLTR'], ['Netflix', 'NFLX'], ['Berkshire', 'BRK-B'], ['JPMorgan', 'JPM'],
  ]
  it.each(cases)('%s -> %s', (q, sym) => expect(resolveAlias(q)).toBe(sym))
  it('is case / whitespace insensitive', () => expect(resolveAlias('  gOoGlE ')).toBe('GOOGL'))
  it('returns null for unknown names and empty input', () => { expect(resolveAlias('zzzz corp')).toBeNull(); expect(resolveAlias('')).toBeNull() })
})

describe('searchAliases', () => {
  it('exact term beats prefix', () => expect(searchAliases('meta')[0].symbol).toBe('META'))
  it('prefix match', () => { const s = searchAliases('goo').map((h) => h.symbol); expect(s).toContain('GOOGL') })
  it('prefix on a word inside a name', () => expect(searchAliases('hathaway').map((h) => h.symbol)).toContain('BRK-B'))
  it('tolerates a one-character typo (4+ chars)', () => {
    expect(searchAliases('nvida')[0].symbol).toBe('NVDA')
    expect(searchAliases('micosoft')[0].symbol).toBe('MSFT')
  })
  it('does not fuzzy-match very short queries', () => expect(searchAliases('qz')).toEqual([]))
  it('ticker prefix is found', () => expect(searchAliases('nvd')[0].symbol).toBe('NVDA'))
  it('index symbols match without the caret', () => expect(searchAliases('gspc')[0].symbol).toBe('^GSPC'))
  it('respects the limit and returns [] for empty queries', () => { expect(searchAliases('a', 3).length).toBeLessThanOrEqual(3); expect(searchAliases('  ')).toEqual([]) })
})

describe('table integrity', () => {
  it('has ~60 entries with unique symbols', () => {
    expect(ALIASES.length).toBeGreaterThanOrEqual(55)
    expect(new Set(ALIASES.map((a) => a.symbol)).size).toBe(ALIASES.length)
  })
  it('terms are lower-case', () => { for (const a of ALIASES) for (const t of a.terms) expect(t).toBe(t.toLowerCase()) })
})

describe('editDistance', () => {
  it('computes small distances and caps large ones', () => {
    expect(editDistance('nvidia', 'nvida', 2)).toBe(1)
    expect(editDistance('abc', 'abc')).toBe(0)
    expect(editDistance('abcdef', 'uvwxyz', 2)).toBeGreaterThan(2)
  })
})

describe('mergeResults', () => {
  it('puts alias hits first and de-duplicates remote rows by symbol', () => {
    const alias = searchAliases('google', 3)
    const remote = [{ symbol: 'googl', name: 'Alphabet', exchange: 'NMS', type: 'EQUITY' }, { symbol: 'GOOG', name: 'Alphabet C', exchange: 'NMS', type: 'EQUITY' }]
    const out = mergeResults(alias, remote, 8)
    expect(out[0].symbol).toBe('GOOGL')
    expect(out.filter((r) => r.symbol === 'GOOGL')).toHaveLength(1)
    expect(out.find((r) => r.symbol === 'GOOG')?.from).toBe('remote')
  })
  it('caps the list', () => expect(mergeResults(searchAliases('a', 6), [], 3)).toHaveLength(3))
})

import { pushRecent } from './aliases'
describe('pushRecent', () => {
  it('moves repeats to the front and caps the list', () => {
    let l = [{ symbol: 'A', name: 'a' }, { symbol: 'B', name: 'b' }]
    l = pushRecent(l, { symbol: 'b', name: 'b' })
    expect(l.map((x) => x.symbol)).toEqual(['B', 'A'])
    for (const s of 'CDEFGH') l = pushRecent(l, { symbol: s, name: s })
    expect(l).toHaveLength(6)
    expect(l[0].symbol).toBe('H')
  })
})
