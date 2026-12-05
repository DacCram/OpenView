import { resolveAlias } from '../../lib/aliases'
import type { Alert, AlertType } from '../../lib/api'

export const ALERT_TYPES: readonly { id: AlertType; label: string }[] = [
  { id: 'price_above', label: 'Price goes above' }, { id: 'price_below', label: 'Price falls below' }, { id: 'pct_move', label: 'Daily move beyond (%)' },
  { id: 'rsi_overbought', label: 'RSI overbought' }, { id: 'rsi_oversold', label: 'RSI oversold' },
]
export const isRsi = (t: AlertType): boolean => t === 'rsi_overbought' || t === 'rsi_oversold'
export const isAlertType = (s: string | null | undefined): s is AlertType => !!s && ALERT_TYPES.some((t) => t.id === s)
export const RSI_DEFAULT: Record<'rsi_overbought' | 'rsi_oversold', number> = { rsi_overbought: 70, rsi_oversold: 30 }

export interface Prefill { symbol: string; type: AlertType; threshold: string }
/** `/a?symbol=NVDA&type=price_above&threshold=200` -> form defaults. Unknown types fall back to price_above; junk thresholds are dropped. */
export function parseAlertPrefill(search: string | URLSearchParams): Prefill {
  const p = typeof search === 'string' ? new URLSearchParams(search.replace(/^\?/, '')) : search
  const type = p.get('type')
  const t = Number(p.get('threshold'))
  return {
    symbol: resolveAlertSymbol(p.get('symbol') ?? ''),
    type: isAlertType(type) ? type : 'price_above',
    threshold: p.get('threshold') != null && p.get('threshold') !== '' && Number.isFinite(t) ? String(t) : '',
  }
}

/** Alias-friendly: "apple" -> AAPL, "btc" -> BTC-USD, "spx" -> ^GSPC; otherwise the cleaned, upper-cased input. */
export function resolveAlertSymbol(input: string): string {
  const raw = input.trim()
  if (!raw) return ''
  return (resolveAlias(raw) ?? raw).toUpperCase().replace(/\s+/g, '')
}

export interface Distance { text: string; beyond: boolean; pct: number | null }
/**
 * How far the live reading is from triggering.
 * price_above: (threshold - price) / price; price_below: (price - threshold) / price; pct_move: threshold - |today's change| in points.
 * RSI alerts need an indicator reading we do not have here, so they report nothing rather than guess.
 */
export function alertDistance(a: Pick<Alert, 'type' | 'threshold'>, q: { price: number; changePct: number } | null | undefined): Distance | null {
  if (!q || a.threshold == null || !Number.isFinite(q.price) || q.price <= 0) return null
  if (a.type === 'price_above') {
    const pct = ((a.threshold - q.price) / q.price) * 100
    return pct <= 0 ? { text: `${Math.abs(pct).toFixed(1)}% above the level`, beyond: true, pct } : { text: `${pct.toFixed(1)}% to go`, beyond: false, pct }
  }
  if (a.type === 'price_below') {
    const pct = ((q.price - a.threshold) / q.price) * 100
    return pct <= 0 ? { text: `${Math.abs(pct).toFixed(1)}% below the level`, beyond: true, pct } : { text: `${pct.toFixed(1)}% to go`, beyond: false, pct }
  }
  if (a.type === 'pct_move') {
    const left = a.threshold - Math.abs(q.changePct)
    return left <= 0 ? { text: `moved ${Math.abs(q.changePct).toFixed(1)}% today`, beyond: true, pct: left } : { text: `${left.toFixed(1)} pts to go`, beyond: false, pct: left }
  }
  return null
}

export function fmtThreshold(a: Pick<Alert, 'type' | 'threshold'>, price: (n: number) => string): string {
  if (a.threshold == null) return isRsi(a.type) ? String(RSI_DEFAULT[a.type as 'rsi_overbought' | 'rsi_oversold']) : 'default'
  return a.type === 'pct_move' ? `${a.threshold}%` : isRsi(a.type) ? String(a.threshold) : price(a.threshold)
}
export const conditionLabel = (t: AlertType): string => ({ price_above: 'Price above', price_below: 'Price below', pct_move: 'Daily move over', rsi_overbought: 'RSI above', rsi_oversold: 'RSI below' })[t]

export interface CreateCheck { ok: boolean; error?: string; body?: { symbol: string; type: AlertType; threshold: number | null; cooldownSec: number } }
export function validateAlert(symbol: string, type: AlertType, threshold: string, cooldownSec: number): CreateCheck {
  const s = resolveAlertSymbol(symbol)
  if (!s) return { ok: false, error: 'Enter a symbol, for example NVDA or "bitcoin".' }
  const t = threshold.trim() === '' ? NaN : Number(threshold)
  if (!isRsi(type)) {
    if (!Number.isFinite(t)) return { ok: false, error: 'Enter a threshold.' }
    if (type !== 'pct_move' && t <= 0) return { ok: false, error: 'A price level must be above 0.' }
    if (type === 'pct_move' && t <= 0) return { ok: false, error: 'A percentage move must be above 0.' }
  } else if (Number.isFinite(t) && (t <= 0 || t >= 100)) return { ok: false, error: 'RSI must be between 0 and 100.' }
  return { ok: true, body: { symbol: s, type, threshold: Number.isFinite(t) ? t : null, cooldownSec: cooldownSec > 0 ? cooldownSec : 3600 } }
}
