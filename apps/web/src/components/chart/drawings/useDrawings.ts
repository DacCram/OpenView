import { useCallback, useEffect, useRef, useState } from 'react'
import { DrawingManager, type Drawing, type DrawingKind } from 'lightweight-charts-drawing'
import { chartStore } from '../../../lib/chartStore'
import { getDrawings, putDrawings } from '../../../lib/apiV2'
import { isCursorMode, toolForKey, type CursorMode, type MagnetMode } from './catalog'
import { buildTreeItems, type DrawingLike } from './labels'
import { decideSync, isEmptyDrawingsJson, readLocal, writeLocal } from './persistence'
import { openTextEditor } from './textEditor'
import { UndoStack } from './undoStack'
import type { DrawingsApi, UseDrawingsArgs } from './types'

const LOCAL_DEBOUNCE_MS = 300
const REMOTE_DEBOUNCE_MS = 1500
const PREFS_KEY = 'ov.drawingPrefs'
const nowSec = () => Math.floor(Date.now() / 1000)
const ls = (): Storage | null => { try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null } }

/** In-memory fallback when localStorage is unavailable (private mode / quota). */
const memDocs = new Map<string, { json: string; ts: number }>()

interface Prefs { magnet: MagnetMode; stay: boolean }
function loadPrefs(): Prefs {
  try {
    const raw = ls()?.getItem(PREFS_KEY)
    if (raw) {
      const p = JSON.parse(raw) as Partial<Prefs>
      return { magnet: p.magnet === 'weak' || p.magnet === 'strong' ? p.magnet : 'off', stay: !!p.stay }
    }
  } catch { /* ignore */ }
  return { magnet: 'off', stay: false }
}
function savePrefs(p: Prefs) { try { ls()?.setItem(PREFS_KEY, JSON.stringify(p)) } catch { /* ignore */ } }

const isTyping = (t: EventTarget | null): boolean => {
  const el = t as HTMLElement | null
  if (!el || !el.tagName) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
}

type Mgr = DrawingManager

interface Session {
  loadSymbol: (sym: string) => void
  undo: () => void
  redo: () => void
  setTool: (id: string | null) => void
  setCursor: (m: CursorMode) => void
  clearNow: () => void
  deleteSelected: () => void
  setMagnet: (m: MagnetMode) => void
  setStay: (v: boolean) => void
  setVisible: (v: boolean) => void
}

export function useDrawings({ chart, series, symbol, enabled = true }: UseDrawingsArgs): DrawingsApi {
  const [prefs0] = useState(loadPrefs)
  const [tool, setToolState] = useState<string | null>(null)
  const [magnet, setMagnetState] = useState<MagnetMode>(prefs0.magnet)
  const [stay, setStayState] = useState(prefs0.stay)
  const [visible, setVisibleState] = useState(true)
  const [count, setCount] = useState(0)
  const [cursor, setCursorState] = useState<CursorMode>('crosshair')
  const [selectedCount, setSelectedCount] = useState(0)
  const [flags, setFlags] = useState({ undo: false, redo: false })
  const [live, setLive] = useState(false)

  // Settings that must survive manager re-creation.
  const magnetRef = useRef(magnet); magnetRef.current = magnet
  const stayRef = useRef(stay); stayRef.current = stay
  const visibleRef = useRef(visible); visibleRef.current = visible
  const cursorRef = useRef(cursor); cursorRef.current = cursor
  const symbolRef = useRef(symbol); symbolRef.current = symbol
  const undoRef = useRef(new UndoStack(100))
  const undoSymRef = useRef<string | null>(null) // symbol the undo history belongs to
  const sessionRef = useRef<Session | null>(null)

  const active = !!chart && !!series && enabled

  useEffect(() => {
    if (!chart || !series || !enabled) return
    const undo = undoRef.current

    const mgr: Mgr = new DrawingManager(chart, series, {
      magnet: magnetRef.current,
      stayInDrawingMode: stayRef.current,
      keyboard: true,
      touchHitTolerance: 22,
    })
    if (!visibleRef.current) mgr.setDrawingsVisible(false)

    let disposed = false
    let loaded: string | null = null      // symbol whose drawings the manager currently holds
    let suppress = false                  // true while we import (change events must not persist)
    let dirty = false                     // unsaved edits since last write
    let remoteDirty = false
    let loadToken = 0
    let localTimer: ReturnType<typeof setTimeout> | null = null
    let remoteTimer: ReturnType<typeof setTimeout> | null = null
    let measureTemp = false               // price-range armed by Shift+Click
    let measureStarted = false
    let overChart = false
    let editorDispose: (() => void) | null = null
    let treeSig = ''
    let savedCrosshair: { v: boolean; h: boolean } | null = null
    const host = chart.chartElement()

    const syncFlags = () => setFlags({ undo: undo.canUndo, redo: undo.canRedo })
    const snapshot = () => { if (!suppress && undo.push(mgr.exportJSON())) syncFlags() }

    // ---------- Object tree ----------
    const refreshTree = () => {
      const items = buildTreeItems(mgr.drawings() as readonly DrawingLike[])
      const sig = JSON.stringify(items)
      if (sig === treeSig) return
      treeSig = sig
      chartStore.set({ drawings: items })
    }
    const afterMutation = () => { setCount(mgr.drawings().length); refreshTree() }
    const toggleDrawing = (id: string) => {
      const d = mgr.get(id)
      if (!d) return
      mgr.setHidden(id, !d.hidden)
      snapshot(); markDirty(); afterMutation()
    }
    const removeDrawing = (id: string) => { mgr.remove(id); afterMutation() }
    const selectDrawing = (id: string) => { if (mgr.get(id)) mgr.select([id]) }
    chartStore.set({ actions: { ...chartStore.get().actions, toggleDrawing, removeDrawing, selectDrawing } })

    // ---------- Persistence ----------
    const writeNow = (sym: string, ts = nowSec()) => {
      const json = mgr.exportJSON()
      memDocs.set(sym, { json, ts })
      writeLocal(ls(), sym, json, ts)
    }
    const putRemote = (sym: string, json: string) => {
      putDrawings(sym, json).then((r) => {
        if (r?.ok && typeof r.updatedAt === 'number') {
          // adopt the server timestamp so a reload does not see the backend as "newer" than local
          if (readLocal(ls(), sym).json === json || memDocs.get(sym)?.json === json) {
            memDocs.set(sym, { json, ts: r.updatedAt })
            writeLocal(ls(), sym, json, r.updatedAt)
          }
        }
      }).catch(() => { /* fire-and-forget */ })
    }
    const flush = () => {
      if (localTimer) { clearTimeout(localTimer); localTimer = null }
      if (remoteTimer) { clearTimeout(remoteTimer); remoteTimer = null }
      if (loaded && dirty) { writeNow(loaded); dirty = false }
      if (loaded && remoteDirty) { putRemote(loaded, mgr.exportJSON()); remoteDirty = false }
    }
    function markDirty() {
      if (suppress || !loaded) return
      dirty = true; remoteDirty = true
      const sym = loaded
      if (localTimer) clearTimeout(localTimer)
      localTimer = setTimeout(() => { localTimer = null; if (loaded === sym && dirty) { writeNow(sym); dirty = false } }, LOCAL_DEBOUNCE_MS)
      if (remoteTimer) clearTimeout(remoteTimer)
      remoteTimer = setTimeout(() => {
        remoteTimer = null
        if (loaded === sym && remoteDirty) { remoteDirty = false; putRemote(sym, mgr.exportJSON()) }
      }, REMOTE_DEBOUNCE_MS)
    }
    const applyJson = (json: string | null) => {
      suppress = true
      try { if (json && !isEmptyDrawingsJson(json)) mgr.importJSON(json); else mgr.clear() } catch { try { mgr.clear() } catch { /* ignore */ } }
      suppress = false
    }

    const syncRemote = async (sym: string) => {
      const token = ++loadToken
      try {
        const doc = await getDrawings(sym)
        if (disposed || token !== loadToken || loaded !== sym) return
        if (dirty) return // user edited while we were waiting; local wins and will be pushed
        const local = readLocal(ls(), sym)
        const mem = memDocs.get(sym)
        const localJson = local.json ?? mem?.json ?? null
        const localTs = local.ts ?? mem?.ts ?? null
        const decision = decideSync({ localJson, localTs, remoteJson: doc.json, remoteUpdatedAt: doc.updatedAt })
        if (decision === 'import' && doc.json) {
          applyJson(doc.json)
          const ts = doc.updatedAt ?? nowSec()
          writeLocal(ls(), sym, mgr.exportJSON(), ts)
          memDocs.set(sym, { json: mgr.exportJSON(), ts })
          undo.reset(mgr.exportJSON()); syncFlags(); afterMutation()
        } else if (decision === 'push') {
          remoteDirty = true
          if (remoteTimer) clearTimeout(remoteTimer)
          remoteTimer = setTimeout(() => { remoteTimer = null; if (loaded === sym && remoteDirty) { remoteDirty = false; putRemote(sym, mgr.exportJSON()) } }, REMOTE_DEBOUNCE_MS)
        }
      } catch { /* backend offline: local only */ }
    }

    const loadSymbol = (sym: string) => {
      if (disposed || sym === loaded) return
      flush()
      loaded = null // block saves while swapping
      const local = readLocal(ls(), sym)
      applyJson(local.json ?? memDocs.get(sym)?.json ?? null)
      loaded = sym
      dirty = false; remoteDirty = false
      const exported = mgr.exportJSON()
      // keep history across a series re-creation for the same symbol; start fresh on a symbol change
      if (undoSymRef.current !== sym || undo.current !== exported) undo.reset(exported)
      undoSymRef.current = sym
      syncFlags()
      afterMutation()
      void syncRemote(sym)
    }

    // ---------- Cursor modes (dot / eraser are host-side) ----------
    const applyVisual = () => {
      const t = mgr.tool()
      const mode = t == null ? cursorRef.current : 'crosshair'
      if (mode === 'crosshair') host.removeAttribute('data-ov-cursor'); else host.setAttribute('data-ov-cursor', mode)
      try {
        const wantHidden = mode === 'dot'
        if (wantHidden && !savedCrosshair) {
          const c = chart.options().crosshair
          savedCrosshair = { v: c.vertLine.visible, h: c.horzLine.visible }
          chart.applyOptions({ crosshair: { vertLine: { visible: false }, horzLine: { visible: false } } })
        } else if (!wantHidden && savedCrosshair) {
          chart.applyOptions({ crosshair: { vertLine: { visible: savedCrosshair.v }, horzLine: { visible: savedCrosshair.h } } })
          savedCrosshair = null
        }
      } catch { /* chart disposed */ }
    }
    const setCursor = (m: CursorMode) => {
      cursorRef.current = m
      setCursorState(m)
      if (mgr.tool() != null) { measureTemp = false; mgr.setTool(null) }
      mgr.select([])
      applyVisual()
    }
    const setTool = (id: string | null) => {
      if (id == null || isCursorMode(id)) { setCursor(id ?? 'crosshair'); return }
      measureTemp = false
      if (cursorRef.current === 'eraser') { cursorRef.current = 'crosshair'; setCursorState('crosshair') }
      try { mgr.setTool(id as DrawingKind) } catch { /* unknown kind */ }
      applyVisual()
    }

    // ---------- Events ----------
    const offs: Array<() => void> = []
    offs.push(mgr.on('change', () => { if (suppress) return; markDirty(); afterMutation() }))
    offs.push(mgr.on('add', (d: Drawing) => {
      snapshot()
      if (measureTemp && d.kind === 'price-range') {
        measureTemp = false
        setTimeout(() => { if (!disposed && mgr.tool() === 'price-range') mgr.setTool(null) }, 0)
      }
    }))
    offs.push(mgr.on('remove', () => snapshot()))
    offs.push(mgr.on('gestureEnd', () => snapshot()))
    offs.push(mgr.on('tool', (k: DrawingKind | null) => {
      setToolState(k)
      if (k == null) { measureTemp = false; measureStarted = false }
      applyVisual()
    }))
    offs.push(mgr.on('visibility', (v: boolean) => setVisibleState(v)))
    offs.push(mgr.on('selection', (ids: readonly string[]) => {
      setSelectedCount(ids.length)
      if (cursorRef.current === 'eraser' && mgr.tool() == null && ids.length) {
        const toRemove = [...ids]
        setTimeout(() => { if (!disposed) { toRemove.forEach((id) => mgr.remove(id)); afterMutation() } }, 0)
      }
    }))
    offs.push(mgr.on('textEdit', (d: Drawing, pt: { x: number; y: number }) => {
      editorDispose?.()
      const id = d.id
      const wasEmpty = !d.text
      editorDispose = openTextEditor({
        chart, series, x: pt.x, y: pt.y, initial: d.text ?? '',
        onCommit: (text) => {
          editorDispose = null
          const cur = mgr.get(id)
          if (!cur) return
          const t = text.trim()
          if (!t && wasEmpty) mgr.remove(id)
          else if (t !== (cur.text ?? '')) mgr.update({ ...cur, text: t } as Drawing)
          snapshot(); afterMutation()
        },
        onCancel: () => {
          editorDispose = null
          if (wasEmpty && mgr.get(id)) { mgr.remove(id); snapshot(); afterMutation() }
        },
      })
    }))

    // Shift+Click quick measure: while Shift is held over the chart with no tool armed and nothing under the
    // pointer, price-range is armed (so the very first click already places point 1). Releasing Shift (or moving
    // onto a drawing) before the first click disarms it again; after the first click it stays until placed/Esc.
    const canMeasure = () => mgr.tool() == null && mgr.hoveredId() == null && cursorRef.current !== 'eraser' && mgr.drawingsVisible()
    const armMeasure = () => { measureTemp = true; measureStarted = false; mgr.setTool('price-range') }
    const disarmMeasure = () => { if (measureTemp && !measureStarted && mgr.tool() === 'price-range') mgr.setTool(null); measureTemp = false }
    const onMeasureMove = (e: PointerEvent) => {
      overChart = true
      if (e.shiftKey) { if (!measureTemp && canMeasure()) armMeasure() }
      else disarmMeasure()
      if (measureTemp && !measureStarted && mgr.hoveredId() != null) disarmMeasure()
    }
    const onMeasureDown = () => { if (measureTemp) measureStarted = true }
    const onMeasureLeave = () => { overChart = false; disarmMeasure() }
    const onShiftKey = (e: KeyboardEvent) => {
      if (e.key !== 'Shift' || isTyping(e.target)) return
      if (e.type === 'keydown') { if (overChart && !measureTemp && canMeasure()) armMeasure() } else disarmMeasure()
    }
    host.addEventListener('pointermove', onMeasureMove, true)
    host.addEventListener('pointerdown', onMeasureDown, true)
    host.addEventListener('pointerleave', onMeasureLeave)
    window.addEventListener('keydown', onShiftKey)
    window.addEventListener('keyup', onShiftKey)

    // ---------- Undo / redo ----------
    const restore = (json: string | null) => {
      if (json == null) return
      suppress = true
      try { mgr.importJSON(json) } catch { /* ignore */ }
      suppress = false
      markDirty(); afterMutation(); syncFlags()
    }
    const doUndo = () => { restore(undo.undo()) }
    const doRedo = () => { restore(undo.redo()) }

    // ---------- Keyboard ----------
    let armedAtKeyDown = false
    const onKeyCapture = (e: KeyboardEvent) => { if (e.key === 'Escape') armedAtKeyDown = mgr.tool() != null }
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return
      const id = toolForKey(e)
      if (id) { e.preventDefault(); setTool(id); return }
      const mod = e.ctrlKey || e.metaKey
      if (mod && !e.altKey && e.code === 'KeyZ') { e.preventDefault(); if (e.shiftKey) doRedo(); else doUndo() }
      else if (mod && !e.altKey && e.code === 'KeyY') { e.preventDefault(); doRedo() }
      else if (e.key === 'Escape' && !armedAtKeyDown && cursorRef.current !== 'crosshair') setCursor('crosshair')
    }
    window.addEventListener('keydown', onKeyCapture, true)
    window.addEventListener('keydown', onKey)
    const onPageHide = () => flush()
    window.addEventListener('pagehide', onPageHide)

    const session: Session = {
      loadSymbol,
      undo: doUndo,
      redo: doRedo,
      setTool,
      setCursor,
      clearNow: () => {
        if (!mgr.drawings().length) return
        suppress = true; try { mgr.clear() } finally { suppress = false }
        snapshot(); markDirty(); afterMutation()
      },
      deleteSelected: () => {
        const ids = [...mgr.selection()]
        if (!ids.length) return
        suppress = true; try { ids.forEach((id) => mgr.remove(id)) } finally { suppress = false }
        snapshot(); markDirty(); afterMutation()
      },
      setMagnet: (m) => mgr.setMagnet(m),
      setStay: (v) => mgr.setStayInDrawingMode(v),
      setVisible: (v) => mgr.setDrawingsVisible(v),
    }
    sessionRef.current = session
    setLive(true)
    setToolState(mgr.tool())
    setVisibleState(mgr.drawingsVisible())
    applyVisual()
    loadSymbol(symbolRef.current)

    return () => {
      disposed = true
      loadToken++
      flush()
      editorDispose?.(); editorDispose = null
      host.removeEventListener('pointermove', onMeasureMove, true)
      host.removeEventListener('pointerdown', onMeasureDown, true)
      host.removeEventListener('pointerleave', onMeasureLeave)
      window.removeEventListener('keydown', onShiftKey)
      window.removeEventListener('keyup', onShiftKey)
      window.removeEventListener('keydown', onKeyCapture, true)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pagehide', onPageHide)
      offs.forEach((f) => f())
      mgr.cancelPending()
      // restore crosshair + cursor attr before the manager goes away
      host.removeAttribute('data-ov-cursor')
      if (savedCrosshair) {
        try { chart.applyOptions({ crosshair: { vertLine: { visible: savedCrosshair.v }, horzLine: { visible: savedCrosshair.h } } }) } catch { /* chart gone */ }
        savedCrosshair = null
      }
      try { mgr.destroy() } catch { /* chart/series already disposed */ }
      if (sessionRef.current === session) sessionRef.current = null
      const a = chartStore.get().actions
      chartStore.set({ drawings: [], actions: { ...a, toggleDrawing: undefined, removeDrawing: undefined, selectDrawing: undefined } })
      setLive(false); setCount(0); setToolState(null); setSelectedCount(0)
      setFlags({ undo: false, redo: false })
    }
  }, [chart, series, enabled])

  // Symbol change: save the current symbol's drawings, load the new one.
  useEffect(() => { sessionRef.current?.loadSymbol(symbol) }, [symbol, live])

  const setTool = useCallback((k: string | null) => { sessionRef.current?.setTool(k) }, [])
  const setCursor = useCallback((m: CursorMode) => { sessionRef.current?.setCursor(m) }, [])
  const setMagnet = useCallback((m: MagnetMode) => {
    setMagnetState(m); magnetRef.current = m
    savePrefs({ magnet: m, stay: stayRef.current })
    sessionRef.current?.setMagnet(m)
  }, [])
  const setStay = useCallback((v: boolean) => {
    setStayState(v); stayRef.current = v
    savePrefs({ magnet: magnetRef.current, stay: v })
    sessionRef.current?.setStay(v)
  }, [])
  const setVisible = useCallback((v: boolean) => {
    setVisibleState(v); visibleRef.current = v
    sessionRef.current?.setVisible(v)
  }, [])
  const undo = useCallback(() => sessionRef.current?.undo(), [])
  const redo = useCallback(() => sessionRef.current?.redo(), [])
  const clearAllNow = useCallback(() => sessionRef.current?.clearNow(), [])
  const countRef = useRef(count); countRef.current = count
  const clearAll = useCallback(() => {
    if (countRef.current === 0) return
    if (typeof window !== 'undefined' && !window.confirm(`Delete all ${countRef.current} drawings on this chart?`)) return
    sessionRef.current?.clearNow()
  }, [])
  const deleteSelected = useCallback(() => sessionRef.current?.deleteSelected(), [])

  return {
    undo, redo, canUndo: flags.undo, canRedo: flags.redo, clearAll, tool, setTool, magnet, setMagnet,
    stay, setStay, visible, setVisible, count,
    enabled: active && live, cursor, setCursor, clearAllNow, selectedCount, deleteSelected,
  }
}
