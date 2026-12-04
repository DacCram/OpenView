import type { ReactNode } from 'react'
import type { PanelId } from '../../lib/AppContext'
import { IconBars, IconBell, IconLayers, IconList, IconNews, IconOdds } from '../icons'
import { AlertsPanel } from './AlertsPanel'
import { FundamentalsPanel } from './FundamentalsPanel'
import { NewsPanel } from './NewsPanel'
import { ObjectTreePanel } from './ObjectTreePanel'
import { OddsPanel } from './OddsPanel'
import { WatchlistPanel } from './WatchlistPanel'

export interface PanelMeta { id: PanelId; label: string; icon: ReactNode; key: string }
export const PANELS: PanelMeta[] = [
  { id: 'watchlist', label: 'Watchlist', icon: <IconList />, key: '1' },
  { id: 'fundamentals', label: 'Fundamentals', icon: <IconBars />, key: '2' },
  { id: 'news', label: 'News', icon: <IconNews />, key: '3' },
  { id: 'odds', label: 'Odds', icon: <IconOdds />, key: '4' },
  { id: 'alerts', label: 'Alerts', icon: <IconBell />, key: '5' },
  { id: 'tree', label: 'Object tree', icon: <IconLayers />, key: '6' },
]

export function PanelBody({ id }: { id: PanelId }) {
  switch (id) {
    case 'watchlist': return <WatchlistPanel />
    case 'fundamentals': return <FundamentalsPanel />
    case 'news': return <NewsPanel />
    case 'odds': return <OddsPanel />
    case 'alerts': return <AlertsPanel />
    case 'tree': return <ObjectTreePanel />
  }
}
