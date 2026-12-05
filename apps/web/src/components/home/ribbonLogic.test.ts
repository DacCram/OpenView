import { describe, expect, it } from 'vitest'
import type { RibbonItem } from '../../lib/apiV4'
import { cleanSpark, labelFor, pickLeg, sessionMarker } from './ribbonLogic'

const leg = (symbol: string) => ({ symbol, quote: null, spark: [1, 2] })
const spx: RibbonItem = { key: 'spx', label: 'S&P 500', cash: leg('^GSPC'), future: leg('ES=F') }
const ftse: RibbonItem = { key: 'ftse', label: 'FTSE 100', cash: leg('^FTSE'), future: null }

describe('pickLeg', () => {
  it('cash mode always uses the cash leg', () => expect(pickLeg(spx, 'cash')).toEqual({ leg: spx.cash, isFuture: false }))
  it('futures mode uses the future where present', () => expect(pickLeg(spx, 'futures')).toEqual({ leg: spx.future, isFuture: true }))
  it('futures mode falls back to cash when there is no future', () => expect(pickLeg(ftse, 'futures')).toEqual({ leg: ftse.cash, isFuture: false }))
})
describe('sessionMarker', () => {
  it('marks only pre and after', () => {
    expect(sessionMarker('pre')).toBe('Pre'); expect(sessionMarker('after')).toBe('After')
    expect(sessionMarker('regular')).toBeNull(); expect(sessionMarker('closed')).toBeNull(); expect(sessionMarker(undefined)).toBeNull()
  })
})
describe('labelFor', () => {
  it('finds ribbon items by either leg and commodities by symbol', () => {
    expect(labelFor([spx, ftse], [{ symbol: 'GC=F', name: 'Gold' }], 'ES=F')).toBe('S&P 500')
    expect(labelFor([spx], [{ symbol: 'GC=F', name: 'Gold' }], 'GC=F')).toBe('Gold')
    expect(labelFor([spx], [], 'AAPL')).toBeNull()
  })
})
describe('cleanSpark', () => { it('drops non-finite values', () => expect(cleanSpark([1, NaN, 2, Infinity])).toEqual([1, 2])) })
