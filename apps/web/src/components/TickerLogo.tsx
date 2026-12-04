// STUB — design-system worker (A1) owns the real implementation. Keep this signature.
/** Full-bleed circular company logo. `src` = logoUrl(symbol, API_BASE); onError => deterministic SVG monogram. size in px. */
export function TickerLogo({ symbol, name, size = 32, className = '' }: { symbol: string; name?: string | null; size?: number; className?: string }) {
  void name
  return <span className={`inline-flex items-center justify-center rounded-full bg-white/10 text-[10px] ${className}`} style={{ width: size, height: size }}>{symbol.slice(0, 2)}</span>
}
