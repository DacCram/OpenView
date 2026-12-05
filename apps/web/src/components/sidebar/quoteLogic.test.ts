import { describe, expect, it } from 'vitest'
import type { QuoteV4 } from '../../lib/apiV4'
import { extendedLine, fmtMoney, fmtMoneySigned, quoteSession, todayPnl } from './quoteLogic'

const q = (o: Partial<QuoteV4>): QuoteV4 => ({ symbol: 'X', name: 'X', price: 100, change: 0, changePct: 0, prevClose: 100, open: 100, high: 100, low: 100, volume: 0, avgVolume30d: null, marketCap: null, pe: null, forwardPe: null, high52w: null, low52w: null, currency: 'USD', marketState: 'REGULAR', ts: 0, ...o })

describe('extendedLine', () => {
  it('shows after-hours price from postMarketPrice', () => {
    expect(extendedLine(q({ session: 'after', postMarketPrice: 182.4, postMarketChangePct: 0.6 }))).toEqual({ label: 'After hours', price: 182.4, pct: 0.6 })
  })
  it('shows pre-market price from preMarketPrice', () => {
    expect(extendedLine(q({ session: 'pre', preMarketPrice: 50, preMarketChangePct: -1.2 }))?.label).toBe('Pre-market')
  })
  it('falls back to extPrice', () => {
    expect(extendedLine(q({ session: 'after', extPrice: 10, extChangePct: 2 }))).toEqual({ label: 'After hours', price: 10, pct: 2 })
  })
  it('is null in the regular and closed sessions, or with no price', () => {
    expect(extendedLine(q({ session: 'regular', postMarketPrice: 5 }))).toBeNull()
    expect(extendedLine(q({ session: 'closed', postMarketPrice: 5 }))).toBeNull()
    expect(extendedLine(q({ session: 'after' }))).toBeNull()
    expect(extendedLine(undefined)).toBeNull()
  })
  it('derives the session from marketState when session is absent', () => {
    expect(quoteSession(q({ marketState: 'POST' }))).toBe('after')
    expect(quoteSession(q({ marketState: 'PREPRE' }))).toBe('pre')
  })
})
describe('money + pnl', () => {
  it('formats', () => {
    expect(fmtMoney(12345.6)).toBe('$12,346'); expect(fmtMoney(-12.5, 'GBP')).toBe('-£12.50'); expect(fmtMoneySigned(3)).toBe('+$3.00'); expect(fmtMoney(null)).toBe('—')
  })
  it('adds after-hours into today and drops the ambiguous pct', () => {
    expect(todayPnl({ dayChange: 100, dayChangePct: 1, extChange: 20 })).toEqual({ amount: 120, pct: null, includesExt: true })
    expect(todayPnl({ dayChange: 100, dayChangePct: 1, extChange: null })).toEqual({ amount: 100, pct: 1, includesExt: false })
  })
})
