import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api, type Alert, type AlertEvent, type AlertType, type Quote } from '../lib/api'
import { useApp } from '../lib/AppContext'
import { useApi } from '../lib/hooks'
import { fmtPrice, timeAgo } from '../lib/format'
import { ALERT_TYPES, alertDistance, conditionLabel, fmtThreshold, isRsi, parseAlertPrefill, resolveAlertSymbol, validateAlert } from '../components/alerts/alertUtil'
import { TickerLink } from '../components/TickerLink'
import { TickerLogo } from '../components/TickerLogo'
import { Empty, Section, SectionError, Skel } from '../components/macro/Panel'

function useDebounced<T>(v: T, ms: number): T {
  const [d, setD] = useState(v)
  useEffect(() => { const id = setTimeout(() => setD(v), ms); return () => clearTimeout(id) }, [v, ms])
  return d
}

function CreateForm({ onCreated }: { onCreated: () => void }) {
  const { pushToast } = useApp()
  const [sp, setSp] = useSearchParams()
  const pre = useMemo(() => parseAlertPrefill(sp), []) // eslint-disable-line react-hooks/exhaustive-deps
  const [symbol, setSymbol] = useState(pre.symbol)
  const [type, setType] = useState<AlertType>(pre.type)
  const [thr, setThr] = useState(pre.threshold)
  const [cool, setCool] = useState('3600')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // a deep link followed while this page is already open (e.g. "Create alert" from a chart) re-fills the form
  const spKey = sp.toString()
  useEffect(() => {
    if (!sp.get('symbol')) return
    const p = parseAlertPrefill(sp)
    setSymbol(p.symbol); setType(p.type); setThr(p.threshold)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spKey])
  const resolved = resolveAlertSymbol(symbol)
  const probe = useDebounced(resolved, 450)
  const q = useApi<{ quotes: Quote[] }>(probe ? `/api/quotes?symbols=${encodeURIComponent(probe)}` : null)
  const quote = q.data?.quotes.find((x) => x.symbol.toUpperCase() === probe)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const c = validateAlert(symbol, type, thr, parseInt(cool, 10))
    if (!c.ok || !c.body) { setErr(c.error ?? 'Check the form.'); return }
    setErr(null); setBusy(true)
    try {
      await api('/api/alerts', { method: 'POST', json: c.body })
      pushToast({ title: 'Alert created', body: `${c.body.symbol} ${conditionLabel(c.body.type).toLowerCase()} ${c.body.threshold ?? 'default'}`, tone: 'gain' })
      setThr('')
      if (sp.size) setSp(new URLSearchParams(), { replace: true }) // the deep link has done its job
      onCreated()
    } catch (e2) { setErr(e2 instanceof Error ? `Could not create the alert: ${e2.message}` : 'Could not create the alert.') } finally { setBusy(false) }
  }

  return (
    <Section title="New alert">
      <form className="flex flex-wrap items-end gap-x-3 gap-y-3 pt-3" onSubmit={(e) => void submit(e)} noValidate>
        <label className="flex flex-col gap-1">
          <span className="text-t11 text-ink-3">Symbol or name</span>
          <input className="input w-[170px]" placeholder="NVDA, bitcoin, FTSE" value={symbol} onChange={(e) => setSymbol(e.target.value)} autoCapitalize="characters" spellCheck={false} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-t11 text-ink-3">Condition</span>
          <select className="input" value={type} onChange={(e) => setType(e.target.value as AlertType)}>{ALERT_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-t11 text-ink-3">{isRsi(type) ? 'Level (optional)' : type === 'pct_move' ? 'Percent' : 'Price'}</span>
          <input className="input num w-[110px]" inputMode="decimal" placeholder={isRsi(type) ? (type === 'rsi_overbought' ? '70' : '30') : type === 'pct_move' ? '5' : quote ? fmtPrice(quote.price) : '0.00'} value={thr} onChange={(e) => setThr(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-t11 text-ink-3">Repeat at most</span>
          <select className="input" value={cool} onChange={(e) => setCool(e.target.value)}>
            <option value="300">every 5 minutes</option><option value="3600">every hour</option><option value="86400">once a day</option>
          </select>
        </label>
        <button className="btn btn-accent" type="submit" disabled={busy}>{busy ? 'Creating' : 'Create alert'}</button>
      </form>
      <div className="min-h-[20px] pt-2 text-t12" aria-live="polite">
        {err ? <span className="text-amber" role="alert">{err}</span>
          : resolved ? <span className="text-ink-3">Watching <span className="text-ink-2">{resolved}</span>{quote && <> at <span className="num text-ink-2">{fmtPrice(quote.price)}</span> {quote.currency}</>}.</span> : null}
      </div>
    </Section>
  )
}

function AlertRow({ a, quote, onChange }: { a: Alert; quote: Quote | undefined; onChange: (fn: () => Promise<unknown>, ok?: string) => void }) {
  const [editing, setEditing] = useState(false)
  const [val, setVal] = useState(String(a.threshold ?? ''))
  const [confirm, setConfirm] = useState(false)
  const dist = alertDistance(a, quote)
  const save = () => {
    const t = Number(val)
    if (val.trim() !== '' && Number.isFinite(t) && t > 0) { onChange(() => api(`/api/alerts/${a.id}`, { method: 'PATCH', json: { threshold: t } })); setEditing(false) }
  }
  return (
    <li className={`flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-line py-3 first:border-t-0 ${a.active ? '' : 'opacity-65'}`}>
      <div className="flex min-w-[130px] items-center gap-2.5"><TickerLogo symbol={a.symbol} size={24} /><TickerLink symbol={a.symbol} className="text-t13 font-semibold">{a.symbol}</TickerLink></div>
      <div className="min-w-[170px] flex-1 text-t13 text-ink-2">
        {conditionLabel(a.type)}{' '}
        {editing ? (
          <span className="inline-flex items-center gap-1.5">
            <input className="input num w-[90px]" autoFocus inputMode="decimal" aria-label="New threshold" value={val} onChange={(e) => setVal(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEditing(false) }} />
            <button type="button" className="ed-link underline" onClick={save}>Save</button><button type="button" className="ed-link" onClick={() => setEditing(false)}>Cancel</button>
          </span>
        ) : <span className="num text-ink">{fmtThreshold(a, fmtPrice)}</span>}
      </div>
      <div className="min-w-[170px] text-t12">
        {quote ? (
          <>
            <span className="num text-ink">{fmtPrice(quote.price)}</span>
            {dist ? <span className={`ml-2 ${dist.beyond ? 'text-amber' : 'text-ink-3'}`}>{dist.text}</span> : isRsi(a.type) ? <span className="ml-2 text-ink-3">RSI is checked on the server</span> : null}
          </>
        ) : <span className="text-ink-3">Price unavailable</span>}
      </div>
      <div className="min-w-[110px] text-t12 text-ink-3">{a.lastTriggeredAt ? `Fired ${timeAgo(a.lastTriggeredAt)}` : 'Never fired'}</div>
      <div className="flex items-center gap-4 text-t12">
        <button type="button" className="text-ink-3 hover:text-ink" onClick={() => { setVal(String(a.threshold ?? '')); setEditing(true) }}>Edit</button>
        <button type="button" aria-pressed={!a.active} className={a.active ? 'text-ink-2 hover:text-ink' : 'font-semibold text-ink'} onClick={() => onChange(() => api(`/api/alerts/${a.id}`, { method: 'PATCH', json: { active: !a.active } }))}>{a.active ? 'Pause' : 'Resume'}</button>
        {confirm ? (
          <span className="inline-flex gap-3"><button type="button" className="text-loss hover:underline" onClick={() => onChange(() => api(`/api/alerts/${a.id}`, { method: 'DELETE' }), 'Alert deleted')}>Delete alert</button><button type="button" className="text-ink-3 hover:text-ink" onClick={() => setConfirm(false)}>Keep</button></span>
        ) : <button type="button" className="text-ink-3 hover:text-loss" onClick={() => setConfirm(true)}>Delete</button>}
      </div>
      <span className="sr-only">{a.active ? 'Active' : 'Paused'}</span>
    </li>
  )
}

export function Alerts() {
  const { pushToast } = useApp()
  const al = useApi<{ alerts: Alert[] }>('/api/alerts', 30000)
  const ev = useApi<{ events: AlertEvent[] }>('/api/alerts/events?since=0', 30000)
  const alerts = al.data?.alerts ?? []
  const symKey = [...new Set(alerts.map((a) => a.symbol.toUpperCase()))].sort().join(',')
  const qs = useApi<{ quotes: Quote[] }>(symKey ? `/api/quotes?symbols=${encodeURIComponent(symKey)}` : null, 20000)
  const quotes = useMemo(() => new Map((qs.data?.quotes ?? []).map((q) => [q.symbol.toUpperCase(), q])), [qs.data])
  const events = useMemo(() => [...(ev.data?.events ?? [])].sort((a, b) => b.ts - a.ts), [ev.data])
  const active = alerts.filter((a) => a.active).length

  const run = (fn: () => Promise<unknown>, ok?: string) => {
    fn().then(() => { al.reload(); if (ok) pushToast({ title: ok, body: '', tone: 'gain' }) })
      .catch((e) => pushToast({ title: 'Request failed', body: e instanceof Error ? e.message : 'Try again.', tone: 'loss' }))
  }

  return (
    <div className="ed-page flex flex-col pb-10" style={{ gap: 'var(--gap)' }}>
      <header><h1 className="m-0 text-t20 font-semibold tracking-[-.01em]">Alerts</h1></header>
      <CreateForm onCreated={al.reload} />
      <div className="grid items-start gap-x-12 gap-y-10 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Section title={alerts.length ? `Your alerts, ${active} of ${alerts.length} active` : 'Your alerts'}>
          {al.loading && !al.data ? <div className="flex flex-col gap-2 pt-3">{Array.from({ length: 3 }, (_, i) => <Skel key={i} className="h-[44px]" />)}</div>
            : al.error && !al.data ? <SectionError msg={`Alerts could not load: ${al.error}`} onRetry={al.reload} />
            : alerts.length === 0 ? <Empty>No alerts yet. Create one above, or use the alert tool on a chart.</Empty>
            : <ul className="m-0 list-none p-0">{alerts.map((a) => <AlertRow key={a.id} a={a} quote={quotes.get(a.symbol.toUpperCase())} onChange={run} />)}</ul>}
        </Section>
        <Section title="History">
          {ev.loading && !ev.data ? <div className="flex flex-col gap-2 pt-3">{Array.from({ length: 4 }, (_, i) => <Skel key={i} className="h-[40px]" />)}</div>
            : ev.error && !ev.data ? <SectionError msg={`History could not load: ${ev.error}`} onRetry={ev.reload} />
            : events.length === 0 ? <Empty>Nothing has triggered yet.</Empty>
            : (
              <ul className="m-0 max-h-[70vh] list-none overflow-y-auto p-0">
                {events.map((e) => (
                  <li key={e.id} className="flex items-start gap-2.5 border-t border-line py-2.5 first:border-t-0">
                    <TickerLogo symbol={e.symbol} size={24} />
                    <div className="min-w-0 flex-1">
                      <div className="text-t13 text-ink">{e.message}</div>
                      <div className="text-t12 text-ink-3"><TickerLink symbol={e.symbol}>{e.symbol}</TickerLink> at <span className="num">{fmtPrice(e.price)}</span>, {timeAgo(e.ts)}</div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
        </Section>
      </div>
    </div>
  )
}
