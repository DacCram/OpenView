import { describe, expect, it } from 'vitest'
import { DEFAULT_PINS, moveById } from './usePolyPins'

describe('moveById', () => {
  const l = [{ id: 1 }, { id: 2 }, { id: 3 }]
  it('moves up and down', () => {
    expect(moveById(l, 2, -1).map((x) => x.id)).toEqual([2, 1, 3])
    expect(moveById(l, 2, 1).map((x) => x.id)).toEqual([1, 3, 2])
  })
  it('does nothing at the ends or for unknown ids', () => {
    expect(moveById(l, 1, -1)).toBe(l); expect(moveById(l, 3, 1)).toBe(l); expect(moveById(l, 9, 1)).toBe(l)
  })
})
describe('defaults', () => { it('seed like the backend: compute B300 Dec 2026, then FOMC', () => expect(DEFAULT_PINS.map((p) => p.kind)).toEqual(['compute', 'fomc'])) })
