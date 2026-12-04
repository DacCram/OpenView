import { wsUrl } from './api'

export interface Tick { symbol: string; price: number; ts: number; volume?: number }
type TickCb = (t: Tick) => void
type AlertCb = (event: unknown) => void

const tickCbs = new Map<string, Set<TickCb>>()
const alertCbs = new Set<AlertCb>()
const statusCbs = new Set<(connected: boolean) => void>()
let ws: WebSocket | null = null
let connected = false
let retries = 0
let timer: ReturnType<typeof setTimeout> | undefined

const setConnected = (c: boolean) => { connected = c; statusCbs.forEach((f) => f(c)) }
export const isLive = () => connected
export const onLiveStatus = (f: (c: boolean) => void) => { statusCbs.add(f); return () => { statusCbs.delete(f) } }

function send(op: 'subscribe' | 'unsubscribe', symbols: string[]) {
  if (ws && ws.readyState === WebSocket.OPEN && symbols.length) ws.send(JSON.stringify({ op, symbols }))
}

function connect() {
  if (ws || tickCbs.size === 0 && alertCbs.size === 0) return
  try { ws = new WebSocket(wsUrl()) } catch { schedule(); return }
  ws.onopen = () => { retries = 0; setConnected(true); send('subscribe', [...tickCbs.keys()]) }
  ws.onmessage = (ev) => {
    try {
      const m = JSON.parse(ev.data as string)
      if (m.type === 'tick') tickCbs.get(m.symbol)?.forEach((f) => f(m as Tick))
      else if (m.type === 'alert') alertCbs.forEach((f) => f(m.event))
    } catch { /* ignore */ }
  }
  ws.onclose = () => { ws = null; setConnected(false); schedule() }
  ws.onerror = () => { ws?.close() }
}
function schedule() {
  if (timer) return
  retries++
  timer = setTimeout(() => { timer = undefined; connect() }, Math.min(30000, 1000 * 2 ** Math.min(retries, 5)))
}

export function subscribeTicks(symbols: string[], cb: TickCb): () => void {
  const fresh: string[] = []
  for (const s of symbols) {
    let set = tickCbs.get(s)
    if (!set) { set = new Set(); tickCbs.set(s, set); fresh.push(s) }
    set.add(cb)
  }
  if (!ws) connect(); else send('subscribe', fresh)
  return () => {
    const gone: string[] = []
    for (const s of symbols) {
      const set = tickCbs.get(s)
      set?.delete(cb)
      if (set && set.size === 0) { tickCbs.delete(s); gone.push(s) }
    }
    send('unsubscribe', gone)
  }
}
export function subscribeAlerts(cb: AlertCb): () => void {
  alertCbs.add(cb)
  if (!ws) connect()
  return () => { alertCbs.delete(cb) }
}
