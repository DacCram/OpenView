import { useEffect, useState } from 'react'
import { LEVEL_LABEL, triggerRefresh, useSyncStatus, useWsConnected, type StatusLevel } from '../../lib/status'
import { IconRefresh } from '../icons'
import { Menu } from './Menu'

const DOT: Record<StatusLevel, string> = { ok: 'bg-gain', degraded: 'bg-amber', down: 'bg-loss', unknown: 'bg-ink-3' }

const hms = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour12: false })
function ago(ms: number | null, now: number): string {
  if (ms == null) return 'never'
  const s = Math.max(0, Math.round((now - ms) / 1000))
  return s < 5 ? 'just now' : s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : `${Math.floor(s / 3600)}h ago`
}

function Row({ k, v, tone }: { k: string; v: string; tone?: 'ok' | 'warn' | 'bad' }) {
  const c = tone === 'bad' ? 'text-loss' : tone === 'warn' ? 'text-amber' : 'text-ink'
  return <div className="flex items-baseline justify-between gap-4 py-1"><span className="text-xs text-ink-2">{k}</span><span className={`num text-xs text-right ${c}`}>{v}</span></div>
}

/** ONE quiet status dot for the whole app (replaces every per-card "stale" chip). */
export function StatusPopover() {
  const s = useSyncStatus()
  const ws = useWsConnected()
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id) }, [])
  const label = LEVEL_LABEL[s.level]
  return (
    <Menu width={284} label="Data status" trigger={({ open }) => (
      <button type="button" aria-expanded={open} aria-label={`Data status: ${label}`} title={label} className="lift w-7 h-7 rounded-ctl inline-flex items-center justify-center">
        <span className={`w-2 h-2 rounded-full ${DOT[s.level]} ${s.refreshing ? 'animate-pulse' : ''}`} data-status={s.level} />
      </button>
    )}>
      {(close) => (
        <div className="p-3">
          <div className="flex items-center gap-2 mb-1.5">
            <span className={`w-2 h-2 rounded-full ${DOT[s.level]}`} />
            <span className="text-sm font-medium">{label}</span>
          </div>
          <div className="divide-y divide-line">
            <Row k="API" v={s.reachable == null ? 'checking…' : s.reachable ? `reachable${s.health?.version ? ' · v' + s.health.version : ''}` : 'unreachable'} tone={s.reachable === false ? 'bad' : undefined} />
            <Row k="Last sync" v={s.lastOk ? `${hms(s.lastOk)} · ${ago(s.lastOk, now)}` : 'never'} />
            <Row k="Data" v={s.level === 'degraded' ? 'some stale or failing' : s.level === 'down' ? 'cached only' : 'fresh'} tone={s.level === 'degraded' ? 'warn' : s.level === 'down' ? 'bad' : undefined} />
            <Row k="Live feed (WS)" v={ws ? 'connected' : 'reconnecting'} tone={ws ? undefined : 'warn'} />
            {s.health && <Row k="US live ticks" v={s.health.finnhub ? 'Finnhub' : 'polling'} />}
          </div>
          <button type="button" className="btn btn-accent w-full mt-3" disabled={s.refreshing} onClick={() => { triggerRefresh(); close() }}>
            <IconRefresh size={13} className={s.refreshing ? 'animate-spin' : ''} />Refresh now
          </button>
        </div>
      )}
    </Menu>
  )
}
