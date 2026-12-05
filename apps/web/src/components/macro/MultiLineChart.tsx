import { useEffect, useMemo, useRef, useState } from 'react'
import { ColorType, createChart, CrosshairMode, LineSeries, LineStyle, type IChartApi, type ISeriesApi, type UTCTimestamp } from 'lightweight-charts'
import { useChartPalette } from '../../lib/theme'

export interface LineSpec { id: string; label: string; color: string; data: { time: number; value: number }[]; dashed?: boolean; width?: 1 | 2 | 3 }

const FONT = 'Inter, ui-sans-serif, system-ui, sans-serif'
const fmtDate = (t: number): string => new Date(t * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

/**
 * Theme-aware lightweight-charts v5 multi-line chart with a quiet text legend (latest value, or the values under the crosshair).
 * Used for the portfolio-vs-benchmark chart (percent) and the credit-spread history (bps).
 */
export function MultiLineChart({ series, format, height = 280, zeroLine = false, ariaLabel }: {
  series: LineSpec[]; format: (v: number) => string; height?: number; zeroLine?: boolean; ariaLabel: string
}) {
  const el = useRef<HTMLDivElement>(null)
  const chart = useRef<IChartApi | null>(null)
  const refs = useRef<Map<string, ISeriesApi<'Line'>>>(new Map())
  const palette = useChartPalette()
  const fmtRef = useRef(format)
  fmtRef.current = format
  const [hover, setHover] = useState<{ time: number; values: Record<string, number> } | null>(null)
  const idKey = series.map((s) => s.id).join('|')

  useEffect(() => {
    if (!el.current) return
    const c = createChart(el.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'rgba(0,0,0,0)' }, textColor: palette.textMuted, fontFamily: FONT, fontSize: 11, attributionLogo: false },
      grid: { vertLines: { visible: false }, horzLines: { color: palette.grid } },
      crosshair: {
        mode: CrosshairMode.Magnet,
        vertLine: { color: palette.crosshair, width: 1, style: LineStyle.Dashed, labelBackgroundColor: palette.crosshairLabel },
        horzLine: { color: palette.crosshair, width: 1, style: LineStyle.Dashed, labelBackgroundColor: palette.crosshairLabel },
      },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.1, bottom: 0.08 } },
      timeScale: { borderVisible: false, rightOffset: 2, fixLeftEdge: true, fixRightEdge: true },
      handleScale: false, handleScroll: false,
      localization: { priceFormatter: (v: number) => fmtRef.current(v) },
    })
    chart.current = c
    c.subscribeCrosshairMove((p) => {
      if (p.time == null || !p.seriesData.size) { setHover(null); return }
      const values: Record<string, number> = {}
      refs.current.forEach((s, id) => { const d = p.seriesData.get(s) as { value?: number } | undefined; if (d?.value != null) values[id] = d.value })
      setHover({ time: p.time as number, values })
    })
    // removal deferred: sibling effect cleanups touch the chart/series after this one, and doing so post-remove() throws "Object is disposed" from a rAF paint
    return () => { setTimeout(() => { try { c.remove() } catch { /* already gone */ } }, 0); chart.current = null; refs.current.clear() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // theme
  useEffect(() => {
    chart.current?.applyOptions({
      layout: { textColor: palette.textMuted },
      grid: { horzLines: { color: palette.grid } },
      crosshair: { vertLine: { color: palette.crosshair, labelBackgroundColor: palette.crosshairLabel }, horzLine: { color: palette.crosshair, labelBackgroundColor: palette.crosshairLabel } },
    })
  }, [palette])

  // series set (rebuilt when the ids change), then data + styling
  useEffect(() => {
    const c = chart.current
    if (!c) return
    for (const [id, s] of refs.current) { if (!series.some((x) => x.id === id)) { c.removeSeries(s); refs.current.delete(id) } }
    series.forEach((spec, i) => {
      let s = refs.current.get(spec.id)
      if (!s) { s = c.addSeries(LineSeries, { priceLineVisible: false, lastValueVisible: false, crosshairMarkerRadius: 3 }); refs.current.set(spec.id, s) }
      s.applyOptions({ color: spec.color, lineWidth: spec.width ?? (i === 0 ? 2 : 1.5) as 1 | 2, lineStyle: spec.dashed ? LineStyle.Dashed : LineStyle.Solid, crosshairMarkerBackgroundColor: spec.color })
      s.setData(spec.data.map((d) => ({ time: d.time as UTCTimestamp, value: d.value })))
    })
    c.timeScale().fitContent()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idKey, series])

  useEffect(() => {
    const first = refs.current.get(series[0]?.id ?? '')
    if (!first) return
    const line = zeroLine ? first.createPriceLine({ price: 0, color: palette.textMuted, lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false, title: '' }) : null
    return () => { if (line) try { first.removePriceLine(line) } catch { /* series already removed */ } }
  }, [zeroLine, idKey, palette.textMuted, series])

  const latest = useMemo(() => {
    const o: Record<string, number> = {}
    for (const s of series) if (s.data.length) o[s.id] = s.data[s.data.length - 1].value
    return o
  }, [series])
  const shown = hover?.values ?? latest
  const when = hover ? fmtDate(hover.time) : series.find((s) => s.data.length)?.data.length ? `Latest ${fmtDate(series.find((s) => s.data.length)!.data.slice(-1)[0].time)}` : ''

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1 pb-2 text-t12" aria-live="off">
        {series.map((s) => (
          <span key={s.id} className="inline-flex items-baseline gap-1.5">
            <i aria-hidden className="inline-block h-[2px] w-3 self-center" style={{ background: s.color, opacity: s.dashed ? 0.7 : 1 }} />
            <span className="text-ink-2">{s.label}</span>
            <span className="num text-ink">{shown[s.id] != null ? format(shown[s.id]) : '—'}</span>
          </span>
        ))}
        <span className="ml-auto text-t11 text-ink-3 num">{when}</span>
      </div>
      <div ref={el} role="img" aria-label={ariaLabel} className="w-full" style={{ height }} onPointerLeave={() => setHover(null)} />
    </div>
  )
}
