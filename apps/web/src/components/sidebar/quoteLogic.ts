import type { QuoteV4, Session } from '../../lib/apiV4'

export interface ExtLine { label: 'Pre-market' | 'After hours'; price: number; pct: number | null }

/** Session of a quote: the v4 `session` field, else derived from Yahoo's `marketState`. */
export function quoteSession(q: QuoteV4 | undefined | null): Session | null {
  if (!q) return null
  if (q.session) return q.session
  const m = (q.marketState ?? '').toUpperCase()
  if (m.startsWith('PRE')) return 'pre'
  if (m.startsWith('POST')) return 'after'
  if (m === 'REGULAR') return 'regular'
  if (m === 'CLOSED') return 'closed'
  return null
}

/** The extended-hours sub-line ("After hours 182.40 +0.6%"). Only in the pre / after sessions; null otherwise or when there is no price. */
export function extendedLine(q: QuoteV4 | undefined | null): ExtLine | null {
  const s = quoteSession(q)
  if (!q || (s !== 'pre' && s !== 'after')) return null
  const price = s === 'pre' ? q.preMarketPrice ?? q.extPrice : q.postMarketPrice ?? q.extPrice
  const pct = s === 'pre' ? q.preMarketChangePct ?? q.extChangePct : q.postMarketChangePct ?? q.extChangePct
  if (price == null || !isFinite(price)) return null
  return { label: s === 'pre' ? 'Pre-market' : 'After hours', price, pct: pct ?? null }
}

export function fmtMoney(n: number | null | undefined, base: 'USD' | 'GBP' = 'USD'): string {
  if (n == null || !isFinite(n)) return '—'
  const sym = base === 'GBP' ? '£' : '$'
  const a = Math.abs(n)
  const body = a.toLocaleString('en-US', { minimumFractionDigits: a >= 1000 ? 0 : 2, maximumFractionDigits: a >= 1000 ? 0 : 2 })
  return `${n < 0 ? '-' : ''}${sym}${body}`
}
export function fmtMoneySigned(n: number | null | undefined, base: 'USD' | 'GBP' = 'USD'): string {
  if (n == null || !isFinite(n)) return '—'
  return `${n > 0 ? '+' : ''}${fmtMoney(n, base)}`
}

/** Today's P&L including after-hours when the API supplies it. `pct` only when it is unambiguous (no extended-hours component). */
export function todayPnl(t: { dayChange: number; dayChangePct: number | null; extChange: number | null }): { amount: number; pct: number | null; includesExt: boolean } {
  const ext = t.extChange
  return ext != null && isFinite(ext)
    ? { amount: t.dayChange + ext, pct: null, includesExt: true }
    : { amount: t.dayChange, pct: t.dayChangePct, includesExt: false }
}
