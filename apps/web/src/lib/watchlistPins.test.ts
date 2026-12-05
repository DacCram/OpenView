import { describe, expect, it } from 'vitest'
import { orderWithPins, togglePin } from './watchlists'

describe('orderWithPins', () => {
  it('floats pinned symbols to the top in pin order, keeps the rest in list order', () => {
    expect(orderWithPins(['A', 'B', 'C', 'D'], ['C', 'A'])).toEqual(['C', 'A', 'B', 'D'])
  })
  it('ignores pins that are not in the list and duplicates', () => {
    expect(orderWithPins(['A', 'B'], ['Z', 'B', 'B'])).toEqual(['B', 'A'])
  })
  it('is a no-op with no pins', () => expect(orderWithPins(['A', 'B'], [])).toEqual(['A', 'B']))
})
describe('togglePin', () => {
  it('adds and removes, normalising case', () => {
    expect(togglePin([], 'aapl')).toEqual(['AAPL'])
    expect(togglePin(['AAPL'], 'AAPL')).toEqual([])
  })
})
