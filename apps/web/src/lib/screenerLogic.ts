/**
 * Screener v4 logic: filters, presets, multi-column sort, URL round-trip and CSV export. Pure + unit-tested (screenerLogic.test.ts).
 *
 * Conventions
 * - A range filter keeps rows whose metric lies in [min, max] (both optional, inclusive). A row whose metric is null FAILS any
 *   active range on that metric (we never guess a missing fundamental).
 * - Range values are in DISPLAY units: market cap in $ billions, everything else in percent (or plain multiples for P/E, PEG, RSI).
 * - "From 52W high / low" are expressed as DISTANCES (always >= 0, so the sign of the upstream field does not matter):
 *   `offhi` = how far below the 52-week high, `offlo` = how far above the 52-week low.
 */
import type { IndexTag, HeatPeriod, Region, ScreenerRowV4 } from './apiV4'
import { gradeRank } from './grades'

// ------------------------------------------------------------------------------------------------ ranges
export type RangeKey =
  | 'cap' | 'pe' | 'fpe' | 'peg' | 'revg' | 'gm' | 'om' | 'nm' | 'roe' | 'dy'
  | 'chg' | 'p1m' | 'p3m' | 'p6m' | 'p1y' | 'rsi' | 'rpos' | 'offhi' | 'offlo'

export type RangeUnit = '$B' | '%' | 'x' | ''
export interface RangeDef {
  key: RangeKey; label: string; unit: RangeUnit
  group: 'Size' | 'Valuation' | 'Growth and quality' | 'Momentum' | '52-week range'
  get: (r: ScreenerRowV4) => number | null
}
const fin = (n: number | null | undefined): number | null => (typeof n === 'number' && Number.isFinite(n) ? n : null)
const abs = (n: number | null | undefined): number | null => { const v = fin(n); return v == null ? null : Math.abs(v) }

export const RANGE_DEFS: readonly RangeDef[] = [
  { key: 'cap', label: 'Market cap', unit: '$B', group: 'Size', get: (r) => { const v = fin(r.marketCap); return v == null ? null : v / 1e9 } },
  { key: 'pe', label: 'P/E', unit: 'x', group: 'Valuation', get: (r) => fin(r.pe) },
  { key: 'fpe', label: 'Forward P/E', unit: 'x', group: 'Valuation', get: (r) => fin(r.forwardPe) },
  { key: 'peg', label: 'PEG', unit: 'x', group: 'Valuation', get: (r) => fin(r.peg) },
  { key: 'dy', label: 'Dividend yield', unit: '%', group: 'Valuation', get: (r) => fin(r.dividendYieldPct) },
  { key: 'revg', label: 'Revenue growth YoY', unit: '%', group: 'Growth and quality', get: (r) => fin(r.revenueGrowthPct) },
  { key: 'gm', label: 'Gross margin', unit: '%', group: 'Growth and quality', get: (r) => fin(r.grossMarginPct) },
  { key: 'om', label: 'Operating margin', unit: '%', group: 'Growth and quality', get: (r) => fin(r.operatingMarginPct) },
  { key: 'nm', label: 'Net margin', unit: '%', group: 'Growth and quality', get: (r) => fin(r.netMarginPct) },
  { key: 'roe', label: 'Return on equity', unit: '%', group: 'Growth and quality', get: (r) => fin(r.roePct) },
  { key: 'chg', label: '1D change', unit: '%', group: 'Momentum', get: (r) => fin(r.changePct) },
  { key: 'p1m', label: '1M performance', unit: '%', group: 'Momentum', get: (r) => fin(r.perf1m) },
  { key: 'p3m', label: '3M performance', unit: '%', group: 'Momentum', get: (r) => fin(r.perf3m) },
  { key: 'p6m', label: '6M performance', unit: '%', group: 'Momentum', get: (r) => fin(r.perf6m) },
  { key: 'p1y', label: '1Y performance', unit: '%', group: 'Momentum', get: (r) => fin(r.perf1y) },
  { key: 'rsi', label: 'RSI (14)', unit: '', group: 'Momentum', get: (r) => fin(r.rsi14) },
  { key: 'rpos', label: 'Position in 52W range', unit: '%', group: '52-week range', get: (r) => fin(r.rangePos52w) },
  { key: 'offhi', label: 'Below 52W high', unit: '%', group: '52-week range', get: (r) => abs(r.pctFrom52wHigh) },
  { key: 'offlo', label: 'Above 52W low', unit: '%', group: '52-week range', get: (r) => abs(r.pctFrom52wLow) },
]
export const RANGE_BY_KEY: Record<RangeKey, RangeDef> = Object.fromEntries(RANGE_DEFS.map((d) => [d.key, d])) as Record<RangeKey, RangeDef>
export const RANGE_GROUPS = ['Size', 'Valuation', 'Growth and quality', 'Momentum', '52-week range'] as const

export interface Range { min?: number; max?: number }
export interface ScreenFilters {
  /** Free text: matches a ticker prefix or any part of the company name. */
  q: string
  sectors: string[]
  regions: Region[]
  indices: IndexTag[]
  /** Explicit ticker list (theme baskets such as "AI & semis"). Empty = no restriction. */
  symbols: string[]
  ranges: Partial<Record<RangeKey, Range>>
}
export const emptyFilters = (): ScreenFilters => ({ q: '', sectors: [], regions: [], indices: [], symbols: [], ranges: {} })

export const REGIONS: readonly Region[] = ['US', 'UK', 'EU', 'Asia']
export const INDICES: readonly { id: IndexTag; label: string }[] = [
  { id: 'sp500', label: 'S&P 500' }, { id: 'ndx', label: 'Nasdaq 100' }, { id: 'ftse', label: 'FTSE 100' },
]

const hasBound = (r: Range | undefined): r is Range => !!r && (r.min != null || r.max != null)

/** Drop empty ranges / blank strings and sort set-like arrays so equal filters compare equal. */
export function normalizeFilters(f: ScreenFilters): ScreenFilters {
  const ranges: Partial<Record<RangeKey, Range>> = {}
  for (const d of RANGE_DEFS) {
    const r = f.ranges[d.key]
    if (!hasBound(r)) continue
    const o: Range = {}
    if (r.min != null && Number.isFinite(r.min)) o.min = r.min
    if (r.max != null && Number.isFinite(r.max)) o.max = r.max
    if (hasBound(o)) ranges[d.key] = o
  }
  return {
    q: f.q.trim(),
    sectors: [...new Set(f.sectors)].sort(),
    regions: REGIONS.filter((r) => f.regions.includes(r)),
    indices: INDICES.map((i) => i.id).filter((i) => f.indices.includes(i)),
    symbols: [...new Set(f.symbols.map((s) => s.toUpperCase()))].sort(),
    ranges,
  }
}
export const sameFilters = (a: ScreenFilters, b: ScreenFilters): boolean => JSON.stringify(normalizeFilters(a)) === JSON.stringify(normalizeFilters(b))
export const hasActiveFilters = (f: ScreenFilters): boolean => !sameFilters(f, emptyFilters())

export function inRange(v: number | null, r: Range | undefined): boolean {
  if (!hasBound(r)) return true
  if (v == null) return false
  return (r.min == null || v >= r.min) && (r.max == null || v <= r.max)
}

export function matchesFilters(row: ScreenerRowV4, f: ScreenFilters): boolean {
  const q = f.q.trim().toLowerCase()
  if (q && !(row.symbol.toLowerCase().startsWith(q) || row.name.toLowerCase().includes(q))) return false
  if (f.sectors.length && !(row.sector != null && f.sectors.includes(row.sector))) return false
  if (f.regions.length && !(row.region != null && f.regions.includes(row.region))) return false
  if (f.indices.length && !f.indices.some((i) => row.indices?.includes(i))) return false
  if (f.symbols.length && !f.symbols.includes(row.symbol.toUpperCase())) return false
  for (const d of RANGE_DEFS) {
    const r = f.ranges[d.key]
    if (hasBound(r) && !inRange(d.get(row), r)) return false
  }
  return true
}
export const applyFilters = (rows: ScreenerRowV4[], f: ScreenFilters): ScreenerRowV4[] => rows.filter((r) => matchesFilters(r, f))

export function setRange(f: ScreenFilters, key: RangeKey, r: Range | null): ScreenFilters {
  const ranges = { ...f.ranges }
  if (!r || !hasBound(r)) delete ranges[key]; else ranges[key] = r
  return { ...f, ranges }
}

// ------------------------------------------------------------------------------------------------ market cap bands
export interface CapBand { id: string; label: string; min?: number; max?: number }
/** Bands in $ billions. */
export const CAP_BANDS: readonly CapBand[] = [
  { id: 'mega', label: 'Mega, over $200B', min: 200 },
  { id: 'large', label: 'Large, $10B to $200B', min: 10, max: 200 },
  { id: 'mid', label: 'Mid, $2B to $10B', min: 2, max: 10 },
  { id: 'small', label: 'Small, under $2B', max: 2 },
]
export function capBandOf(r: Range | undefined): string {
  if (!hasBound(r)) return 'any'
  return CAP_BANDS.find((b) => b.min === r.min && b.max === r.max)?.id ?? 'custom'
}

// ------------------------------------------------------------------------------------------------ describing filters
const fmtVal = (n: number, unit: RangeUnit): string => {
  const s = String(Number(n.toFixed(4)))
  if (unit === '$B') return Math.abs(n) >= 1000 ? `$${Number((n / 1000).toFixed(2))}T` : `$${s}B`
  return unit === '%' ? `${s}%` : s
}
export function describeRange(d: RangeDef, r: Range): string {
  const l = d.label.toLowerCase().replace('p/e', 'P/E').replace('peg', 'PEG').replace('rsi', 'RSI').replace('1d', '1D').replace('1m ', '1M ').replace('3m ', '3M ').replace('6m ', '6M ').replace('1y ', '1Y ').replace('52w', '52W').replace('yoy', 'YoY')
  if (r.min != null && r.max != null) return `${l} ${fmtVal(r.min, d.unit)} to ${fmtVal(r.max, d.unit)}`
  if (r.min != null) return `${l} at least ${fmtVal(r.min, d.unit)}`
  return `${l} at most ${fmtVal(r.max as number, d.unit)}`
}
const orList = (xs: string[]): string => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} or ${xs[xs.length - 1]}`)

/** Plain-English fragments, e.g. ["P/E 0 to 20", "sector Technology or Healthcare"]. Empty when no filter is active. */
export function describeFilters(f: ScreenFilters, presetName?: string): string[] {
  const n = normalizeFilters(f)
  const out: string[] = []
  if (presetName) out.push(presetName)
  if (n.q) out.push(`matching "${n.q}"`)
  if (!presetName && n.symbols.length) out.push(n.symbols.length <= 4 ? `only ${n.symbols.join(', ')}` : `${n.symbols.length} chosen tickers`)
  if (n.regions.length) out.push(`region ${orList(n.regions)}`)
  if (n.indices.length) out.push(`in ${orList(n.indices.map((i) => INDICES.find((x) => x.id === i)?.label ?? i))}`)
  if (n.sectors.length) out.push(`sector ${orList(n.sectors)}`)
  for (const d of RANGE_DEFS) { const r = n.ranges[d.key]; if (r) out.push(describeRange(d, r)) }
  return out
}
export function activeFilterCount(f: ScreenFilters): number {
  const n = normalizeFilters(f)
  return (n.q ? 1 : 0) + (n.sectors.length ? 1 : 0) + (n.regions.length ? 1 : 0) + (n.indices.length ? 1 : 0) + (n.symbols.length ? 1 : 0) + Object.keys(n.ranges).length
}

// ------------------------------------------------------------------------------------------------ columns
export type ColKey =
  | 'symbol' | 'grade' | 'price' | 'changePct' | 'marketCap' | 'pe' | 'forwardPe' | 'peg' | 'ps'
  | 'revenueGrowthPct' | 'earningsGrowthPct' | 'grossMarginPct' | 'operatingMarginPct' | 'netMarginPct' | 'roePct' | 'dividendYieldPct'
  | 'perf1w' | 'perf1m' | 'perf3m' | 'perf6m' | 'perfYtd' | 'perf1y' | 'rsi14'
  | 'pctFrom52wHigh' | 'pctFrom52wLow' | 'rangePos52w' | 'relVolume' | 'beta' | 'epsRev30dPct' | 'sector' | 'region' | 'spark'
export type CellKind = 'ticker' | 'grade' | 'price' | 'perf' | 'cap' | 'mult' | 'pct' | 'plain' | 'text' | 'range52' | 'spark'
export interface ColumnDef {
  key: ColKey; label: string; /** header tooltip / picker description */ desc: string
  kind: CellKind; align: 'left' | 'right'; width: number
  group: 'Identity' | 'Price and performance' | 'Valuation' | 'Growth and quality' | 'Technical'
  /** sortable / exportable value (null sorts last). */
  get: (r: ScreenerRowV4) => number | string | null
  /** unit suffix for CSV header */
  unit?: string
  csv?: boolean
}
const col = (key: ColKey, label: string, desc: string, kind: CellKind, width: number, group: ColumnDef['group'], get: ColumnDef['get'], extra: Partial<ColumnDef> = {}): ColumnDef =>
  ({ key, label, desc, kind, width, group, get, align: kind === 'text' || kind === 'ticker' ? 'left' : 'right', ...extra })

export const COLUMNS: readonly ColumnDef[] = [
  col('symbol', 'Company', 'Ticker and company name', 'ticker', 208, 'Identity', (r) => r.symbol, { unit: '' }),
  col('grade', 'Grade', 'Overall factor grade vs sector peers (valuation, growth, profitability, momentum, revisions)', 'grade', 64, 'Identity', (r) => r.grades?.overall ?? null, { align: 'left' }),
  col('sector', 'Sector', 'Sector', 'text', 150, 'Identity', (r) => r.sector),
  col('region', 'Region', 'Region of listing', 'text', 64, 'Identity', (r) => r.region),
  col('price', 'Price', 'Last price in the listing currency', 'price', 88, 'Price and performance', (r) => fin(r.price)),
  col('changePct', '1D', 'Change since the previous close', 'perf', 72, 'Price and performance', (r) => fin(r.changePct), { unit: '%' }),
  col('perf1w', '1W', 'Performance, 1 week', 'perf', 72, 'Price and performance', (r) => fin(r.perf1w), { unit: '%' }),
  col('perf1m', '1M', 'Performance, 1 month', 'perf', 72, 'Price and performance', (r) => fin(r.perf1m), { unit: '%' }),
  col('perf3m', '3M', 'Performance, 3 months', 'perf', 72, 'Price and performance', (r) => fin(r.perf3m), { unit: '%' }),
  col('perf6m', '6M', 'Performance, 6 months', 'perf', 72, 'Price and performance', (r) => fin(r.perf6m), { unit: '%' }),
  col('perfYtd', 'YTD', 'Performance, year to date', 'perf', 72, 'Price and performance', (r) => fin(r.perfYtd), { unit: '%' }),
  col('perf1y', '1Y', 'Performance, 1 year', 'perf', 72, 'Price and performance', (r) => fin(r.perf1y), { unit: '%' }),
  col('marketCap', 'Mkt cap', 'Market capitalisation', 'cap', 84, 'Price and performance', (r) => fin(r.marketCap)),
  col('pe', 'P/E', 'Trailing price to earnings', 'mult', 64, 'Valuation', (r) => fin(r.pe)),
  col('forwardPe', 'Fwd P/E', 'Forward price to earnings', 'mult', 72, 'Valuation', (r) => fin(r.forwardPe)),
  col('peg', 'PEG', 'P/E to growth', 'mult', 60, 'Valuation', (r) => fin(r.peg)),
  col('ps', 'P/S', 'Price to sales', 'mult', 60, 'Valuation', (r) => fin(r.ps)),
  col('dividendYieldPct', 'Div yield', 'Dividend yield', 'pct', 76, 'Valuation', (r) => fin(r.dividendYieldPct), { unit: '%' }),
  col('revenueGrowthPct', 'Rev growth', 'Revenue growth, year on year', 'pct', 84, 'Growth and quality', (r) => fin(r.revenueGrowthPct), { unit: '%' }),
  col('earningsGrowthPct', 'EPS growth', 'Earnings growth, year on year', 'pct', 84, 'Growth and quality', (r) => fin(r.earningsGrowthPct), { unit: '%' }),
  col('grossMarginPct', 'Gross margin', 'Gross margin', 'pct', 88, 'Growth and quality', (r) => fin(r.grossMarginPct), { unit: '%' }),
  col('operatingMarginPct', 'Op margin', 'Operating margin', 'pct', 80, 'Growth and quality', (r) => fin(r.operatingMarginPct), { unit: '%' }),
  col('netMarginPct', 'Net margin', 'Net margin', 'pct', 80, 'Growth and quality', (r) => fin(r.netMarginPct), { unit: '%' }),
  col('roePct', 'ROE', 'Return on equity', 'pct', 64, 'Growth and quality', (r) => fin(r.roePct), { unit: '%' }),
  col('epsRev30dPct', 'EPS rev 30d', 'Change in consensus EPS estimate over 30 days', 'pct', 92, 'Growth and quality', (r) => fin(r.epsRev30dPct), { unit: '%' }),
  col('rsi14', 'RSI', 'Relative strength index, 14 days', 'plain', 56, 'Technical', (r) => fin(r.rsi14)),
  col('rangePos52w', '52W range', 'Position within the 52-week low to high range (0 = low, 100 = high)', 'range52', 96, 'Technical', (r) => fin(r.rangePos52w), { unit: '%' }),
  col('pctFrom52wHigh', 'vs 52W high', 'Distance from the 52-week high', 'pct', 88, 'Technical', (r) => fin(r.pctFrom52wHigh), { unit: '%' }),
  col('pctFrom52wLow', 'vs 52W low', 'Distance from the 52-week low', 'pct', 88, 'Technical', (r) => fin(r.pctFrom52wLow), { unit: '%' }),
  col('relVolume', 'Rel vol', 'Volume relative to average', 'plain', 64, 'Technical', (r) => fin(r.relVolume)),
  col('beta', 'Beta', 'Beta vs the market', 'plain', 56, 'Technical', (r) => fin(r.beta)),
  col('spark', 'Trend', 'Last 30 daily closes', 'spark', 92, 'Technical', () => null, { csv: false }),
]
export const COL_BY_KEY: Record<ColKey, ColumnDef> = Object.fromEntries(COLUMNS.map((c) => [c.key, c])) as Record<ColKey, ColumnDef>
export const COL_GROUPS = ['Identity', 'Price and performance', 'Valuation', 'Growth and quality', 'Technical'] as const
export const DEFAULT_COLS: readonly ColKey[] = [
  'symbol', 'grade', 'price', 'changePct', 'perf3m', 'marketCap', 'pe', 'forwardPe', 'revenueGrowthPct', 'netMarginPct', 'dividendYieldPct', 'rsi14', 'rangePos52w', 'spark', 'sector',
]
const isColKey = (s: string): s is ColKey => s in COL_BY_KEY

/** Keep valid, de-duplicated keys; `symbol` is always first. Falls back to defaults when nothing valid remains. */
export function normalizeCols(cols: readonly string[] | null | undefined): ColKey[] {
  const seen = new Set<ColKey>()
  for (const c of cols ?? []) if (isColKey(c)) seen.add(c)
  seen.delete('symbol')
  if (!seen.size) return [...DEFAULT_COLS]
  return ['symbol', ...seen]
}

// ------------------------------------------------------------------------------------------------ sorting
export interface SortKey { key: ColKey; dir: 'asc' | 'desc' }
export const DEFAULT_SORT: SortKey[] = [{ key: 'marketCap', dir: 'desc' }]
export const MAX_SORT_KEYS = 3
export const defaultDir = (key: ColKey): 'asc' | 'desc' => (COL_BY_KEY[key].kind === 'text' || COL_BY_KEY[key].kind === 'ticker' ? 'asc' : 'desc')

const cmpVals = (a: number | string | null, b: number | string | null, key: ColKey): number => {
  if (key === 'grade') return gradeRank(a as string | null) - gradeRank(b as string | null)
  if (typeof a === 'string' || typeof b === 'string') return String(a ?? '').localeCompare(String(b ?? ''), 'en', { sensitivity: 'base' })
  return (a as number) - (b as number)
}

/**
 * Multi-key sort. Missing values (null) always sort last regardless of direction. Ties fall through to the next key, then ticker.
 * Pinned tickers float to the top (in pin order); the rest follow the sort.
 */
export function sortRows(rows: readonly ScreenerRowV4[], sort: readonly SortKey[], pins: readonly string[] = []): ScreenerRowV4[] {
  const keys = (sort.length ? sort : DEFAULT_SORT).filter((s) => isColKey(s.key))
  const pinIdx = new Map(pins.map((p, i) => [p.toUpperCase(), i]))
  const cmp = (x: ScreenerRowV4, y: ScreenerRowV4): number => {
    const px = pinIdx.get(x.symbol.toUpperCase()), py = pinIdx.get(y.symbol.toUpperCase())
    if (px != null || py != null) {
      if (px == null) return 1
      if (py == null) return -1
      return px - py
    }
    for (const s of keys) {
      const c = COL_BY_KEY[s.key]
      const a = c.get(x), b = c.get(y)
      const an = a == null || (typeof a === 'string' && a === ''), bn = b == null || (typeof b === 'string' && b === '')
      if (an && bn) continue
      if (an) return 1
      if (bn) return -1
      const d = cmpVals(a, b, s.key)
      if (d !== 0) return s.dir === 'asc' ? d : -d
    }
    return x.symbol.localeCompare(y.symbol)
  }
  return [...rows].sort(cmp)
}

/** Header click. Plain click: single sort on `key` (flip direction when it is already the only key). Shift-click: add / flip / remove as a secondary key. */
export function toggleSort(sort: readonly SortKey[], key: ColKey, additive: boolean): SortKey[] {
  const dd = defaultDir(key)
  const i = sort.findIndex((s) => s.key === key)
  if (!additive) {
    if (sort.length === 1 && i === 0) return [{ key, dir: sort[0].dir === 'asc' ? 'desc' : 'asc' }]
    return [{ key, dir: dd }]
  }
  if (i < 0) return [...sort, { key, dir: dd }].slice(0, MAX_SORT_KEYS)
  if (sort[i].dir === dd) return sort.map((s, j) => (j === i ? { key, dir: dd === 'asc' ? 'desc' : 'asc' } : s))
  const rest = sort.filter((_, j) => j !== i)
  return rest.length ? rest : [...DEFAULT_SORT]
}

// ------------------------------------------------------------------------------------------------ presets
export interface Preset { id: string; name: string; /** the formula, in words, shown as a tooltip */ formula: string; filters: ScreenFilters; sort: SortKey[] }
const F = (ranges: Partial<Record<RangeKey, Range>>, extra: Partial<ScreenFilters> = {}): ScreenFilters => ({ ...emptyFilters(), ...extra, ranges })

/** Theme basket for the "AI & semis" preset: chip designers, equipment, foundry and the big AI platform / cloud names. */
export const AI_SEMIS_BASKET: readonly string[] = [
  'NVDA', 'AMD', 'AVGO', 'TSM', 'ASML', 'MU', 'INTC', 'QCOM', 'ARM', 'MRVL', 'AMAT', 'LRCX', 'KLAC', 'TXN', 'ADI', 'NXPI', 'ON', 'MPWR',
  'SMCI', 'DELL', 'PLTR', 'MSFT', 'GOOGL', 'META', 'AMZN', 'ORCL', 'SMH', 'SOXX',
]

export const PRESETS: readonly Preset[] = [
  { id: 'value', name: 'Value', sort: [{ key: 'forwardPe', dir: 'asc' }],
    formula: 'P/E between 0 and 20, forward P/E between 0 and 18 (profitable, not priced for growth) and net margin at least 5%.',
    filters: F({ pe: { min: 0, max: 20 }, fpe: { min: 0, max: 18 }, nm: { min: 5 } }) },
  { id: 'growth', name: 'High growth', sort: [{ key: 'revenueGrowthPct', dir: 'desc' }],
    formula: 'Revenue growth at least 15% year on year with gross margin at least 40%.',
    filters: F({ revg: { min: 15 }, gm: { min: 40 } }) },
  { id: 'quality', name: 'Quality compounders', sort: [{ key: 'roePct', dir: 'desc' }],
    formula: 'Operating margin at least 20%, net margin at least 15%, return on equity at least 15% and revenue still growing (at least 5%).',
    filters: F({ om: { min: 20 }, nm: { min: 15 }, roe: { min: 15 }, revg: { min: 5 } }) },
  { id: 'dividends', name: 'Dividends', sort: [{ key: 'dividendYieldPct', dir: 'desc' }],
    formula: 'Dividend yield between 2.5% and 10% (above 10% is usually a distressed payer) with positive P/E up to 30.',
    filters: F({ dy: { min: 2.5, max: 10 }, pe: { min: 0, max: 30 } }) },
  { id: 'oversold', name: 'Oversold RSI', sort: [{ key: 'rsi14', dir: 'asc' }],
    formula: '14-day RSI at or below 30.',
    filters: F({ rsi: { max: 30 } }) },
  { id: 'near-high', name: 'Near 52W high', sort: [{ key: 'pctFrom52wHigh', dir: 'desc' }],
    formula: 'Within 5% of the 52-week high.',
    filters: F({ offhi: { max: 5 } }) },
  { id: 'ai', name: 'AI & semis', sort: [{ key: 'marketCap', dir: 'desc' }],
    formula: 'A fixed basket of AI and semiconductor leaders (chips, equipment, foundry, platforms) plus the SMH and SOXX ETFs.',
    filters: F({}, { symbols: [...AI_SEMIS_BASKET] }) },
]
export const matchPreset = (f: ScreenFilters): Preset | null => PRESETS.find((p) => sameFilters(p.filters, f)) ?? null

// ------------------------------------------------------------------------------------------------ screen state <-> URL
export type ViewMode = 'table' | 'grid' | 'heat'
export type HeatIndex = IndexTag | 'tracked'
export interface ScreenState {
  filters: ScreenFilters
  sort: SortKey[]
  /** null = use the user's saved columns */
  cols: ColKey[] | null
  view: ViewMode
  heat: { index: HeatIndex; period: HeatPeriod }
}
export const defaultState = (): ScreenState => ({ filters: emptyFilters(), sort: [...DEFAULT_SORT], cols: null, view: 'table', heat: { index: 'sp500', period: '1d' } })

const VIEWS: readonly ViewMode[] = ['table', 'grid', 'heat']
const HEAT_INDEXES: readonly HeatIndex[] = ['sp500', 'ndx', 'ftse', 'tracked']
const HEAT_PERIODS: readonly HeatPeriod[] = ['1d', '1w', '1m', 'ytd']
const numStr = (n: number): string => String(Number(n.toFixed(6)))

function parseRange(s: string): Range | null {
  const i = s.indexOf('..')
  if (i < 0) return null
  const a = s.slice(0, i), b = s.slice(i + 2)
  const min = a === '' ? NaN : Number(a), max = b === '' ? NaN : Number(b)
  const r: Range = {}
  if (Number.isFinite(min)) r.min = min
  if (Number.isFinite(max)) r.max = max
  return hasBound(r) ? r : null
}
const list = (s: string | null): string[] => (s ? s.split(',').map((x) => x.trim()).filter(Boolean) : [])

/** Parse a URL query string (with or without leading `?`) into a screen. Unknown / invalid parts are ignored. */
export function parseScreenQuery(query: string | URLSearchParams): ScreenState {
  const p = typeof query === 'string' ? new URLSearchParams(query.replace(/^\?/, '')) : query
  const st = defaultState()
  st.filters.q = (p.get('q') ?? '').trim()
  st.filters.sectors = (p.get('sec') ?? '').split('|').map((x) => x.trim()).filter(Boolean)
  st.filters.regions = list(p.get('reg')).filter((r): r is Region => (REGIONS as readonly string[]).includes(r))
  st.filters.indices = list(p.get('idx')).filter((i): i is IndexTag => INDICES.some((x) => x.id === i))
  st.filters.symbols = list(p.get('sym')).map((s) => s.toUpperCase())
  for (const d of RANGE_DEFS) { const v = p.get(d.key); const r = v ? parseRange(v) : null; if (r) st.filters.ranges[d.key] = r }
  st.filters = normalizeFilters(st.filters)
  const sort = list(p.get('sort')).map((s): SortKey | null => {
    const [k, d] = s.split('.')
    return isColKey(k) && k !== 'spark' && (d === 'asc' || d === 'desc') ? { key: k, dir: d } : null
  }).filter((x): x is SortKey => !!x).slice(0, MAX_SORT_KEYS)
  if (sort.length) st.sort = sort
  const cols = list(p.get('cols')).filter(isColKey)
  if (cols.length) st.cols = normalizeCols(cols)
  const view = p.get('view') as ViewMode | null
  if (view && VIEWS.includes(view)) st.view = view
  const hi = p.get('hi') as HeatIndex | null
  if (hi && HEAT_INDEXES.includes(hi)) st.heat.index = hi
  const hp = p.get('hp') as HeatPeriod | null
  if (hp && HEAT_PERIODS.includes(hp)) st.heat.period = hp
  return st
}

/** Deterministic, minimal query string (defaults omitted, no leading `?`). parseScreenQuery(serializeScreen(s)) reproduces `s`. */
export function serializeScreen(s: ScreenState): string {
  const f = normalizeFilters(s.filters)
  const p = new URLSearchParams()
  if (f.q) p.set('q', f.q)
  if (f.sectors.length) p.set('sec', f.sectors.join('|'))
  if (f.regions.length) p.set('reg', f.regions.join(','))
  if (f.indices.length) p.set('idx', f.indices.join(','))
  if (f.symbols.length) p.set('sym', f.symbols.join(','))
  for (const d of RANGE_DEFS) {
    const r = f.ranges[d.key]
    if (r) p.set(d.key, `${r.min != null ? numStr(r.min) : ''}..${r.max != null ? numStr(r.max) : ''}`)
  }
  if (JSON.stringify(s.sort) !== JSON.stringify(DEFAULT_SORT)) p.set('sort', s.sort.map((k) => `${k.key}.${k.dir}`).join(','))
  if (s.cols) p.set('cols', s.cols.join(','))
  if (s.view !== 'table') p.set('view', s.view)
  if (s.heat.index !== 'sp500') p.set('hi', s.heat.index)
  if (s.heat.period !== '1d') p.set('hp', s.heat.period)
  return p.toString()
}

// ------------------------------------------------------------------------------------------------ CSV
/** RFC 4180 escaping, plus a leading apostrophe on text that a spreadsheet would execute as a formula (=, +, -, @). */
export function csvEscape(v: string | number | null | undefined): string {
  if (v == null) return ''
  if (typeof v === 'number') return Number.isFinite(v) ? String(Number(v.toFixed(6))) : ''
  let s = v
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export const csvHeader = (c: ColumnDef): string => (c.unit ? `${c.label} (${c.unit})` : c.label)

/** Visible columns, in order, as a CSV (Symbol and Name first; spark is dropped). Rows are exported exactly as given (filtered + sorted). */
export function toCsv(rows: readonly ScreenerRowV4[], cols: readonly ColKey[]): string {
  const data = normalizeCols(cols).filter((k) => k !== 'symbol' && COL_BY_KEY[k].csv !== false).map((k) => COL_BY_KEY[k])
  const head = ['Symbol', 'Name', ...data.map(csvHeader)]
  const lines = [head.map(csvEscape).join(',')]
  for (const r of rows) lines.push([r.symbol, r.name, ...data.map((c) => c.get(r))].map(csvEscape).join(','))
  return lines.join('\r\n') + '\r\n'
}

// ------------------------------------------------------------------------------------------------ misc
/** Merge rows by ticker; the first occurrence (the server universe) wins. */
export function mergeRows(base: readonly ScreenerRowV4[], extra: readonly ScreenerRowV4[]): ScreenerRowV4[] {
  const seen = new Set(base.map((r) => r.symbol.toUpperCase()))
  return [...base, ...extra.filter((r) => !seen.has(r.symbol.toUpperCase()))]
}
export const uniqueSectors = (rows: readonly ScreenerRowV4[]): string[] =>
  [...new Set(rows.map((r) => r.sector).filter((s): s is string => !!s))].sort((a, b) => a.localeCompare(b))
/** "nvda " -> "NVDA"; strips spaces. Empty string for junk. */
export const normalizeTicker = (s: string): string => s.trim().toUpperCase().replace(/\s+/g, '').replace(/[^A-Z0-9.\-^=]/g, '')
