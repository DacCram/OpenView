import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type Alert, type AlertEvent, type AlertType } from '../../lib/api'
import { useApp } from '../../lib/AppContext'
import { useSymbolQuote } from '../../lib/dossierData'
import { useApi, useTicker } from '../../lib/hooks'
import { fmtPrice, symLabel, timeAgo } from '../../lib/format'
import { Skeleton } from '../ui'
import { IconTrash } from '../icons'
import { Empty, Eyebrow, inputCls, PanelHeader, usePanelSymbol } from './shared'

const LABEL: Record<AlertType, string> = { price_above: 'Above', price_below: 'Below', pct_move: '% move', rsi_overbought: 'RSI overbought', rsi_oversold: 'RSI oversold' }

export function AlertsPanel() {
  const { routeSymbol, symbol } = usePanelSymbol()
  const { quotes, pushToast } = useApp()
  const al = useApi<{ alerts: Alert[] }>('/api/alerts', 30000)
  const ev = useApi<{ events: AlertEvent[] }>('/api/alerts/events?since=0', 30000)
  const qr = useSymbolQuote(symbol).data
  const price = quotes[symbol]?.price ?? (qr && qr.symbol.toUpperCase() === symbol ? qr.price : null)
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
  const btn = 'h-8 rounded-ctl border border-line text-[12.5px] text-ink hover:border-line-strong hover:bg-hover/[.05] transition-colors'

  return (
    <div className="flex flex-col h-full min-h-0">
      <PanelHeader title="Alerts" sub={routeSymbol ?? 'All'} right={<Link to="/a" className="text-[11.5px] text-ink-3 hover:text-ink transition-colors">Manage</Link>} />
      <div className="flex-1 min-h-0 overflow-y-auto">
        <section className="px-4 py-4 border-b border-line">
          <Eyebrow right={<span className="num text-[12px] text-ink-2">{price != null ? fmtPrice(price) : '…'}</span>}>New alert · {symLabel(symbol)}</Eyebrow>
          <input className={`${inputCls} num mb-2`} placeholder={price != null ? `Price (default ${fmtPrice(price)})` : 'Price'} value={custom} onChange={(e) => setCustom(e.target.value)} inputMode="decimal" aria-label="Alert price" />
          <div className="grid grid-cols-2 gap-2">
            <button className={btn} onClick={() => create('price_above', target)}>Above <span className="num">{target != null ? fmtPrice(target) : ''}</span></button>
            <button className={btn} onClick={() => create('price_below', target)}>Below <span className="num">{target != null ? fmtPrice(target) : ''}</span></button>
          </div>
        </section>

        <section className="pt-4">
          <div className="px-4"><Eyebrow>{routeSymbol ? `Active on ${routeSymbol}` : 'Active alerts'} ({alerts.length})</Eyebrow></div>
          {al.loading && !al.data && <div className="px-4"><Skeleton className="h-10" /></div>}
          {!al.loading && alerts.length === 0 && <Empty>No alerts{routeSymbol ? ` for ${routeSymbol}` : ''} yet.</Empty>}
          {alerts.map((a) => (
            <div key={a.id} className={`group flex items-center gap-2.5 pl-4 pr-2 h-10 border-t border-line transition-colors hover:bg-hover/[.05] ${a.active ? '' : 'opacity-55'}`}>
              {!routeSymbol && <Link to={`/c/${encodeURIComponent(a.symbol)}`} className="text-[12.5px] font-semibold text-ink hover:text-accent">{symLabel(a.symbol)}</Link>}
              <span className="text-[12px] text-ink-3">{LABEL[a.type]}</span>
              <span className="num text-[12.5px] text-ink flex-1 truncate">{a.threshold != null ? (a.type === 'pct_move' ? a.threshold + '%' : fmtPrice(a.threshold)) : 'default'}</span>
              <button className={`text-[11px] px-1.5 h-5 rounded border transition-colors ${a.active ? 'text-ink border-line-strong' : 'text-ink-3 border-line'}`} aria-pressed={a.active}
                onClick={() => run(() => api(`/api/alerts/${a.id}`, { method: 'PATCH', json: { active: !a.active } }))}>{a.active ? 'On' : 'Off'}</button>
              <button className="w-7 h-7 rounded-md flex items-center justify-center text-ink-3 hover:text-loss hover:bg-loss/10 transition-colors" aria-label="Delete alert" onClick={() => run(() => api(`/api/alerts/${a.id}`, { method: 'DELETE' }), 'Alert deleted')}><IconTrash size={13} /></button>
            </div>
          ))}
        </section>

        <section className="pt-5 pb-4">
          <div className="px-4"><Eyebrow>Recent events</Eyebrow></div>
          {events.length === 0 && <div className="px-4 text-[12px] text-ink-3">Nothing has triggered{routeSymbol ? ` on ${routeSymbol}` : ''} yet.</div>}
          {events.map((e) => (
            <div key={e.id} className="px-4 py-2.5 border-t border-line">
              <div className="text-[12.5px] text-ink leading-snug">{e.message}</div>
              <div className="num text-[11px] text-ink-3 mt-0.5">{!routeSymbol && <span className="text-ink-2 mr-1.5">{symLabel(e.symbol)}</span>}{fmtPrice(e.price)} · {timeAgo(e.ts)}</div>
            </div>
          ))}
        </section>
      </div>
    </div>
  )
}
