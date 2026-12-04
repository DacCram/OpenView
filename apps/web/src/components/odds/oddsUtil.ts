import type { PredictionMarket } from '../../lib/apiV2'

/** 0..1 probability -> "63%", "<1%", ">99%". */
export function fmtProb(p: number | null | undefined): string {
  if (p == null || !isFinite(p)) return '—'
  const pct = Math.max(0, Math.min(1, p)) * 100
  if (pct > 0 && pct < 1) return '<1%'
  if (pct > 99 && pct < 100) return '>99%'
  return `${Math.round(pct)}%`
}

/** Compact dollars: $950, $12.3K, $1.2M, $3.4B. */
export function fmtUsd(n: number | null | undefined): string {
  if (n == null || !isFinite(n)) return '—'
  const a = Math.abs(n)
  const s = (v: number, u: string) => `$${(Math.round(v * 10) / 10).toString()}${u}`
  if (a >= 1e9) return s(n / 1e9, 'B')
  if (a >= 1e6) return s(n / 1e6, 'M')
  if (a >= 1e3) return s(n / 1e3, 'K')
  return `$${Math.round(n)}`
}

/** Time until `endSec` (unix seconds) as a short string. */
export function endsIn(endSec: number | null | undefined, nowSec = Math.floor(Date.now() / 1000)): string {
  if (endSec == null || !isFinite(endSec)) return '—'
  const d = endSec - nowSec
  if (d <= 0) return 'Ended'
  if (d < 3600) return `${Math.max(1, Math.floor(d / 60))}m`
  if (d < 86400) return `${Math.floor(d / 3600)}h`
  const days = Math.floor(d / 86400)
  if (days < 60) return `${days}d`
  if (days < 730) return `${Math.round(days / 30)}mo`
  return `${Math.round(days / 365)}y`
}

/** Yes probability if the market is a yes/no contract, else null. */
export function yesProbOf(m: Pick<PredictionMarket, 'yesProb' | 'outcomes'>): number | null {
  if (m.yesProb != null && isFinite(m.yesProb)) return m.yesProb
  const y = m.outcomes.find((o) => /^yes$/i.test(o.label))
  return y ? y.probability : null
}

export const isBinary = (m: Pick<PredictionMarket, 'yesProb' | 'outcomes'>): boolean => yesProbOf(m) != null

export function topOutcomes(m: Pick<PredictionMarket, 'outcomes'>, n = 3) {
  return [...m.outcomes].filter((o) => isFinite(o.probability)).sort((a, b) => b.probability - a.probability).slice(0, n)
}

const ALIASES: Record<string, string[]> = {
  NVDA: ['nvidia'], AAPL: ['apple'], MSFT: ['microsoft'], GOOGL: ['google', 'alphabet'], GOOG: ['google', 'alphabet'],
  AMZN: ['amazon'], TSLA: ['tesla'], META: ['facebook'], NFLX: ['netflix'], AMD: ['advanced micro devices'], INTC: ['intel'],
  COIN: ['coinbase'], MSTR: ['microstrategy', 'strategy inc'], PLTR: ['palantir'], BABA: ['alibaba'], TSM: ['tsmc', 'taiwan semiconductor'],
  JPM: ['jpmorgan'], GS: ['goldman'], XOM: ['exxon'], BTC: ['bitcoin'], ETH: ['ethereum'], SOL: ['solana'], DOGE: ['dogecoin'],
  SPY: ['s&p 500', 's&p500', 'sp500'], GSPC: ['s&p 500', 's&p500', 'sp500'], QQQ: ['nasdaq'], NDX: ['nasdaq'], IXIC: ['nasdaq'],
  VIX: ['volatility'], TNX: ['10-year', '10y treasury'], GLD: ['gold'], 'GC=F': ['gold'], 'CL=F': ['crude', 'oil'], USO: ['oil', 'crude'],
}

/** "NVDA", "BTC-USD" -> "NVDA", "BTC"; "^GSPC" -> "GSPC". */
export const baseTicker = (symbol: string): string => symbol.replace(/^\^/, '').replace(/-USD$/i, '').replace(/\.NYB$/i, '').toUpperCase()

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Simple heuristic: ticker as a whole word, or a known alias, in title/tags/slug. */
export function matchesTicker(m: Pick<PredictionMarket, 'title' | 'tags' | 'slug'>, symbol: string | undefined): boolean {
  if (!symbol) return false
  const t = baseTicker(symbol)
  if (t.length < 2) return false
  const hay = `${m.title} ${(m.tags ?? []).join(' ')} ${m.slug ?? ''}`.toLowerCase()
  const needles = [t.toLowerCase(), ...(ALIASES[t] ?? []), ...(ALIASES[symbol.toUpperCase()] ?? [])]
  return needles.some((n) => new RegExp(`(^|[^a-z0-9])${esc(n)}($|[^a-z0-9])`).test(hay) || (n.length > 4 && hay.includes(n)))
}

/** Split into matched-to-ticker and the rest, preserving order. */
export function splitMatched<T extends Pick<PredictionMarket, 'title' | 'tags' | 'slug'>>(items: T[], symbol: string | undefined): { matched: T[]; rest: T[] } {
  if (!symbol) return { matched: [], rest: items }
  const matched: T[] = [], rest: T[] = []
  for (const it of items) (matchesTicker(it, symbol) ? matched : rest).push(it)
  return { matched, rest }
}

export const byVolumeDesc = <T extends Pick<PredictionMarket, 'volume24h'>>(a: T, b: T): number => (b.volume24h ?? -1) - (a.volume24h ?? -1)

export const catLabel = (c: string): string => (c ? c.charAt(0).toUpperCase() + c.slice(1) : '')

/** Keep at most `maxPer` items per key (e.g. event url) so one event's many sub-markets don't flood a short list. */
export function limitPerKey<T>(items: T[], key: (t: T) => string, maxPer = 2): T[] {
  const n = new Map<string, number>()
  return items.filter((it) => { const k = key(it), c = n.get(k) ?? 0; n.set(k, c + 1); return c < maxPer })
}
