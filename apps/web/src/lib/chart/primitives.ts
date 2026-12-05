import type { IChartApiBase, IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesApi, ISeriesPrimitive, SeriesAttachedParameter, SeriesType, Time } from 'lightweight-charts'
import type { VolumeProfile } from '../indicators'
import type { TargetLine } from './priceTargets'

type DrawTarget = Parameters<IPrimitivePaneRenderer['draw']>[0]

/** Base: stores the attach parameter and exposes chart/series to the renderers. */
abstract class BasePrimitive implements ISeriesPrimitive<Time> {
  protected chart: IChartApiBase<Time> | null = null
  protected series: ISeriesApi<SeriesType, Time> | null = null
  private req: (() => void) | null = null
  private views: readonly IPrimitivePaneView[]
  constructor(order: 'bottom' | 'normal' | 'top', private render: (t: DrawTarget, chart: IChartApiBase<Time>, series: ISeriesApi<SeriesType, Time>) => void) {
    const renderer: IPrimitivePaneRenderer = { draw: (t) => { if (this.chart && this.series) this.render(t, this.chart, this.series) } }
    this.views = [{ zOrder: () => order, renderer: () => renderer }]
  }
  attached(p: SeriesAttachedParameter<Time>): void { this.chart = p.chart; this.series = p.series as ISeriesApi<SeriesType, Time>; this.req = p.requestUpdate }
  detached(): void { this.chart = null; this.series = null; this.req = null }
  paneViews(): readonly IPrimitivePaneView[] { return this.views }
  protected update(): void { this.req?.() }
}

export interface VpvrStyle { up: string; down: string; upVa: string; downVa: string; poc: string; text: string }

/**
 * Visible-range volume profile, drawn behind the candles and anchored to the right edge of the pane: translucent up/down
 * volume per price row (stronger inside the 70% value area) plus a dashed Point-of-Control line across the pane.
 * Rows are positioned with the attached series' price scale, so it follows zoom/pan/scale mode exactly.
 */
export class VpvrPrimitive extends BasePrimitive {
  private profile: VolumeProfile | null = null
  private style: VpvrStyle = { up: '#0a0', down: '#a00', upVa: '#0a0', downVa: '#a00', poc: '#888', text: '#888' }
  /** share of the pane width used by the longest row */
  widthFrac = 0.28
  constructor() {
    super('bottom', (t, _c, series) => t.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const d = this.profile
      if (!d) return
      const w = mediaSize.width
      const maxW = w * this.widthFrac
      const maxVol = d.bins.reduce((m, b) => Math.max(m, b.total), 0)
      if (!(maxVol > 0)) return
      const eps = (d.high - d.low) * 1e-9
      d.bins.forEach((b) => {
        const y1 = series.priceToCoordinate(b.hi), y2 = series.priceToCoordinate(b.lo)
        if (y1 == null || y2 == null) return
        const top = Math.min(y1, y2), h = Math.abs(y2 - y1)
        if (h <= 0) return
        const inVa = b.lo >= d.vaLow - eps && b.hi <= d.vaHigh + eps
        const gap = h > 4 ? 1 : 0
        const dw = (b.down / maxVol) * maxW, uw = (b.up / maxVol) * maxW
        ctx.fillStyle = inVa ? this.style.downVa : this.style.down
        if (dw > 0) ctx.fillRect(w - dw, top + gap / 2, dw, h - gap)
        ctx.fillStyle = inVa ? this.style.upVa : this.style.up
        if (uw > 0) ctx.fillRect(w - dw - uw, top + gap / 2, uw, h - gap)
      })
      const pb = d.bins[d.poc]
      const py = series.priceToCoordinate((pb.lo + pb.hi) / 2)
      if (py != null) {
        ctx.save()
        ctx.strokeStyle = this.style.poc; ctx.lineWidth = 1; ctx.setLineDash([4, 4]); ctx.globalAlpha = 0.85
        ctx.beginPath(); ctx.moveTo(0, Math.round(py) + 0.5); ctx.lineTo(w, Math.round(py) + 0.5); ctx.stroke()
        ctx.setLineDash([]); ctx.globalAlpha = 1
        ctx.fillStyle = this.style.text; ctx.font = '11px Inter, ui-sans-serif, system-ui, sans-serif'; ctx.textBaseline = 'bottom'; ctx.textAlign = 'right'
        ctx.fillText('POC', w - maxW - 6, py - 3)
        ctx.restore()
      }
    }))
  }
  setData(p: VolumeProfile | null): void { this.profile = p; this.update() }
  setStyle(s: VpvrStyle): void { this.style = s; this.update() }
}

export interface TargetsData {
  /** logical index of the last bar and its price (the fan's origin) */
  lastIdx: number
  lastPrice: number
  /** how many bar slots to the right of the last bar the fan ends at */
  horizonBars: number
  lines: TargetLine[]
}
export interface TargetsStyle { mean: string; edge: string; label: string; halo: string }

/**
 * Analyst price-target fan: dashed lines from the last close into the right-hand whitespace, ending at the Low / Mean / High
 * 12-month targets, each labelled with price and upside. Extends the autoscale range so the targets are always in view.
 */
export class TargetsPrimitive extends BasePrimitive {
  private data: TargetsData | null = null
  private style: TargetsStyle = { mean: '#08f', edge: '#888', label: '#ccc', halo: '#000' }
  constructor() {
    super('normal', (t, chart, series) => t.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const d = this.data
      if (!d || !d.lines.length) return
      const ts = chart.timeScale()
      const x0 = ts.logicalToCoordinate(d.lastIdx as never)
      const xe = ts.logicalToCoordinate((d.lastIdx + d.horizonBars) as never)
      const y0 = series.priceToCoordinate(d.lastPrice)
      if (x0 == null || xe == null || y0 == null) return
      const x1 = Math.min(xe, mediaSize.width - 6)
      if (x1 <= x0 + 8) return
      ctx.save()
      ctx.font = '11px Inter, ui-sans-serif, system-ui, sans-serif'; ctx.textAlign = 'right'; ctx.lineJoin = 'round'
      let prevY = -Infinity
      for (const l of [...d.lines].sort((a, b) => b.price - a.price)) {
        const y = series.priceToCoordinate(l.price)
        if (y == null) continue
        const col = l.kind === 'mean' ? this.style.mean : this.style.edge
        ctx.strokeStyle = col; ctx.lineWidth = l.kind === 'mean' ? 1.5 : 1; ctx.setLineDash([5, 4])
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y); ctx.stroke()
        ctx.setLineDash([])
        ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x1, y, 2.5, 0, Math.PI * 2); ctx.fill()
        // label sits above its line end; nudge down when it would collide with the one above
        let ly = y - 6
        if (ly - prevY < 13) ly = prevY + 13
        prevY = ly
        ctx.lineWidth = 3; ctx.strokeStyle = this.style.halo; ctx.strokeText(l.label, x1 - 4, ly)
        ctx.fillStyle = this.style.label; ctx.fillText(l.label, x1 - 4, ly)
      }
      ctx.restore()
    }))
  }
  setData(d: TargetsData | null): void { this.data = d; this.update() }
  setStyle(s: TargetsStyle): void { this.style = s; this.update() }
  autoscaleInfo() {
    const ls = this.data?.lines
    if (!ls?.length) return null
    return { priceRange: { minValue: Math.min(...ls.map((l) => l.price)), maxValue: Math.max(...ls.map((l) => l.price)) } }
  }
}
