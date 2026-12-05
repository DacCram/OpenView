import { describe, expect, it, vi } from 'vitest'

vi.mock('./AppContext', () => ({ useApp: () => ({}) }))
vi.mock('../components/sidebar/sidebarState', () => ({ toggleSidebar: () => undefined }))
vi.mock('./density', () => ({ toggleDensity: () => undefined }))

import { resolveShortcut, SHORTCUT_GROUPS } from './shortcuts'

const k = (key: string, o: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) =>
  ({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...o })

describe('resolveShortcut', () => {
  it('opens search with / and Ctrl/Cmd K', () => {
    expect(resolveShortcut(k('/'), false)).toBe('search')
    expect(resolveShortcut(k('k', { ctrlKey: true }), false)).toBe('search')
    expect(resolveShortcut(k('K', { metaKey: true }), false)).toBe('search')
  })
  it('Ctrl K still works while typing, plain keys do not', () => {
    expect(resolveShortcut(k('k', { ctrlKey: true }), true)).toBe('search')
    expect(resolveShortcut(k('/'), true)).toBeNull()
    expect(resolveShortcut(k(']'), true)).toBeNull()
  })
  it('maps ? ] and Shift+D', () => {
    expect(resolveShortcut(k('?', { shiftKey: true }), false)).toBe('cheatsheet')
    expect(resolveShortcut(k(']'), false)).toBe('sidebar')
    expect(resolveShortcut(k('D', { shiftKey: true }), false)).toBe('density')
  })
  it('ignores unrelated keys and chart Alt combos', () => {
    expect(resolveShortcut(k('d'), false)).toBeNull()
    expect(resolveShortcut(k('t', { altKey: true }), false)).toBeNull()
    expect(resolveShortcut(k('1'), false)).toBeNull()
  })
})

describe('cheatsheet catalogue', () => {
  it('lists the chart shortcuts', () => {
    const all = SHORTCUT_GROUPS.flatMap((g) => g.rows.flatMap((r) => r.keys))
    for (const x of ['1', '6', 'Alt T', 'Alt H', 'Alt V', 'Alt F', 'Alt L', 'Alt I', 'Shift D', ']', '?', 'Esc']) expect(all).toContain(x)
  })
})
