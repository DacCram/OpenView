import { describe, expect, it } from 'vitest'
import { ALL_TOOLS, SHORTCUT_MAP, TOOL_GROUPS, groupOfTool, toolForKey } from './catalog'
import { UndoStack } from './undoStack'
import { buildTreeItems, kindName } from './labels'
import { decideSync, isEmptyDrawingsJson, lsKey, lsTsKey, readLocal, writeLocal } from './persistence'

describe('catalog', () => {
  it('has unique tool ids and expected groups', () => {
    const ids = ALL_TOOLS.map((x) => x.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(TOOL_GROUPS.map((g) => g.id)).toEqual(['cursors', 'lines', 'fib', 'forecast', 'shapes'])
    expect(groupOfTool('callout')?.id).toBe('shapes')
  })
  it('maps Alt shortcuts', () => {
    expect(SHORTCUT_MAP).toEqual({ KeyT: 'trend-line', KeyH: 'horizontal-line', KeyV: 'vertical-line', KeyF: 'fib-retracement' })
    const base = { altKey: true, ctrlKey: false, metaKey: false, shiftKey: false }
    expect(toolForKey({ ...base, code: 'KeyT' })).toBe('trend-line')
    expect(toolForKey({ ...base, code: 'KeyF' })).toBe('fib-retracement')
    expect(toolForKey({ ...base, code: 'KeyZ' })).toBeNull()
    expect(toolForKey({ ...base, altKey: false, code: 'KeyT' })).toBeNull()
    expect(toolForKey({ ...base, ctrlKey: true, code: 'KeyT' })).toBeNull()
  })
})

describe('UndoStack', () => {
  it('undo/redo walk, dedupe, redo-tail drop', () => {
    const s = new UndoStack()
    s.reset('a')
    expect(s.canUndo).toBe(false)
    expect(s.push('b')).toBe(true)
    expect(s.push('b')).toBe(false)
    s.push('c')
    expect(s.undo()).toBe('b')
    expect(s.undo()).toBe('a')
    expect(s.undo()).toBeNull()
    expect(s.redo()).toBe('b')
    s.push('x')
    expect(s.canRedo).toBe(false)
    expect(s.current).toBe('x')
    expect(s.undo()).toBe('b')
  })
  it('caps size', () => {
    const s = new UndoStack(5)
    s.reset('0')
    for (let i = 1; i <= 20; i++) s.push(String(i))
    expect(s.size).toBe(5)
    expect(s.current).toBe('20')
    let n = 0
    while (s.undo() !== null) n++
    expect(n).toBe(4)
  })
})

describe('labels', () => {
  it('numbers per kind in z-order and honours names/hidden', () => {
    const items = buildTreeItems([
      { id: 'a', kind: 'trend-line' }, { id: 'b', kind: 'fib-retracement', hidden: true },
      { id: 'c', kind: 'trend-line' }, { id: 'd', kind: 'rectangle', name: 'Zone' },
    ])
    expect(items.map((i) => i.label)).toEqual(['Trend Line 1', 'Fib Retracement 1', 'Trend Line 2', 'Zone'])
    expect(items[1].visible).toBe(false)
    expect(kindName('some-new-kind')).toBe('Some New Kind')
  })
})

describe('persistence', () => {
  const full = JSON.stringify([{ id: '1' }])
  it('detects empty json', () => {
    expect(isEmptyDrawingsJson(null)).toBe(true)
    expect(isEmptyDrawingsJson('[]')).toBe(true)
    expect(isEmptyDrawingsJson('{"drawings":[]}')).toBe(true)
    expect(isEmptyDrawingsJson('nope')).toBe(true)
    expect(isEmptyDrawingsJson(full)).toBe(false)
  })
  it('decideSync rules', () => {
    expect(decideSync({ localJson: null, localTs: null, remoteJson: null, remoteUpdatedAt: null })).toBe('keep')
    expect(decideSync({ localJson: full, localTs: 5, remoteJson: null, remoteUpdatedAt: null })).toBe('push')
    expect(decideSync({ localJson: null, localTs: null, remoteJson: full, remoteUpdatedAt: 5 })).toBe('import')
    expect(decideSync({ localJson: full, localTs: 5, remoteJson: full, remoteUpdatedAt: 9 })).toBe('keep')
    const other = JSON.stringify([{ id: '2' }])
    expect(decideSync({ localJson: full, localTs: 5, remoteJson: other, remoteUpdatedAt: 9 })).toBe('import')
    expect(decideSync({ localJson: full, localTs: 9, remoteJson: other, remoteUpdatedAt: 5 })).toBe('push')
    // user cleared locally after the last backend save -> do not resurrect
    expect(decideSync({ localJson: '[]', localTs: 10, remoteJson: full, remoteUpdatedAt: 5 })).toBe('push')
  })
  it('reads/writes with symbol upper-casing', () => {
    const m = new Map<string, string>()
    const st = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
    expect(readLocal(st, 'nvda')).toEqual({ json: null, ts: null })
    writeLocal(st, 'nvda', full, 42)
    expect(m.get(lsKey('NVDA'))).toBe(full)
    expect(m.get(lsTsKey('NVDA'))).toBe('42')
    expect(readLocal(st, 'NVDA')).toEqual({ json: full, ts: 42 })
  })
})
