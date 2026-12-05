import { describe, expect, it } from 'vitest'
import { lseSession, usSession } from '../../lib/sessions'
import { apiSessionShort, sessionShort } from './clockLogic'

describe('session labels', () => {
  it('maps every state', () => {
    expect(['pre', 'open', 'after', 'closed'].map((s) => sessionShort(s as never))).toEqual(['Pre', 'Open', 'After', 'Closed'])
  })
  it('labels US sessions in New York time (Wed 2024-01-10, EST = UTC-5)', () => {
    const at = (h: number, m = 0) => new Date(Date.UTC(2024, 0, 10, h + 5, m))
    expect(sessionShort(usSession(at(3, 59)).state)).toBe('Closed')
    expect(sessionShort(usSession(at(4)).state)).toBe('Pre')
    expect(sessionShort(usSession(at(9, 30)).state)).toBe('Open')
    expect(sessionShort(usSession(at(16)).state)).toBe('After')
    expect(sessionShort(usSession(at(20)).state)).toBe('Closed')
  })
  it('labels the LSE Open 08:00-16:30 London (winter = UTC)', () => {
    expect(sessionShort(lseSession(new Date(Date.UTC(2024, 0, 10, 7, 59))).state)).toBe('Closed')
    expect(sessionShort(lseSession(new Date(Date.UTC(2024, 0, 10, 8, 0))).state)).toBe('Open')
    expect(sessionShort(lseSession(new Date(Date.UTC(2024, 0, 10, 16, 30))).state)).toBe('Closed')
  })
  it('weekends are closed', () => expect(sessionShort(usSession(new Date(Date.UTC(2024, 0, 13, 15))).state)).toBe('Closed'))
  it('maps API sessions', () => {
    expect(apiSessionShort('regular')).toBe('Open'); expect(apiSessionShort('after')).toBe('After'); expect(apiSessionShort(undefined)).toBeNull()
  })
})
