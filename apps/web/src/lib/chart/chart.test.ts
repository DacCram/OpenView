import { describe, expect, it } from 'vitest'
import type { Candle } from '../api'
import { heikinAshi } from '../indicators'
import { compareChangePct, rebaseCompare } from './compare'
import { intervalDef, isDailyPlus } from './intervals'
import { fetchRangeFor, lastSessionStart, nthLastDayStart, rangeCompatible, rangeToInterval, rangeWindow, ytdStart } from './ranges'
import { resampleCandles, resampleCloses, resampleForInterval } from './resample'
import { formatAxisTime, formatClock } from './tz'
import { normalizePrefs } from '../chartPrefs'

const bar = (t: number, o: number, h: number, l: number, c: number, v = 1): Candle => ({ t, o, h, l, c, v })

describe('resampleCandles', () => {
  it('aggregates 1m into 3m buckets (OHLCV)', () => {
    const base = 1_700_000_040 - (1_700_000_040 % 180) // aligned to 3m
    const out = resampleCandles([
      bar(base, 10, 12, 9, 11, 5), bar(base + 60, 11, 15, 10, 14, 6), bar(base + 120, 14, 14.5, 8, 9, 7),
      bar(base + 180, 9, 9.5, 8.5, 9.2, 1),
    ], 180)
    expect(out).toEqual([
      { t: base, o: 10, h: 15, l: 8, c: 9, v: 18 },
      { t: base + 180, o: 9, h: 9.5, l: 8.5, c: 9.2, v: 1 },
    ])
  })
  it('30m from 15m and 2h from 1h, sorts unsorted input, keeps partial last bucket', () => {
    const t0 = 1_700_000_000 - (1_700_000_000 % 7200)
    const hours = [3, 1, 0, 2].map((h) => bar(t0 + h * 3600, h, h + 1, h - 1, h + 0.5, 10))
    const out = resampleForInterval(hours, '2h')
    expect(out.map((b) => b.t)).toEqual([t0, t0 + 7200])
    expect(out[0]).toMatchObject({ o: 0, h: 2, l: -1, c: 1.5, v: 20 })
    const q = resampleForInterval([bar(t0, 1, 2, 0, 1), bar(t0 + 900, 1, 3, 1, 2), bar(t0 + 1800, 2, 2, 2, 2)], '30m')
    expect(q).toHaveLength(2)
    expect(q[0]).toMatchObject({ t: t0, h: 3, c: 2 })
  })
  it('identity for native intervals and empty input', () => {
    const b = [bar(60, 1, 1, 1, 1)]
    expect(resampleForInterval(b, '1m')).toBe(b)
    expect(resampleCandles([], 180)).toEqual([])
    expect(intervalDef('30m').api).toBe('15m')
    expect(intervalDef('3m').api).toBe('1m')
    expect(intervalDef('2h').api).toBe('1h')
  })
  it('resampleCloses keeps last close per bucket', () => {
    expect(resampleCloses([{ t: 0, c: 1 }, { t: 60, c: 2 }, { t: 180, c: 3 }], 180)).toEqual([{ t: 0, c: 2 }, { t: 180, c: 3 }])
  })
})

describe('heikinAshi transform', () => {
  it('first bar open is (o+c)/2 and close is OHLC4', () => {
    const [a] = heikinAshi([bar(0, 10, 14, 8, 12)])
    expect(a.c).toBe(11)
    expect(a.o).toBe(11)
    expect(a.h).toBe(14)
    expect(a.l).toBe(8)
  })
})

describe('range mapping', () => {
  it('maps range buttons to intervals', () => {
    expect(rangeToInterval('1D')).toBe('5m')
    expect(rangeToInterval('5D')).toBe('15m')
    expect(rangeToInterval('1M')).toBe('1h')
    for (const r of ['3M', '6M', 'YTD', '1Y'] as const) expect(rangeToInterval(r)).toBe('1d')
    expect(rangeToInterval('5Y')).toBe('1w')
    expect(rangeToInterval('All')).toBe('1w')
  })
  it('picks fetch ranges', () => {
    expect(fetchRangeFor('5m', '1D')).toBe('5d')
    expect(fetchRangeFor('1d', 'YTD')).toBe('2y')
    expect(fetchRangeFor('1w', 'All')).toBe('max')
    expect(fetchRangeFor('1d')).toBe('5y')
    // override interval keeps window: 1Y at 1h needs >= 1y of 1h data
    expect(['1y', '2y']).toContain(fetchRangeFor('1h', '1Y'))
  })
  it('flags incompatible overrides (upstream history caps)', () => {
    const now = Date.UTC(2026, 11, 4) / 1000
    expect(rangeCompatible('1Y', '5m', now)).toBe(false)
    expect(rangeCompatible('1M', '15m', now)).toBe(true)
    expect(rangeCompatible('1Y', '1h', now)).toBe(true)
    expect(rangeCompatible('All', '1h', now)).toBe(false)
    expect(rangeCompatible('All', '1w', now)).toBe(true)
    expect(rangeCompatible('5D', '1m', now)).toBe(true)
    expect(rangeCompatible('1M', '1m', now)).toBe(false)
  })
})

describe('range windows', () => {
  const D = 86400
  it('ytdStart is Jan 1 UTC of the year', () => {
    expect(ytdStart(Date.UTC(2026, 11, 4, 15) / 1000)).toBe(Date.UTC(2026, 0, 1) / 1000)
    expect(ytdStart(Date.UTC(2024, 0, 1) / 1000)).toBe(Date.UTC(2024, 0, 1) / 1000)
  })
  it('YTD window starts at Jan 1 of the last bar year', () => {
    const times = [Date.UTC(2025, 11, 30) / 1000, Date.UTC(2026, 0, 2) / 1000, Date.UTC(2026, 5, 1) / 1000]
    expect(rangeWindow('YTD', times, D)).toEqual({ from: Date.UTC(2026, 0, 1) / 1000, to: times[2] })
    // never earlier than the first available bar
    const short = [Date.UTC(2026, 2, 1) / 1000, Date.UTC(2026, 3, 1) / 1000]
    expect(rangeWindow('YTD', short, D)!.from).toBe(short[0])
  })
  it('1M / 1Y use calendar-day windows from the last bar; All fits', () => {
    const last = 1_800_000_000
    const times = Array.from({ length: 400 }, (_, i) => last - (399 - i) * D)
    expect(rangeWindow('1M', times, D)).toEqual({ from: last - 30 * D, to: last })
    expect(rangeWindow('1Y', times, D)).toEqual({ from: last - 365 * D, to: last })
    expect(rangeWindow('All', times, D)).toBeNull()
    expect(rangeWindow('1M', [], D)).toBeNull()
  })
  it('1D picks the last contiguous session (gap detection) and caps contiguous series at 24h', () => {
    const day1 = Array.from({ length: 78 }, (_, i) => 1_700_000_000 + i * 300)
    const day2 = Array.from({ length: 78 }, (_, i) => 1_700_000_000 + D + i * 300)
    expect(lastSessionStart([...day1, ...day2], 3 * 3600, D)).toBe(day2[0])
    const crypto = Array.from({ length: 900 }, (_, i) => 1_700_000_000 + i * 300)
    const last = crypto[crypto.length - 1]
    const w = rangeWindow('1D', crypto, 300)!
    expect(w.to).toBe(last)
    expect(w.from).toBeGreaterThanOrEqual(last - D)
    expect(w.from).toBeLessThan(last - D + 300)
  })
  it('1D widens to the previous session right after the open (too few bars)', () => {
    const day1 = Array.from({ length: 78 }, (_, i) => 1_700_000_000 + i * 300)
    const day2 = Array.from({ length: 5 }, (_, i) => 1_700_000_000 + D + i * 300)
    expect(rangeWindow('1D', [...day1, ...day2], 300)!.from).toBe(day1[0])
  })
  it('5D covers the five most recent trading days', () => {
    const t0 = Math.floor(1_700_000_000 / D) * D
    const times: number[] = []
    for (let d = 0; d < 8; d++) for (let k = 0; k < 3; k++) times.push(t0 + d * D + 50_000 + k * 900)
    expect(nthLastDayStart(times, 5)).toBe(t0 + 3 * D + 50_000)
    expect(rangeWindow('5D', times, 900)!.from).toBe(t0 + 3 * D + 50_000)
  })
})

describe('compare rebase', () => {
  it('rebases so the first overlapping point equals the base close', () => {
    const base = [{ t: 1, c: 100 }, { t: 2, c: 110 }, { t: 3, c: 120 }]
    const out = rebaseCompare([{ t: 1, c: 50 }, { t: 2, c: 55 }, { t: 3, c: 50 }], base)
    expect(out.map((p) => p.value)).toEqual([100, 110, 100])
    expect(out.map((p) => p.time)).toEqual([1, 2, 3])
  })
  it('aligns using the latest earlier point and omits base times before the series starts', () => {
    const base = [{ t: 10, c: 10 }, { t: 20, c: 20 }, { t: 30, c: 30 }]
    const out = rebaseCompare([{ t: 15, c: 4 }, { t: 25, c: 8 }], base)
    // first aligned at base t=20 (c=4) -> scale 20/4 = 5 ; t=30 uses t=25 point (8) -> 40
    expect(out).toEqual([{ time: 20, value: 20 }, { time: 30, value: 40 }])
  })
  it('handles empty/zero data', () => {
    expect(rebaseCompare([], [{ t: 1, c: 1 }])).toEqual([])
    expect(rebaseCompare([{ t: 1, c: 0 }], [{ t: 1, c: 1 }])).toEqual([])
    expect(compareChangePct([{ c: 100 }, { c: 150 }])).toBe(50)
    expect(compareChangePct([{ c: 1 }])).toBeNull()
  })
})

describe('misc helpers', () => {
  it('daily+ detection and tz formatting', () => {
    expect(isDailyPlus('1d')).toBe(true)
    expect(isDailyPlus('4h')).toBe(false)
    const t = Date.UTC(2026, 11, 4, 14, 30) / 1000
    expect(formatClock(t * 1000, 'UTC')).toBe('14:30:00')
    expect(formatClock(t * 1000, 'America/New_York')).toBe('09:30:00')
    expect(formatAxisTime(t, 'America/New_York', false, 'time')).toBe('09:30')
    expect(formatAxisTime(Date.UTC(2026, 11, 4, 5) / 1000, 'UTC', true, 'day')).toBe('4 Dec')
  })
  it('normalizePrefs validates and migrates legacy keys', () => {
    const p = normalizePrefs({ interval: 'bogus', layout: '2x1', pane2: { symbol: 'qqq' } }, { interval: '30m', ctype: 'heikin' })
    expect(p.interval).toBe('30m')
    expect(p.ctype).toBe('heikin')
    expect(p.layout).toBe('2x1')
    expect(p.pane2.symbol).toBe('QQQ')
    expect(normalizePrefs(null).scale).toBe('normal')
  })
})
