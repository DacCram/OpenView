import { PredictionsPanel } from '../odds/PredictionsPanel'
import { PanelHeader, usePanelSymbol } from './shared'

export function OddsPanel() {
  const { routeSymbol } = usePanelSymbol()
  return (
    <div className="flex flex-col h-full min-h-0">
      <PanelHeader title="Odds" sub={routeSymbol ?? 'Macro'} />
      <div className="flex-1 min-h-0 overflow-y-auto"><PredictionsPanel symbol={routeSymbol ?? undefined} /></div>
    </div>
  )
}
