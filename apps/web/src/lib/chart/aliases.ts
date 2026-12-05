/** Instant compare benchmarks: indices and sector ETFs. `symbol` is what the API understands. */
export interface Benchmark { symbol: string; name: string; group: 'Index' | 'Sector' }
export const BENCHMARKS: readonly Benchmark[] = [
  { symbol: '^GSPC', name: 'S&P 500', group: 'Index' },
  { symbol: '^IXIC', name: 'Nasdaq Composite', group: 'Index' },
  { symbol: '^FTSE', name: 'FTSE 100', group: 'Index' },
  { symbol: 'XLK', name: 'Technology', group: 'Sector' },
  { symbol: 'XLF', name: 'Financials', group: 'Sector' },
  { symbol: 'XLE', name: 'Energy', group: 'Sector' },
  { symbol: 'XLV', name: 'Health care', group: 'Sector' },
  { symbol: 'XLI', name: 'Industrials', group: 'Sector' },
  { symbol: 'SMH', name: 'Semiconductors', group: 'Sector' },
  { symbol: 'SOXX', name: 'Semiconductors (iShares)', group: 'Sector' },
]

const ALIASES: Record<string, string> = {
  SPX: '^GSPC', SP500: '^GSPC', 'S&P': '^GSPC', 'S&P500': '^GSPC', 'S&P 500': '^GSPC', GSPC: '^GSPC',
  NASDAQ: '^IXIC', COMP: '^IXIC', IXIC: '^IXIC', NDX: '^NDX', 'NASDAQ 100': '^NDX', NASDAQ100: '^NDX',
  DOW: '^DJI', DJIA: '^DJI', DJI: '^DJI', RUSSELL: '^RUT', RUT: '^RUT', R2000: '^RUT',
  FTSE: '^FTSE', UKX: '^FTSE', 'FTSE 100': '^FTSE', FTSE100: '^FTSE',
  DAX: '^GDAXI', NIKKEI: '^N225', N225: '^N225', VIX: '^VIX',
  BTC: 'BTC-USD', BITCOIN: 'BTC-USD', ETH: 'ETH-USD', ETHEREUM: 'ETH-USD',
  GOLD: 'GC=F', OIL: 'CL=F', WTI: 'CL=F',
}

/** Resolve free text typed into the compare box to an API symbol (aliases, case-insensitive; unknown input is upper-cased as-is). */
export function resolveSymbolAlias(input: string): string {
  const t = input.trim().toUpperCase().replace(/\s+/g, ' ')
  if (!t) return ''
  return ALIASES[t] ?? ALIASES[t.replace(/ /g, '')] ?? t
}

/** The alias target (with a readable name) when the text is a known alias such as "SPX" or "Nasdaq"; null for ordinary tickers. */
export function aliasMatch(input: string): { symbol: string; name: string } | null {
  const t = input.trim()
  if (!t) return null
  const symbol = resolveSymbolAlias(t)
  if (symbol === t.toUpperCase().replace(/\s+/g, ' ')) return null
  const name = BENCHMARKS.find((b) => b.symbol === symbol)?.name ?? ({ '^NDX': 'Nasdaq 100', '^DJI': 'Dow Jones', '^RUT': 'Russell 2000', '^GDAXI': 'DAX', '^N225': 'Nikkei 225', '^VIX': 'VIX', 'BTC-USD': 'Bitcoin', 'ETH-USD': 'Ethereum', 'GC=F': 'Gold futures', 'CL=F': 'WTI crude futures' } as Record<string, string>)[symbol] ?? symbol
  return { symbol, name }
}
