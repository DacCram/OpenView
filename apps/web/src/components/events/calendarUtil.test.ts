import { describe, expect, it } from 'vitest'
import { buildCalendar, calendarSymbols, groupDays, macroKindToCal, macroTitle } from './calendarUtil'

const D = 86400
const base = Date.UTC(2026, 11, 7, 10, 0, 0) / 1000 // Mon 7 Dec 2026 10:00 UTC
const day = (n: number) => Math.floor(base / D) * D + n * D // 00:00 UTC, n days from today
const NOW = base * 1000

const input = {
  macro: [
    { date: day(3), title: 'FOMC rate decision (Dec 2026)', region: 'US' as const, kind: 'fomc', source: 'x' },
    { date: day(5), title: 'US CPI (Nov 2026)', region: 'US' as const, kind: 'cpi', source: 'x' },
    { date: day(20), title: 'ECB meeting', region: 'US' as const, kind: 'ecb', source: 'x' },
    { date: day(-2), title: 'US Nonfarm Payrolls (Nov 2026)', region: 'US' as const, kind: 'nfp', source: 'x' },
  ],
  earnings: [{ symbol: 'NVDA', name: 'NVIDIA', date: day(3), time: 'amc' as const, epsEstimate: 1.234 }],
  dividends: [{ symbol: 'KO', name: 'Coca-Cola', exDate: day(10), payDate: day(30), amount: 0.51 }],
}
const ALL = ['central', 'data', 'earnings', 'dividends'] as const

describe('buildCalendar', () => {
  it('maps, windows and sorts', () => {
    const ev = buildCalendar(input, { kinds: ALL, days: 14, now: NOW })
    expect(ev.map((e) => e.id.split(':')[0] + ':' + (e.symbol ?? e.kind))).toEqual(['m:central', 'e:NVDA', 'm:data', 'd:KO'])
    expect(ev.find((e) => e.symbol === 'NVDA')?.detail).toBe('After close, EPS est 1.23')
    expect(ev.find((e) => e.symbol === 'KO')?.detail).toBe('0.5100 per share, pays 6 Jan')
  })
  it('drops past events and anything beyond the range', () => {
    expect(buildCalendar(input, { kinds: ALL, days: 14, now: NOW }).some((e) => e.title.includes('Payrolls'))).toBe(false)
    expect(buildCalendar(input, { kinds: ALL, days: 90, now: NOW }).some((e) => e.title.includes('ECB'))).toBe(true)
    expect(buildCalendar(input, { kinds: ALL, days: 14, now: NOW }).some((e) => e.title.includes('ECB'))).toBe(false)
  })
  it('filters by kind', () => {
    expect(buildCalendar(input, { kinds: ['central'], days: 90, now: NOW }).map((e) => e.title)).toEqual(['FOMC rate decision', 'ECB rate decision'])
    expect(buildCalendar(input, { kinds: ['dividends'], days: 90, now: NOW })).toHaveLength(1)
    expect(buildCalendar(input, { kinds: [], days: 90, now: NOW })).toEqual([])
  })
  it('handles missing sources', () => {
    expect(buildCalendar(null, { kinds: ALL, days: 14 })).toEqual([])
    expect(buildCalendar({ macro: input.macro }, { kinds: ALL, days: 14, now: NOW })).toHaveLength(2)
  })
})

describe('helpers', () => {
  it('classifies macro kinds', () => {
    expect(macroKindToCal('FOMC')).toBe('central'); expect(macroKindToCal('boe')).toBe('central'); expect(macroKindToCal('cpi')).toBe('data'); expect(macroKindToCal('nfp')).toBe('data')
    expect(macroTitle({ kind: 'nfp', title: 'US Nonfarm Payrolls / Employment Situation (Nov 2026)' })).toBe('Nonfarm Payrolls (Nov 2026)')
  })
  it('groups by day', () => {
    const g = groupDays(buildCalendar(input, { kinds: ALL, days: 14, now: NOW }))
    expect(g.map((x) => x.events.length)).toEqual([2, 1, 1])
  })
  it('unions symbols, skipping non-equities, capped', () => {
    expect(calendarSymbols([['aapl', '^GSPC', 'BTC-USD'], ['MSFT', 'GC=F']], ['aapl', 'NVDA'])).toEqual(['AAPL', 'MSFT', 'NVDA'])
    expect(calendarSymbols([['A', 'B', 'C']], [], 2)).toHaveLength(2)
  })
})
