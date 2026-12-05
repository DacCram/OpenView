import { useCallback, useEffect, useState } from 'react'
import { isChartType, isIntervalId, type ChartInterval, type ChartType } from './chart/intervals'
import { isTzId, type TzId } from './chart/tz'

export type ScaleMode = 'normal' | 'percent' | 'log'
export type LayoutMode = '1x1' | '2x1'
export interface ChartPrefs {
  interval: ChartInterval
  ctype: ChartType
  scale: ScaleMode
  grid: boolean
  watermark: boolean
  /** Extended hours: request pre/after-market bars (intraday only) and show them dimmed. */
  extended: boolean
  /** Analyst price-target fan (needs /api/research targets). */
  targets: boolean
  /** Research panel under the chart. */
  research: boolean
  layout: LayoutMode
  crosshairSync: boolean
  tz: TzId
  pane2: { symbol: string; interval: ChartInterval }
}
export const DEFAULT_PREFS: ChartPrefs = {
  interval: '1d', ctype: 'candles', scale: 'normal', grid: true, watermark: false, extended: false, targets: false, research: false,
  layout: '1x1', crosshairSync: true, tz: 'America/New_York', pane2: { symbol: 'SPY', interval: '1d' },
}
const KEY = 'ov.chart.prefs.v2'

/** Validate/merge arbitrary stored JSON into a full ChartPrefs (also migrates v1 `ov.interval` / `ov.ctype`). */
export function normalizePrefs(raw: unknown, legacy?: { interval?: unknown; ctype?: unknown }): ChartPrefs {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const p2 = (r.pane2 && typeof r.pane2 === 'object' ? r.pane2 : {}) as Record<string, unknown>
  const iv = isIntervalId(r.interval) ? r.interval : isIntervalId(legacy?.interval) ? legacy!.interval as ChartInterval : DEFAULT_PREFS.interval
  const ct = isChartType(r.ctype) ? r.ctype : isChartType(legacy?.ctype) ? legacy!.ctype as ChartType : DEFAULT_PREFS.ctype
  return {
    interval: iv, ctype: ct,
    scale: r.scale === 'percent' || r.scale === 'log' || r.scale === 'normal' ? r.scale : DEFAULT_PREFS.scale,
    grid: typeof r.grid === 'boolean' ? r.grid : DEFAULT_PREFS.grid,
    watermark: typeof r.watermark === 'boolean' ? r.watermark : DEFAULT_PREFS.watermark,
    extended: typeof r.extended === 'boolean' ? r.extended : DEFAULT_PREFS.extended,
    targets: typeof r.targets === 'boolean' ? r.targets : DEFAULT_PREFS.targets,
    research: typeof r.research === 'boolean' ? r.research : DEFAULT_PREFS.research,
    layout: r.layout === '2x1' ? '2x1' : '1x1',
    crosshairSync: typeof r.crosshairSync === 'boolean' ? r.crosshairSync : DEFAULT_PREFS.crosshairSync,
    tz: isTzId(r.tz) ? r.tz : DEFAULT_PREFS.tz,
    pane2: {
      symbol: typeof p2.symbol === 'string' && p2.symbol ? p2.symbol.toUpperCase() : DEFAULT_PREFS.pane2.symbol,
      interval: isIntervalId(p2.interval) ? p2.interval : DEFAULT_PREFS.pane2.interval,
    },
  }
}

function load(): ChartPrefs {
  const get = (k: string): unknown => { try { const s = localStorage.getItem(k); return s ? JSON.parse(s) : undefined } catch { return undefined } }
  return normalizePrefs(get(KEY), { interval: get('ov.interval'), ctype: get('ov.ctype') })
}

/** Persisted chart preferences. `patch` shallow-merges and writes to localStorage. */
export function useChartPrefs(): [ChartPrefs, (p: Partial<ChartPrefs>) => void] {
  const [prefs, setPrefs] = useState<ChartPrefs>(load)
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(prefs)) } catch { /* quota/private mode */ } }, [prefs])
  const patch = useCallback((p: Partial<ChartPrefs>) => setPrefs((prev) => ({ ...prev, ...p })), [])
  return [prefs, patch]
}
