import { describe, expect, it } from 'vitest'
import { alertDistance, fmtThreshold, parseAlertPrefill, resolveAlertSymbol, validateAlert } from './alertUtil'

describe('prefill', () => {
  it('reads symbol, type and threshold from the query', () => {
    expect(parseAlertPrefill('?symbol=nvda&type=price_below&threshold=200.5')).toEqual({ symbol: 'NVDA', type: 'price_below', threshold: '200.5' })
  })
  it('falls back for junk', () => {
    expect(parseAlertPrefill('type=nope&threshold=abc')).toEqual({ symbol: '', type: 'price_above', threshold: '' })
    expect(parseAlertPrefill('')).toEqual({ symbol: '', type: 'price_above', threshold: '' })
  })
})
describe('symbols', () => {
  it('cleans and upper-cases', () => { expect(resolveAlertSymbol('  brk-b ')).toBe('BRK-B'); expect(resolveAlertSymbol('')).toBe('') })
})
describe('alertDistance', () => {
  const q = { price: 100, changePct: 1.5 }
  it('price above / below', () => {
    expect(alertDistance({ type: 'price_above', threshold: 110 }, q)).toMatchObject({ text: '10.0% to go', beyond: false })
    expect(alertDistance({ type: 'price_above', threshold: 90 }, q)).toMatchObject({ beyond: true })
    expect(alertDistance({ type: 'price_below', threshold: 95 }, q)).toMatchObject({ text: '5.0% to go', beyond: false })
    expect(alertDistance({ type: 'price_below', threshold: 105 }, q)).toMatchObject({ beyond: true })
  })
  it('pct move uses the absolute daily move', () => {
    expect(alertDistance({ type: 'pct_move', threshold: 5 }, q)).toMatchObject({ text: '3.5 pts to go' })
    expect(alertDistance({ type: 'pct_move', threshold: 1 }, { price: 10, changePct: -2 })?.beyond).toBe(true)
  })
  it('RSI or missing data reports nothing', () => {
    expect(alertDistance({ type: 'rsi_overbought', threshold: 70 }, q)).toBeNull()
    expect(alertDistance({ type: 'price_above', threshold: 110 }, null)).toBeNull()
    expect(alertDistance({ type: 'price_above', threshold: null }, q)).toBeNull()
  })
})
describe('fmtThreshold / validate', () => {
  it('formats', () => {
    expect(fmtThreshold({ type: 'pct_move', threshold: 5 }, String)).toBe('5%')
    expect(fmtThreshold({ type: 'rsi_overbought', threshold: null }, String)).toBe('70')
    expect(fmtThreshold({ type: 'price_above', threshold: 12 }, (n) => `$${n}`)).toBe('$12')
  })
  it('validates', () => {
    expect(validateAlert('', 'price_above', '5', 3600).ok).toBe(false)
    expect(validateAlert('AAPL', 'price_above', '', 3600).ok).toBe(false)
    expect(validateAlert('AAPL', 'price_above', '-1', 3600).ok).toBe(false)
    expect(validateAlert('AAPL', 'rsi_oversold', '', 3600).body).toEqual({ symbol: 'AAPL', type: 'rsi_oversold', threshold: null, cooldownSec: 3600 })
    expect(validateAlert('AAPL', 'rsi_oversold', '120', 3600).ok).toBe(false)
    expect(validateAlert('aapl', 'pct_move', '4', 300).body).toEqual({ symbol: 'AAPL', type: 'pct_move', threshold: 4, cooldownSec: 300 })
  })
})
