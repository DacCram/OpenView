import { useApp } from '../../lib/AppContext'
import { IcArrowLeft } from '../dossier/dIcons'
import { Dossier } from '../dossier/Dossier'
import { Empty, usePanelSymbol } from './shared'

/** Right-dock dossier: stepper strip (back to list, ‹ › through the active watchlist) + scrollable dossier. */
export function DossierPanel() {
  const { symbol } = usePanelSymbol()
  const { watchlist, watchlists, activeListId, setPanel, stepSymbol } = useApp()
  const list = watchlists.find((l) => l.id === activeListId)
  const i = watchlist.indexOf(symbol)
  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center gap-1 h-10 px-3 shrink-0 border-b border-line">
        <button type="button" onClick={() => setPanel('watchlist')} className="inline-flex items-center gap-1.5 h-7 px-1.5 -ml-1 rounded-md text-[12px] text-ink-2 hover:text-ink hover:bg-hover/[.07] transition-colors">
          <IcArrowLeft size={12} />{list?.name ?? 'Watchlist'}
        </button>
        <span className="flex-1" />
        {i >= 0 && <span className="num text-[11px] text-ink-3 mr-1">{i + 1} / {watchlist.length}</span>}
        <button type="button" aria-label="Previous symbol" title="Previous (↑)" disabled={i <= 0} onClick={() => stepSymbol(-1)} className="w-7 h-7 rounded-md inline-flex items-center justify-center text-ink-2 hover:text-ink hover:bg-hover/[.07] disabled:opacity-30 disabled:pointer-events-none">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M6 15l6-6 6 6" /></svg>
        </button>
        <button type="button" aria-label="Next symbol" title="Next (↓)" disabled={i < 0 ? watchlist.length === 0 : i >= watchlist.length - 1} onClick={() => stepSymbol(1)} className="w-7 h-7 rounded-md inline-flex items-center justify-center text-ink-2 hover:text-ink hover:bg-hover/[.07] disabled:opacity-30 disabled:pointer-events-none">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
        </button>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto" data-dossier-scroll>
        {symbol ? <Dossier symbol={symbol} variant="panel" /> : <Empty>Select a symbol to see its dossier.</Empty>}
      </div>
    </div>
  )
}
