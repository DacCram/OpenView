export const fmtPrice = (n: number | null | undefined, digits?: number): string => {
  if (n == null || !isFinite(n)) return '—'
  const d = digits ?? (Math.abs(n) >= 1000 ? 2 : Math.abs(n) >= 1 ? 2 : 4)
  return n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })
}
export const fmtPct = (n: number | null | undefined, sign = true): string => {
  if (n == null || !isFinite(n)) return '—'
  return `${sign && n > 0 ? '+' : ''}${n.toFixed(2)}%`
}
export const fmtSigned = (n: number | null | undefined, digits = 2): string => {
  if (n == null || !isFinite(n)) return '—'
  return `${n > 0 ? '+' : ''}${n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`
}
export const fmtCompact = (n: number | null | undefined): string => {
  if (n == null || !isFinite(n)) return '—'
  const a = Math.abs(n)
  if (a >= 1e12) return (n / 1e12).toFixed(2) + 'T'
  if (a >= 1e9) return (n / 1e9).toFixed(2) + 'B'
  if (a >= 1e6) return (n / 1e6).toFixed(2) + 'M'
  if (a >= 1e3) return (n / 1e3).toFixed(1) + 'K'
  return n.toFixed(0)
}
export const fmtNum = (n: number | null | undefined, d = 1): string => (n == null || !isFinite(n) ? '—' : n.toFixed(d))
export const dirClass = (n: number | null | undefined): string => (n == null || n === 0 ? 'text-white/60' : n > 0 ? 'text-gain' : 'text-loss')
export function timeAgo(ts: number): string {
  const s = Math.max(0, Math.floor(Date.now() / 1000 - ts))
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}
export const initials = (s: string): string => s.replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase() || '?'
export const symLabel = (s: string): string => s.replace(/^\^/, '').replace('-USD', '').replace('.NYB', '')
