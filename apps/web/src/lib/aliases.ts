/**
 * Instant company/asset-name -> ticker resolution for the global search (works offline, before /api/search answers).
 * `terms` are lower-case names a person might type. Matching is by exact term, term prefix, word prefix, ticker prefix and,
 * for queries of 4+ characters, a one-edit typo tolerance on the prefix ("nvida" -> NVDA). Pure and unit tested.
 */
export interface AliasEntry { symbol: string; name: string; terms: string[]; exchange: string; type: 'EQUITY' | 'INDEX' | 'CRYPTO' | 'FUTURE' | 'ETF' }

const E = 'EQUITY', I = 'INDEX', C = 'CRYPTO', F = 'FUTURE', T = 'ETF'
const a = (symbol: string, name: string, terms: string[], exchange: string, type: AliasEntry['type']): AliasEntry => ({ symbol, name, terms: terms.map((t) => t.toLowerCase()), exchange, type })

export const ALIASES: AliasEntry[] = [
  // US mega caps
  a('GOOGL', 'Alphabet Inc.', ['google', 'alphabet', 'googl', 'goog'], 'NASDAQ', E),
  a('NVDA', 'NVIDIA Corporation', ['nvidia', 'nvda'], 'NASDAQ', E),
  a('AAPL', 'Apple Inc.', ['apple', 'iphone'], 'NASDAQ', E),
  a('MSFT', 'Microsoft Corporation', ['microsoft', 'windows'], 'NASDAQ', E),
  a('AMZN', 'Amazon.com, Inc.', ['amazon', 'aws'], 'NASDAQ', E),
  a('META', 'Meta Platforms, Inc.', ['meta', 'facebook', 'instagram', 'fb'], 'NASDAQ', E),
  a('TSLA', 'Tesla, Inc.', ['tesla'], 'NASDAQ', E),
  a('AVGO', 'Broadcom Inc.', ['broadcom'], 'NASDAQ', E),
  a('AMD', 'Advanced Micro Devices', ['amd', 'advanced micro devices'], 'NASDAQ', E),
  a('PLTR', 'Palantir Technologies', ['palantir'], 'NASDAQ', E),
  a('NFLX', 'Netflix, Inc.', ['netflix'], 'NASDAQ', E),
  a('BRK-B', 'Berkshire Hathaway Inc.', ['berkshire', 'berkshire hathaway', 'buffett'], 'NYSE', E),
  a('JPM', 'JPMorgan Chase & Co.', ['jpmorgan', 'jp morgan', 'chase'], 'NYSE', E),
  a('TSM', 'Taiwan Semiconductor', ['tsmc', 'taiwan semiconductor', 'taiwan semi'], 'NYSE', E),
  a('INTC', 'Intel Corporation', ['intel'], 'NASDAQ', E),
  a('ORCL', 'Oracle Corporation', ['oracle'], 'NYSE', E),
  a('CRM', 'Salesforce, Inc.', ['salesforce'], 'NYSE', E),
  a('ADBE', 'Adobe Inc.', ['adobe'], 'NASDAQ', E),
  a('QCOM', 'Qualcomm Incorporated', ['qualcomm'], 'NASDAQ', E),
  a('MU', 'Micron Technology', ['micron'], 'NASDAQ', E),
  a('ASML', 'ASML Holding', ['asml'], 'NASDAQ', E),
  a('UBER', 'Uber Technologies', ['uber'], 'NYSE', E),
  a('COIN', 'Coinbase Global', ['coinbase'], 'NASDAQ', E),
  a('SHOP', 'Shopify Inc.', ['shopify'], 'NASDAQ', E),
  a('SNOW', 'Snowflake Inc.', ['snowflake'], 'NYSE', E),
  a('DIS', 'The Walt Disney Company', ['disney', 'walt disney'], 'NYSE', E),
  a('KO', 'The Coca-Cola Company', ['coca cola', 'coca-cola', 'coke'], 'NYSE', E),
  a('PEP', 'PepsiCo, Inc.', ['pepsi', 'pepsico'], 'NASDAQ', E),
  a('WMT', 'Walmart Inc.', ['walmart'], 'NYSE', E),
  a('COST', 'Costco Wholesale', ['costco'], 'NASDAQ', E),
  a('V', 'Visa Inc.', ['visa'], 'NYSE', E),
  a('MA', 'Mastercard Incorporated', ['mastercard'], 'NYSE', E),
  a('BAC', 'Bank of America', ['bank of america', 'bofa'], 'NYSE', E),
  a('GS', 'Goldman Sachs', ['goldman', 'goldman sachs'], 'NYSE', E),
  a('XOM', 'Exxon Mobil', ['exxon', 'exxonmobil'], 'NYSE', E),
  a('CVX', 'Chevron Corporation', ['chevron'], 'NYSE', E),
  a('LLY', 'Eli Lilly and Company', ['eli lilly', 'lilly'], 'NYSE', E),
  a('UNH', 'UnitedHealth Group', ['unitedhealth', 'united health'], 'NYSE', E),
  a('BA', 'The Boeing Company', ['boeing'], 'NYSE', E),
  // UK
  a('SHEL.L', 'Shell plc', ['shell'], 'LSE', E),
  a('AZN.L', 'AstraZeneca PLC', ['astrazeneca', 'astra zeneca'], 'LSE', E),
  a('HSBA.L', 'HSBC Holdings plc', ['hsbc'], 'LSE', E),
  a('BP.L', 'BP p.l.c.', ['bp', 'british petroleum'], 'LSE', E),
  a('ULVR.L', 'Unilever PLC', ['unilever'], 'LSE', E),
  a('GSK.L', 'GSK plc', ['gsk', 'glaxosmithkline', 'glaxo'], 'LSE', E),
  a('BARC.L', 'Barclays PLC', ['barclays'], 'LSE', E),
  a('LLOY.L', 'Lloyds Banking Group', ['lloyds'], 'LSE', E),
  a('RR.L', 'Rolls-Royce Holdings', ['rolls royce', 'rolls-royce'], 'LSE', E),
  // indices
  a('^GSPC', 'S&P 500', ['s&p', 's&p 500', 's&p500', 'sp500', 'spx', 'standard and poors', 'standard & poors'], 'INDEX', I),
  a('^NDX', 'Nasdaq 100', ['nasdaq', 'nasdaq 100', 'ndx'], 'INDEX', I),
  a('^IXIC', 'Nasdaq Composite', ['nasdaq composite', 'ixic'], 'INDEX', I),
  a('^DJI', 'Dow Jones Industrial Average', ['dow', 'dow jones', 'djia', 'dji'], 'INDEX', I),
  a('^RUT', 'Russell 2000', ['russell', 'russell 2000', 'rut'], 'INDEX', I),
  a('^FTSE', 'FTSE 100', ['ftse', 'ftse 100', 'footsie'], 'INDEX', I),
  a('^N225', 'Nikkei 225', ['nikkei', 'nikkei 225', 'n225'], 'INDEX', I),
  a('^GDAXI', 'DAX', ['dax', 'german dax'], 'INDEX', I),
  a('^VIX', 'CBOE Volatility Index', ['vix', 'volatility', 'fear index'], 'INDEX', I),
  // crypto
  a('BTC-USD', 'Bitcoin USD', ['bitcoin', 'btc'], 'CRYPTO', C),
  a('ETH-USD', 'Ethereum USD', ['ethereum', 'ether', 'eth'], 'CRYPTO', C),
  a('SOL-USD', 'Solana USD', ['solana', 'sol'], 'CRYPTO', C),
  // commodities / macro futures
  a('GC=F', 'Gold futures', ['gold', 'xau'], 'COMEX', F),
  a('SI=F', 'Silver futures', ['silver', 'xag'], 'COMEX', F),
  a('CL=F', 'Crude oil WTI futures', ['oil', 'wti', 'crude', 'crude oil'], 'NYMEX', F),
  a('NG=F', 'Natural gas futures', ['natural gas', 'nat gas'], 'NYMEX', F),
  a('ZN=F', '10-year T-note futures', ['10 year', '10y', 'treasury', '10-year', 'ten year'], 'CBOT', F),
  a('DX-Y.NYB', 'US Dollar Index', ['dollar', 'dxy', 'dollar index'], 'ICE', I),
  // popular ETFs
  a('SPY', 'SPDR S&P 500 ETF Trust', ['spy', 'spdr'], 'NYSE Arca', T),
  a('QQQ', 'Invesco QQQ Trust', ['qqq'], 'NASDAQ', T),
]

export interface AliasHit extends AliasEntry { score: number }

const norm = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim()

/** Levenshtein distance, capped (returns cap+1 when the distance exceeds it). */
export function editDistance(a: string, b: string, cap = 2): number {
  if (Math.abs(a.length - b.length) > cap) return cap + 1
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    let rowMin = i
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      rowMin = Math.min(rowMin, cur[j])
    }
    if (rowMin > cap) return cap + 1
    prev = cur
  }
  return prev[b.length]
}

/** Score one entry for a normalised query (0 = no match). */
export function scoreAlias(e: AliasEntry, q: string): number {
  if (!q) return 0
  const sym = e.symbol.toLowerCase().replace(/^\^/, '')
  let best = 0
  if (sym === q || e.symbol.toLowerCase() === q) best = 100
  for (const t of e.terms) {
    if (t === q) best = Math.max(best, 100)
    else if (t.startsWith(q)) best = Math.max(best, 80 - Math.min(10, (t.length - q.length) / 2))
    else if (t.split(/[\s-]+/).some((w) => w.startsWith(q))) best = Math.max(best, 62)
    else if (q.length >= 4) {
      // one-edit typo tolerance against the same-length prefix (and one char longer/shorter)
      for (const n of [q.length - 1, q.length, q.length + 1]) {
        if (n <= 0 || n > t.length) continue
        if (editDistance(t.slice(0, n), q, 1) <= 1) { best = Math.max(best, 48); break }
      }
    }
  }
  if (!best && (sym.startsWith(q) || e.symbol.toLowerCase().startsWith(q))) best = 70
  if (!best && e.name.toLowerCase().includes(q) && q.length >= 3) best = 40
  return best
}

/** Alias suggestions for `query`, best first. Empty query -> []. */
export function searchAliases(query: string, limit = 6): AliasHit[] {
  const q = norm(query)
  if (!q) return []
  const hits: AliasHit[] = []
  for (const e of ALIASES) {
    const score = scoreAlias(e, q)
    if (score > 0) hits.push({ ...e, score })
  }
  hits.sort((x, y) => y.score - x.score || x.symbol.length - y.symbol.length)
  return hits.slice(0, limit)
}

/** Exact name/ticker -> symbol ("Google" -> GOOGL). null when nothing matches exactly. */
export function resolveAlias(query: string): string | null {
  const q = norm(query)
  if (!q) return null
  for (const e of ALIASES) if (e.terms.includes(q)) return e.symbol
  return null
}

export interface SearchRow { symbol: string; name: string; exchange: string; type: string; from: 'alias' | 'remote' }
/** Merge alias hits (first, they are instant and curated) with remote results, de-duplicated by symbol. */
export function mergeResults(alias: AliasHit[], remote: { symbol: string; name: string; exchange: string; type: string }[], limit = 8): SearchRow[] {
  const seen = new Set<string>()
  const out: SearchRow[] = []
  for (const h of alias) { if (!seen.has(h.symbol)) { seen.add(h.symbol); out.push({ symbol: h.symbol, name: h.name, exchange: h.exchange, type: h.type, from: 'alias' }) } }
  for (const r of remote) { const s = r.symbol.toUpperCase(); if (!seen.has(s)) { seen.add(s); out.push({ symbol: s, name: r.name, exchange: r.exchange, type: r.type, from: 'remote' }) } }
  return out.slice(0, limit)
}

/* ---------- recent searches (localStorage `ov.recent`) ---------- */
export const RECENT_KEY = 'ov.recent'
export interface RecentItem { symbol: string; name: string }
/** Put `item` first, drop duplicates, cap at `max`. Pure. */
export function pushRecent(list: RecentItem[], item: RecentItem, max = 6): RecentItem[] {
  const s = item.symbol.toUpperCase()
  return [{ symbol: s, name: item.name }, ...list.filter((r) => r.symbol.toUpperCase() !== s)].slice(0, max)
}
export function loadRecent(): RecentItem[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as unknown
    return Array.isArray(v) ? v.filter((r): r is RecentItem => !!r && typeof (r as RecentItem).symbol === 'string').slice(0, 6) : []
  } catch { return [] }
}
export function saveRecent(item: RecentItem): void {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(pushRecent(loadRecent(), item))) } catch { /* ignore */ }
}
