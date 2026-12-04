import { useSyncExternalStore } from 'react'

/** Object Tree bridge: the chart (indicators) and the drawings hook register here; the right panel reads it. */
export interface TreeItem { id: string; label: string; visible: boolean }
export interface ChartTree {
  symbol: string | null
  indicators: TreeItem[]
  drawings: TreeItem[]
  actions: {
    toggleIndicator?: (id: string) => void
    removeIndicator?: (id: string) => void
    toggleDrawing?: (id: string) => void
    removeDrawing?: (id: string) => void
    selectDrawing?: (id: string) => void
  }
}
let state: ChartTree = { symbol: null, indicators: [], drawings: [], actions: {} }
const subs = new Set<() => void>()
export const chartStore = {
  get: () => state,
  set(patch: Partial<ChartTree>) { state = { ...state, ...patch }; subs.forEach((f) => f()) },
  subscribe(f: () => void) { subs.add(f); return () => { subs.delete(f) } },
  reset() { state = { symbol: null, indicators: [], drawings: [], actions: {} }; subs.forEach((f) => f()) },
}
export const useChartTree = (): ChartTree => useSyncExternalStore(chartStore.subscribe, chartStore.get)
