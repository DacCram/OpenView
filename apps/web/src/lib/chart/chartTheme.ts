import { useEffect, useRef, useState } from 'react'
import { ColorType, CrosshairMode, LineStyle, type DeepPartial, type ChartOptions, type IChartApi } from 'lightweight-charts'
import { THEMES, THEME_KEY, applyTheme, useChartPalette, DEFAULT_THEME, type ChartPalette, type ThemeId } from '../theme'
import type { ChartType } from './intervals'

/**
 * Pure palette -> lightweight-charts option helpers. Every canvas in the chart workspace derives its colours from here, and
 * ChartPane re-applies them with applyOptions on theme change (series objects are kept, so zoom + drawings survive).
 */

const TRANSPARENT = 'rgba(0,0,0,0)'

/** Re-colour a `#rgb`, `#rrggbb` or `rgb(a)(...)` colour with a new alpha. Unknown formats are returned unchanged. */
export function withAlpha(color: string, a: number): string {
  const al = Math.max(0, Math.min(1, a))
  const c = color.trim()
  let m = /^#([0-9a-f]{3})$/i.exec(c)
  if (m) { const [r, g, b] = m[1].split('').map((x) => parseInt(x + x, 16)); return `rgba(${r},${g},${b},${al})` }
  m = /^#([0-9a-f]{6})$/i.exec(c)
  if (m) { const n = parseInt(m[1], 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${al})` }
  const r = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(c)
  if (r) return `rgba(${r[1]},${r[2]},${r[3]},${al})`
  return color
}

/** True when the colour has zero alpha (Frost's chart background). */
export function isTransparent(color: string): boolean {
  const c = color.trim().toLowerCase()
  if (c === 'transparent') return true
  const m = /^rgba\(\s*[\d.]+[\s,]+[\d.]+[\s,]+[\d.]+[\s,/]+([\d.]+)\s*\)$/.exec(c)
  return !!m && parseFloat(m[1]) === 0
}

/** Page-level options: layout, grid, crosshair, axis borders. Does not touch visibility flags (grid toggle) or scale margins. */
export function chartOptionsFromPalette(p: ChartPalette): DeepPartial<ChartOptions> {
  return {
    layout: {
      background: { type: ColorType.Solid, color: isTransparent(p.bg) ? TRANSPARENT : p.bg },
      textColor: p.text,
      panes: { separatorColor: p.border, separatorHoverColor: withAlpha(p.accent, 0.35) },
    },
    grid: { vertLines: { color: p.grid }, horzLines: { color: p.grid } },
    crosshair: {
      mode: CrosshairMode.Normal,
      vertLine: { color: p.crosshair, labelBackgroundColor: p.crosshairLabel, style: LineStyle.Dashed },
      horzLine: { color: p.crosshair, labelBackgroundColor: p.crosshairLabel, style: LineStyle.Dashed },
    },
    rightPriceScale: { borderColor: p.border },
    leftPriceScale: { borderColor: p.border },
    timeScale: { borderColor: p.border },
  }
}

export function candleOptionsFromPalette(p: ChartPalette, hollow = false) {
  return {
    upColor: hollow ? TRANSPARENT : p.up, downColor: p.down,
    borderUpColor: p.up, borderDownColor: p.down, wickUpColor: p.upWick, wickDownColor: p.downWick, borderVisible: true,
  }
}
export function barOptionsFromPalette(p: ChartPalette) { return { upColor: p.up, downColor: p.down } }
export function lineOptionsFromPalette(p: ChartPalette) { return { color: p.line } }
export function areaOptionsFromPalette(p: ChartPalette) { return { lineColor: p.line, topColor: p.areaTop, bottomColor: p.areaBottom } }

/** Colour options for the main price series of a given chart type. */
export function mainSeriesOptions(ctype: ChartType, p: ChartPalette) {
  switch (ctype) {
    case 'area': return areaOptionsFromPalette(p)
    case 'line': return lineOptionsFromPalette(p)
    case 'bar': return barOptionsFromPalette(p)
    case 'hollow': return candleOptionsFromPalette(p, true)
    default: return candleOptionsFromPalette(p, false)
  }
}

/** Volume histogram bar colour. */
export const volumeColor = (p: ChartPalette, up: boolean): string => (up ? p.volUp : p.volDown)
/** MACD histogram bar colour (stronger than volume). */
export const histColor = (p: ChartPalette, positive: boolean): string => withAlpha(positive ? p.up : p.down, 0.6)
/** Supertrend line segment colour. */
export const trendColor = (p: ChartPalette, up: boolean): string => (up ? p.up : p.down)
/** RSI overbought/oversold guide lines. */
export const guideColors = (p: ChartPalette) => ({ over: withAlpha(p.down, 0.55), under: withAlpha(p.up, 0.55) })
/** Alert price lines. */
export const alertColor = (p: ChartPalette): string => p.series[0] ?? p.accent

// ---------------------------------------------------------------- indicator + compare colours
/** Legacy (v2, obsidian-tuned) default colour per indicator kind -> index into palette.series. */
const DEFAULT_SLOT: Record<string, { hex: string; slot: number }> = {
  sma: { hex: '#FFB84D', slot: 0 }, ema: { hex: '#38E1FF', slot: 1 }, bb: { hex: '#B388FF', slot: 2 }, vwap: { hex: '#FF80AB', slot: 4 },
  supertrend: { hex: '#00E676', slot: 1 }, volume: { hex: '#FFD54F', slot: 5 }, rsi: { hex: '#B388FF', slot: 2 }, macd: { hex: '#38E1FF', slot: 1 }, atr: { hex: '#FFB84D', slot: 0 },
  vwma: { hex: '#2DD4BF', slot: 3 }, vpvr: { hex: '#8FA3B8', slot: 5 }, autofib: { hex: '#FFB84D', slot: 0 },
}
const norm = (c: string) => c.trim().toLowerCase()

/** True when `color` is one of the stock per-kind defaults (not a user choice) -> it follows the theme. */
export const isDefaultIndicatorColor = (kind: string, color: string): boolean => DEFAULT_SLOT[kind] != null && norm(DEFAULT_SLOT[kind].hex) === norm(color)

/** Effective colour of an indicator instance: stock defaults adopt `palette.series`, user-picked colours are kept. */
export function indicatorColor(kind: string, stored: string, p: ChartPalette): string {
  const d = DEFAULT_SLOT[kind]
  if (d && norm(d.hex) === norm(stored)) return p.series[d.slot % p.series.length] ?? stored
  return stored
}
/** Secondary line colour (MACD signal). */
export const signalColor = (p: ChartPalette): string => p.series[0] ?? p.accent
/** Compare overlays: start after the slots the default indicators use. */
const COMPARE_SLOTS = [3, 4, 5, 2, 0]
export const compareColorFor = (p: ChartPalette, i: number): string => p.series[COMPARE_SLOTS[i % COMPARE_SLOTS.length] % p.series.length] ?? p.accent

// ---------------------------------------------------------------- React glue
const domTheme = (): ThemeId => {
  const v = typeof document !== 'undefined' ? (document.documentElement.dataset.theme as ThemeId | undefined) : undefined
  return v && v in THEMES ? v : DEFAULT_THEME
}

/**
 * Palette of the active theme. Uses ThemeProvider when mounted; otherwise (tests, isolated mounts) follows
 * `<html data-theme>` so the chart never crashes and still re-themes live.
 */
export function useThemePalette(): ChartPalette {
  let ctx: ChartPalette | null = null
  try { ctx = useChartPalette() } catch { ctx = null }
  const [dom, setDom] = useState<ThemeId>(domTheme)
  const have = ctx != null
  useEffect(() => {
    if (have || typeof MutationObserver === 'undefined') return
    const mo = new MutationObserver(() => setDom(domTheme()))
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    setDom(domTheme())
    return () => mo.disconnect()
  }, [have])
  return ctx ?? THEMES[dom].chart
}

/**
 * Re-apply chart-level options whenever the palette changes (no re-creation). `extra` lets the caller push additional
 * palette-derived options in the same call. Safe against disposed charts.
 */
export function usePaletteApply(chart: IChartApi | null, p: ChartPalette, extra?: (p: ChartPalette) => DeepPartial<ChartOptions>): void {
  const extraRef = useRef(extra); extraRef.current = extra
  useEffect(() => {
    if (!chart) return
    try { chart.applyOptions({ ...chartOptionsFromPalette(p), ...(extraRef.current?.(p) ?? {}) }) } catch { /* disposed */ }
  }, [chart, p])
}

/** DEV-only helper for verification scripts: `window.__ovSetTheme('paper')`. Works with or without ThemeProvider. */
export function installDevThemeSwitcher(): void {
  if (!import.meta.env.DEV || typeof window === 'undefined') return
  const g = window as unknown as { __ovSetTheme?: (id: ThemeId) => void }
  if (g.__ovSetTheme) return
  g.__ovSetTheme = (id) => {
    try { localStorage.setItem(THEME_KEY, id) } catch { /* ignore */ }
    applyTheme(id)
    window.dispatchEvent(new StorageEvent('storage', { key: THEME_KEY, newValue: id }))
  }
}

// ---------------------------------------------------------------- extended-hours shading + overlays
/** Opacity of pre/after-market bars relative to regular-session bars. */
export const EXT_ALPHA = 0.38
/** Per-point colours for an extended-hours bar (dimmed twin of the regular colours). Hollow candles keep a transparent body. */
export function extBarColors(p: ChartPalette, up: boolean, hollow = false) {
  const base = up ? p.up : p.down
  return { color: hollow && up ? TRANSPARENT : withAlpha(base, EXT_ALPHA), borderColor: withAlpha(base, EXT_ALPHA), wickColor: withAlpha(up ? p.upWick : p.downWick, EXT_ALPHA) }
}
/** Volume profile (VPVR) fills: translucent up/down volume, stronger inside the value area. */
export const vpvrColors = (p: ChartPalette, accent: string) => ({
  up: withAlpha(p.up, 0.34), down: withAlpha(p.down, 0.34), upVa: withAlpha(p.up, 0.55), downVa: withAlpha(p.down, 0.55), poc: accent,
})
/** Analyst price-target fan: mean in accent, low/high in muted text. */
export const targetColors = (p: ChartPalette) => ({ mean: p.accent, edge: p.textMuted, label: p.text })
