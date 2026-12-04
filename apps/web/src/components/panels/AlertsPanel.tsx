import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type Alert, type AlertEvent, type AlertType, type Quote } from '../../lib/api'
import { useApp } from '../../lib/AppContext'
import { useApi, useTicker } from '../../lib/hooks'
import { fmtPrice, symLabel, timeAgo } from '../../lib/format'
import { Badge, Skeleton } from '../ui'
import { IconBell, IconTrash } from '../icons'
import { Empty, PanelHeader, usePanelSymbol } from './shared'

const LABEL: Record<AlertType, string> = { price_above: 'Above', price_below: 'Below', pct_move: '% move', rsi_overbought: 'RSI OB', rsi_oversold: 'RSI OS' }

export function AlertsPanel() {
  const { routeSymbol, symbol } = usePanelSymbol()
  const { quotes, pushToast } = useApp()
  const al = useApi<{ alerts: Alert[] }>('/api/alerts', 30000)
  const ev = useApi<{ events: AlertEvent[] }>('/api/alerts/events?since=0', 30000)
  const qr = useApi<Quote>(`/api/quote/${encodeURIComponent(symbol)}`, 20000)
  const price = quotes[symbol]?.price ?? (qr.data && qr.data.symbol.toUpperCase() === symbol ? qr.data.price : null)
  const [custom, setCustom] = useState('')
  useTicker(30000)

  const alerts = (al.data?.alerts ?? []).filter((a) => !routeSymbol || a.symbol === routeSymbol)
  const events = [...(ev.data?.events ?? [])].filter((e) => !routeSymbol || e.symbol === routeSymbol).sort((a, b) => b.ts - a.ts).slice(0, 8)

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    try { await fn(); al.reload(); if (ok) pushToast({ title: ok, body: '', tone: 'gain' }) }
    catch (e) { pushToast({ title: 'Request failed', body: e instanceof Error ? e.message : 'error', tone: 'loss' }) }
  }
  const create = (type: AlertType, v: number | null) => {
    if (v == null || !isFinite(v)) { pushToast({ title: 'No price yet', body: 'Waiting for a quote.', tone: 'loss' }); return }
    void run(() => api('/api/alerts', { method: 'POST', json: { symbol, type, threshold: v } }), `${symbol} ${type === 'price_above' ? 'above' : 'below'} ${fmtPrice(v)}`)
  }
  const cv = parseFloat(custom)
  const target = isFinite(cv) ? cv : price

  return (
    <div className="flex flex-col h-full min-h-0">
      <PanelHeader title="Alerts" sub={routeSymbol ?? 'All'} right={<Link to="/a" className="text-[11px] text-white/45 hover:text-accent">Manage</Link>} />
      <div className="flex-1 min-h-0 overflow-y-auto p-3 flex flex-col gap-3.5">
        <div className="rounded-[14px] bg-white/[.04] border border-white/[.06] p-2.5">
          <div className="flex items-center justify-between mb-2"><span className="label">New alert · {symLabel(symbol)}</span><span className="num text-[12px] text-white/70">{price != null ? fmtPrice(price) : '…'}</span></div>
          <input className="input w-full num mb-2" placeholder={price != null ? `Custom price (default ${fmtPrice(price)})` : 'Price'} value={custom} onChange={(e) => setCustom(e.target.value)} inputMode="decimal" />
          <div className="grid grid-cols-2 gap-1.5">
            <button className="btn lift !text-gain" onClick={() => create('price_above', target)}>▲ Above {target != null ? fmtPrice(target) : ''}</button>
            <button className="btn lift !text-loss" onClick={() => create('price_below', target)}>▼ Below {target != null ? fmtPrice(target) : ''}</button>
          </div>
        </div>

        <div>
          <div className="label mb-1.5">{routeSymbol ? `Active on ${routeSymbol}` : 'Active alerts'} ({alerts.length})</div>
          {al.loading && !al.data && <Skeleton className="h-12" />}
          {!al.loading && alerts.length === 0 && <Empty>No alerts{routeSymbol ? ` for ${routeSymbol}` : ''} yet.</Empty>}
          <div className="flex flex-col gap-1">
            {alerts.map((a) => (
              <div key={a.id} className={`flex items-center gap-2 rounded-full pl-3 pr-1.5 h-9 bg-white/[.04] row-hover ${a.active ? '' : 'opacity-55'}`}>
                {!routeSymbol && <Link to={`/c/${encodeURIComponent(a.symbol)}`} className="text-[12px] font-semibold hover:text-accent">{symLabel(a.symbol)}</Link>}
                <span className="text-[12px] text-white/65">{LABEL[a.type]}</span>
                <span className="num text-[12px] flex-1 truncate">{a.threshold != null ? (a.type === 'pct_move' ? a.threshold + '%' : fmtPrice(a.threshold)) : 'default'}</span>
                <button className={`text-[10.5px] rounded-full px-2 py-0.5 border ${a.active ? 'text-accent border-accent/40 bg-accent/10' : 'text-white/50 border-white/15'}`}
                  onClick={() => run(() => api(`/api/alerts/${a.id}`, { method: 'PATCH', json: { active: !a.active } }))}>{a.active ? 'On' : 'Off'}</button>
                <button className="w-6 h-6 rounded-full flex items-center justify-center text-white/40 hover:text-loss hover:bg-loss/10" aria-label="Delete alert" onClick={() => run(() => api(`/api/alerts/${a.id}`, { method: 'DELETE' }), 'Alert deleted')}><IconTrash size={13} /></button>
              </div>
            ))}
          </div>
        </div>

        <div>
          <div className="label mb-1.5">Recent events</div>
          {events.length === 0 && <div className="text-[12px] text-white/35 px-1">Nothing has triggered{routeSymbol ? ` on ${routeSymbol}` : ''} yet.</div>}
          <div className="flex flex-col">
            {events.map((e) => (
              <div key={e.id} className="flex gap-2 py-1.5 px-1 border-b border-white/[.05] last:border-0">
                <IconBell size={13} className="mt-0.5 text-amber-300 shrink-0" />
                <div className="min-w-0 flex-1"><div className="text-[12px] text-white/80 leading-snug">{e.message}</div><div className="num text-[10.5px] text-white/40">{!routeSymbol && <Badge className="mr-1">{symLabel(e.symbol)}</Badge>}{fmtPrice(e.price)} · {timeAgo(e.ts)}</div></div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
