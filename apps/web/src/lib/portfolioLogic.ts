/**
 * Portfolio v4 logic: P&L, allocation segments, input validation, CSV import preview, formatting. Pure + unit-tested.
 * The server (GET /api/portfolio) is the source of truth for values; these helpers format, validate and fill gaps.
 */
import type { AllocSlice, Holding, HoldingInput, PortfolioResponse } from './apiV4'

export type Base = 'USD' | 'GBP'
export const ACCOUNT_SUGGESTIONS = ['ISA', 'GIA', 'Crypto'] as const
export const CURRENCIES = ['USD', 'GBP', 'EUR', 'JPY', 'CHF', 'CAD'] as const
export const IMPORT_HEADER = ['symbol', 'quantity', 'avgCost', 'currency', 'purchaseDate', 'account'] as const

const fin = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n)

// ---------------------------------------------------------------------------------------------- formatting
const SYMBOLS: Record<string, string> = { USD: '$', GBP: '£', EUR: '€', JPY: '¥', CHF: 'CHF ', CAD: 'C$' }
export const currencySymbol = (c: string | null | undefined): string => (c ? SYMBOLS[c.toUpperCase()] ?? `${c.toUpperCase()} ` : '')

/** "$1,234.56"; negatives as "-$1,234.56"; null -> an em dash. */
export function fmtMoney(n: number | null | undefined, cur: string | null | undefined = 'USD', digits = 2): string {
  if (!fin(n)) return '—'
  const s = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
  return `${n < 0 && Number(s.replace(/,/g, '')) !== 0 ? '-' : ''}${currencySymbol(cur)}${s}`
}
/** "+$1,234.56" / "-$12.00" / "$0.00". */
export function fmtSignedMoney(n: number | null | undefined, cur: string | null | undefined = 'USD', digits = 2): string {
  if (!fin(n)) return '—'
  const m = fmtMoney(n, cur, digits)
  return n > 0 && !m.startsWith('-') && Number(m.replace(/[^0-9.]/g, '')) !== 0 ? `+${m}` : m
}
export const fmtSignedPct = (n: number | null | undefined, digits = 2): string => (fin(n) ? `${n > 0 ? '+' : ''}${n.toFixed(digits)}%` : '—')
export const fmtQty = (n: number | null | undefined): string => (fin(n) ? n.toLocaleString('en-US', { maximumFractionDigits: n < 1 ? 8 : 4 }) : '—')
/** Tone for performance figures only: 'gain' | 'loss' | 'flat'. */
export const tone = (n: number | null | undefined): 'gain' | 'loss' | 'flat' => (!fin(n) || n === 0 ? 'flat' : n > 0 ? 'gain' : 'loss')

// ---------------------------------------------------------------------------------------------- P&L
export interface Pnl { cost: number; value: number; unrealized: number; unrealizedPct: number | null }
/** Position P&L from first principles (same currency for avgCost and price). */
export function pnl(quantity: number, avgCost: number, price: number): Pnl {
  const cost = quantity * avgCost, value = quantity * price
  return { cost, value, unrealized: value - cost, unrealizedPct: cost > 0 ? ((value - cost) / cost) * 100 : null }
}

/** Re-derive totals from holdings (null fields count as 0). Used when the payload's totals are missing. */
export function sumTotals(hs: readonly Holding[]): PortfolioResponse['totals'] {
  let value = 0, cost = 0, day = 0, ext = 0, anyExt = false
  for (const h of hs) {
    value += h.value ?? 0; cost += h.cost ?? 0; day += h.dayChange ?? 0
    if (fin(h.extChange)) { ext += h.extChange; anyExt = true }
  }
  const unrealized = value - cost
  const prev = value - day
  return { value, cost, unrealized, unrealizedPct: cost > 0 ? (unrealized / cost) * 100 : null, dayChange: day, dayChangePct: prev > 0 ? (day / prev) * 100 : null, extChange: anyExt ? ext : null }
}

/**
 * Day's P&L including after-hours. `dayChange` is the regular-session move and `extChange` the pre/post-market move on top of
 * the official close, so the all-in move is their sum. `pct` is relative to the previous close value.
 */
export function dayWithExtended(t: Pick<PortfolioResponse['totals'], 'value' | 'dayChange' | 'extChange'>): { total: number; ext: number | null; pct: number | null } {
  const ext = fin(t.extChange) ? t.extChange : null
  const total = (fin(t.dayChange) ? t.dayChange : 0) + (ext ?? 0)
  const prevClose = t.value - total
  return { total, ext, pct: prevClose > 0 ? (total / prevClose) * 100 : null }
}

/** Best / worst holding by total return (unrealised %); holdings without a return are ignored. Null unless at least 2 qualify. */
export function bestWorst(hs: readonly Holding[]): { best: Holding; worst: Holding } | null {
  const xs = hs.filter((h) => fin(h.unrealizedPct))
  if (xs.length < 2) return null
  const sorted = [...xs].sort((a, b) => (b.unrealizedPct as number) - (a.unrealizedPct as number))
  return { best: sorted[0], worst: sorted[sorted.length - 1] }
}

// ---------------------------------------------------------------------------------------------- allocation
export interface Segment { key: string; value: number; weightPct: number; other?: boolean }
/** Largest `max` slices plus an "Other" remainder; weights are re-normalised to the slice total so they sum to 100. */
export function allocationSegments(slices: readonly AllocSlice[], max = 8): Segment[] {
  const xs = slices.filter((s) => fin(s.value) && s.value > 0).sort((a, b) => b.value - a.value)
  const total = xs.reduce((a, s) => a + s.value, 0)
  if (!total) return []
  const top = xs.slice(0, max), rest = xs.slice(max)
  const out: Segment[] = top.map((s) => ({ key: s.key, value: s.value, weightPct: (s.value / total) * 100 }))
  if (rest.length) { const v = rest.reduce((a, s) => a + s.value, 0); out.push({ key: `Other (${rest.length})`, value: v, weightPct: (v / total) * 100, other: true }) }
  return out
}

// ---------------------------------------------------------------------------------------------- sorting
export type HoldingSort = 'symbol' | 'value' | 'weightPct' | 'unrealizedPct' | 'unrealized' | 'dayChangePct' | 'quantity'
export function sortHoldings(hs: readonly Holding[], key: HoldingSort, dir: 'asc' | 'desc'): Holding[] {
  const sgn = dir === 'asc' ? 1 : -1
  return [...hs].sort((a, b) => {
    if (key === 'symbol') return sgn * a.symbol.localeCompare(b.symbol)
    const x = a[key], y = b[key]
    if (!fin(x) && !fin(y)) return a.symbol.localeCompare(b.symbol)
    if (!fin(x)) return 1
    if (!fin(y)) return -1
    return x === y ? a.symbol.localeCompare(b.symbol) : sgn * (x - y)
  })
}

// ---------------------------------------------------------------------------------------------- input
export const defaultCurrencyFor = (symbol: string): string => (/\.L$/i.test(symbol.trim()) ? 'GBP' : 'USD')

export interface HoldingDraft { symbol: string; quantity: string; avgCost: string; currency: string; purchaseDate: string; account: string }
export const emptyDraft = (): HoldingDraft => ({ symbol: '', quantity: '', avgCost: '', currency: 'USD', purchaseDate: '', account: '' })
export function draftFromHolding(h: Holding): HoldingDraft {
  return { symbol: h.symbol, quantity: String(h.quantity), avgCost: String(h.avgCost), currency: h.currency ?? defaultCurrencyFor(h.symbol), purchaseDate: h.purchaseDate ?? '', account: h.account ?? '' }
}
const num = (s: string): number => (s.trim() === '' ? NaN : Number(s.replace(/,/g, '')))
const isIsoDate = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s))

export interface DraftResult { ok: boolean; errors: Partial<Record<keyof HoldingDraft, string>>; input?: HoldingInput }
/** Validate the inline form; on success `input` is the POST/PATCH body (symbol upper-cased, blanks -> null). */
export function validateDraft(d: HoldingDraft, today: Date = new Date()): DraftResult {
  const errors: DraftResult['errors'] = {}
  const symbol = d.symbol.trim().toUpperCase().replace(/\s+/g, '')
  const quantity = num(d.quantity), avgCost = num(d.avgCost)
  if (!symbol) errors.symbol = 'Enter a ticker'
  else if (!/^[A-Z0-9.\-^=]{1,20}$/.test(symbol)) errors.symbol = 'Use letters, digits and . - only'
  if (!Number.isFinite(quantity) || quantity <= 0) errors.quantity = 'Quantity must be above 0'
  if (!Number.isFinite(avgCost) || avgCost < 0) errors.avgCost = 'Average cost must be 0 or more'
  const date = d.purchaseDate.trim()
  if (date && !isIsoDate(date)) errors.purchaseDate = 'Use a valid date'
  else if (date && Date.parse(date) > today.getTime() + 86400000) errors.purchaseDate = 'Date is in the future'
  if (Object.keys(errors).length) return { ok: false, errors }
  return { ok: true, errors, input: { symbol, quantity, avgCost, currency: (d.currency || defaultCurrencyFor(symbol)).toUpperCase(), purchaseDate: date || null, account: d.account.trim() || null } }
}

// ---------------------------------------------------------------------------------------------- CSV import preview
/** Minimal RFC 4180 parser (quotes, doubled quotes, CRLF). Blank lines are skipped. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cur = '', q = false
  const src = text.replace(/^﻿/, '')
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (q) {
      if (c === '"') { if (src[i + 1] === '"') { cur += '"'; i++ } else q = false } else cur += c
    } else if (c === '"') q = true
    else if (c === ',') { row.push(cur); cur = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++
      row.push(cur); cur = ''
      if (row.some((x) => x.trim() !== '')) rows.push(row)
      row = []
    } else cur += c
  }
  row.push(cur)
  if (row.some((x) => x.trim() !== '')) rows.push(row)
  return rows
}

export interface ImportPreview { rows: number; errors: { line: number; detail: string }[]; headerOk: boolean; missing: string[] }
/** Client-side sanity check before upload: header columns and per-line problems (line numbers are 1-based, header = line 1). */
export function previewImport(csv: string): ImportPreview {
  const table = parseCsv(csv)
  if (!table.length) return { rows: 0, errors: [], headerOk: false, missing: ['symbol', 'quantity', 'avgCost'] }
  const head = table[0].map((h) => h.trim().toLowerCase())
  const idx = (n: string): number => head.indexOf(n.toLowerCase())
  const required = ['symbol', 'quantity', 'avgCost']
  const missing = required.filter((n) => idx(n) < 0)
  if (missing.length) return { rows: 0, errors: [], headerOk: false, missing }
  const errors: ImportPreview['errors'] = []
  let rows = 0
  table.slice(1).forEach((r, i) => {
    const line = i + 2
    const get = (n: string): string => (idx(n) >= 0 ? (r[idx(n)] ?? '').trim() : '')
    const bad: string[] = []
    if (!get('symbol')) bad.push('missing symbol')
    const q = num(get('quantity')), c = num(get('avgCost'))
    if (!Number.isFinite(q) || q <= 0) bad.push('quantity must be above 0')
    if (!Number.isFinite(c) || c < 0) bad.push('avgCost must be 0 or more')
    const d = get('purchaseDate')
    if (d && !isIsoDate(d)) bad.push('purchaseDate must be YYYY-MM-DD')
    if (bad.length) errors.push({ line, detail: bad.join(', ') }); else rows++
  })
  return { rows, errors, headerOk: true, missing: [] }
}

// ---------------------------------------------------------------------------------------------- performance series
export interface PerfPoint { t: number; pct: number }
/** lightweight-charts needs strictly ascending unique times: sort, drop duplicates (last wins) and non-finite values. */
export function toSeries(points: readonly PerfPoint[] | null | undefined): { time: number; value: number }[] {
  const m = new Map<number, number>()
  for (const p of points ?? []) if (fin(p.t) && fin(p.pct)) m.set(Math.floor(p.t), p.pct)
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([time, value]) => ({ time, value }))
}
export const lastPct = (points: readonly PerfPoint[] | null | undefined): number | null => {
  const s = toSeries(points)
  return s.length ? s[s.length - 1].value : null
}
/** Portfolio minus benchmark, in percentage points (null if either is missing). */
export const excessReturn = (portfolio: number | null, bench: number | null): number | null => (fin(portfolio) && fin(bench) ? portfolio - bench : null)
