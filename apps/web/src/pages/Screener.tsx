import { useCallback, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api } from '../lib/api'
import { P, type HeatPeriod, type ScreenerResponse, type ScreenerRowV4 } from '../lib/apiV4'
import { resolveAlias } from '../lib/aliases'
import { useApi, useLocalStorage } from '../lib/hooks'
import {
  DEFAULT_COLS, applyFilters, mergeRows, normalizeCols, normalizeTicker, parseScreenQuery, serializeScreen, sortRows, toCsv, toggleSort, uniqueSectors,
  type ColKey, type HeatIndex, type Preset, type ScreenFilters, type ScreenState, type ViewMode,
} from '../lib/screenerLogic'
import { Freshness } from '../components/Freshness'
import { Segmented } from '../components/ui'
import { Heatmap } from '../components/heatmap/Heatmap'
import { ChartGrid } from '../components/screener/ChartGrid'
import { ColumnPicker } from '../components/screener/ColumnPicker'
import { FilterBar } from '../components/screener/FilterBar'
import { SavedScreens } from '../components/screener/SavedScreens'
import { ScreenerTable } from '../components/screener/ScreenerTable'
import { downloadText } from '../components/screener/download'
import { Empty, SectionError, Skel } from '../components/macro/Panel'

const VIEW_ITEMS = [{ id: 'table', label: 'Table' }, { id: 'grid', label: 'Charts' }, { id: 'heat', label: 'Heatmap' }] as const
const HEAT_INDEX_ITEMS = [{ id: 'sp500', label: 'S&P 500' }, { id: 'ndx', label: 'Nasdaq 100' }, { id: 'ftse', label: 'FTSE 100' }, { id: 'tracked', label: 'Tracked' }] as const
const HEAT_PERIOD_ITEMS = [{ id: '1d', label: '1D' }, { id: '1w', label: '1W' }, { id: '1m', label: '1M' }, { id: 'ytd', label: 'YTD' }] as const

export function Screener() {
  const [sp, setSp] = useSearchParams()
  const state = useMemo(() => parseScreenQuery(sp), [sp])
  const [savedCols, setSavedCols] = useLocalStorage<string[]>('ov.screener.cols', [...DEFAULT_COLS])
  const [pins, setPins] = useLocalStorage<string[]>('ov.screener.pins', [])
  const [extras, setExtras] = useLocalStorage<string[]>('ov.screener.extra', [])
  const cols = useMemo(() => normalizeCols(state.cols ?? savedCols), [state.cols, savedCols])

  const data = useApi<ScreenerResponse>(P.screener(extras), 300000)
  const [probed, setProbed] = useState<ScreenerRowV4[]>([])
  const [addText, setAddText] = useState('')
  const [addMsg, setAddMsg] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [copied, setCopied] = useState(false)

  const setState = useCallback((next: ScreenState) => { setSp(new URLSearchParams(serializeScreen(next)), { replace: true }) }, [setSp])
  const patch = (p: Partial<ScreenState>) => setState({ ...state, ...p })
  const setFilters = (filters: ScreenFilters) => patch({ filters })
  const applyPreset = (p: Preset) => patch({ filters: p.filters, sort: p.sort })

  const all = useMemo(() => mergeRows(data.data?.rows ?? [], probed.filter((r) => extras.includes(r.symbol.toUpperCase()))), [data.data, probed, extras])
  const filtered = useMemo(() => applyFilters(all, state.filters), [all, state.filters])
  const shown = useMemo(() => sortRows(filtered, state.sort, pins), [filtered, state.sort, pins])
  const sectors = useMemo(() => uniqueSectors(all), [all])
  const loadingFirst = data.loading && !data.data
  const failedFirst = !data.data && !!data.error

  const setCols = (c: ColKey[]) => { setSavedCols(c); if (state.cols) patch({ cols: c }) }
  const onSort = (k: ColKey, additive: boolean) => patch({ sort: toggleSort(state.sort, k, additive) })
  const togglePin = (s: string) => setPins((p) => (p.some((x) => x.toUpperCase() === s.toUpperCase()) ? p.filter((x) => x.toUpperCase() !== s.toUpperCase()) : [...p, s.toUpperCase()]))

  const shareQuery = serializeScreen({ ...state, cols })
  const copyLink = async () => {
    const url = `${location.origin}${location.pathname}${shareQuery ? `?${shareQuery}` : ''}`
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1800) }
    catch { window.prompt('Copy this link', url) }
  }
  const applySaved = (query: string) => { const s = parseScreenQuery(query); if (s.cols) setSavedCols(s.cols); setState(s) }
  const exportCsv = () => downloadText(`openview-screener-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(shown, cols))

  const addSymbol = async (e: React.FormEvent) => {
    e.preventDefault()
    const sym = normalizeTicker(resolveAlias(addText) ?? addText)
    if (!sym) return
    setAddMsg(null)
    if (all.some((r) => r.symbol.toUpperCase() === sym)) { setAddMsg(`${sym} is already in the list.`); return }
    setAdding(true)
    try {
      const res = await api<ScreenerResponse>(P.screener([sym]))
      const row = res.rows.find((r) => r.symbol.toUpperCase() === sym)
      if (!row) setAddMsg(`No screener data for ${sym}.`)
      else { setProbed((p) => mergeRows(p, [row])); setExtras((x) => (x.includes(sym) ? x : [...x, sym])); setAddText('') }
    } catch (err) { setAddMsg(err instanceof Error ? `Could not add ${sym}: ${err.message}` : `Could not add ${sym}.`) }
    finally { setAdding(false) }
  }

  return (
    <div className="mx-auto flex h-full w-full max-w-[1680px] flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 items-baseline gap-4">
          <h1 className="m-0 text-t20 font-semibold tracking-[-.01em]">Screener</h1>
          <Freshness meta={data.data ?? (data.error ? { error: data.error, stale: true } : null)} onRetry={data.reload} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <form className="flex items-center gap-1.5" onSubmit={addSymbol}>
            <input className="input w-[150px]" placeholder="Add symbol, e.g. SHEL.L" aria-label="Add symbol" value={addText} onChange={(e) => setAddText(e.target.value)} />
            <button className="btn" type="submit" disabled={adding || !addText.trim()}>{adding ? 'Adding' : 'Add symbol'}</button>
          </form>
          <SavedScreens query={shareQuery} onApply={applySaved} />
          {state.view !== 'heat' && <ColumnPicker cols={cols} onChange={setCols} />}
          <button type="button" className="btn" onClick={() => void copyLink()}>{copied ? 'Link copied' : 'Copy link'}</button>
          {state.view !== 'heat' && <button type="button" className="btn" onClick={exportCsv} disabled={!shown.length}>Export CSV</button>}
        </div>
      </header>
      {addMsg && <div className="-mt-2 text-t12 text-ink-2" role="status">{addMsg}</div>}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented items={VIEW_ITEMS} value={state.view} onChange={(v) => patch({ view: v as ViewMode })} />
        {state.view === 'heat' && (
          <div className="flex flex-wrap items-center gap-3">
            <Segmented items={HEAT_INDEX_ITEMS} value={state.heat.index} onChange={(v) => patch({ heat: { ...state.heat, index: v as HeatIndex } })} />
            <Segmented items={HEAT_PERIOD_ITEMS} value={state.heat.period} onChange={(v) => patch({ heat: { ...state.heat, period: v as HeatPeriod } })} />
          </div>
        )}
      </div>

      {state.view === 'heat' ? <Heatmap index={state.heat.index} period={state.heat.period} /> : (
        <>
          <FilterBar filters={state.filters} onChange={setFilters} onPreset={applyPreset} sectors={sectors} shown={filtered.length} total={all.length} />
          <div className="min-h-[360px] flex-1 min-w-0">
            {loadingFirst ? <div className="flex flex-col gap-2 pt-1">{Array.from({ length: 10 }, (_, i) => <Skel key={i} className="h-9" />)}</div>
              : failedFirst ? <SectionError msg={`The screener could not load: ${data.error}`} onRetry={data.reload} />
              : all.length === 0 ? <Empty>The screener universe is empty. The server may still be building it; Retry in a minute.<button type="button" className="ed-link underline ml-2" onClick={data.reload}>Retry</button></Empty>
              : shown.length === 0 ? <Empty>No names match these filters. <button type="button" className="ed-link underline underline-offset-2" onClick={() => setFilters({ ...state.filters, q: '', sectors: [], regions: [], indices: [], symbols: [], ranges: {} })}>Clear all filters</button></Empty>
              : state.view === 'grid' ? <ChartGrid rows={shown} />
              : <ScreenerTable rows={shown} cols={cols} sort={state.sort} onSort={onSort} pins={pins} onPin={togglePin} extras={extras} onRemoveExtra={(s) => setExtras((x) => x.filter((y) => y.toUpperCase() !== s.toUpperCase()))} />}
          </div>
          {state.view === 'table' && shown.length > 0 && (
            <p className="m-0 text-2xs text-ink-3">Click a heading to sort; Shift-click adds a secondary sort. Missing values sort last and never match a numeric filter.</p>
          )}
        </>
      )}
    </div>
  )
}
