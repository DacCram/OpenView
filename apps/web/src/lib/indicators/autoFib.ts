import type { Bar } from './index'

export const FIB_RATIOS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const

export interface FibLevel { ratio: number; price: number }
export interface AutoFib {
  /** 'up': the swing low came first (retracements measured down from the high); 'down': the swing high came first */
  direction: 'up' | 'down'
  swingHigh: { index: number; price: number }
  swingLow: { index: number; price: number }
  /** ratio 0 = the end of the swing (most recent extreme), 1 = its start */
  levels: FibLevel[]
}

/**
 * Highest high / lowest low of bars[from..to] (inclusive, clamped; non-finite bars skipped; the earliest extreme wins on ties).
 * Returns null when fewer than 2 valid bars or the swing has no height.
 */
export function findSwing(bars: Bar[], from = 0, to = bars.length - 1): { high: { index: number; price: number }; low: { index: number; price: number } } | null {
  const a = Math.max(0, Math.floor(from)), b = Math.min(bars.length - 1, Math.ceil(to))
  let hi = -Infinity, lo = Infinity, hiI = -1, loI = -1, count = 0
  for (let i = a; i <= b; i++) {
    const x = bars[i]
    if (!Number.isFinite(x.h) || !Number.isFinite(x.l)) continue
    count++
    if (x.h > hi) { hi = x.h; hiI = i }
    if (x.l < lo) { lo = x.l; loI = i }
  }
  if (count < 2 || hiI < 0 || loI < 0 || !(hi > lo)) return null
  return { high: { index: hiI, price: hi }, low: { index: loI, price: lo } }
}

/** Fibonacci retracement levels for a swing. Level price = end - (end - start) * ratio, so 0 sits at the latest extreme and 1 at the origin. */
export function fibLevels(high: number, low: number, direction: 'up' | 'down', ratios: readonly number[] = FIB_RATIOS): FibLevel[] {
  const start = direction === 'up' ? low : high
  const end = direction === 'up' ? high : low
  return ratios.map((ratio) => ({ ratio, price: end - (end - start) * ratio }))
}

/** Auto Fibonacci retracement over bars[from..to]. */
export function autoFib(bars: Bar[], from = 0, to = bars.length - 1): AutoFib | null {
  const s = findSwing(bars, from, to)
  if (!s) return null
  const direction = s.low.index < s.high.index ? 'up' : 'down'
  return { direction, swingHigh: s.high, swingLow: s.low, levels: fibLevels(s.high.price, s.low.price, direction) }
}
