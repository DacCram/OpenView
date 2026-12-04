import { useEffect, useRef, useState } from 'react'
import { useMatch } from 'react-router-dom'
import { useApp, PANEL_IDS, type PanelId } from '../lib/AppContext'
import { isTyping, useMedia } from '../lib/hooks'
import { PANELS, PanelBody } from './panels'
import { IconChevron } from './icons'

const PANEL_W = 360
const ITEM = 36
const GAP = 4
const PAD = 8

/** Desktop: collapsible panel + 44px icon dock (TradingView style). Mobile: floating button + bottom sheet. */
export function RightPanel() {
  const desktop = useMedia('(min-width: 768px)')
  return desktop ? <DesktopPanel /> : <MobileSheet />
}

function useShortcuts() {
  const { panelOpen, setPanelOpen, setPanel, panel } = useApp()
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (isTyping(e) || e.metaKey || e.ctrlKey) return
      if (e.key === ']' && !e.altKey) { e.preventDefault(); setPanelOpen(!panelOpen); return }
      if (e.altKey && /^Digit[1-6]$/.test(e.code)) {
        e.preventDefault()
        const id = PANELS[Number(e.code.slice(5)) - 1].id
        if (id === panel && panelOpen) setPanelOpen(false); else { setPanel(id); setPanelOpen(true) }
      }
    }
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
  }, [panelOpen, setPanelOpen, setPanel, panel])
}

function DesktopPanel() {
  const { panel, setPanel, panelOpen, setPanelOpen } = useApp()
  useShortcuts()
  // keep the body mounted until the close transition finishes
  const [mounted, setMounted] = useState(panelOpen)
  useEffect(() => {
    if (panelOpen) { setMounted(true); return }
    const id = setTimeout(() => setMounted(false), 320)
    return () => clearTimeout(id)
  }, [panelOpen])
  const idx = Math.max(0, PANEL_IDS.indexOf(panel))

  return (
    <aside className="relative z-20 flex shrink-0 h-full" aria-label="Side panel">
      <div className="h-full overflow-hidden border-l border-line bg-panel" style={{ width: panelOpen ? PANEL_W : 0, transition: 'width .3s cubic-bezier(.3,.9,.3,1)', borderLeftWidth: panelOpen ? 1 : 0 }} aria-hidden={!panelOpen}>
        <div className="h-full" style={{ width: PANEL_W, opacity: panelOpen ? 1 : 0, transition: 'opacity .2s ease' }}>
          {mounted && <div key={panel} className="h-full panel-in"><PanelBody id={panel} /></div>}
        </div>
      </div>
      <nav className="relative h-full w-dock shrink-0 border-l border-line bg-panel flex flex-col items-center" style={{ paddingTop: PAD }} aria-label="Panels">
        <span aria-hidden className="absolute left-0 w-[2px] bg-accent"
          style={{ top: PAD + 6, height: ITEM - 12, transform: `translateY(${idx * (ITEM + GAP)}px)`, opacity: panelOpen ? 1 : 0.35, transition: 'transform .3s cubic-bezier(.3,.9,.3,1), opacity .2s' }} />
        <div className="flex flex-col" style={{ gap: GAP }}>
          {PANELS.map((p) => {
            const active = p.id === panel && panelOpen
            return (
              <span key={p.id} className="tip tip-l">
                <button className={`lift w-9 h-9 rounded-ctl flex items-center justify-center ${active ? 'text-ink bg-hover/[.08]' : 'text-ink-3 hover:text-ink'}`}
                  aria-label={p.label} aria-pressed={active}
                  onClick={() => { if (p.id === panel && panelOpen) setPanelOpen(false); else { setPanel(p.id); setPanelOpen(true) } }}>
                  {p.icon}
                </button>
                <span className="tip-bubble" role="tooltip">{p.label}<kbd className="kbd">Alt {p.key}</kbd></span>
              </span>
            )
          })}
        </div>
        <div className="flex-1" />
        <span className="tip tip-l mb-2">
          <button className="lift w-9 h-9 rounded-ctl flex items-center justify-center text-ink-3 hover:text-ink" aria-label={panelOpen ? 'Collapse panel' : 'Expand panel'} onClick={() => setPanelOpen(!panelOpen)}>
            <IconChevron size={16} style={{ transform: panelOpen ? 'none' : 'rotate(180deg)', transition: 'transform .3s' }} />
          </button>
          <span className="tip-bubble" role="tooltip">{panelOpen ? 'Collapse' : 'Expand'}<kbd className="kbd">]</kbd></span>
        </span>
      </nav>
    </aside>
  )
}

function MobileSheet() {
  const { panel, setPanel, railOpen, setRailOpen } = useApp()
  const [everOpen, setEverOpen] = useState(false)
  const [dy, setDy] = useState(0)
  const start = useRef<number | null>(null)
  useEffect(() => { if (railOpen) setEverOpen(true) }, [railOpen])
  const move = (y: number) => { if (start.current != null) setDy(Math.max(0, y - start.current)) }
  const end = () => { if (start.current == null) return; start.current = null; if (dy > 80) setRailOpen(false); setDy(0) }
  const select = (id: PanelId) => setPanel(id)
  // On the chart page keep the FAB off the price axis / LIVE badge / range bar: float it over the plot, left of the axis gutter.
  const onChart = !!useMatch('/c/:symbol')
  const fabPos = onChart ? { right: 72, bottom: 'calc(150px + env(safe-area-inset-bottom))' } : { bottom: 'calc(60px + env(safe-area-inset-bottom))' }

  return (
    <>
      <button className={`fixed z-30 ${onChart ? '' : 'right-3'} w-11 h-11 rounded-full flex items-center justify-center bg-pop border border-line-strong text-ink shadow-pop`}
        style={{ ...fabPos, opacity: railOpen ? 0 : 1, pointerEvents: railOpen ? 'none' : 'auto', transition: 'opacity .2s' }}
        onClick={() => setRailOpen(true)} aria-label="Open side panel">
        {PANELS.find((p) => p.id === panel)?.icon}
      </button>
      <div className="fixed inset-0 z-40 bg-black/50" style={{ opacity: railOpen ? 1 : 0, pointerEvents: railOpen ? 'auto' : 'none', transition: 'opacity .25s' }} onClick={() => setRailOpen(false)} />
      <section className="fixed inset-x-0 bottom-0 z-40 h-[65vh] max-h-[65dvh] flex flex-col rounded-t-[14px] bg-pop border border-line-strong border-b-0 shadow-pop sheet-up"
        style={{ transform: railOpen ? `translateY(${dy}px)` : 'translateY(105%)', transition: start.current != null ? 'none' : undefined, paddingBottom: 'calc(52px + env(safe-area-inset-bottom))' }}
        aria-hidden={!railOpen} role="dialog" aria-label="Side panel">
        <div className="shrink-0 pt-2 pb-1 flex justify-center touch-none cursor-grab" onPointerDown={(e) => { start.current = e.clientY; (e.target as HTMLElement).setPointerCapture(e.pointerId) }}
          onPointerMove={(e) => move(e.clientY)} onPointerUp={end} onPointerCancel={end}>
          <span className="w-10 h-1 rounded-full bg-hover/25" />
        </div>
        <div className="shrink-0 flex items-center px-2 overflow-x-auto no-scrollbar border-b border-line" role="group" aria-label="Panels">
          {PANELS.map((p) => (
            <button key={p.id} onClick={() => select(p.id)} aria-current={p.id === panel ? 'true' : undefined}
              className={`relative flex items-center gap-1.5 px-3 h-9 text-[12.5px] font-medium whitespace-nowrap transition-colors ${p.id === panel ? 'text-ink' : 'text-ink-3'}`}>
              {p.id === panel && <span aria-hidden className="absolute inset-x-3 bottom-0 h-[2px] bg-accent" />}
              <span>{p.label}</span>
            </button>
          ))}
        </div>
        <div className="flex-1 min-h-0">{everOpen && <div key={panel} className="h-full panel-in"><PanelBody id={panel} /></div>}</div>
      </section>
    </>
  )
}
