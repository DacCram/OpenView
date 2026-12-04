import type { DrawingKind } from 'lightweight-charts-drawing'

/** Cursor-type tools are not drawing kinds; they only change how the pointer behaves with no tool armed. */
export type CursorMode = 'crosshair' | 'dot' | 'eraser'
export type ToolId = DrawingKind | CursorMode
export type MagnetMode = 'off' | 'weak' | 'strong'

export interface ToolDef {
  id: ToolId
  name: string
  /** Display string, e.g. "Alt+T". */
  shortcut?: string
  /** KeyboardEvent.code that triggers it together with Alt, e.g. "KeyT". */
  code?: string
}
export interface ToolGroup { id: string; name: string; tools: ToolDef[] }

export const CURSOR_MODES: readonly CursorMode[] = ['crosshair', 'dot', 'eraser']
export const isCursorMode = (id: string | null | undefined): id is CursorMode =>
  id === 'crosshair' || id === 'dot' || id === 'eraser'

const t = (id: ToolId, name: string, key?: string): ToolDef =>
  key ? { id, name, shortcut: `Alt+${key}`, code: `Key${key}` } : { id, name }

export const TOOL_GROUPS: readonly ToolGroup[] = [
  { id: 'cursors', name: 'Cursors', tools: [t('crosshair', 'Crosshair'), t('dot', 'Dot'), t('eraser', 'Eraser')] },
  {
    id: 'lines', name: 'Lines & Channels', tools: [
      t('trend-line', 'Trend Line', 'T'), t('ray', 'Ray'), t('extended-line', 'Extended Line'),
      t('horizontal-line', 'Horizontal Line', 'H'), t('horizontal-ray', 'Horizontal Ray'),
      t('vertical-line', 'Vertical Line', 'V'), t('parallel-channel', 'Parallel Channel'),
    ],
  },
  { id: 'fib', name: 'Fib & Gann', tools: [t('fib-retracement', 'Fib Retracement', 'F'), t('trend-based-fib-extension', 'Trend-Based Fib Extension')] },
  {
    id: 'forecast', name: 'Forecasting & Measurement', tools: [
      t('long-position', 'Long Position'), t('short-position', 'Short Position'),
      { ...t('price-range', 'Price Range / Measure'), shortcut: 'Shift+Click' }, t('date-range', 'Date Range'),
    ],
  },
  {
    id: 'shapes', name: 'Shapes & Annotation', tools: [
      t('rectangle', 'Rectangle'), t('circle', 'Circle'), t('ellipse', 'Ellipse'), t('brush', 'Brush'),
      t('arrow', 'Arrow'), t('text', 'Text'), t('callout', 'Callout'),
    ],
  },
]

export const ALL_TOOLS: readonly ToolDef[] = TOOL_GROUPS.flatMap((g) => g.tools)

export function toolById(id: string | null | undefined): ToolDef | undefined {
  return id ? ALL_TOOLS.find((x) => x.id === id) : undefined
}
export function groupOfTool(id: string | null | undefined): ToolGroup | undefined {
  return id ? TOOL_GROUPS.find((g) => g.tools.some((x) => x.id === id)) : undefined
}

/** Alt+<code> -> tool id, built from the catalogue so there is one source of truth. */
export const SHORTCUT_MAP: Readonly<Record<string, ToolId>> = Object.fromEntries(
  ALL_TOOLS.filter((x) => x.code).map((x) => [x.code as string, x.id]),
)

/** Resolve a keydown to a tool id (Alt only, no ctrl/meta/shift). */
export function toolForKey(e: { code: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): ToolId | null {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return null
  return SHORTCUT_MAP[e.code] ?? null
}

/** Default tool shown on a group button before the user has used the group. */
export function defaultToolOfGroup(g: ToolGroup): ToolId {
  return g.tools[0].id
}
