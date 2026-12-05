import type { Bar } from './index'

export interface VolumeBin {
  /** price range of the row: [lo, hi) (last row is closed on top) */
  lo: number
  hi: number
  /** volume of bars that closed up (c >= o) / down, apportioned by price overlap */
  up: number
  down: number
  total: number
}
export interface VolumeProfile {
  bins: VolumeBin[]
  /** index into `bins` of the Point of Control (most volume; ties resolve to the row closest to the middle of the range) */
  poc: number
  /** price edges of the value area (contiguous rows around the POC holding >= valueAreaPct of the volume) */
  vaLow: number
  vaHigh: number
  low: number
  high: number
  totalVolume: number
}

/**
 * Visible-range volume profile (VPVR) over bars[from..to] (inclusive indices, clamped).
 * Each bar's volume is spread over the rows its [low, high] range overlaps, proportionally to the overlap
 * (a zero-range bar lands entirely in the row containing its price). Up/down split uses the bar's close vs open.
 * Value area follows the usual rule: start at the POC and repeatedly add the pair of rows above or below that holds more volume
 * until `valueAreaPct` % of the total is covered. Returns null when there is no volume or no valid bars.
 */
export function volumeProfile(bars: Bar[], from = 0, to = bars.length - 1, rows = 24, valueAreaPct = 70): VolumeProfile | null {
  const n = Math.max(1, Math.min(400, Math.floor(rows)))
  const a = Math.max(0, Math.floor(from)), b = Math.min(bars.length - 1, Math.ceil(to))
  if (!(b >= a)) return null
  const slice: Bar[] = []
  let lo = Infinity, hi = -Infinity
  for (let i = a; i <= b; i++) {
    const x = bars[i]
    if (![x.h, x.l, x.o, x.c, x.v].every(Number.isFinite) || x.v < 0) continue
    slice.push(x)
    if (x.l < lo) lo = x.l
    if (x.h > hi) hi = x.h
  }
  if (!slice.length) return null
  const flat = !(hi > lo)
  const step = flat ? 1 : (hi - lo) / n
  const bins: VolumeBin[] = Array.from({ length: flat ? 1 : n }, (_, i) => ({ lo: lo + i * step, hi: lo + (i + 1) * step, up: 0, down: 0, total: 0 }))
  const last = bins.length - 1
  const rowOf = (p: number) => Math.max(0, Math.min(last, Math.floor((p - lo) / step)))
  for (const x of slice) {
    const up = x.c >= x.o
    const add = (i: number, vol: number) => { if (up) bins[i].up += vol; else bins[i].down += vol }
    if (flat || !(x.h > x.l)) { add(flat ? 0 : rowOf(x.c), x.v); continue }
    const r0 = rowOf(x.l), r1 = rowOf(x.h)
    const span = x.h - x.l
    for (let i = r0; i <= r1; i++) {
      const ov = Math.min(x.h, bins[i].hi) - Math.max(x.l, bins[i].lo)
      if (ov > 0) add(i, (x.v * ov) / span)
    }
  }
  let total = 0
  for (const bin of bins) { bin.total = bin.up + bin.down; total += bin.total }
  if (!(total > 0)) return null

  const mid = (lo + hi) / 2
  let poc = 0
  for (let i = 1; i < bins.length; i++) {
    const d = (k: number) => Math.abs((bins[k].lo + bins[k].hi) / 2 - mid)
    if (bins[i].total > bins[poc].total || (bins[i].total === bins[poc].total && d(i) < d(poc))) poc = i
  }

  const target = (Math.max(1, Math.min(100, valueAreaPct)) / 100) * total
  let vl = poc, vh = poc, covered = bins[poc].total
  while (covered < target && (vl > 0 || vh < last)) {
    const up2 = vh + 1 <= last ? bins[vh + 1].total + (vh + 2 <= last ? bins[vh + 2].total : 0) : -1
    const dn2 = vl - 1 >= 0 ? bins[vl - 1].total + (vl - 2 >= 0 ? bins[vl - 2].total : 0) : -1
    if (up2 >= dn2 && up2 >= 0) { const k = Math.min(2, last - vh); for (let j = 1; j <= k; j++) covered += bins[vh + j].total; vh += k }
    else if (dn2 >= 0) { const k = Math.min(2, vl); for (let j = 1; j <= k; j++) covered += bins[vl - j].total; vl -= k }
    else break
  }
  return { bins, poc, vaLow: bins[vl].lo, vaHigh: bins[vh].hi, low: lo, high: hi, totalVolume: total }
}
