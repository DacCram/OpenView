import { useCallback, useEffect, useRef } from 'react'
import { api } from '../api'
import { useLocalStorage } from '../hooks'
import { DEFAULT_INDICATORS, type IndicatorInstance } from '../indicators'

/** Indicator list persisted in localStorage and synced (best effort, debounced) to server prefs `indicators`. */
export function useIndicators(): [IndicatorInstance[], (f: (p: IndicatorInstance[]) => IndicatorInstance[]) => void] {
  const [inds, setRaw] = useLocalStorage<IndicatorInstance[]>('ov.indicators', DEFAULT_INDICATORS)
  const baseline = useRef(JSON.stringify(inds))
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    api<unknown>('/api/prefs/indicators').then((r) => {
      const j = r && typeof r === 'object' && 'json' in (r as object) ? (r as { json: unknown }).json : r
      if (Array.isArray(j) && j.length && !localStorage.getItem('ov.indicators')) setRaw(j as IndicatorInstance[])
    }).catch(() => undefined)
  }, [setRaw])

  useEffect(() => {
    if (JSON.stringify(inds) === baseline.current) return // nothing changed from what was loaded
    clearTimeout(timer.current)
    const snapshot = JSON.stringify(inds)
    // baseline tracks what the server last accepted, so reverting to the original list still syncs
    timer.current = setTimeout(() => { api('/api/prefs/indicators', { method: 'PUT', json: { json: inds } }).then(() => { baseline.current = snapshot }).catch(() => undefined) }, 600)
    return () => clearTimeout(timer.current)
  }, [inds])

  const update = useCallback((f: (p: IndicatorInstance[]) => IndicatorInstance[]) => setRaw(f), [setRaw])
  return [inds, update]
}
