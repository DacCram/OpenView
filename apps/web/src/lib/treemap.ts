// Squarified treemap (Bruls, Huizing, van Wijk) + sector-grouped layout + diverging colour steps. Pure, unit-tested.

export interface Rect { x: number; y: number; w: number; h: number }
export interface TreeItem<T = unknown> { id: string; value: number; data?: T }
export interface Placed<T = unknown> extends Rect { id: string; value: number; data?: T }

const worst = (row: number[], side: number): number => {
  const s = row.reduce((a, b) => a + b, 0)
  if (s <= 0 || side <= 0) return Infinity
  const mx = Math.max(...row), mn = Math.min(...row)
  return Math.max((side * side * mx) / (s * s), (s * s) / (side * side * mn))
}

/** Lay `items` (area proportional to `value`) into `rect`. Items with value <= 0 / non-finite are dropped. Largest first. */
export function squarify<T = unknown>(items: TreeItem<T>[], rect: Rect): Placed<T>[] {
  const src = items.filter((i) => isFinite(i.value) && i.value > 0).sort((a, b) => b.value - a.value)
  const total = src.reduce((a, i) => a + i.value, 0)
  if (!src.length || rect.w <= 0 || rect.h <= 0 || total <= 0) return []
  const scale = (rect.w * rect.h) / total
  const areas = src.map((i) => i.value * scale)
  const out: Placed<T>[] = []
  let { x, y, w, h } = rect
  let start = 0
  while (start < src.length) {
    const side = Math.min(w, h)
    let end = start + 1
    let row = [areas[start]]
    while (end < src.length && worst([...row, areas[end]], side) <= worst(row, side)) { row.push(areas[end]); end++ }
    const sum = row.reduce((a, b) => a + b, 0)
    if (w >= h) {
      // lay the row as a column on the left
      const cw = sum / h
      let cy = y
      row.forEach((a, k) => { const ch = a / cw; const it = src[start + k]; out.push({ id: it.id, value: it.value, data: it.data, x, y: cy, w: cw, h: ch }); cy += ch })
      x += cw; w -= cw
    } else {
      const rh = sum / w
      let cx = x
      row.forEach((a, k) => { const cw = a / rh; const it = src[start + k]; out.push({ id: it.id, value: it.value, data: it.data, x: cx, y, w: cw, h: rh }); cx += cw })
      y += rh; h -= rh
    }
    start = end
    row = []
    if (w <= 1e-9 || h <= 1e-9) break
  }
  return out
}

export interface SectorTile<T> { name: string; rect: Rect; inner: Rect; value: number; tiles: Placed<T>[] }
export interface SectorInput<T> { id: string; sector: string | null | undefined; value: number | null | undefined; data: T }

/** Group by sector (null => "Other"), place sectors by total value, then tiles inside each sector (below a header strip). */
export function layoutSectors<T>(rows: SectorInput<T>[], rect: Rect, opts: { header?: number; gap?: number } = {}): SectorTile<T>[] {
  const header = opts.header ?? 16, gap = opts.gap ?? 2
  const groups = new Map<string, SectorInput<T>[]>()
  for (const r of rows) {
    if (r.value == null || !isFinite(r.value) || r.value <= 0) continue
    const k = r.sector?.trim() || 'Other'
    ;(groups.get(k) ?? groups.set(k, []).get(k)!).push(r)
  }
  const sectorItems: TreeItem<string>[] = [...groups.entries()].map(([name, g]) => ({ id: name, value: g.reduce((a, r) => a + (r.value as number), 0), data: name }))
  return squarify(sectorItems, rect).map((s) => {
    const g = groups.get(s.id)!
    const rr: Rect = { x: s.x, y: s.y, w: s.w, h: s.h }
    const hh = s.h > header * 2.2 && s.w > 48 ? header : 0
    const inner: Rect = { x: s.x + gap / 2, y: s.y + hh + gap / 2, w: Math.max(0, s.w - gap), h: Math.max(0, s.h - hh - gap) }
    const tiles = squarify(g.map((r) => ({ id: r.id, value: r.value as number, data: r.data })), inner)
    return { name: s.id, rect: rr, inner, value: s.value, tiles }
  })
}

export interface HeatStep { sign: -1 | 0 | 1; level: 0 | 1 | 2 | 3 | 4 | 5 }
const STEPS = [0.5, 1, 2, 3.5]
/** Diverging scale for a daily % change: sign + intensity level 1..5 (level 0 = neutral band |chg| < .1). */
export function heatStep(changePct: number | null | undefined, scale = 1): HeatStep {
  if (changePct == null || !isFinite(changePct) || Math.abs(changePct) < 0.1 * scale) return { sign: 0, level: 0 }
  const a = Math.abs(changePct) / scale
  const level = (1 + STEPS.filter((t) => a >= t).length) as HeatStep['level']
  return { sign: changePct > 0 ? 1 : -1, level }
}
const ALPHA = [0.1, 0.2, 0.34, 0.5, 0.68, 0.86]
/** CSS fill for a tile from theme gain/loss vars (neutral = ink at low alpha). */
export function heatFill(changePct: number | null | undefined, scale = 1): { background: string; strong: boolean } {
  const { sign, level } = heatStep(changePct, scale)
  if (sign === 0) return { background: 'rgb(var(--ink) / .09)', strong: false }
  return { background: `rgb(var(${sign > 0 ? '--gain' : '--loss'}) / ${ALPHA[level]})`, strong: level >= 4 }
}

/** Colour-scale multiplier per heatmap period: a month moves ~4x a day, so the same ramp would saturate. */
export const HEAT_SCALE: Record<'1d' | '1w' | '1m' | 'ytd', number> = { '1d': 1, '1w': 2, '1m': 4, ytd: 8 }
