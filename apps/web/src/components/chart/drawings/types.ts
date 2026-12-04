import type { IChartApi, ISeriesApi, SeriesType } from 'lightweight-charts'
import type { CursorMode, MagnetMode } from './catalog'

export interface UseDrawingsArgs {
  chart: IChartApi | null
  series: ISeriesApi<SeriesType> | null
  symbol: string
  /** false => no manager is created (e.g. compare/% mode, where price-space drawings would be wrong) */
  enabled?: boolean
}
export interface DrawingsApi {
  undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean
  /** Asks window.confirm when there is something to delete. */
  clearAll: () => void
  /** current armed tool kind or null */
  tool: string | null
  /** Accepts a DrawingKind, or a cursor mode ('crosshair' | 'dot' | 'eraser'), or null (= cursor). */
  setTool: (kind: string | null) => void
  magnet: MagnetMode; setMagnet: (m: MagnetMode) => void
  stay: boolean; setStay: (v: boolean) => void
  visible: boolean; setVisible: (v: boolean) => void
  count: number
  // ---- additions (v2 drawings worker) ----
  /** false when no manager exists (disabled or chart/series missing); the toolbar renders inert. */
  enabled: boolean
  /** Idle pointer mode used when no tool is armed. */
  cursor: CursorMode
  setCursor: (m: CursorMode) => void
  /** Clears immediately without confirmation (the toolbar shows its own inline confirm). */
  clearAllNow: () => void
  selectedCount: number
  deleteSelected: () => void
}
