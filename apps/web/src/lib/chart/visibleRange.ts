/** Map a logical range ({from,to} fractional bar indices) to clamped integer bar indices; null when there is no data or the range misses it. */
export function visibleIndexRange(logical: { from: number; to: number } | null | undefined, len: number): { from: number; to: number } | null {
  if (!logical || len <= 0 || !Number.isFinite(logical.from) || !Number.isFinite(logical.to)) return null
  const from = Math.max(0, Math.ceil(logical.from))
  const to = Math.min(len - 1, Math.floor(logical.to))
  return to >= from ? { from, to } : null
}

/** Index range to analyse: the last `lookback` bars when lookback > 0, else the visible range (or everything when unknown). */
export function analysisRange(logical: { from: number; to: number } | null | undefined, len: number, lookback = 0): { from: number; to: number } | null {
  if (len <= 0) return null
  if (lookback > 0) return { from: Math.max(0, len - Math.floor(lookback)), to: len - 1 }
  return visibleIndexRange(logical, len) ?? { from: 0, to: len - 1 }
}
