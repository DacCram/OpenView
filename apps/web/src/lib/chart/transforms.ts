import type { Bar } from '../indicators'

/**
 * Heikin-Ashi transform (pure). Generic so extra per-bar fields (e.g. `ext` for extended-hours bars) survive.
 * HA close = mean(o,h,l,c); HA open = mean of the previous HA open/close (first bar: mean(o,c));
 * HA high/low bound the real high/low and the HA open/close.
 */
export function heikinAshi<T extends Bar>(bars: T[]): T[] {
  const out: T[] = []
  bars.forEach((b, i) => {
    const c = (b.o + b.h + b.l + b.c) / 4
    const o = i === 0 ? (b.o + b.c) / 2 : (out[i - 1].o + out[i - 1].c) / 2
    out.push({ ...b, o, c, h: Math.max(b.h, o, c), l: Math.min(b.l, o, c) })
  })
  return out
}
