import { useEffect, useRef } from 'react'
import { AreaSeries, ColorType, createChart, CrosshairMode, HistogramSeries, LineStyle, type IChartApi, type IPriceLine, type ISeriesApi, type UTCTimestamp } from 'lightweight-charts'
import type { CandleV4 } from '../lib/apiV4'
import { useChartPalette, type ChartPalette } from '../lib/theme'
import { extBand } from './home/heroLogic'

export interface HeroHover { price: number; time: number }

const FONT = 'Inter, ui-sans-serif, system-ui, sans-serif'
const withAlpha = (c: string, a: number): string => {
  const m = /^#?([0-9a-f]{6})$/i.exec(c.trim())
  if (!m) return c
  const n = parseInt(m[1], 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}

function chartOptions(p: ChartPalette) {
  return {
    layout: { background: { type: ColorType.Solid, color: 'rgba(0,0,0,0)' }, textColor: p.textMuted, fontFamily: FONT, fontSize: 11, attributionLogo: false },
    grid: { vertLines: { visible: false }, horzLines: { color: p.grid } },
    crosshair: {
      mode: CrosshairMode.Magnet,
      vertLine: { color: p.crosshair, width: 1 as const, style: LineStyle.Solid, labelVisible: false },
      horzLine: { visible: false, labelVisible: false },
    },
    // no price axis: the 44px figures above the chart carry the numbers, so the plot runs edge to edge
    rightPriceScale: { visible: false, borderVisible: false, scaleMargins: { top: 0.1, bottom: 0.06 } },
    leftPriceScale: { visible: false },
    timeScale: { borderVisible: false, rightOffset: 0, fixLeftEdge: true, fixRightEdge: true, ticksVisible: false },
  }
}

/**
 * Bare, edge-to-edge area chart (no card, no price axis). Colour follows the period direction via `useChartPalette()`.
 * Extended-hours bars (`ext`) are shaded as a faint band. `baseline` draws a dotted previous-close line (1D). `onHover` feeds the big figures.
 */
export function HeroChart({ candles, intraday, baseline, onHover }: { candles: CandleV4[]; intraday: boolean; baseline?: number | null; onHover?: (h: HeroHover | null) => void }) {
  const el = useRef<HTMLDivElement>(null)
  const chart = useRef<IChartApi | null>(null)
  const series = useRef<ISeriesApi<'Area'> | null>(null)
  const band = useRef<ISeriesApi<'Histogram'> | null>(null)
  const line = useRef<IPriceLine | null>(null)
  const palette = useChartPalette()
  const hoverCb = useRef(onHover)
  hoverCb.current = onHover

  useEffect(() => {
    if (!el.current) return
    const c = createChart(el.current, { autoSize: true, ...chartOptions(palette), handleScale: false, handleScroll: false })
    chart.current = c
    // created first so it paints beneath the area
    band.current = c.addSeries(HistogramSeries, {
      priceScaleId: 'ext', priceLineVisible: false, lastValueVisible: false,
      autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 1 } }),
    })
    c.priceScale('ext').applyOptions({ scaleMargins: { top: 0, bottom: 0 }, visible: false })
    series.current = c.addSeries(AreaSeries, { lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerRadius: 4 })
    c.subscribeCrosshairMove((p) => {
      const v = p.seriesData.get(series.current as ISeriesApi<'Area'>) as { value?: number } | undefined
      if (p.time == null || !v || v.value == null) hoverCb.current?.(null)
      else hoverCb.current?.({ price: v.value, time: p.time as number })
    })
    // removal deferred: sibling effect cleanups touch the chart/series after this one, and doing so post-remove() throws "Object is disposed" from a rAF paint
    return () => { setTimeout(() => { try { c.remove() } catch { /* already gone */ } }, 0); chart.current = null; series.current = null; band.current = null; line.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const c = chart.current, s = series.current
    if (!c || !s) return
    c.applyOptions(chartOptions(palette))
    const up = candles.length < 2 || candles[candles.length - 1].c >= (baseline ?? candles[0].c)
    const col = up ? palette.up : palette.down
    s.applyOptions({ lineColor: col, topColor: withAlpha(col, 0.18), bottomColor: withAlpha(col, 0), crosshairMarkerBackgroundColor: col, crosshairMarkerBorderColor: palette.bg })
  }, [palette, candles, baseline])

  useEffect(() => {
    const s = series.current, b = band.current
    if (!s || !b) return
    s.setData(candles.map((k) => ({ time: k.t as UTCTimestamp, value: k.c })))
    b.setData(extBand(candles).map((x) => ({ time: x.time as UTCTimestamp, value: x.value, color: withAlpha(palette.text, 0.07) })))
    chart.current?.applyOptions({ timeScale: { timeVisible: intraday, secondsVisible: false } })
    chart.current?.timeScale().fitContent()
  }, [candles, intraday, palette.text])

  useEffect(() => {
    const s = series.current
    if (!s) return
    if (line.current) { s.removePriceLine(line.current); line.current = null }
    if (baseline != null && isFinite(baseline)) {
      line.current = s.createPriceLine({ price: baseline, color: palette.textMuted, lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false, title: '' })
    }
  }, [baseline, palette.textMuted, candles])

  return <div className="w-full h-full" onPointerLeave={() => onHover?.(null)}><div ref={el} className="w-full h-full" /></div>
}
