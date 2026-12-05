// Pure-TS indicator engine. All functions return arrays aligned 1:1 with the input (null = warm-up).
export interface Bar { t: number; o: number; h: number; l: number; c: number; v: number }
export type Series = (number | null)[]

const ok = Number.isFinite

/** Simple moving average. Any window containing a non-finite value yields null (no NaN poisoning). */
export function sma(values: number[], period: number): Series {
  const out: Series = new Array(values.length).fill(null)
  if (!(period >= 1)) return out
  let sum = 0, bad = 0
  for (let i = 0; i < values.length; i++) {
    if (ok(values[i])) sum += values[i]; else bad++
    if (i >= period) { if (ok(values[i - period])) sum -= values[i - period]; else bad-- }
    if (i >= period - 1 && bad === 0) out[i] = sum / period
  }
  return out
}

/** EMA seeded with the SMA of the first `period` values. Non-finite inputs are skipped (null output, state kept). */
export function ema(values: number[], period: number): Series {
  const out: Series = new Array(values.length).fill(null)
  if (!(period >= 1) || values.length < period) return out
  const k = 2 / (period + 1)
  let prev: number | null = null
  let sum = 0, cnt = 0
  for (let i = 0; i < values.length; i++) {
    const v = values[i]
    if (!ok(v)) continue
    if (prev == null) {
      sum += v; cnt++
      if (cnt === period) { prev = sum / period; out[i] = prev }
    } else {
      prev = v * k + prev * (1 - k)
      out[i] = prev
    }
  }
  return out
}

export function bollinger(values: number[], period = 20, mult = 2) {
  const mid = sma(values, period)
  const upper: Series = new Array(values.length).fill(null)
  const lower: Series = new Array(values.length).fill(null)
  for (let i = period - 1; i < values.length; i++) {
    const m = mid[i]
    if (m == null) continue
    let s = 0
    for (let j = i - period + 1; j <= i; j++) s += (values[j] - m) ** 2
    const sd = Math.sqrt(s / period)
    upper[i] = m + mult * sd
    lower[i] = m - mult * sd
  }
  return { mid, upper, lower }
}

/** Session-anchored VWAP (resets on each UTC day). */
export function vwap(bars: Bar[]): Series {
  const out: Series = []
  let pv = 0, vol = 0, day = -1
  for (const b of bars) {
    if (![b.t, b.h, b.l, b.c, b.v].every(ok)) { out.push(null); continue }
    const d = Math.floor(b.t / 86400)
    if (d !== day) { day = d; pv = 0; vol = 0 }
    const tp = (b.h + b.l + b.c) / 3
    pv += tp * b.v
    vol += b.v
    out.push(vol > 0 ? pv / vol : tp)
  }
  return out
}

/**
 * Volume-weighted moving average: sum(close*volume)/sum(volume) over the window. A window with zero total volume
 * (e.g. some indices/FX) falls back to the plain mean so the line never disappears or goes NaN.
 */
export function vwma(bars: Bar[], period = 20): Series {
  const out: Series = new Array(bars.length).fill(null)
  if (!(period >= 1)) return out
  for (let i = period - 1; i < bars.length; i++) {
    let pv = 0, vol = 0, sum = 0, good = true
    for (let j = i - period + 1; j <= i; j++) {
      const b = bars[j]
      if (!ok(b.c) || !ok(b.v)) { good = false; break }
      pv += b.c * b.v; vol += b.v; sum += b.c
    }
    if (good) out[i] = vol > 0 ? pv / vol : sum / period
  }
  return out
}

export function trueRange(bars: Bar[]): number[] {
  return bars.map((b, i) => {
    if (i === 0) return b.h - b.l
    const pc = bars[i - 1].c
    return Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc))
  })
}

/** Wilder's ATR. */
export function atr(bars: Bar[], period = 14): Series {
  const tr = trueRange(bars)
  const out: Series = new Array(bars.length).fill(null)
  if (!(period >= 1) || bars.length < period) return out
  let prev: number | null = null
  let sum = 0, cnt = 0
  for (let i = 0; i < bars.length; i++) {
    if (!ok(tr[i])) continue
    if (prev == null) {
      sum += tr[i]; cnt++
      if (cnt === period) { prev = sum / period; out[i] = prev }
    } else {
      prev = (prev * (period - 1) + tr[i]) / period
      out[i] = prev
    }
  }
  return out
}

export function supertrend(bars: Bar[], period = 10, mult = 3) {
  const a = atr(bars, period)
  const line: Series = new Array(bars.length).fill(null)
  const dir: (1 | -1 | 0)[] = new Array(bars.length).fill(0)
  let fu = 0, fl = 0, d: 1 | -1 = 1
  for (let i = 0; i < bars.length; i++) {
    const av = a[i]
    if (av == null) continue
    const hl2 = (bars[i].h + bars[i].l) / 2
    const bu = hl2 + mult * av
    const bl = hl2 - mult * av
    const pc = i > 0 ? bars[i - 1].c : bars[i].c
    if (line[i - 1] == null) { fu = bu; fl = bl; d = bars[i].c >= hl2 ? 1 : -1 }
    else {
      fu = bu < fu || pc > fu ? bu : fu
      fl = bl > fl || pc < fl ? bl : fl
      if (d === 1 && bars[i].c < fl) d = -1
      else if (d === -1 && bars[i].c > fu) d = 1
    }
    line[i] = d === 1 ? fl : fu
    dir[i] = d
  }
  return { line, dir }
}

/** Wilder RSI. */
export function rsi(values: number[], period = 14): Series {
  const out: Series = new Array(values.length).fill(null)
  if (!(period >= 1) || values.length <= period) return out
  const val = (g: number, l: number) => (l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l))
  let g = 0, l = 0, n = 0, seeded = false
  let last: number | null = null
  for (let i = 0; i < values.length; i++) {
    const v = values[i]
    if (!ok(v)) continue // skip gaps; change is measured against the last finite value
    if (last != null) {
      const ch = v - last
      if (!seeded) {
        if (ch >= 0) g += ch; else l -= ch
        if (++n === period) { g /= period; l /= period; seeded = true; out[i] = val(g, l) }
      } else {
        g = (g * (period - 1) + Math.max(ch, 0)) / period
        l = (l * (period - 1) + Math.max(-ch, 0)) / period
        out[i] = val(g, l)
      }
    }
    last = v
  }
  return out
}

export function macd(values: number[], fast = 12, slow = 26, signalP = 9) {
  const ef = ema(values, fast)
  const es = ema(values, slow)
  const line: Series = values.map((_, i) => (ef[i] != null && es[i] != null ? (ef[i] as number) - (es[i] as number) : null))
  const first = line.findIndex((x) => x != null)
  const signal: Series = new Array(values.length).fill(null)
  if (first >= 0) {
    const sub = ema(line.slice(first) as number[], signalP)
    sub.forEach((v, i) => { signal[first + i] = v })
  }
  const hist: Series = line.map((v, i) => (v != null && signal[i] != null ? v - (signal[i] as number) : null))
  return { line, signal, hist }
}

export { heikinAshi } from '../chart/transforms'

// ---- Indicator instance model used by the UI ----
export type IndicatorKind = 'sma' | 'ema' | 'vwma' | 'bb' | 'vwap' | 'supertrend' | 'volume' | 'vpvr' | 'autofib' | 'rsi' | 'macd' | 'atr'
export interface IndicatorInstance {
  id: string
  kind: IndicatorKind
  period: number
  period2?: number // supertrend multiplier / macd slow / vpvr value-area %
  color: string
  visible: boolean
}
export const OVERLAYS: IndicatorKind[] = ['sma', 'ema', 'vwma', 'bb', 'vwap', 'supertrend', 'vpvr', 'autofib']
export const isOverlay = (k: IndicatorKind) => OVERLAYS.includes(k)
export const INDICATOR_LABEL: Record<IndicatorKind, string> = {
  sma: 'SMA', ema: 'EMA', vwma: 'VWMA', bb: 'Bollinger Bands', vwap: 'VWAP', supertrend: 'Supertrend',
  volume: 'Volume + MA', vpvr: 'Volume Profile (visible range)', autofib: 'Auto Fib Retracement', rsi: 'RSI', macd: 'MACD', atr: 'ATR',
}
export const INDICATOR_DEFAULTS: Record<IndicatorKind, { period: number; period2?: number; color: string }> = {
  sma: { period: 50, color: '#FFB84D' },
  ema: { period: 21, color: '#38E1FF' },
  vwma: { period: 20, color: '#2DD4BF' },
  bb: { period: 20, period2: 2, color: '#B388FF' },
  vwap: { period: 1, color: '#FF80AB' },
  supertrend: { period: 10, period2: 3, color: '#00E676' },
  volume: { period: 20, color: '#FFD54F' },
  vpvr: { period: 24, period2: 70, color: '#8FA3B8' },
  autofib: { period: 0, color: '#FFB84D' },
  rsi: { period: 14, color: '#B388FF' },
  macd: { period: 12, period2: 26, color: '#38E1FF' },
  atr: { period: 14, color: '#FFB84D' },
}
export const DEFAULT_INDICATORS: IndicatorInstance[] = [
  { id: 'd-sma50', kind: 'sma', ...INDICATOR_DEFAULTS.sma, visible: true },
  { id: 'd-volume', kind: 'volume', ...INDICATOR_DEFAULTS.volume, visible: true },
  { id: 'd-rsi', kind: 'rsi', ...INDICATOR_DEFAULTS.rsi, visible: false },
  { id: 'd-macd', kind: 'macd', ...INDICATOR_DEFAULTS.macd, visible: false },
]

/** Plain-language group + one-line description for the Indicators dialog. */
export const INDICATOR_INFO: Record<IndicatorKind, { group: 'Trend' | 'Momentum' | 'Volatility' | 'Volume' | 'Levels'; blurb: string }> = {
  sma: { group: 'Trend', blurb: 'Simple moving average of the close.' },
  ema: { group: 'Trend', blurb: 'Exponential moving average of the close.' },
  vwma: { group: 'Trend', blurb: 'Moving average weighted by volume.' },
  supertrend: { group: 'Trend', blurb: 'ATR trailing band that flips with the trend.' },
  macd: { group: 'Momentum', blurb: 'Fast/slow EMA spread with signal line and histogram.' },
  rsi: { group: 'Momentum', blurb: 'Relative strength index, 0 to 100.' },
  bb: { group: 'Volatility', blurb: 'Moving average with standard-deviation bands.' },
  atr: { group: 'Volatility', blurb: 'Average true range in price units.' },
  vwap: { group: 'Volume', blurb: 'Volume-weighted average price, resets each day.' },
  volume: { group: 'Volume', blurb: 'Volume bars with a moving average.' },
  vpvr: { group: 'Volume', blurb: 'Volume by price for the visible range: POC and value area.' },
  autofib: { group: 'Levels', blurb: 'Fibonacci retracement of the visible swing high and low.' },
}
export const INDICATOR_GROUPS = ['Trend', 'Momentum', 'Volatility', 'Volume', 'Levels'] as const

export * from './volumeProfile'
export * from './autoFib'
