import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import '../../../styles/drawings.css'
import {
  TOOL_GROUPS, defaultToolOfGroup, groupOfTool, toolById,
  type MagnetMode, type ToolGroup, type ToolId,
} from './catalog'
import { Chevron, ToolIcon, UtilIcon } from './icons'
import type { DrawingsApi } from './types'

const LAST_KEY = 'ov.drawingToolbar.last'
const HOVER_OPEN_MS = 350
const TIP_DELAY_MS = 120
const ROW_H = 34

type Rect = { left: number; top: number; right: number; bottom: number; width: number; height: number }
const toRect = (el: Element): Rect => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height } }

type Fly =
  | { kind: 'group'; id: string; rect: Rect; hover: boolean }
  | { kind: 'magnet'; rect: Rect; hover: boolean }
  | { kind: 'clear'; rect: Rect; hover: boolean }
interface Tip { label: string; shortcut?: string; rect: Rect }

function loadLast(): Record<string, ToolId> {
  try { return JSON.parse(localStorage.getItem(LAST_KEY) ?? '{}') as Record<string, ToolId> } catch { return {} }
}

function placePanel(rect: Rect, w: number, h: number, compact: boolean): { style: CSSProperties; origin: string } {
  const vw = window.innerWidth, vh = window.innerHeight
  if (!compact) {
    const top = Math.max(8, Math.min(rect.top, vh - h - 8))
    return { style: { left: rect.right + 8, top }, origin: 'left top' }
  }
  const left = Math.max(8, Math.min(rect.left, vw - w - 8))
  const flipUp = rect.bottom + h + 16 > vh && rect.top - h - 8 > 8
  return { style: { left, top: flipUp ? rect.top - h - 8 : rect.bottom + 8 }, origin: flipUp ? 'left bottom' : 'left top' }
}

function Kbd({ children }: { children: ReactNode }) { return <kbd className="ovd-kbd">{children}</kbd> }

export function DrawingToolbar({ api, compact = false }: { api: DrawingsApi; compact?: boolean }) {
  const [last, setLast] = useState<Record<string, ToolId>>(loadLast)
  const [fly, setFly] = useState<Fly | null>(null)
  const [tip, setTip] = useState<Tip | null>(null)
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const tipTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastMagnet = useRef<Exclude<MagnetMode, 'off'>>(api.magnet === 'strong' ? 'strong' : 'weak')
  if (api.magnet !== 'off') lastMagnet.current = api.magnet

  // keep the group button in sync when a tool is armed by shortcut / elsewhere
  useEffect(() => {
    if (!api.tool) return
    const g = groupOfTool(api.tool)
    if (g && g.id !== 'cursors') setLast((p) => (p[g.id] === api.tool ? p : { ...p, [g.id]: api.tool as ToolId }))
  }, [api.tool])
  useEffect(() => { try { localStorage.setItem(LAST_KEY, JSON.stringify(last)) } catch { /* ignore */ } }, [last])

  const clearTimers = () => {
    if (hoverTimer.current) { clearTimeout(hoverTimer.current); hoverTimer.current = null }
    if (tipTimer.current) { clearTimeout(tipTimer.current); tipTimer.current = null }
  }
  const closeFly = useCallback(() => { setFly(null); if (leaveTimer.current) { clearTimeout(leaveTimer.current); leaveTimer.current = null } }, [])
  useEffect(() => () => { clearTimers(); if (leaveTimer.current) clearTimeout(leaveTimer.current) }, [])

  // close on outside pointerdown / Escape
  useEffect(() => {
    if (!fly) return
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null
      if (t?.closest('[data-ovd-flyout],[data-ovd-chev],[data-ovd-btn]')) return
      closeFly()
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeFly() }
    document.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    return () => { document.removeEventListener('pointerdown', onDown, true); window.removeEventListener('keydown', onKey, true) }
  }, [fly, closeFly])
  useEffect(() => { if (!api.enabled) closeFly() }, [api.enabled, closeFly])

  const showTip = (el: Element, label: string, shortcut?: string) => {
    if (tipTimer.current) clearTimeout(tipTimer.current)
    const rect = toRect(el)
    tipTimer.current = setTimeout(() => setTip({ label, shortcut, rect }), TIP_DELAY_MS)
  }
  const hideTip = () => { if (tipTimer.current) { clearTimeout(tipTimer.current); tipTimer.current = null } setTip(null) }

  const pick = (id: ToolId, group?: ToolGroup) => {
    if (group && group.id !== 'cursors') setLast((p) => ({ ...p, [group.id]: id }))
    api.setTool(id === 'crosshair' ? null : id)
    if (id === 'crosshair') api.setCursor('crosshair')
    closeFly(); hideTip()
  }

  const groupTool = (g: ToolGroup): ToolId => (g.id === 'cursors' ? api.cursor : (last[g.id] ?? defaultToolOfGroup(g)))
  const groupActive = (g: ToolGroup): boolean =>
    g.id === 'cursors' ? api.tool == null : !!api.tool && g.tools.some((x) => x.id === api.tool)

  const openGroupFly = (el: Element, g: ToolGroup, hover: boolean) => {
    setFly({ kind: 'group', id: g.id, rect: toRect(el), hover }); hideTip()
  }

  const onGroupClick = (g: ToolGroup) => {
    const id = groupTool(g)
    if (g.id !== 'cursors' && api.tool === id) { api.setTool(null); closeFly(); return }
    pick(id, g)
  }

  const armHover = (open: () => void) => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current)
    hoverTimer.current = setTimeout(() => { hoverTimer.current = null; open() }, HOVER_OPEN_MS)
  }
  const leaveHover = () => {
    if (hoverTimer.current) { clearTimeout(hoverTimer.current); hoverTimer.current = null }
    hideTip()
    if (fly?.hover) {
      if (leaveTimer.current) clearTimeout(leaveTimer.current)
      leaveTimer.current = setTimeout(closeFly, 450)
    }
  }
  const enterKeep = () => { if (leaveTimer.current) { clearTimeout(leaveTimer.current); leaveTimer.current = null } }

  const confirmClear = () => { api.clearAllNow(); closeFly() }

  const flyPanel = (() => {
    if (!fly) return null
    let rows: ReactNode
    let w = 232
    let h = 16
    if (fly.kind === 'group') {
      const g = TOOL_GROUPS.find((x) => x.id === fly.id)
      if (!g) return null
      const cur = groupTool(g)
      h = g.tools.length * ROW_H + 40
      w = 248
      rows = (
        <>
          <div className="ovd-fly-title">{g.name}</div>
          {g.tools.map((t) => {
            const isCur = g.id === 'cursors' ? (api.tool == null && api.cursor === t.id) : api.tool === t.id
            return (
              <button key={t.id} type="button" role="menuitem" className={`ovd-fly-row${isCur ? ' is-active' : ''}${cur === t.id && !isCur ? ' is-last' : ''}`}
                onClick={() => pick(t.id, g)}>
                <ToolIcon id={t.id} size={18} />
                <span className="ovd-fly-name">{t.name}</span>
                {t.shortcut && <Kbd>{t.shortcut}</Kbd>}
              </button>
            )
          })}
        </>
      )
    } else if (fly.kind === 'magnet') {
      const opts: { m: MagnetMode; name: string; desc: string }[] = [
        { m: 'off', name: 'Off', desc: 'Free placement' },
        { m: 'weak', name: 'Weak Magnet', desc: 'Snap near OHLC' },
        { m: 'strong', name: 'Strong Magnet', desc: 'Always snap to OHLC' },
      ]
      h = opts.length * 46 + 40
      w = 224
      rows = (
        <>
          <div className="ovd-fly-title">Magnet</div>
          {opts.map((o) => (
            <button key={o.m} type="button" role="menuitemradio" aria-checked={api.magnet === o.m}
              className={`ovd-fly-row ovd-fly-row-2${api.magnet === o.m ? ' is-active' : ''}`}
              onClick={() => { api.setMagnet(o.m); closeFly() }}>
              <UtilIcon name={o.m === 'off' ? 'magnet-off' : 'magnet'} size={18} />
              <span className="ovd-fly-name">{o.name}<small>{o.desc}</small></span>
              {api.magnet === o.m && <UtilIcon name="check" size={16} />}
            </button>
          ))}
        </>
      )
    } else {
      h = 112
      w = 224
      rows = (
        <div className="ovd-confirm">
          <div className="ovd-confirm-text">Delete {api.count} drawing{api.count === 1 ? '' : 's'} on this chart?</div>
          <div className="ovd-confirm-btns">
            <button type="button" className="ovd-btn" onClick={closeFly}>Cancel</button>
            <button type="button" className="ovd-btn ovd-btn-danger" onClick={confirmClear} autoFocus>Delete all</button>
          </div>
        </div>
      )
    }
    const { style, origin } = placePanel(fly.rect, w, h, compact)
    return createPortal(
      <div data-ovd-flyout className="ovd-flyout" role="menu" style={{ ...style, width: w, transformOrigin: origin }}
        onPointerEnter={enterKeep} onPointerLeave={() => { if (fly.hover) { leaveTimer.current = setTimeout(closeFly, 450) } }}>
        {rows}
      </div>,
      document.body,
    )
  })()

  const tipPanel = useMemo(() => {
    if (!tip || fly) return null
    const style: CSSProperties = compact
      ? { left: Math.max(8, tip.rect.left + tip.rect.width / 2), top: tip.rect.bottom + 8, transform: 'translateX(-50%)' }
      : { left: tip.rect.right + 8, top: tip.rect.top + tip.rect.height / 2, transform: 'translateY(-50%)' }
    return createPortal(
      <div className="ovd-tip" style={style}>
        <span>{tip.label}</span>{tip.shortcut && <Kbd>{tip.shortcut}</Kbd>}
      </div>,
      document.body,
    )
  }, [tip, fly, compact])

  const btnProps = (label: string, shortcut?: string) => ({
    'aria-label': shortcut ? `${label} (${shortcut})` : label,
    onPointerEnter: (e: React.PointerEvent<HTMLElement>) => { if (e.pointerType === 'mouse') showTip(e.currentTarget, label, shortcut) },
    onPointerLeave: leaveHover,
    onPointerDown: hideTip,
  })

  const flyActiveFor = (kind: Fly['kind'], id?: string) =>
    !!fly && fly.kind === kind && (kind !== 'group' || (fly as Extract<Fly, { kind: 'group' }>).id === id)

  const sep = <div className="ovd-sep" aria-hidden="true" />

  return (
    <div className={`ovd-toolbar${compact ? ' is-compact' : ''}${api.enabled ? '' : ' is-disabled'}`}
      role="toolbar" aria-label="Drawing tools" aria-orientation={compact ? 'horizontal' : 'vertical'} aria-disabled={!api.enabled}>
      <div className="ovd-section">
        {TOOL_GROUPS.map((g) => {
          const id = groupTool(g)
          const def = toolById(id)!
          const active = groupActive(g)
          return (
            <div key={g.id} className="ovd-cell">
              <button type="button" data-ovd-btn data-tool={id} aria-pressed={active}
                className={`ovd-btn-tool${active ? ' is-active' : ''}${flyActiveFor('group', g.id) ? ' is-open' : ''}`}
                {...btnProps(def.name, def.shortcut)}
                onPointerEnter={(e) => { const btn = e.currentTarget; if (e.pointerType === 'mouse') { showTip(e.currentTarget, def.name, def.shortcut); armHover(() => openGroupFly(btn, g, true)) } }}
                onClick={() => onGroupClick(g)}
                onContextMenu={(e) => { e.preventDefault(); openGroupFly(e.currentTarget, g, false) }}>
                <ToolIcon id={id} />
              </button>
              <button type="button" data-ovd-chev aria-label={`${g.name} tools`} aria-haspopup="menu" aria-expanded={flyActiveFor('group', g.id)}
                className="ovd-chev"
                onClick={(e) => {
                  e.stopPropagation()
                  if (flyActiveFor('group', g.id)) closeFly()
                  else openGroupFly((e.currentTarget.previousElementSibling ?? e.currentTarget) as Element, g, false)
                }}>
                <Chevron />
              </button>
            </div>
          )
        })}
      </div>

      <div className="ovd-section ovd-util">
        {sep}
        <div className="ovd-cell ovd-cell-2">
          <button type="button" className="ovd-btn-tool ovd-btn-sm" disabled={!api.canUndo} {...btnProps('Undo', 'Ctrl+Z')} onClick={api.undo}><UtilIcon name="undo" size={18} /></button>
          <button type="button" className="ovd-btn-tool ovd-btn-sm" disabled={!api.canRedo} {...btnProps('Redo', 'Ctrl+Shift+Z')} onClick={api.redo}><UtilIcon name="redo" size={18} /></button>
        </div>
        <div className="ovd-cell">
          <button type="button" data-ovd-btn aria-pressed={api.magnet !== 'off'}
            className={`ovd-btn-tool ovd-magnet is-${api.magnet}${api.magnet !== 'off' ? ' is-active' : ''}${flyActiveFor('magnet') ? ' is-open' : ''}`}
            {...btnProps(api.magnet === 'off' ? 'Magnet: Off' : api.magnet === 'weak' ? 'Magnet: Weak' : 'Magnet: Strong')}
            onClick={() => { api.setMagnet(api.magnet === 'off' ? lastMagnet.current : 'off'); closeFly() }}
            onContextMenu={(e) => { e.preventDefault(); setFly({ kind: 'magnet', rect: toRect(e.currentTarget), hover: false }); hideTip() }}>
            <UtilIcon name={api.magnet === 'off' ? 'magnet-off' : 'magnet'} />
            {api.magnet !== 'off' && <span className="ovd-pips" aria-hidden="true"><i /><i className={api.magnet === 'strong' ? 'on' : ''} /></span>}
          </button>
          <button type="button" data-ovd-chev aria-label="Magnet mode" aria-haspopup="menu" className="ovd-chev"
            onClick={(e) => {
              e.stopPropagation()
              if (flyActiveFor('magnet')) closeFly()
              else setFly({ kind: 'magnet', rect: toRect(e.currentTarget.previousElementSibling ?? e.currentTarget), hover: false })
            }}><Chevron /></button>
        </div>
        <div className="ovd-cell">
          <button type="button" aria-pressed={api.stay} className={`ovd-btn-tool${api.stay ? ' is-active' : ''}`}
            {...btnProps(api.stay ? 'Stay in drawing mode: On' : 'Stay in drawing mode: Off')} onClick={() => api.setStay(!api.stay)}>
            <UtilIcon name="stay" />
          </button>
        </div>
        <div className="ovd-cell">
          <button type="button" aria-pressed={!api.visible} className={`ovd-btn-tool${api.visible ? '' : ' is-warn'}`}
            {...btnProps(api.visible ? 'Hide all drawings' : 'Show all drawings')} onClick={() => api.setVisible(!api.visible)}>
            <UtilIcon name={api.visible ? 'eye' : 'eye-off'} />
          </button>
        </div>
        <div className="ovd-cell">
          <button type="button" data-ovd-btn disabled={api.count === 0} className={`ovd-btn-tool ovd-danger${flyActiveFor('clear') ? ' is-open' : ''}`}
            {...btnProps('Clear all drawings')}
            onClick={(e) => { if (flyActiveFor('clear')) closeFly(); else { setFly({ kind: 'clear', rect: toRect(e.currentTarget), hover: false }); hideTip() } }}>
            <UtilIcon name="trash" />
            {api.count > 0 && <span className="ovd-count num" aria-hidden="true">{api.count > 99 ? '99+' : api.count}</span>}
          </button>
        </div>
      </div>
      {flyPanel}
      {tipPanel}
    </div>
  )
}
