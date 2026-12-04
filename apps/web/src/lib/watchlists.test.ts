import { describe, expect, it } from 'vitest'
import { activeAfterDelete, moveItem, uniqueListName, withSymbol } from './watchlists'

const L = (...names: string[]) => names.map((name, i) => ({ id: i + 1, name, symbols: [], position: i }))

describe('watchlist helpers', () => {
  it('moves items without mutating', () => {
    const a = ['A', 'B', 'C', 'D']
    expect(moveItem(a, 0, 2)).toEqual(['B', 'C', 'A', 'D'])
    expect(moveItem(a, 3, 0)).toEqual(['D', 'A', 'B', 'C'])
    expect(a).toEqual(['A', 'B', 'C', 'D'])
    expect(moveItem(a, 1, 1)).toBe(a)
    expect(moveItem(a, 1, 9)).toBe(a)
  })
  it('adds normalised unique symbols', () => {
    expect(withSymbol(['AAPL'], ' msft ')).toEqual(['AAPL', 'MSFT'])
    const same = ['AAPL']
    expect(withSymbol(same, 'aapl')).toBe(same)
    expect(withSymbol(same, '  ')).toBe(same)
  })
  it('picks the neighbour after deleting the active list', () => {
    const l = L('Core', 'AI', 'Macro')
    expect(activeAfterDelete(l, 2, 2)).toBe(3)
    expect(activeAfterDelete(l, 3, 3)).toBe(2)
    expect(activeAfterDelete(l, 1, 3)).toBe(1)
  })
  it('makes list names unique', () => {
    const l = L('Core', 'AI')
    expect(uniqueListName(l, 'ai')).toBe('ai 2')
    expect(uniqueListName(l, '  ')).toBe('New list')
    expect(uniqueListName(l, 'AI', 'x', 2)).toBe('AI')
  })
})
