import { describe, expect, it } from 'vitest'
import type { Holding } from './apiV4'
import {
  allocationSegments, bestWorst, dayWithExtended, defaultCurrencyFor, emptyDraft, excessReturn, fmtMoney, fmtSignedMoney, fmtSignedPct, lastPct,
  parseCsv, pnl, previewImport, sortHoldings, sumTotals, toSeries, tone, validateDraft,
} from './portfolioLogic'

const h = (o: Partial<Holding> & { symbol: string }): Holding => ({
  id: 1, name: null, quantity: 1, avgCost: 1, currency: 'USD', purchaseDate: null, account: null, price: 1, extPrice: null, value: 100, cost: 80,
  unrealized: 20, unrealizedPct: 25, dayChange: 1, dayChangePct: 1, extChange: null, sector: null, weightPct: 10, session: 'regular', ...o,
})

describe('formatting', () => {
  it('money', () => {
    expect(fmtMoney(1234.5)).toBe('$1,234.50')
    expect(fmtMoney(-12, 'GBP')).toBe('-£12.00')
    expect(fmtMoney(null)).toBe('—')
    expect(fmtMoney(-0.001)).toBe('$0.00')
    expect(fmtSignedMoney(5)).toBe('+$5.00')
    expect(fmtSignedMoney(-5)).toBe('-$5.00')
    expect(fmtSignedMoney(0)).toBe('$0.00')
  })
  it('percent and tone', () => {
    expect(fmtSignedPct(1.234)).toBe('+1.23%')
    expect(fmtSignedPct(-0.5)).toBe('-0.50%')
    expect(fmtSignedPct(undefined)).toBe('—')
    expect(tone(0)).toBe('flat'); expect(tone(-1)).toBe('loss'); expect(tone(2)).toBe('gain')
  })
})

describe('P&L', () => {
  it('computes unrealised from first principles', () => {
    const p = pnl(10, 100, 125)
    expect(p).toEqual({ cost: 1000, value: 1250, unrealized: 250, unrealizedPct: 25 })
    expect(pnl(10, 0, 5).unrealizedPct).toBeNull()
  })
  it('sums totals from holdings', () => {
    const t = sumTotals([h({ symbol: 'A', value: 150, cost: 100, dayChange: 10, extChange: 2 }), h({ symbol: 'B', value: 50, cost: 100, dayChange: -5, extChange: null })])
    expect(t.value).toBe(200); expect(t.cost).toBe(200); expect(t.unrealized).toBe(0); expect(t.unrealizedPct).toBe(0)
    expect(t.dayChange).toBe(5); expect(t.extChange).toBe(2)
    expect(t.dayChangePct).toBeCloseTo((5 / 195) * 100, 6)
  })
  it('day P&L includes after-hours on top of the session move', () => {
    const d = dayWithExtended({ value: 1010, dayChange: 8, extChange: 2 })
    expect(d.total).toBe(10); expect(d.ext).toBe(2)
    expect(d.pct).toBeCloseTo(1, 6)
    expect(dayWithExtended({ value: 100, dayChange: 5, extChange: null })).toMatchObject({ total: 5, ext: null })
  })
  it('best / worst by total return needs two returns', () => {
    expect(bestWorst([h({ symbol: 'A' })])).toBeNull()
    const r = bestWorst([h({ symbol: 'A', unrealizedPct: 5 }), h({ symbol: 'B', unrealizedPct: 40 }), h({ symbol: 'C', unrealizedPct: -12 }), h({ symbol: 'D', unrealizedPct: null })])!
    expect(r.best.symbol).toBe('B'); expect(r.worst.symbol).toBe('C')
  })
})

describe('allocation', () => {
  it('groups the tail into Other and weights sum to 100', () => {
    const slices = Array.from({ length: 12 }, (_, i) => ({ key: `S${i}`, value: 100 - i * 5, weightPct: 0 }))
    const seg = allocationSegments(slices, 5)
    expect(seg).toHaveLength(6)
    expect(seg[5]).toMatchObject({ key: 'Other (7)', other: true })
    expect(seg.reduce((a, s) => a + s.weightPct, 0)).toBeCloseTo(100, 6)
    expect(seg[0].key).toBe('S0')
  })
  it('ignores empty and non-positive slices', () => {
    expect(allocationSegments([{ key: 'x', value: 0, weightPct: 0 }])).toEqual([])
    expect(allocationSegments([{ key: 'a', value: 1, weightPct: 0 }, { key: 'b', value: -3, weightPct: 0 }])).toHaveLength(1)
  })
})

describe('sorting', () => {
  it('puts null values last in both directions', () => {
    const hs = [h({ symbol: 'A', unrealizedPct: null }), h({ symbol: 'B', unrealizedPct: 3 }), h({ symbol: 'C', unrealizedPct: 9 })]
    expect(sortHoldings(hs, 'unrealizedPct', 'desc').map((x) => x.symbol)).toEqual(['C', 'B', 'A'])
    expect(sortHoldings(hs, 'unrealizedPct', 'asc').map((x) => x.symbol)).toEqual(['B', 'C', 'A'])
    expect(sortHoldings(hs, 'symbol', 'desc').map((x) => x.symbol)).toEqual(['C', 'B', 'A'])
  })
})

describe('draft validation', () => {
  const ok = { ...emptyDraft(), symbol: ' nvda ', quantity: '10', avgCost: '1,200.5', purchaseDate: '2024-03-01', account: ' ISA ' }
  it('normalises a valid draft', () => {
    const r = validateDraft(ok, new Date('2025-01-01'))
    expect(r.ok).toBe(true)
    expect(r.input).toEqual({ symbol: 'NVDA', quantity: 10, avgCost: 1200.5, currency: 'USD', purchaseDate: '2024-03-01', account: 'ISA' })
  })
  it('reports field errors', () => {
    const r = validateDraft({ ...emptyDraft(), quantity: '0', avgCost: '-1', purchaseDate: '2999-01-01' }, new Date('2025-01-01'))
    expect(r.ok).toBe(false)
    expect(Object.keys(r.errors).sort()).toEqual(['avgCost', 'purchaseDate', 'quantity', 'symbol'])
  })
  it('blank optional fields become null and .L defaults to GBP', () => {
    expect(defaultCurrencyFor('BP.L')).toBe('GBP')
    const r = validateDraft({ ...emptyDraft(), currency: '', symbol: 'bp.l', quantity: '5', avgCost: '4.2' })
    expect(r.input).toMatchObject({ currency: 'GBP', purchaseDate: null, account: null })
  })
})

describe('CSV import preview', () => {
  it('parses quoted fields', () => {
    expect(parseCsv('a,"b,c","d ""e"""\r\n1,2,3\n\n')).toEqual([['a', 'b,c', 'd "e"'], ['1', '2', '3']])
  })
  it('counts valid rows and flags bad lines', () => {
    const csv = 'symbol,quantity,avgCost,currency,purchaseDate,account\nAAPL,10,150,USD,2024-01-02,ISA\n,5,1,USD,,\nMSFT,-1,300,USD,,\nNVDA,2,abc,USD,,\nTSLA,1,200,USD,02/03/2024,'
    const p = previewImport(csv)
    expect(p.headerOk).toBe(true)
    expect(p.rows).toBe(1)
    expect(p.errors.map((e) => e.line)).toEqual([3, 4, 5, 6])
    expect(p.errors[0].detail).toBe('missing symbol')
  })
  it('requires the core columns', () => {
    expect(previewImport('ticker,qty\nA,1')).toMatchObject({ headerOk: false, missing: ['symbol', 'quantity', 'avgCost'] })
    expect(previewImport('').headerOk).toBe(false)
    expect(previewImport('SYMBOL,Quantity,AVGCOST\nA,1,2').rows).toBe(1)
  })
})

describe('performance series', () => {
  it('sorts, dedupes and drops junk', () => {
    expect(toSeries([{ t: 3, pct: 3 }, { t: 1, pct: 1 }, { t: 3, pct: 4 }, { t: 2, pct: NaN }])).toEqual([{ time: 1, value: 1 }, { time: 3, value: 4 }])
    expect(lastPct([{ t: 1, pct: 2 }, { t: 2, pct: 5 }])).toBe(5)
    expect(lastPct([])).toBeNull()
    expect(excessReturn(10, 4)).toBe(6)
    expect(excessReturn(null, 4)).toBeNull()
  })
})
