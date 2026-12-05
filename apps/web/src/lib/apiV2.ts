import { api } from './api'

// ---- Drawings ----
export interface DrawingsDoc { symbol: string; json: string | null; updatedAt: number | null }
export const getDrawings = (symbol: string) => api<DrawingsDoc>(`/api/drawings/${encodeURIComponent(symbol)}`)
export const putDrawings = (symbol: string, json: string) =>
  api<{ ok: boolean; updatedAt: number }>(`/api/drawings/${encodeURIComponent(symbol)}`, { method: 'PUT', json: { json } })
export const deleteDrawings = (symbol: string) =>
  api<{ ok: boolean }>(`/api/drawings/${encodeURIComponent(symbol)}`, { method: 'DELETE' })

// ---- Profile ----
export interface Profile {
  symbol: string; name: string | null; logo: string | null; sector: string | null; industry: string | null
  exchange: string | null; country: string | null; weburl: string | null; currency: string | null
  marketCap: number | null; ipo: string | null; description: string | null; source: 'finnhub' | 'yfinance'
}
export const profilePath = (symbol: string) => `/api/profile/${encodeURIComponent(symbol)}`

// ---- Compare ----
export interface CompareSeries { symbol: string; name: string; points: { t: number; c: number }[] }
export interface CompareResponse { interval: string; range: string; series: CompareSeries[]; stale?: boolean }
export const comparePath = (symbols: string[], interval: string, range: string) =>
  `/api/compare?symbols=${encodeURIComponent(symbols.join(','))}&interval=${interval}&range=${range}`

// ---- Predictions ----
export type PredictionCategory = 'all' | 'macro' | 'finance' | 'crypto' | 'tech' | 'geopolitics'
export interface PredictionMarket {
  id: string; source: 'polymarket' | 'kalshi'; title: string; category: string
  outcomes: { label: string; probability: number }[]; yesProb: number | null
  volume24h: number | null; liquidity: number | null; endDate: number | null
  url: string; slug: string; tags: string[]
}
export interface PredictionsResponse { items: PredictionMarket[]; updatedAt: number; stale?: boolean }
export interface PredictionHistory { id: string; points: { t: number; p: number }[]; stale?: boolean }
export const predictionsPath = (category: PredictionCategory = 'all', symbol?: string, limit = 30) =>
  `/api/predictions?category=${category}&limit=${limit}${symbol ? `&symbol=${encodeURIComponent(symbol)}` : ''}`
export const predictionHistoryPath = (id: string, window: '1d' | '1w' | '1m' | 'max' = '1w') =>
  `/api/predictions/${encodeURIComponent(id)}/history?window=${window}`

// ---- Bonds ----
export interface YieldPoint { tenor: string; current: number | null; m1Ago: number | null; y1Ago: number | null; changeBps: number | null }
export type SpreadStatus = 'Normal' | 'Flat' | 'Inverted'
export interface BondRow { symbol: string; name: string; price: number; change: number; changePct: number; spark?: number[] }
export interface BondsResponse {
  asOf: string
  curve: YieldPoint[]
  spreads: { s2s10: { bps: number | null; status: SpreadStatus | null }; s3m10: { bps: number | null; status: SpreadStatus | null } }
  rates: BondRow[]; etfs: BondRow[]; macro: BondRow[]
  stale?: boolean
}
export const BONDS_PATH = '/api/bonds'

// ================= v3 =================
// ---- Dossier ----
export type Rating = 'Strong Sell' | 'Sell' | 'Neutral' | 'Buy' | 'Strong Buy'
export interface DossierStats {
  marketCap: number | null; pe: number | null; forwardPe: number | null; peg: number | null; dividendYield: number | null /* percent, e.g. 0.52 = 0.52% */
  evEbitda: number | null; priceSales: number | null; priceBook: number | null
  grossMargin: number | null; operatingMargin: number | null; netMargin: number | null /* percent */
  revenueGrowth: number | null /* YoY percent */; roe: number | null /* percent */; debtEquity: number | null
  beta: number | null; shortPctFloat: number | null /* percent */; eps: number | null
  high52w: number | null; low52w: number | null; avgVolume30d: number | null
  nextEarnings: { date: number | null; daysUntil: number | null; epsEstimate: number | null; time: 'bmo' | 'amc' | null }
}
export interface TechItem { name: string; value: number | null; action: 'Buy' | 'Sell' | 'Neutral' }
export interface TechGroup { buy: number; neutral: number; sell: number; items: TechItem[] }
export interface Technicals {
  summary: Rating; score: number /* -1..1 */
  oscillators: TechGroup; movingAverages: TechGroup; overall: { buy: number; neutral: number; sell: number }
}
export interface AnalystView {
  rating: Rating | null; recommendationMean: number | null /* 1 strong buy .. 5 strong sell */
  counts: { strongBuy: number; buy: number; hold: number; sell: number; strongSell: number } | null
  target: { low: number | null; mean: number | null; median: number | null; high: number | null; current: number | null; upsidePct: number | null } | null
  numAnalysts: number | null; source: string
}
export interface DossierNews { id: string; title: string; url: string; source: string; publishedAt: number; summary?: string; imageUrl?: string }
export interface Filing { form: string; date: string; url: string; description: string | null }
export interface Dossier {
  symbol: string; name: string | null; exchange: string | null; sector: string | null; industry: string | null; asOf: string | number
  stats: DossierStats
  performance: Record<'1W' | '1M' | '3M' | '6M' | 'YTD' | '1Y', number | null> /* percent */
  seasonals: { series: { year: number; points: { doy: number; pct: number }[] }[] } /* current, last, two years ago; cumulative YTD % by day-of-year */
  technicals: Technicals | null
  analyst: AnalystView | null
  news: DossierNews[]
  filings: Filing[]
  stale?: boolean
}
export const dossierPath = (symbol: string) => `/api/dossier/${encodeURIComponent(symbol)}`

// ---- Corporate bonds ----
export interface CreditTier { id: 'IG' | 'AAA' | 'AA' | 'A' | 'BBB' | 'HY'; name: string; yield: number | null; oasBps: number | null; treasuryYield: number | null; changeBps: number | null; spark?: number[] }
export interface BondIssuer {
  symbol: string; issuer: string; cusip: string | null; coupon: number | null; maturity: string | null /* ISO date */; rating: string | null
  price: number | null; yield: number; treasuryYield: number; gSpreadBps: number; source: string; asOf: string | null
}
export interface CorporateBonds {
  asOf: string | null
  tiers: CreditTier[]
  issuers: BondIssuer[] /* empty when FINRA TRACE unavailable -> UI shows tiers + etfs with attribution */
  etfs: { symbol: string; name: string; price: number; change: number; changePct: number; spark?: number[]; yield?: number | null }[]
  sources: { name: string; status: 'ok' | 'blocked' | 'error' | 'skipped'; detail?: string }[]
  stale?: boolean
}
export const CORP_BONDS_PATH = '/api/bonds/corporate'

// ---- Watchlists ----
export interface WatchlistDoc { id: number; name: string; symbols: string[]; position: number }
export interface WatchlistsResponse { lists: WatchlistDoc[] }
export const WATCHLISTS_PATH = '/api/watchlists'

// ---- Events radar ----
export interface EarningsEvent { symbol: string; name: string | null; date: number; time: 'bmo' | 'amc' | null; epsEstimate: number | null }
export interface MacroEvent { date: number; title: string; region: 'US' | 'UK'; kind: string; source: string }
export interface EventsResponse { earnings: EarningsEvent[]; macro: MacroEvent[]; stale?: boolean }
export const eventsPath = (symbols: string[]) => `/api/events?symbols=${encodeURIComponent(symbols.join(','))}`

// ---- Logo ----
/** Normalised square opaque PNG (full-bleed ready). 404 => draw monogram. */
export const logoUrl = (symbol: string, base = ''): string => `${base}/api/logo/${encodeURIComponent(symbol)}`
