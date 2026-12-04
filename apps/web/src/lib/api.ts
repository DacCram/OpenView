export const API_BASE: string = (import.meta.env.VITE_API_BASE ?? '').replace(/\/$/, '')

export interface Quote {
  symbol: string; name: string; price: number; change: number; changePct: number
  prevClose: number; open: number; high: number; low: number; volume: number
  avgVolume30d: number | null; marketCap: number | null; pe: number | null; forwardPe: number | null
  high52w: number | null; low52w: number | null; currency: string; marketState: string
  extPrice?: number | null; extChangePct?: number | null; ts: number
  description?: string; sector?: string; industry?: string
}
export interface Candle { t: number; o: number; h: number; l: number; c: number; v: number }
export type Interval = '1m' | '5m' | '15m' | '1h' | '4h' | '1d' | '1w' | '1mo'
export interface NewsItem {
  id: string; title: string; url: string; source: string; publishedAt: number
  summary?: string; symbols: string[]; imageUrl?: string
}
export interface IndexRow { symbol: string; name: string; quote: Quote; spark: number[] }
export interface Dashboard {
  indices: IndexRow[]
  hero?: unknown
  macro: { dxy?: { quote: Quote; spark: number[] }; vix?: { quote: Quote; spark: number[] }; btc?: { quote: Quote; spark: number[] } }
  yieldCurve: { tenor: string; symbol: string; yield: number; change: number }[]
  movers: { gainers: Quote[]; losers: Quote[]; active: Quote[] }
  stale?: boolean
}
export interface SearchResult { symbol: string; name: string; exchange: string; type: string }
export interface ScreenerRow {
  symbol: string; name: string; sector: string | null; price: number; changePct: number
  marketCap: number | null; pe: number | null; forwardPe: number | null; rsi14: number | null
  sma50: number | null; sma200: number | null; priceVsSma50Pct: number | null; priceVsSma200Pct: number | null
  relVolume: number | null; pctFrom52wHigh: number | null
}
export type AlertType = 'price_above' | 'price_below' | 'pct_move' | 'rsi_overbought' | 'rsi_oversold'
export interface Alert {
  id: number; symbol: string; type: AlertType; threshold: number | null; active: boolean
  createdAt: number; lastTriggeredAt: number | null; cooldownSec: number
}
export interface AlertEvent { id: number; alertId: number; symbol: string; message: string; price: number; ts: number }
export interface Preset { id: number; kind: string; name: string; json: unknown }

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

import { markOk, markFail } from './status'

export async function api<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {}
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (json !== undefined) headers['Content-Type'] = 'application/json'
  let res: Response
  try {
    res = await fetch(API_BASE + path, { ...rest, headers: { ...headers, ...(rest.headers as Record<string, string>) }, body: json !== undefined ? JSON.stringify(json) : rest.body })
  } catch (e) {
    markFail(true)
    throw new ApiError(0, 'Network unreachable')
  }
  const text = await res.text()
  let data: unknown = null
  try { data = text ? JSON.parse(text) : null } catch { /* non-json (e.g. SPA fallback) */ }
  if (!res.ok || (data == null && text)) {
    markFail(res.status >= 500 || res.status === 0)
    const d = data as { detail?: unknown; error?: string } | null
    throw new ApiError(res.status, (typeof d?.detail === 'string' ? d.detail : d?.error) || `HTTP ${res.status}`)
  }
  const stale = !!(data && typeof data === 'object' && (data as { stale?: boolean }).stale)
  markOk(stale)
  return data as T
}

export const wsUrl = (): string => {
  if (API_BASE) return API_BASE.replace(/^http/, 'ws') + '/ws'
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`
}

export const INTERVAL_RANGE: Record<Interval, string> = {
  '1m': '1d', '5m': '5d', '15m': '1mo', '1h': '3mo', '4h': '6mo', '1d': '1y', '1w': '5y', '1mo': 'max',
}
