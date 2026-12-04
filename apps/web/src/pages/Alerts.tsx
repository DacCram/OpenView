import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type Alert, type AlertEvent, type AlertType } from '../lib/api'
import { useApp } from '../lib/AppContext'
import { useApi } from '../lib/hooks'
import { fmtPrice, timeAgo } from '../lib/format'
import { Avatar, Card, ErrorNote, Skeleton } from '../components/ui'

const TYPE_LABEL: Record<AlertType, string> = {
  price_above: 'Price above', price_below: 'Price below', pct_move: '% move (abs)', rsi_overbought: 'RSI overbought', rsi_oversold: 'RSI oversold',
}
const RSI = (t: AlertType) => t === 'rsi_overbought' || t === 'rsi_oversold'

export function Alerts() {
  const { pushToast, peek } = useApp()
  const nav = useNavigate()
  const al = useApi<{ alerts: Alert[] }>('/api/alerts', 30000)
  const ev = useApi<{ events: AlertEvent[] }>('/api/alerts/events?since=0', 30000)
  const [symbol, setSymbol] = useState(peek ?? '')
  const [type, setType] = useState<AlertType>('price_above')
  const [thr, setThr] = useState('')
  const [cool, setCool] = useState('3600')

  const run = async (fn: () => Promise<unknown>, okMsg?: string) => {
    try { await fn(); al.reload(); if (okMsg) pushToast({ title: okMsg, body: '', tone: 'gain' }) }
    catch (e) { pushToast({ title: 'Request failed', body: e instanceof Error ? e.message : 'error', tone: 'loss' }) }
  }
  const create = (e: React.FormEvent) => {
    e.preventDefault()
    const s = symbol.trim().toUpperCase()
    const t = parseFloat(thr)
    if (!s || (!RSI(type) && !isFinite(t))) { pushToast({ title: 'Missing fields', body: 'Symbol and threshold are required.', tone: 'loss' }); return }
    void run(() => api('/api/alerts', { method: 'POST', json: { symbol: s, type, threshold: isFinite(t) ? t : null, cooldownSec: parseInt(cool) || 3600 } }).then(() => setThr('')), 'Alert created')
  }
  const alerts = al.data?.alerts ?? []
  const events = [...(ev.data?.events ?? [])].sort((a, b) => b.ts - a.ts)

  return (
    <div className="grid grid-cols-1 xl:grid-cols-5 gap-3 items-start">
      <div className="xl:col-span-3 flex flex-col gap-3">
        <Card title="New alert">
          <form className="flex flex-wrap gap-2" onSubmit={create}>
            <input className="input w-24" placeholder="Symbol" value={symbol} onChange={(e) => setSymbol(e.target.value)} />
            <select className="input" value={type} onChange={(e) => setType(e.target.value as AlertType)}>{(Object.keys(TYPE_LABEL) as AlertType[]).map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}</select>
            <input className="input w-24 num" placeholder={RSI(type) ? '70 / 30' : 'Threshold'} value={thr} onChange={(e) => setThr(e.target.value)} />
            <select className="input" value={cool} onChange={(e) => setCool(e.target.value)}>
              <option value="300">5m cooldown</option><option value="3600">1h cooldown</option><option value="86400">1d cooldown</option>
            </select>
            <button className="btn btn-accent" type="submit">Create</button>
          </form>
        </Card>
        <Card title={`Active & paused alerts (${alerts.length})`}>
          {al.loading && !al.data ? <div className="flex flex-col gap-1.5">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-10 !rounded-full" />)}</div> : al.error && !al.data ? <ErrorNote msg={al.error} onRetry={al.reload} /> : alerts.length === 0 ? <div className="text-[13px] text-white/40 p-2">No alerts yet. Create one above or click the Alert line tool on a chart.</div> : (
            <div className="flex flex-col gap-1.5">
              {alerts.map((a) => (
                <div key={a.id} className={`flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 rounded-[18px] bg-white/[.04] row-hover ${a.active ? '' : 'opacity-55'}`}>
                  <button onClick={() => nav(`/c/${encodeURIComponent(a.symbol)}`)} className="flex items-center gap-2.5 min-w-[110px]"><Avatar symbol={a.symbol} size={26} /><span className="font-semibold text-[13px]">{a.symbol}</span></button>
                  <span className="text-[13px] text-white/70 flex-1 min-w-[120px]">{TYPE_LABEL[a.type]} <span className="num text-white">{a.threshold != null ? (a.type === 'pct_move' ? a.threshold + '%' : fmtPrice(a.threshold)) : 'default'}</span></span>
                  <span className="text-[11px] text-white/35">{a.lastTriggeredAt ? `fired ${timeAgo(a.lastTriggeredAt)}` : 'never fired'}</span>
                  <button className="btn !py-0.5" onClick={() => {
                    const v = window.prompt('New threshold', String(a.threshold ?? ''))
                    const t = v == null ? NaN : parseFloat(v)
                    if (isFinite(t)) void run(() => api(`/api/alerts/${a.id}`, { method: 'PATCH', json: { threshold: t } }))
                  }}>Edit</button>
                  <button className={`btn !py-0.5 ${a.active ? 'btn-accent' : ''}`} onClick={() => run(() => api(`/api/alerts/${a.id}`, { method: 'PATCH', json: { active: !a.active } }))}>{a.active ? 'Active' : 'Paused'}</button>
                  <button className="btn btn-danger !py-0.5" onClick={() => run(() => api(`/api/alerts/${a.id}`, { method: 'DELETE' }), 'Alert deleted')}>Delete</button>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
      <div className="xl:col-span-2">
        <Card title="Recent events">
          {ev.loading && !ev.data ? <div className="flex flex-col gap-1.5">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-10 !rounded-full" />)}</div> : ev.error && !ev.data ? <ErrorNote msg={ev.error} onRetry={ev.reload} /> : events.length === 0 ? <div className="text-[13px] text-white/40 p-2">No alerts have triggered yet.</div> : (
            <div className="flex flex-col divide-y divide-white/5 max-h-[70vh] overflow-y-auto">
              {events.map((e) => (
                <div key={e.id} className="py-2 flex gap-2.5 items-start">
                  <Avatar symbol={e.symbol} size={26} />
                  <div className="min-w-0 flex-1"><div className="text-[13px]">{e.message}</div><div className="text-[11px] text-white/40 num">{e.symbol} @ {fmtPrice(e.price)} · {timeAgo(e.ts)}</div></div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  )
}
