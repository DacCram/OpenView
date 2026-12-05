import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useParams, useSearchParams } from 'react-router-dom'
import '../styles/chart.css'
import { api, type Alert } from '../lib/api'
import { LAST_SYMBOL_KEY, useApp } from '../lib/AppContext'
import { chartStore } from '../lib/chartStore'
import { useChartPrefs } from '../lib/chartPrefs'
import { useApi, useMedia } from '../lib/hooks'
import { fmtPrice } from '../lib/format'
import { onLiveStatus, isLive } from '../lib/ws'
import { MAX_COMPARE } from '../lib/chart/compare'
import { indicatorLabel } from '../lib/chart/indicatorSeries'
import { HOTKEY_INTERVALS, supportsExtended, type ChartInterval } from '../lib/chart/intervals'
import { useFullscreen } from '../lib/chart/useFullscreen'
import { rangeCompatible, rangeToInterval, type RangeId } from '../lib/chart/ranges'
import { createSyncBus } from '../lib/chart/syncBus'
import { useIndicators } from '../lib/chart/useIndicators'
import { useLiveQuote } from '../lib/chart/useLiveQuote'
import { IndicatorManager } from '../components/IndicatorManager'
import { Splitter, useSplit } from '../components/Splitter'
import { ResearchPanel } from '../components/research/ResearchPanel'
import { ChartPane, type ChartPaneHandle, type MainRef } from '../components/chart/ChartPane'
import { MobileBar } from '../components/chart/MobileBar'
import { DrawingToolbar, useDrawings } from '../components/chart/drawings'
import { PaneHeader } from '../components/chart/PaneHeader'
import { RangeBar } from '../components/chart/RangeBar'
import { TopToolbar, type PopId } from '../components/chart/TopToolbar'

const norm = (s: string) => { try { return decodeURIComponent(s).toUpperCase() } catch { return s.toUpperCase() } }

/** Route component: `/c/:symbol`. */
export function Chart() {
  const { symbol } = useParams()
  if (!symbol) {
    let last = 'AAPL'
    try { last = localStorage.getItem(LAST_SYMBOL_KEY) || 'AAPL' } catch { /* ignore */ }
    return <Navigate to={`/c/${encodeURIComponent(last)}`} replace />
  }
  return <Workspace symbol={norm(symbol)} />
}
export default Chart

function Workspace({ symbol }: { symbol: string }) {
  const { setPeek, pushToast, setSearchOpen } = useApp()
  const [prefs, patch] = useChartPrefs()
  const [inds, setInds] = useIndicators()
  const [compare, setCompare] = useState<string[]>([])
  const [range, setRange] = useState<RangeId | null>(null)
  const [rangeNonce, setRangeNonce] = useState(0)
  const [open, setOpen] = useState<PopId | null>(null)
  const [autoScale, setAutoScale] = useState(true)
  const [live, setLive] = useState(isLive())
  const [main1, setMain1] = useState<MainRef | null>(null)
  const [activePane, setActivePane] = useState<1 | 2>(1)
  const [dtOpen, setDtOpen] = useState(false)
  const [params, setParams] = useSearchParams()
  const [bottomH, setBottomH] = useSplit('ov.chart.bottom', 320, 140, 760)
  const rootRef = useRef<HTMLDivElement>(null)
  const fs = useFullscreen(rootRef)
  const mobile = useMedia('(max-width: 767px)')
  const pane1 = useRef<ChartPaneHandle>(null)
  const bus = useMemo(createSyncBus, [])
  const split = prefs.layout === '2x1'

  useEffect(() => { setPeek(symbol) }, [symbol, setPeek])
  // /stock/:symbol redirects here with ?panel=research
  const panelParam = params.get('panel')
  useEffect(() => { if (panelParam === 'research') patch({ research: true }) }, [panelParam, patch])
  const toggleResearch = useCallback(() => {
    patch({ research: !prefs.research })
    if (params.get('panel')) { const n = new URLSearchParams(params); n.delete('panel'); setParams(n, { replace: true }) }
  }, [patch, prefs.research, params, setParams])
  useEffect(() => onLiveStatus(setLive), [])

  const lq = useLiveQuote(symbol)
  const alerts = useApi<{ alerts: Alert[] }>('/api/alerts')
  const symAlerts = useMemo(
    () => (alerts.data?.alerts ?? []).filter((a) => a.symbol === symbol && a.active && (a.type === 'price_above' || a.type === 'price_below') && a.threshold != null),
    [alerts.data, symbol],
  )

  // ---- compare (never includes the main symbol; max 5)
  const compareList = useMemo(() => compare.filter((s) => s !== symbol), [compare, symbol])
  const forcedPercent = compareList.length > 0
  const scale = forcedPercent ? 'percent' : prefs.scale
  const addCompare = useCallback((s: string) => setCompare((p) => (p.includes(s) || p.length >= MAX_COMPARE ? p : [...p, s])), [])
  const removeCompare = useCallback((s: string) => setCompare((p) => p.filter((x) => x !== s)), [])

  // ---- drawings (owned by the drawings hook; pane 2 never has drawings)
  const drawings = useDrawings({ chart: main1?.chart ?? null, series: main1?.series ?? null, symbol, enabled: scale !== 'percent' })
  const onMain1 = useCallback((m: MainRef | null) => setMain1(m), [])

  // ---- Object Tree bridge: merge-set only indicators/symbol/actions
  useEffect(() => {
    chartStore.set({ symbol, indicators: inds.map((i) => ({ id: i.id, label: indicatorLabel(i), visible: i.visible })) })
  }, [symbol, inds])
  useEffect(() => {
    chartStore.set({
      actions: {
        ...chartStore.get().actions,
        toggleIndicator: (id: string) => setInds((p) => p.map((i) => (i.id === id ? { ...i, visible: !i.visible } : i))),
        removeIndicator: (id: string) => setInds((p) => p.filter((i) => i.id !== id)),
      },
    })
    return () => chartStore.reset()
  }, [setInds])

  // ---- interval / range
  const onInterval = useCallback((i: ChartInterval) => {
    patch({ interval: i })
    setRange((r) => (r && !rangeCompatible(r, i) ? null : r))
  }, [patch])
  const onRange = useCallback((r: RangeId) => {
    setRange(r)
    patch({ interval: rangeToInterval(r) })
    setRangeNonce((n) => n + 1)
  }, [patch])

  // ---- actions
  const openSpotlight = useCallback(() => {
    if (typeof setSearchOpen === 'function') setSearchOpen(true)
    else window.dispatchEvent(new CustomEvent('ov:spotlight'))
  }, [setSearchOpen])

  const createAlert = useCallback(async (type: 'price_above' | 'price_below', threshold: number) => {
    try {
      await api('/api/alerts', { method: 'POST', json: { symbol, type, threshold } })
      pushToast({ title: 'Alert created', body: `${symbol} ${type === 'price_above' ? '≥' : '≤'} ${fmtPrice(threshold)}`, tone: 'gain' })
      alerts.reload()
    } catch (e) {
      pushToast({ title: 'Alert failed', body: e instanceof Error ? e.message : 'error', tone: 'loss' })
    }
  }, [symbol, pushToast, alerts])

  const screenshot = useCallback(() => {
    const canvas = pane1.current?.screenshot()
    if (!canvas) { pushToast({ title: 'Screenshot unavailable', body: 'Chart is not ready yet.', tone: 'loss' }); return }
    canvas.toBlob((blob) => {
      if (!blob) return
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${symbol.replace(/[^A-Za-z0-9._-]/g, '_')}-${prefs.interval}-${new Date().toISOString().slice(0, 10)}.png`
      document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 2000)
    }, 'image/png')
  }, [symbol, prefs.interval, pushToast])

  // ---- hotkeys. Chart page only (this component unmounts elsewhere); skipped while typing.
  // 1-6 timeframes, Alt+I indicators, Alt+C compare, Alt+L log scale, Esc cancels the armed drawing tool / leaves full screen.
  // Alt+T/H/V/F select drawing tools inside useDrawings. Popovers and dialogs close themselves on Esc.
  const hk = useRef({ prefs, open, forcedPercent, drawings, fs, onInterval })
  hk.current = { prefs, open, forcedPercent, drawings, fs, onInterval }
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      const h = hk.current
      const t = e.target as HTMLElement | null
      const typing = !!t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        if (e.code === 'KeyI') { e.preventDefault(); setOpen((o) => (o === 'indicators' ? null : 'indicators')) }
        else if (e.code === 'KeyC') { e.preventDefault(); setOpen((o) => (o === 'compare' ? null : 'compare')) }
        else if (e.code === 'KeyL' && !typing) { e.preventDefault(); if (!h.forcedPercent) patch({ scale: h.prefs.scale === 'log' ? 'normal' : 'log' }) }
        return
      }
      if (typing || e.ctrlKey || e.metaKey) return
      if (e.key === 'Escape') {
        if (h.open) return
        if (h.drawings.tool != null) h.drawings.setTool(null)
        else if (h.fs.active) h.fs.exit()
        return
      }
      if (e.shiftKey || h.open === 'indicators') return
      const n = /^[1-6]$/.test(e.key) ? Number(e.key) : 0
      if (n) { e.preventDefault(); h.onInterval(HOTKEY_INTERVALS[n - 1]) }
    }
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
  }, [patch])

  const toolbarProps = {
    symbol, name: lq.quote?.name, live: lq, prefs, patchPrefs: patch,
    interval: prefs.interval, onInterval, ctype: prefs.ctype, onCtype: (c: typeof prefs.ctype) => patch({ ctype: c }),
    indicators: inds,
    compare: compareList, onAddCompare: addCompare, onRemoveCompare: removeCompare, forcedPercent,
    drawings, open, setOpen, onSpotlight: openSpotlight, onCreateAlert: createAlert, onScreenshot: screenshot,
    targetsOn: prefs.targets, onToggleTargets: () => patch({ targets: !prefs.targets }),
    researchOpen: prefs.research, onToggleResearch: toggleResearch,
    fullscreen: fs.active, onToggleFullscreen: fs.toggle, compact: mobile,
  }

  return (
    <div ref={rootRef} className={`cv-root h-full w-full min-h-0 overflow-hidden flex flex-col ${fs.fallback ? 'cv-fixed' : ''}`} data-chart-page>
      <TopToolbar {...toolbarProps} />

      <div className="flex-1 min-h-0 flex flex-col">
        <div className="flex-1 min-h-[180px] flex relative">
          {!mobile && <div className="cv-panel shrink-0 min-h-0 overflow-y-auto overflow-x-hidden cv-noscroll" style={{ width: 46 }}><DrawingToolbar api={drawings} /></div>}

          <div className="flex-1 min-w-0 min-h-0 flex relative">
            <ChartPane
              ref={pane1} paneId="p1" symbol={symbol} name={lq.quote?.name} interval={prefs.interval} ctype={prefs.ctype}
              indicators={inds} compare={compareList} onRemoveCompare={removeCompare} scale={scale}
              grid={prefs.grid} watermark={prefs.watermark} tz={prefs.tz} range={range} rangeNonce={rangeNonce}
              alerts={symAlerts} extended={prefs.extended} targets={prefs.targets}
              sync={split && prefs.crosshairSync ? bus : null} active={split && activePane === 1}
              live={live} onMain={onMain1} onAutoScale={setAutoScale} onActivate={() => setActivePane(1)}
              header={split ? (
                <PaneHeader symbol={symbol} name={lq.quote?.name} interval={prefs.interval} onInterval={onInterval} onSpotlight={openSpotlight} label="Main" />
              ) : undefined}
              key={symbol}
            />
            {split && (
              <>
                <div className="cv-split-rule" />
                <SecondPane
                  symbol={prefs.pane2.symbol} interval={prefs.pane2.interval}
                  onSymbol={(s) => patch({ pane2: { ...prefs.pane2, symbol: s } })}
                  onInterval={(i) => patch({ pane2: { ...prefs.pane2, interval: i } })}
                  prefs={prefs} indicators={inds} live={live} bus={prefs.crosshairSync ? bus : null}
                  active={activePane === 2} onActivate={() => setActivePane(2)}
                />
              </>
            )}
            {mobile && (
              <>
                <MobileBar
                  interval={prefs.interval} onInterval={onInterval} ctype={prefs.ctype} onCtype={(c) => patch({ ctype: c })}
                  indicatorCount={inds.filter((i) => i.visible).length} onIndicators={() => setOpen(open === 'indicators' ? null : 'indicators')}
                  drawOpen={dtOpen} onDraw={() => setDtOpen((v) => !v)} fullscreen={fs.active} onFullscreen={fs.toggle}
                  open={open} setOpen={setOpen}
                />
                {dtOpen && (
                  <div className="cv-fab cv-noscroll" style={{ position: 'absolute', left: 8, top: 8, bottom: 96, width: 48, zIndex: 20, borderRadius: 10, overflowY: 'auto', overflowX: 'hidden' }}>
                    <DrawingToolbar api={drawings} />
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        <RangeBar
          range={range} onRange={onRange} tz={prefs.tz} onTz={(tz) => patch({ tz })}
          scale={scale} forcedPercent={forcedPercent} onScale={(scale) => patch({ scale })}
          autoScale={autoScale} onAuto={() => pane1.current?.setAutoScale(!autoScale)}
          extended={prefs.extended} extendedAvailable={supportsExtended(prefs.interval)} onExtended={(v) => patch({ extended: v })}
        />

        {prefs.research && (
          <>
            <Splitter axis="y" invert label="Resize research panel" onDrag={(dy) => setBottomH((h) => h + dy)} onReset={() => setBottomH(320)} />
            <section aria-label="Research" className="cv-panel shrink min-h-0 overflow-y-auto overflow-x-hidden" style={{ height: bottomH, maxHeight: 'calc(100% - 230px)' }}>
              <ResearchPanel symbol={symbol} />
            </section>
          </>
        )}
      </div>

      {open === 'indicators' && <IndicatorManager value={inds} onChange={setInds} onClose={() => setOpen(null)} />}
    </div>
  )
}

/** Independent second chart (own symbol + interval). No drawings. */
function SecondPane({ symbol, interval, onSymbol, onInterval, prefs, indicators, live, bus, active, onActivate }: {
  symbol: string; interval: ChartInterval; onSymbol: (s: string) => void; onInterval: (i: ChartInterval) => void
  prefs: ReturnType<typeof useChartPrefs>[0]; indicators: ReturnType<typeof useIndicators>[0]; live: boolean
  bus: ReturnType<typeof createSyncBus> | null; active: boolean; onActivate: () => void
}) {
  const lq = useLiveQuote(symbol)
  return (
    <ChartPane
      key={symbol} paneId="p2" symbol={symbol} name={lq.quote?.name} interval={interval} ctype={prefs.ctype}
      indicators={indicators} extended={prefs.extended} scale={prefs.scale === 'percent' ? 'normal' : prefs.scale} grid={prefs.grid} watermark={prefs.watermark} tz={prefs.tz}
      range={null} rangeNonce={0} sync={bus} active={active} live={live} onActivate={onActivate}
      header={<PaneHeader symbol={symbol} name={lq.quote?.name} interval={interval} onInterval={onInterval} onSymbol={onSymbol} label="Pane 2" />}
    />
  )
}
