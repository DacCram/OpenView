import { useEffect, useRef } from 'react'
import { AreaSeries, ColorType, createChart, CrosshairMode, type IChartApi, type ISeriesApi, type UTCTimestamp } from 'lightweight-charts'
import type { Candle } from '../lib/api'

export function HeroChart({ candles, intraday }: { candles: Candle[]; intraday: boolean }) {
  const el = useRef<HTMLDivElement>(null)
  const chart = useRef<IChartApi | null>(null)
  const series = useRef<ISeriesApi<'Area'> | null>(null)

  useEffect(() => {
    if (!el.current) return
    const c = createChart(el.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: 'rgba(232,238,246,.5)', fontFamily: 'Inter', attributionLogo: false },
      grid: { vertLines: { visible: false }, horzLines: { color: 'rgba(255,255,255,.04)' } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false },
      crosshair: { mode: CrosshairMode.Magnet },
      handleScale: false, handleScroll: false,
    })
    chart.current = c
    series.current = c.addSeries(AreaSeries, { lineWidth: 2, priceLineVisible: false })
    return () => { c.remove(); chart.current = null; series.current = null }
  }, [])

  useEffect(() => {
    const s = series.current
    if (!s || !candles.length) return
    const up = candles[candles.length - 1].c >= candles[0].c
    const col = up ? '#00E676' : '#FF4D5E'
    s.applyOptions({ lineColor: col, topColor: up ? 'rgba(0,230,118,.30)' : 'rgba(255,77,94,.30)', bottomColor: 'rgba(0,0,0,0)' })
    s.setData(candles.map((k) => ({ time: k.t as UTCTimestamp, value: k.c })))
    chart.current?.applyOptions({ timeScale: { timeVisible: intraday } })
    chart.current?.timeScale().fitContent()
  }, [candles, intraday])

  return <div ref={el} className="w-full h-full" />
}
