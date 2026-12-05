/**
 * OpenView v4 contract types (orchestrator-owned; mirrors ARCHITECTURE.md "v4"). Workers import, never redefine.
 * Fetch with `useApi<T>(path)` from lib/hooks or `api<T>()` from lib/api.
 */
import type { Candle, Quote } from './api'

export type Source = 'finnhub' | 'yahoo' | 'stooq' | 'fred' | 'polymarket' | 'binance' | 'sec' | 'mixed'
export type Session = 'pre' | 'regular' | 'after' | 'closed'
/** Mandatory freshness block present at the top level of every v4 payload. */
export interface Meta { asOf: string; source: Source; session: Session; stale: boolean; error?: string }
export type WithMeta<T> = T & Meta

export interface QuoteV4 extends Quote {
  session?: Session; source?: Source; asOf?: string
  preMarketPrice?: number | null; preMarketChangePct?: number | null
  postMarketPrice?: number | null; postMarketChangePct?: number | null
}
export interface CandleV4 extends Candle { ext?: boolean }
export interface CandlesResponse extends Meta { symbol: string; interval: string; candles: CandleV4[] }

// ---------------------------------------------------------------- ribbon
export interface RibbonLeg { symbol: string; quote: QuoteV4 | null; spark: number[] }
export interface RibbonItem { key: string; label: string; cash: RibbonLeg; future: RibbonLeg | null }
export interface RibbonResponse extends Meta {
  items: RibbonItem[]
  commodities: { symbol: string; name: string; quote: QuoteV4 | null; spark: number[] }[]
}

// ---------------------------------------------------------------- polymarket
export type Chip = 'B300' | 'B200' | 'H200' | 'H100'
export interface ComputeLadderRow { strike: number; probAbove: number; change24h: number | null; volume24h: number | null }
export interface ComputeResponse extends Meta {
  chip: Chip; month: string; title: string; slug: string; url: string; endDate: number | null
  volume: number | null; volume24h: number | null
  impliedPrice: number | null; impliedMedian: number | null; unit: '$/GPU-hr'
  ladder: ComputeLadderRow[]
  distribution: { lo: number | null; hi: number | null; prob: number }[]
  curve: { month: string; impliedPrice: number | null; impliedMedian: number | null; slug: string }[]
  available: Partial<Record<Chip, string[]>>
}
export type FomcKey = 'cut50' | 'cut25' | 'hold' | 'hike25' | 'hike50'
export interface FomcResponse extends Meta {
  title: string; slug: string; url: string; endDate: number | null; meetingDate: number | null
  outcomes: { key: FomcKey; label: string; probability: number; change24h: number | null; volume24h: number | null }[]
  volume: number | null; volume24h: number | null
}
export interface PolySearchResult { slug: string; title: string; url: string; endDate: number | null; volume: number | null; image: string | null }
export interface PolyEvent extends Meta {
  slug: string; title: string; url: string; endDate: number | null; volume: number | null; volume24h: number | null
  kind: 'binary' | 'multi'
  markets: { id: string; label: string; probability: number; change24h: number | null; volume24h: number | null }[]
}
export interface PolyPin { id: number; kind: 'compute' | 'fomc' | 'event'; ref: string | null; position: number; config: Record<string, unknown> }

// ---------------------------------------------------------------- research
export interface Range3 { low: number | null; avg: number | null; high: number | null; yoyPct: number | null; analysts: number | null }
export interface EstRow {
  period: '0y' | '+1y' | '+2y' | '0q' | '+1q'; label: string; endDate: string | null
  revenue: Range3 | null; eps: Range3 | null; netIncome: number | null
  forwardPe: number | null; forwardPs: number | null; peg: number | null
}
export interface Estimates {
  annual: EstRow[]; quarterly: EstRow[]
  revisions: { period: string; up7d: number | null; up30d: number | null; down7d: number | null; down30d: number | null
    trend: { current: number | null; d7: number | null; d30: number | null; d60: number | null; d90: number | null } }[]
  surprises: { period: string; date: number | null; epsActual: number | null; epsEstimate: number | null; surprisePct: number | null }[]
}
export interface Targets {
  price: number | null; low: number | null; high: number | null; mean: number | null; median: number | null
  analysts: number | null; upsidePct: number | null
  rating: { strongBuy: number; buy: number; hold: number; sell: number; strongSell: number; mean: number | null; label: string | null }
}
export interface Calendar {
  earningsDate: number | null; earningsTime: 'bmo' | 'amc' | null; exDividendDate: number | null; dividendDate: number | null
  dividendRate: number | null; dividendYieldPct: number | null; payoutRatioPct: number | null
}
export type SnapshotKey = 'marketCap' | 'beta' | 'shortFloatPct' | 'relVolume' | 'atr14' | 'atrPct' | 'rsi14' | 'sma20Pct' | 'sma50Pct'
  | 'sma200Pct' | 'from52wHighPct' | 'from52wLowPct' | 'perf1w' | 'perf1m' | 'perf3m' | 'perf6m' | 'perfYtd' | 'perf1y' | 'avgVolume'
  | 'sharesFloat' | 'pe' | 'forwardPe' | 'peg' | 'ps' | 'pb' | 'evEbitda' | 'roePct' | 'grossMarginPct' | 'operatingMarginPct'
  | 'netMarginPct' | 'debtToEquity'
export type Snapshot = Record<SnapshotKey, number | null>
export interface Signal { id: string; label: string; tone: 'bull' | 'bear' | 'neutral'; detail: string }
export type Grade = 'A+' | 'A' | 'A-' | 'B+' | 'B' | 'B-' | 'C+' | 'C' | 'C-' | 'D+' | 'D' | 'D-' | 'F'
export type FactorKey = 'valuation' | 'growth' | 'profitability' | 'momentum' | 'revisions'
export interface FactorMetric { key: string; label: string; value: number | null; sectorMedian: number | null; better: 'higher' | 'lower'; percentile: number | null }
export interface Factor { key: FactorKey; grade: Grade | null; score: number | null; metrics: FactorMetric[] }
export interface Grades { sector: string | null; peers: number; overall: Grade | null; factors: Factor[] }
export interface ResearchResponse extends Meta {
  symbol: string; name: string | null; price: number | null; currency: string | null; sector: string | null
  estimates: Estimates | null; targets: Targets | null; calendar: Calendar | null; snapshot: Snapshot | null
  signals: Signal[]; grades: Grades | null; errors: Record<string, string>
}
export interface FinLine { key: string; label: string; values: (number | null)[]; yoy: (number | null)[] }
export interface FinancialsResponse extends Meta {
  symbol: string; currency: string | null; freq: 'annual' | 'quarterly'; periods: string[]
  income: FinLine[]; balance: FinLine[]; cashflow: FinLine[]
}
export interface OwnershipResponse extends Meta {
  insidersPct: number | null; institutionsPct: number | null; institutionsCount: number | null
  topHolders: { holder: string; shares: number | null; pctHeld: number | null; value: number | null; dateReported: string | null; changePct: number | null }[]
  insiderTx: { name: string; title: string | null; date: string; type: 'buy' | 'sell' | 'other'; shares: number | null; price: number | null; value: number | null }[]
  insiderSentiment: { buys: number; sells: number; netShares: number | null; netValue: number | null; windowDays: number } | null
}

// ---------------------------------------------------------------- screener / heatmap
export type Region = 'US' | 'UK' | 'EU' | 'Asia'
export type IndexTag = 'sp500' | 'ndx' | 'ftse'
export interface ScreenerRowV4 {
  symbol: string; name: string; sector: string | null; country: string | null; region: Region | null; exchange: string | null; currency: string | null
  price: number; changePct: number; marketCap: number | null
  pe: number | null; forwardPe: number | null; peg: number | null; ps: number | null
  revenueGrowthPct: number | null; earningsGrowthPct: number | null
  grossMarginPct: number | null; operatingMarginPct: number | null; netMarginPct: number | null; roePct: number | null
  dividendYieldPct: number | null
  perf1w: number | null; perf1m: number | null; perf3m: number | null; perf6m: number | null; perfYtd: number | null; perf1y: number | null
  rsi14: number | null; sma20: number | null; sma50: number | null; sma200: number | null
  priceVsSma50Pct: number | null; priceVsSma200Pct: number | null; relVolume: number | null
  pctFrom52wHigh: number | null; pctFrom52wLow: number | null; rangePos52w: number | null; beta: number | null; epsRev30dPct: number | null
  spark: number[]
  grades: Record<FactorKey | 'overall', Grade | null> | null
  indices: IndexTag[]
}
export interface ScreenerResponse extends Meta { rows: ScreenerRowV4[]; updatedAt: number }
export interface SavedScreen { id: number; name: string; query: string; createdAt: number }
export type HeatPeriod = '1d' | '1w' | '1m' | 'ytd'
export interface HeatmapResponse extends Meta {
  index: IndexTag | 'tracked'; period: HeatPeriod
  tiles: { symbol: string; name: string; sector: string | null; marketCap: number | null; changePct: number | null }[]
  coverage: { tracked: number; note: string }
}

// ---------------------------------------------------------------- portfolio
export interface Holding {
  id: number; symbol: string; name: string | null; quantity: number; avgCost: number; currency: string | null
  purchaseDate: string | null; account: string | null
  price: number | null; extPrice: number | null; value: number | null; cost: number | null
  unrealized: number | null; unrealizedPct: number | null; dayChange: number | null; dayChangePct: number | null
  extChange: number | null; sector: string | null; weightPct: number | null; session: Session
}
export interface AllocSlice { key: string; value: number; weightPct: number }
export interface PortfolioResponse extends Meta {
  base: 'USD' | 'GBP'; holdings: Holding[]
  totals: { value: number; cost: number; unrealized: number; unrealizedPct: number | null; dayChange: number; dayChangePct: number | null; extChange: number | null }
  allocation: { bySymbol: AllocSlice[]; bySector: AllocSlice[]; byAccount: AllocSlice[] }
  best: Holding | null; worst: Holding | null; fx: Record<string, number>
}
export interface HoldingInput { symbol: string; quantity: number; avgCost: number; currency?: string; purchaseDate?: string | null; account?: string | null }
export interface PerformanceResponse extends Meta {
  method: 'current-holdings'; points: { t: number; pct: number }[]
  benchmarks: { symbol: string; name: string; points: { t: number; pct: number }[] }[]
}

// ---------------------------------------------------------------- macro
export type IndicatorKey = 'cpi_yoy' | 'core_cpi_yoy' | 'unemployment' | 'nfp' | 'fed_funds' | 'uk_bank_rate'
export interface Indicator {
  key: IndicatorKey; label: string; unit: '%' | 'k'; value: number | null; prev: number | null; change: number | null
  date: string | null; seriesId: string; series: { t: number; v: number }[]
}
export interface SpreadStats { current: number | null; avg: number | null; min: number | null; max: number | null; percentile: number | null }
export interface Spreads {
  series: { key: 'ig' | 'hy'; label: string; seriesId: string; points: { t: number; bps: number }[] }[]
  stats: { ig: SpreadStats; hy: SpreadStats }
}
export interface MacroResponse extends Meta { indicators: Indicator[]; spreads: Spreads | null }
export interface DividendEvent { symbol: string; name: string | null; exDate: number; payDate: number | null; amount: number | null }

// ---------------------------------------------------------------- paths
const e = encodeURIComponent
export const P = {
  ribbon: '/api/ribbon',
  candles: (s: string, interval: string, range: string, prepost = false) => `/api/candles/${e(s)}?interval=${interval}&range=${range}${prepost ? '&prepost=1' : ''}`,
  compute: (chip: Chip, month: string) => `/api/polymarket/compute?chip=${chip}&month=${e(month)}`,
  fomc: '/api/polymarket/fomc',
  polySearch: (q: string) => `/api/polymarket/search?q=${e(q)}`,
  polyEvent: (slugOrUrl: string) => slugOrUrl.includes('/') ? `/api/polymarket/event?url=${e(slugOrUrl)}` : `/api/polymarket/event?slug=${e(slugOrUrl)}`,
  pins: '/api/polymarket/pins',
  pin: (id: number) => `/api/polymarket/pins/${id}`,
  pinOrder: '/api/polymarket/pins/order',
  research: (s: string) => `/api/research/${e(s)}`,
  financials: (s: string, freq: 'annual' | 'quarterly') => `/api/research/${e(s)}/financials?freq=${freq}`,
  ownership: (s: string) => `/api/research/${e(s)}/ownership`,
  screener: (extra?: string[]) => `/api/screener${extra?.length ? `?symbols=${e(extra.join(','))}` : ''}`,
  heatmap: (index: IndexTag | 'tracked', period: HeatPeriod) => `/api/heatmap?index=${index}&period=${period}`,
  screens: '/api/screens',
  screen: (id: number) => `/api/screens/${id}`,
  portfolio: (base: 'USD' | 'GBP' = 'USD') => `/api/portfolio?base=${base}`,
  holding: (id: number) => `/api/portfolio/${id}`,
  portfolioCsv: '/api/portfolio/export.csv',
  portfolioImport: '/api/portfolio/import',
  performance: (range: string, benchmarks: string[]) => `/api/portfolio/performance?range=${range}&benchmarks=${e(benchmarks.join(','))}`,
  macro: '/api/macro',
  spreads: (range: '1y' | '5y' | '10y') => `/api/macro/spreads?range=${range}`,
} as const

/** Candle range enum incl. v4 `ytd`. */
export type RangeV4 = '1d' | '5d' | '1mo' | '3mo' | '6mo' | 'ytd' | '1y' | '2y' | '5y' | 'max'
export type { Candle, Quote }
