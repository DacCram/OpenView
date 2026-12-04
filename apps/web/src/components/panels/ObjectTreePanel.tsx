import { useMatch } from 'react-router-dom'
import { useChartTree, type TreeItem } from '../../lib/chartStore'
import { IconEye, IconEyeOff, IconLayers, IconTrash } from '../icons'
import { Empty, Eyebrow, PanelHeader } from './shared'

function Row({ item, onToggle, onRemove, onSelect }: { item: TreeItem; onToggle?: (id: string) => void; onRemove?: (id: string) => void; onSelect?: (id: string) => void }) {
  const btn = 'w-7 h-7 rounded-md flex items-center justify-center text-ink-3 hover:bg-hover/[.07]'
  return (
    <div className={`group flex items-center gap-1 h-9 pl-4 pr-2 border-b border-line transition-colors hover:bg-hover/[.05] ${onSelect ? 'cursor-pointer' : ''}`} onClick={() => onSelect?.(item.id)}>
      <span className={`flex-1 min-w-0 truncate text-[12.5px] text-ink ${item.visible ? '' : 'opacity-45'}`}>{item.label}</span>
      <button className={`${btn} hover:text-ink`} aria-label={item.visible ? 'Hide' : 'Show'} title={item.visible ? 'Hide' : 'Show'} onClick={(e) => { e.stopPropagation(); onToggle?.(item.id) }}>{item.visible ? <IconEye /> : <IconEyeOff />}</button>
      <button className={`${btn} hover:text-loss`} aria-label="Remove" title="Remove" onClick={(e) => { e.stopPropagation(); onRemove?.(item.id) }}><IconTrash /></button>
    </div>
  )
}

export function ObjectTreePanel() {
  const onChart = !!useMatch('/c/:symbol')
  const tree = useChartTree()
  const a = tree.actions
  return (
    <div className="flex flex-col h-full min-h-0">
      <PanelHeader title="Object tree" sub={onChart ? tree.symbol ?? undefined : undefined} />
      <div className="flex-1 min-h-0 overflow-y-auto">
        {!onChart ? (
          <Empty><IconLayers size={24} className="mx-auto mb-2 text-ink-3" />Open a chart to manage its indicators and drawings.</Empty>
        ) : (
          <>
            <section className="pt-3">
              <div className="px-4"><Eyebrow>Indicators ({tree.indicators.length})</Eyebrow></div>
              {tree.indicators.length === 0 ? <div className="px-4 py-2 text-[12px] text-ink-3">No indicators. Add one from the chart toolbar.</div>
                : tree.indicators.map((i) => <Row key={i.id} item={i} onToggle={a.toggleIndicator} onRemove={a.removeIndicator} />)}
            </section>
            <section className="pt-4">
              <div className="px-4"><Eyebrow>Drawings ({tree.drawings.length})</Eyebrow></div>
              {tree.drawings.length === 0 ? <div className="px-4 py-2 text-[12px] text-ink-3">No drawings. Pick a tool from the left toolbar.</div>
                : tree.drawings.map((d) => <Row key={d.id} item={d} onToggle={a.toggleDrawing} onRemove={a.removeDrawing} onSelect={a.selectDrawing} />)}
            </section>
          </>
        )}
      </div>
    </div>
  )
}
