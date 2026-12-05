import { describe, expect, it } from 'vitest'
import { fmtIndicator, fmtIndicatorChange } from './indicatorLogic'

describe('indicator formatting', () => {
  it('percent series', () => {
    const i = { unit: '%' as const, key: 'cpi_yoy' as const, value: 3.04, prev: 2.9, change: 0.14 }
    expect(fmtIndicator(i, i.value)).toBe('3.04%')
    expect(fmtIndicatorChange(i)).toBe('+0.14 pts vs 2.90%')
  })
  it('payrolls in thousands', () => {
    const i = { unit: 'k' as const, key: 'nfp' as const, value: 151, prev: 227, change: -76 }
    expect(fmtIndicator(i, 151)).toBe('+151k')
    expect(fmtIndicatorChange(i)).toBe('-76k vs +227k')
  })
  it('missing values', () => {
    expect(fmtIndicator({ unit: '%', key: 'fed_funds' }, null)).toBe('—')
    expect(fmtIndicatorChange({ unit: '%', key: 'fed_funds', change: null, prev: null })).toBe('—')
    expect(fmtIndicatorChange({ unit: '%', key: 'fed_funds', change: 0, prev: 4.5 })).toBe('unchanged')
  })
})
