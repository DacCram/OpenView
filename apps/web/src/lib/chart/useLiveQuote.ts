import { useEffect, useRef, useState } from 'react'
import type { Quote } from '../api'
import { useApi } from '../hooks'
import { isLive, onLiveStatus, subscribeTicks } from '../ws'

export interface LiveQuote {
  quote: Quote | null
  price: number | null
  change: number | null
  changePct: number | null
  live: boolean
  /** 'up' | 'down' for the last price move; `flashKey` changes on every move so a keyed element re-runs the CSS flash */
  flash: 'up' | 'down' | null
  flashKey: number
  error: string | null
}

/** Quote polling (30s) overlaid with live WS ticks (throttled to ~4/s). */
export function useLiveQuote(symbol: string): LiveQuote {
  const q = useApi<Quote>(`/api/quote/${encodeURIComponent(symbol)}`, 30000)
  const [tick, setTick] = useState<number | null>(null)
  const [live, setLive] = useState(isLive())
  const [flash, setFlash] = useState<{ dir: 'up' | 'down' | null; key: number }>({ dir: null, key: 0 })
  const last = useRef<number | null>(null)

  useEffect(() => onLiveStatus(setLive), [])
  useEffect(() => {
    setTick(null); last.current = null
    let pending: number | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    const off = subscribeTicks([symbol], (t) => {
      pending = t.price
      if (!timer) timer = setTimeout(() => { timer = undefined; if (pending != null) setTick(pending) }, 250)
    })
    return () => { off(); clearTimeout(timer) }
  }, [symbol])

  const quote = q.data && q.data.symbol?.toUpperCase() === symbol.toUpperCase() ? q.data : null
  const price = tick ?? quote?.price ?? null
  useEffect(() => {
    if (price == null) return
    const prev = last.current
    last.current = price
    if (prev != null && prev !== price) setFlash((f) => ({ dir: price > prev ? 'up' : 'down', key: f.key + 1 }))
  }, [price])

  const prevClose = quote?.prevClose
  const change = price != null && prevClose ? price - prevClose : quote?.change ?? null
  const changePct = price != null && prevClose ? ((price - prevClose) / prevClose) * 100 : quote?.changePct ?? null
  return { quote, price, change, changePct, live, flash: flash.dir, flashKey: flash.key, error: q.error }
}
