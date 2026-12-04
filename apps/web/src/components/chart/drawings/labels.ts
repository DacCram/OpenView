/** Object-tree labels: "Trend Line 1", "Fib Retracement 2", ... */
export const KIND_NAMES: Readonly<Record<string, string>> = {
  'trend-line': 'Trend Line', ray: 'Ray', 'extended-line': 'Extended Line', 'horizontal-line': 'Horizontal Line',
  'horizontal-ray': 'Horizontal Ray', 'vertical-line': 'Vertical Line', 'parallel-channel': 'Parallel Channel',
  'fib-retracement': 'Fib Retracement', 'trend-based-fib-extension': 'Fib Extension',
  'long-position': 'Long Position', 'short-position': 'Short Position', 'price-range': 'Price Range',
  'date-range': 'Date Range', rectangle: 'Rectangle', circle: 'Circle', ellipse: 'Ellipse', brush: 'Brush',
  arrow: 'Arrow', text: 'Text', callout: 'Callout',
}

export function kindName(kind: string): string {
  return KIND_NAMES[kind] ?? kind.split('-').map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w)).join(' ')
}

export interface DrawingLike { id: string; kind: string; name?: string; hidden?: boolean }
export interface TreeItemLike { id: string; label: string; visible: boolean }

/** Per-kind counters in z-order; a user-set `name` wins. */
export function buildTreeItems(list: readonly DrawingLike[]): TreeItemLike[] {
  const counters = new Map<string, number>()
  return list.map((d) => {
    const n = (counters.get(d.kind) ?? 0) + 1
    counters.set(d.kind, n)
    return { id: d.id, label: d.name?.trim() || `${kindName(d.kind)} ${n}`, visible: !d.hidden }
  })
}
