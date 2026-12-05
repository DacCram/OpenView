import { describe, expect, it, vi } from 'vitest'
import { renderToString } from 'react-dom/server'
import { ThemeProvider } from '../../lib/theme'
import type { ResearchResponse } from '../../lib/apiV4'
import { TargetsTab } from './TargetsTab'
import { EstimatesTab } from './EstimatesTab'
import { GradesTab } from './GradesTab'

vi.mock('./parts', async (orig) => ({ ...(await orig<typeof import('./parts')>()), useElementWidth: () => [{ current: null }, 640] }))
const rng = (v: number) => ({ low: v * 0.9, avg: v, high: v * 1.1, yoyPct: 12.3, analysts: 20 })
const data: ResearchResponse = {
  asOf: new Date().toISOString(), source: 'yahoo', session: 'regular', stale: false,
  symbol: 'AAPL', name: 'Apple', price: 190, currency: 'USD', sector: 'Technology',
  estimates: {
    annual: [
      { period: '0y', label: 'FY2026', endDate: '2026-09-30', revenue: rng(4e11), eps: rng(7.5), netIncome: 1.1e11, forwardPe: 25, forwardPs: 7, peg: 2, },
      { period: '+1y', label: 'FY2027', endDate: null, revenue: rng(4.3e11), eps: rng(8.2), netIncome: null, forwardPe: null, forwardPs: null, peg: null },
    ],
    quarterly: [{ period: '0q', label: 'Q1 FY27', endDate: null, revenue: rng(1e11), eps: rng(2), netIncome: null, forwardPe: null, forwardPs: null, peg: null }],
    revisions: [{ period: '0y', up7d: 3, up30d: 8, down7d: 0, down30d: 1, trend: { current: 7.5, d7: 7.4, d30: 7.3, d60: null, d90: 7.0 } }],
    surprises: Array.from({ length: 6 }, (_, i) => ({ period: `Q${i}`, date: 1.7e9 + i * 8e6, epsActual: 1 + i * 0.1, epsEstimate: 0.95 + i * 0.1, surprisePct: i % 3 === 0 ? -2 : 4.5 })),
  },
  targets: { price: 190, low: 140, high: 260, mean: 215, median: 210, analysts: 40, upsidePct: 13, rating: { strongBuy: 12, buy: 18, hold: 9, sell: 1, strongSell: 0, mean: 1.9, label: 'Buy' } },
  calendar: null,
  snapshot: { marketCap: 3e12, beta: 1.2, shortFloatPct: 0.7, relVolume: 1.1, atr14: 3.2, atrPct: 1.7, rsi14: 55, sma20Pct: 1, sma50Pct: 3, sma200Pct: 9, from52wHighPct: -4, from52wLowPct: 40, perf1w: 1, perf1m: -2, perf3m: 5, perf6m: 8, perfYtd: 10, perf1y: 20, avgVolume: 5e7, sharesFloat: 1.5e10, pe: 30, forwardPe: 27, peg: 2.1, ps: 8, pb: 40, evEbitda: 22, roePct: 150, grossMarginPct: 45, operatingMarginPct: 30, netMarginPct: 25, debtToEquity: 1.5 },
  signals: [{ id: 'golden_cross', label: 'Golden cross', tone: 'bull', detail: 'SMA50 crossed above SMA200' }],
  grades: { sector: 'Technology', peers: 38, overall: 'B+', factors: [{ key: 'valuation', grade: 'C', score: 44, metrics: [{ key: 'forwardPe', label: 'Forward P/E', value: 27, sectorMedian: 24, better: 'lower', percentile: 40 }] }, { key: 'growth', grade: null, score: null, metrics: [] }] },
  errors: {},
}
const wrap = (n: React.ReactNode) => renderToString(<ThemeProvider>{n}</ThemeProvider>).replace(/<!-- -->/g, '')

describe('smoke render', () => {
  it('targets', () => {
    const h = wrap(<TargetsTab data={data} price={190} onRetry={() => {}} />)
    expect(h).toContain('Consensus rating'); expect(h).toContain('Strong buy'); expect(h).toContain('$215.00')
    expect(wrap(<TargetsTab data={{ ...data, targets: null, errors: { targets: 'x' } }} price={null} onRetry={() => {}} />)).toContain('Price targets unavailable from Yahoo right now')
  })
  it('estimates', () => {
    const h = wrap(<EstimatesTab data={data} price={200} onRetry={() => {}} />)
    expect(h).toContain('FY2026'); expect(h).toContain('400B'); expect(h).toContain('26.7x'); expect(h).toContain('Net income')
    expect(wrap(<EstimatesTab data={{ ...data, estimates: null }} price={null} onRetry={() => {}} />)).toContain('Estimates unavailable')
  })
  it('grades', () => {
    const h = wrap(<GradesTab data={data} onRetry={() => {}} />)
    expect(h).toContain('Golden cross'); expect(h).toContain('Valuation'); expect(h).toContain('P/E')
    expect(wrap(<GradesTab data={{ ...data, grades: null, snapshot: null }} onRetry={() => {}} />)).toContain('Grades unavailable')
  })
})

describe('measured charts', () => {
  it('renders svg charts + spectrum at 640px', () => {
    const h = wrap(<EstimatesTab data={data} price={200} onRetry={() => {}} />)
    expect(h).toContain('<svg'); expect(h).toContain('Earnings surprises'); expect(h).toContain('EPS estimate trend')
    const t = wrap(<TargetsTab data={data} price={190} onRetry={() => {}} />)
    expect(t).toContain('rp-pin'); expect(t).toContain('rp-tick')
    const below = wrap(<TargetsTab data={{ ...data, targets: { ...data.targets!, low: 200 } }} price={150} onRetry={() => {}} />)
    expect(below).toContain('below the lowest target')
    const above = wrap(<TargetsTab data={data} price={300} onRetry={() => {}} />)
    expect(above).toContain('above the highest target')
  })
})
