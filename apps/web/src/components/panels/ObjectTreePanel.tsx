import { useMatch } from 'react-router-dom'
import { useChartTree, type TreeItem } from '../../lib/chartStore'
import { IconEye, IconEyeOff, IconLayers, IconTrash } from '../icons'
import { Empty, PanelHeader } from './shared'

function Row({ item, onToggle, onRemove, onSelect }: { item: TreeItem; onToggle?: (id: string) => void; onRemove?: (id: string) => void; onSelect?: (id: string) => void }) {
  return (
    <div className={`group flex items-center gap-1 h-8 pl-2.5 pr-1 rounded-full row-hover ${onSelect ? 'cursor-pointer' : ''} `} onClick={() => onSelect?.(item.id)}>
      <span className={`flex-1 min-w-0 truncate text-[12.5px] ${item.visible ? '' : 'opacity-50'}`}>{item.label}</span>
      <button className="w-6 h-6 rounded-full flex items-center justify-center text-white/55 hover:text-accent hover:bg-white/10 lift" aria-label={item.visible ? 'Hide' : 'Show'} title={item.visible ? 'Hide' : 'Show'} onClick={(e) => { e.stopPropagation(); onToggle?.(item.id) }}>{item.visible ? <IconEye /> : <IconEyeOff />}</button>
      <button className="w-6 h-6 rounded-full flex items-center justify-center text-white/45 hover:text-loss hover:bg-loss/10 lift" aria-label="Remove" title="Remove" onClick={(e) => { e.stopPropagation(); onRemove?.(item.id) }}><IconTrash /></button>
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
      <div className="flex-1 min-h-0 overflow-y-auto p-2 flex flex-col gap-3">
        {!onChart ? (
          <Empty><IconLayers size={26} className="mx-auto mb-2 text-white/25" />Open a chart to manage its indicators and drawings.</Empty>
        ) : (
          <>
            <section>
              <div className="label px-2.5 mb-1">Indicators ({tree.indicators.length})</div>
              {tree.indicators.length === 0 ? <div className="px-2.5 py-2 text-[12px] text-white/35">No indicators. Add one from the chart toolbar.</div>
                : tree.indicators.map((i) => <Row key={i.id} item={i} onToggle={a.toggleIndicator} onRemove={a.removeIndicator} />)}
            </section>
            <section>
              <div className="label px-2.5 mb-1">Drawings ({tree.drawings.length})</div>
              {tree.drawings.length === 0 ? <div className="px-2.5 py-2 text-[12px] text-white/35">No drawings. Pick a tool from the left toolbar.</div>
                : tree.drawings.map((d) => <Row key={d.id} item={d} onToggle={a.toggleDrawing} onRemove={a.removeDrawing} onSelect={a.selectDrawing} />)}
            </section>
          </>
        )}
      </div>
    </div>
  )
}
