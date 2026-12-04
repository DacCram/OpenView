import { describe, expect, it } from 'vitest'
import { LONDON, NEW_YORK, clockIn, fmtCountdown, lseSession, usSession, zonedToUtc } from './sessions'

const z = (iso: string) => new Date(iso)
const iso = (d: Date) => d.toISOString()

describe('zonedToUtc', () => {
  it('handles winter and summer offsets', () => {
    expect(iso(zonedToUtc(2026, 1, 15, 8, 0, LONDON))).toBe('2026-01-15T08:00:00.000Z') // GMT
    expect(iso(zonedToUtc(2026, 7, 15, 8, 0, LONDON))).toBe('2026-07-15T07:00:00.000Z') // BST
    expect(iso(zonedToUtc(2026, 1, 15, 9, 30, NEW_YORK))).toBe('2026-01-15T14:30:00.000Z') // EST
    expect(iso(zonedToUtc(2026, 7, 15, 9, 30, NEW_YORK))).toBe('2026-07-15T13:30:00.000Z') // EDT
  })
})

describe('lseSession', () => {
  it('is open mid-session on a winter weekday (GMT)', () => {
    const s = lseSession(z('2026-01-14T12:00:00Z'))
    expect(s.state).toBe('open')
    expect(iso(s.nextChange)).toBe('2026-01-14T16:30:00.000Z')
    expect(s.nextState).toBe('closed')
  })
  it('opens at 08:00 London: 07:00Z in BST, 08:00Z in GMT', () => {
    expect(lseSession(z('2026-07-15T06:59:59Z')).state).toBe('closed')
    expect(lseSession(z('2026-07-15T07:00:00Z')).state).toBe('open')
    expect(lseSession(z('2026-01-15T07:59:59Z')).state).toBe('closed')
    expect(lseSession(z('2026-01-15T08:00:00Z')).state).toBe('open')
  })
  it('closes at 16:30 London (edge is exclusive)', () => {
    expect(lseSession(z('2026-07-15T15:29:59Z')).state).toBe('open')
    expect(lseSession(z('2026-07-15T15:30:00Z')).state).toBe('closed')
  })
  it('UK spring-forward: Fri 27 Mar 2026 (GMT) vs Mon 30 Mar 2026 (BST)', () => {
    expect(iso(lseSession(z('2026-03-27T00:00:00Z')).nextChange)).toBe('2026-03-27T08:00:00.000Z')
    const mon = lseSession(z('2026-03-30T00:00:00Z'))
    expect(mon.state).toBe('closed')
    expect(iso(mon.nextChange)).toBe('2026-03-30T07:00:00.000Z')
  })
  it('UK fall-back: Fri 23 Oct 2026 (BST) vs Mon 26 Oct 2026 (GMT)', () => {
    expect(iso(lseSession(z('2026-10-23T00:00:00Z')).nextChange)).toBe('2026-10-23T07:00:00.000Z')
    expect(iso(lseSession(z('2026-10-26T00:00:00Z')).nextChange)).toBe('2026-10-26T08:00:00.000Z')
  })
  it('weekends are closed and roll to Monday', () => {
    const sat = lseSession(z('2026-06-06T10:00:00Z'))
    expect(sat.state).toBe('closed')
    expect(iso(sat.nextChange)).toBe('2026-06-08T07:00:00.000Z')
    const fri = lseSession(z('2026-06-05T20:00:00Z'))
    expect(fri.state).toBe('closed')
    expect(iso(fri.nextChange)).toBe('2026-06-08T07:00:00.000Z')
  })
})

describe('usSession', () => {
  it('walks through pre / open / after / closed on a summer weekday (EDT, UTC-4)', () => {
    expect(usSession(z('2026-06-10T07:59:59Z')).state).toBe('closed') // 03:59 NY
    expect(usSession(z('2026-06-10T08:00:00Z')).state).toBe('pre') // 04:00
    expect(usSession(z('2026-06-10T13:29:59Z')).state).toBe('pre')
    expect(usSession(z('2026-06-10T13:30:00Z')).state).toBe('open') // 09:30
    expect(usSession(z('2026-06-10T19:59:59Z')).state).toBe('open')
    expect(usSession(z('2026-06-10T20:00:00Z')).state).toBe('after') // 16:00
    expect(usSession(z('2026-06-10T23:59:59Z')).state).toBe('after')
    expect(usSession(z('2026-06-11T00:00:00Z')).state).toBe('closed') // 20:00
  })
  it('reports next change and next state', () => {
    const s = usSession(z('2026-06-10T15:00:00Z'))
    expect(s.state).toBe('open')
    expect(s.label).toBe('Open')
    expect(iso(s.nextChange)).toBe('2026-06-10T20:00:00.000Z')
    expect(s.nextState).toBe('after')
    const c = usSession(z('2026-06-11T01:00:00Z'))
    expect(c.state).toBe('closed')
    expect(iso(c.nextChange)).toBe('2026-06-11T08:00:00.000Z')
    expect(c.nextState).toBe('pre')
  })
  it('US spring-forward: open is 14:30Z on Fri 6 Mar (EST) and 13:30Z on Mon 9 Mar (EDT)', () => {
    expect(usSession(z('2026-03-06T14:29:59Z')).state).toBe('pre')
    expect(usSession(z('2026-03-06T14:30:00Z')).state).toBe('open')
    expect(usSession(z('2026-03-09T13:29:59Z')).state).toBe('pre')
    expect(usSession(z('2026-03-09T13:30:00Z')).state).toBe('open')
  })
  it('US fall-back: open is 13:30Z on Fri 30 Oct (EDT) and 14:30Z on Mon 2 Nov (EST)', () => {
    expect(usSession(z('2026-10-30T13:30:00Z')).state).toBe('open')
    expect(usSession(z('2026-11-02T13:30:00Z')).state).toBe('pre')
    expect(usSession(z('2026-11-02T14:30:00Z')).state).toBe('open')
  })
  it('weekend closed; Friday after-hours ends Friday 20:00 then next change is Monday pre-market', () => {
    const sat = usSession(z('2026-06-06T15:00:00Z'))
    expect(sat.state).toBe('closed')
    expect(iso(sat.nextChange)).toBe('2026-06-08T08:00:00.000Z')
    const fri = usSession(z('2026-06-06T00:30:00Z')) // Fri 20:30 NY
    expect(fri.state).toBe('closed')
    expect(iso(fri.nextChange)).toBe('2026-06-08T08:00:00.000Z')
    expect(usSession(z('2026-06-05T23:00:00Z')).state).toBe('after') // Fri 19:00 NY
  })
  it('London/NY offset differs in the 3-week DST mismatch window (13 Mar 2026: NY EDT, London GMT)', () => {
    const now = z('2026-03-13T13:30:00Z')
    expect(usSession(now).state).toBe('open')
    expect(lseSession(now).state).toBe('open') // 13:30 GMT
    expect(lseSession(z('2026-03-13T16:30:00Z')).state).toBe('closed')
  })
})

describe('clockIn / fmtCountdown', () => {
  it('formats time and zone abbreviations', () => {
    expect(clockIn(z('2026-01-15T12:34:56Z'), LONDON)).toEqual({ time: '12:34:56', abbr: 'GMT' })
    expect(clockIn(z('2026-07-15T12:34:56Z'), LONDON)).toEqual({ time: '13:34:56', abbr: 'BST' })
    expect(clockIn(z('2026-01-15T12:34:56Z'), NEW_YORK)).toEqual({ time: '07:34:56', abbr: 'EST' })
    expect(clockIn(z('2026-07-15T12:34:56Z'), NEW_YORK)).toEqual({ time: '08:34:56', abbr: 'EDT' })
    expect(clockIn(z('2026-07-15T12:34:56Z'), NEW_YORK, false).time).toBe('08:34')
  })
  it('midnight renders as 00 not 24', () => {
    expect(clockIn(z('2026-01-15T05:00:00Z'), NEW_YORK).time).toBe('00:00:00')
  })
  it('countdown', () => {
    expect(fmtCountdown(45 * 60000)).toBe('45m')
    expect(fmtCountdown((2 * 60 + 14) * 60000)).toBe('2h 14m')
    expect(fmtCountdown((3 * 24 + 4) * 3600000)).toBe('3d 4h')
  })
})
