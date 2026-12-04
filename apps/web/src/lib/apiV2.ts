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
