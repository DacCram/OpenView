import { useEffect, useRef } from 'react'
import { AreaSeries, ColorType, createChart, CrosshairMode, LineStyle, type IChartApi, type IPriceLine, type ISeriesApi, type UTCTimestamp } from 'lightweight-charts'
import type { Candle } from '../lib/api'
import { useChartPalette, type ChartPalette } from '../lib/theme'

export interface HeroHover { price: number; time: number }

const FONT = 'Inter, ui-sans-serif, system-ui, sans-serif'
const withAlpha = (rgba: string, a: number): string => {
  // palette.up/down are hex; build an rgba for the area fill
  const m = /^#?([0-9a-f]{6})$/i.exec(rgba.trim())
  if (!m) return rgba
  const n = parseInt(m[1], 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}

function chartOptions(p: ChartPalette) {
  return {
    // transparent so the page canvas shows through in every theme (palette.bg is for panel-backed charts)
    layout: { background: { type: ColorType.Solid, color: 'rgba(0,0,0,0)' }, textColor: p.textMuted, fontFamily: FONT, fontSize: 11, attributionLogo: false },
    grid: { vertLines: { visible: false }, horzLines: { color: p.grid } },
    crosshair: {
      mode: CrosshairMode.Magnet,
      vertLine: { color: p.crosshair, width: 1 as const, style: LineStyle.Dashed, labelBackgroundColor: p.crosshairLabel },
      horzLine: { color: p.crosshair, width: 1 as const, style: LineStyle.Dashed, labelBackgroundColor: p.crosshairLabel },
    },
    rightPriceScale: { borderVisible: false, textColor: p.textMuted },
    timeScale: { borderVisible: false },
  }
}

/**
 * Editorial index chart: a single area series, no chrome. Colours come from `useChartPalette()` and are re-applied on theme
 * change without recreating the chart. `baseline` draws a dotted previous-close line (1D). `onHover` feeds the big price readout.
 */
export function HeroChart({ candles, intraday, baseline, onHover }: { candles: Candle[]; intraday: boolean; baseline?: number | null; onHover?: (h: HeroHover | null) => void }) {
  const el = useRef<HTMLDivElement>(null)
  const chart = useRef<IChartApi | null>(null)
  const series = useRef<ISeriesApi<'Area'> | null>(null)
  const line = useRef<IPriceLine | null>(null)
  const palette = useChartPalette()
  const hoverCb = useRef(onHover)
  hoverCb.current = onHover

  useEffect(() => {
    if (!el.current) return
    const c = createChart(el.current, {
      autoSize: true,
      ...chartOptions(palette),
      // top/bottom margins keep the first/last price-axis labels (centred on their tick) from being clipped by the pane edge
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.12, bottom: 0.1 } },
      timeScale: { borderVisible: false, rightOffset: 2 },
      handleScale: false, handleScroll: false,
    })
    chart.current = c
    series.current = c.addSeries(AreaSeries, { lineWidth: 2, priceLineVisible: false, crosshairMarkerRadius: 4 })
    c.subscribeCrosshairMove((p) => {
      const v = p.seriesData.get(series.current as ISeriesApi<'Area'>) as { value?: number } | undefined
      if (p.time == null || !v || v.value == null) hoverCb.current?.(null)
      else hoverCb.current?.({ price: v.value, time: p.time as number })
    })
    return () => { c.remove(); chart.current = null; series.current = null; line.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // theme: re-apply options + series colours on the live chart
  useEffect(() => {
    const c = chart.current, s = series.current
    if (!c || !s) return
    c.applyOptions(chartOptions(palette))
    const up = candles.length < 2 || candles[candles.length - 1].c >= candles[0].c
    const col = up ? palette.up : palette.down
    s.applyOptions({ lineColor: col, topColor: withAlpha(col, 0.2), bottomColor: withAlpha(col, 0), crosshairMarkerBackgroundColor: col, crosshairMarkerBorderColor: palette.bg })
  }, [palette, candles])

  useEffect(() => {
    const s = series.current
    if (!s || !candles.length) return
    s.setData(candles.map((k) => ({ time: k.t as UTCTimestamp, value: k.c })))
    chart.current?.applyOptions({ timeScale: { timeVisible: intraday, secondsVisible: false } })
    chart.current?.timeScale().fitContent()
  }, [candles, intraday])

  useEffect(() => {
    const s = series.current
    if (!s) return
    if (line.current) { s.removePriceLine(line.current); line.current = null }
    if (baseline != null && isFinite(baseline)) {
      line.current = s.createPriceLine({ price: baseline, color: palette.textMuted, lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false, title: '' })
    }
  }, [baseline, palette.textMuted, candles])

  // padding gives the axis labels breathing room at the top/bottom of the container
  return <div className="w-full h-full py-2.5" onPointerLeave={() => onHover?.(null)}><div ref={el} className="w-full h-full" /></div>
}
