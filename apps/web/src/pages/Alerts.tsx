import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type Alert, type AlertEvent, type AlertType } from '../lib/api'
import { useApp } from '../lib/AppContext'
import { useApi } from '../lib/hooks'
import { fmtPrice, timeAgo } from '../lib/format'
import { Empty, Section, SectionError, Skel } from '../components/macro/Panel'
import { TickerLogo } from '../components/TickerLogo'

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

  const Rows = ({ n = 4 }: { n?: number }) => <div className="flex flex-col gap-2 pt-3">{Array.from({ length: n }, (_, i) => <Skel key={i} className="h-[34px]" />)}</div>

  return (
    <div className="ed-page flex flex-col gap-9 pb-4">
      <Section title="New alert">
        <form className="flex flex-wrap items-center gap-2 pt-3" onSubmit={create}>
          <input className="mv-input w-24 uppercase" placeholder="Symbol" aria-label="Symbol" value={symbol} onChange={(e) => setSymbol(e.target.value)} />
          <select className="mv-input" aria-label="Condition" value={type} onChange={(e) => setType(e.target.value as AlertType)}>{(Object.keys(TYPE_LABEL) as AlertType[]).map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}</select>
          <input className="mv-input w-24 mv-num" placeholder={RSI(type) ? '70 / 30' : 'Threshold'} aria-label="Threshold" value={thr} onChange={(e) => setThr(e.target.value)} />
          <select className="mv-input" aria-label="Cooldown" value={cool} onChange={(e) => setCool(e.target.value)}>
            <option value="300">5m cooldown</option><option value="3600">1h cooldown</option><option value="86400">1d cooldown</option>
          </select>
          <button className="ed-link !text-ink font-semibold px-1" type="submit">Create alert <span aria-hidden>→</span></button>
        </form>
      </Section>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-x-10 gap-y-9 items-start">
        <Section title={`Alerts (${alerts.length})`}>
          {al.loading && !al.data ? <Rows /> : al.error && !al.data ? <SectionError msg={al.error} onRetry={al.reload} /> : alerts.length === 0 ? <Empty>No alerts yet. Create one above or use the Alert line tool on a chart.</Empty> : (
            <div className="ed-rows">
              {alerts.map((a) => (
                <div key={a.id} className={`flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5 ${a.active ? '' : 'opacity-60'}`}>
                  <button onClick={() => nav(`/c/${encodeURIComponent(a.symbol)}`)} className="flex items-center gap-2.5 min-w-[96px]"><TickerLogo symbol={a.symbol} size={24} /><span className="font-semibold text-[13px]">{a.symbol}</span></button>
                  <span className="text-[13px] text-ink-2 flex-1 min-w-[140px]">{TYPE_LABEL[a.type]} <span className="mv-num text-ink">{a.threshold != null ? (a.type === 'pct_move' ? a.threshold + '%' : fmtPrice(a.threshold)) : 'default'}</span></span>
                  <span className="text-[11.5px] text-ink-3">{a.lastTriggeredAt ? `fired ${timeAgo(a.lastTriggeredAt)}` : 'never fired'}</span>
                  <span className="flex items-center gap-3.5 text-[12px]">
                    <button className="ed-link" onClick={() => {
                      const v = window.prompt('New threshold', String(a.threshold ?? ''))
                      const t = v == null ? NaN : parseFloat(v)
                      if (isFinite(t)) void run(() => api(`/api/alerts/${a.id}`, { method: 'PATCH', json: { threshold: t } }))
                    }}>Edit</button>
                    <button className={`ed-link ${a.active ? '!text-ink font-semibold' : ''}`} aria-pressed={a.active} onClick={() => run(() => api(`/api/alerts/${a.id}`, { method: 'PATCH', json: { active: !a.active } }))}>{a.active ? 'Active' : 'Paused'}</button>
                    <button className="ed-link hover:!text-loss" onClick={() => run(() => api(`/api/alerts/${a.id}`, { method: 'DELETE' }), 'Alert deleted')}>Delete</button>
                  </span>
                </div>
              ))}
            </div>
          )}
        </Section>

        <Section title="Recent events">
          {ev.loading && !ev.data ? <Rows /> : ev.error && !ev.data ? <SectionError msg={ev.error} onRetry={ev.reload} /> : events.length === 0 ? <Empty>No alerts have triggered yet.</Empty> : (
            <div className="ed-rows max-h-[70vh] overflow-y-auto">
              {events.map((e) => (
                <div key={e.id} className="py-2.5 flex gap-2.5 items-start">
                  <TickerLogo symbol={e.symbol} size={24} />
                  <div className="min-w-0 flex-1"><div className="text-[13px] text-ink">{e.message}</div><div className="text-[11.5px] text-ink-3 mv-num">{e.symbol} @ {fmtPrice(e.price)} · {timeAgo(e.ts)}</div></div>
                </div>
              ))}
            </div>
          )}
        </Section>
      </div>
    </div>
  )
}
