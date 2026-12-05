import { memo } from 'react'
import { useFlash } from '../../lib/hooks'
import { dirClass, fmtPct, fmtPrice, symLabel } from '../../lib/format'
import type { QuoteV4 } from '../../lib/apiV4'
import { IconX } from '../icons'
import { IconPin } from '../shellIcons'
import { TickerLink } from '../TickerLink'
import { TickerLogo } from '../TickerLogo'
import { Skeleton, Sparkline } from '../ui'
import { extendedLine } from './quoteLogic'

export interface RowProps {
  sym: string; q: QuoteV4 | undefined; spark: number[] | undefined; pinned: boolean; active: boolean; compact: boolean; showSpark: boolean
  dragging: boolean; dropEdge: 'top' | 'bottom' | null
  onTogglePin: (s: string) => void; onRemove: (s: string) => void
  onDragStart: () => void; onDragOver: () => void; onDrop: () => void; onDragEnd: () => void
}

/** One watchlist row: logo, ticker (-> /c/:symbol, quick-look eye), name, sparkline, price, day %, and an extended-hours sub-line. */
export const WatchRow = memo(function WatchRow({ sym, q, spark, pinned, active, compact, showSpark, dragging, dropEdge, onTogglePin, onRemove, onDragStart, onDragOver, onDrop, onDragEnd }: RowProps) {
  const flash = useFlash(q?.price)
  const ext = extendedLine(q)
  const act = 'h-6 shrink-0 overflow-hidden flex items-center justify-center rounded-full w-0 group-hover:w-[20px] focus-visible:w-[20px] [@media(hover:none)]:w-[20px] transition-[width,color] duration-150'
  return (
    <li draggable data-wl-row={sym} aria-current={active ? 'true' : undefined}
      onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', sym); onDragStart() }}
      onDragOver={(e) => { e.preventDefault(); onDragOver() }} onDrop={(e) => { e.preventDefault(); onDrop() }} onDragEnd={onDragEnd}
      className={`group relative flex items-center gap-2.5 pl-4 pr-2 border-b border-line transition-colors hover:bg-hover/[.04] ${active ? 'bg-hover/[.06]' : ''} ${dragging ? 'opacity-35' : ''}`}
      style={{ minHeight: ext && !compact ? 'calc(var(--row-h-2) + 14px)' : 'var(--row-h-2)' }}>
      {dropEdge && <span className={`absolute left-0 right-0 h-[2px] bg-accent ${dropEdge === 'top' ? '-top-px' : '-bottom-px'}`} />}
      {active && <span className="absolute left-0 inset-y-1 w-[2px] bg-accent" />}
      <TickerLogo symbol={sym} name={q?.name} size={compact ? 20 : 28} />
      <div className="min-w-0 flex-1 py-1.5">
        <div className="flex items-center gap-1 min-w-0">
          <TickerLink symbol={sym} peek className="text-t13 font-semibold text-ink">{symLabel(sym)}</TickerLink>
          {pinned && <IconPin size={11} className="text-ink-3 shrink-0" />}
        </div>
        {!compact && <div className="text-t11 text-ink-3 truncate leading-tight">{q?.name ?? ' '}</div>}
        {ext && !compact && (
          <div className="num text-t11 text-ink-3 truncate leading-tight mt-0.5">
            {ext.label} <span className="text-ink-2">{fmtPrice(ext.price)}</span> <span className={dirClass(ext.pct)}>{fmtPct(ext.pct)}</span>
          </div>
        )}
      </div>
      {showSpark && (spark ? <Sparkline data={spark} changePct={q?.changePct} width={compact ? 40 : 52} height={compact ? 18 : 22} /> : <span className="w-[52px] shrink-0" />)}
      <div className={`text-right shrink-0 min-w-[64px] rounded px-1 ${flash}`}>
        <div className="num text-t13 leading-tight text-ink">{q ? fmtPrice(q.price) : <Skeleton className="w-12 h-3.5 ml-auto" />}</div>
        {q ? <div className={`num text-t12 leading-tight ${dirClass(q.changePct)}`}>{fmtPct(q.changePct)}</div> : <Skeleton className="w-9 h-3 mt-1 ml-auto" />}
      </div>
      <div className="flex items-center shrink-0">
        <button type="button" className={`${act} ${pinned ? 'text-ink' : 'text-ink-3 hover:text-ink'}`} onClick={() => onTogglePin(sym)} aria-label={pinned ? `Unpin ${sym}` : `Pin ${sym} to the top`} aria-pressed={pinned}><IconPin size={12} /></button>
        <button type="button" className={`${act} text-ink-3 hover:text-loss`} onClick={() => onRemove(sym)} aria-label={`Remove ${sym} from this list`}><IconX size={12} /></button>
      </div>
    </li>
  )
})
