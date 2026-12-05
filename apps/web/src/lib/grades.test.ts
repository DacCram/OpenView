import { describe, expect, it } from 'vitest'
import { GRADES, GRADE_CUTOFFS, factorScore, gradeFromScore, gradeLetter, gradeRank, gradeTone, percentileRank } from './grades'

describe('gradeFromScore boundaries (ARCHITECTURE v4 cut-offs)', () => {
  const cases: [number, string][] = [
    [100, 'A+'], [92, 'A+'], [91.999, 'A'], [85, 'A'], [84.99, 'A-'], [78, 'A-'], [77.9, 'B+'], [70, 'B+'], [69.9, 'B'],
    [62, 'B'], [61.9, 'B-'], [55, 'B-'], [54.9, 'C+'], [48, 'C+'], [47.9, 'C'], [40, 'C'], [39.9, 'C-'], [33, 'C-'],
    [32.9, 'D+'], [26, 'D+'], [25.9, 'D'], [18, 'D'], [17.9, 'D-'], [10, 'D-'], [9.99, 'F'], [0, 'F'],
  ]
  for (const [s, g] of cases) it(`${s} -> ${g}`, () => expect(gradeFromScore(s)).toBe(g))
  it('clamps out-of-range scores', () => {
    expect(gradeFromScore(250)).toBe('A+')
    expect(gradeFromScore(-5)).toBe('F')
  })
  it('null / NaN / undefined -> null', () => {
    expect(gradeFromScore(null)).toBeNull()
    expect(gradeFromScore(undefined)).toBeNull()
    expect(gradeFromScore(NaN)).toBeNull()
    expect(gradeFromScore(Infinity)).toBeNull()
  })
  it('cut-off table is strictly descending and covers 12 grades + F', () => {
    expect(GRADE_CUTOFFS).toHaveLength(12)
    for (let i = 1; i < GRADE_CUTOFFS.length; i++) expect(GRADE_CUTOFFS[i][1]).toBeLessThan(GRADE_CUTOFFS[i - 1][1])
    expect(GRADES).toHaveLength(13)
  })
})

describe('gradeRank', () => {
  it('A+ is 12 and F is 0 (higher = better)', () => {
    expect(gradeRank('A+')).toBe(12)
    expect(gradeRank('A')).toBe(11)
    expect(gradeRank('B')).toBe(8)
    expect(gradeRank('C-')).toBe(4)
    expect(gradeRank('D-')).toBe(1)
    expect(gradeRank('F')).toBe(0)
  })
  it('is strictly monotone along GRADES', () => {
    const ranks = GRADES.map(gradeRank)
    for (let i = 1; i < ranks.length; i++) expect(ranks[i]).toBe(ranks[i - 1] - 1)
  })
  it('unknown / null -> -1', () => {
    expect(gradeRank(null)).toBe(-1)
    expect(gradeRank(undefined)).toBe(-1)
    expect(gradeRank('Z')).toBe(-1)
  })
  it('round-trips through score for every grade', () => {
    for (const [g, min] of GRADE_CUTOFFS) expect(gradeFromScore(min)).toBe(g)
  })
  it('letter family', () => {
    expect(gradeLetter('A-')).toBe('A')
    expect(gradeLetter('F')).toBe('F')
    expect(gradeLetter(null)).toBeNull()
  })
})

describe('gradeTone', () => {
  it('intensity rises with grade and never uses gain/loss tokens', () => {
    const a = gradeTone('A+'), c = gradeTone('C'), f = gradeTone('F')
    expect(a.intensity).toBe(1)
    expect(f.intensity).toBe(0)
    expect(a.intensity).toBeGreaterThan(c.intensity)
    expect(c.intensity).toBeGreaterThan(f.intensity)
    for (const t of [a, c, f, gradeTone(null)]) {
      expect(JSON.stringify(t.style)).not.toMatch(/gain|loss/)
      expect(t.className).not.toMatch(/gain|loss/)
    }
  })
  it('null grade is a quiet outline', () => {
    const t = gradeTone(null)
    expect(t.intensity).toBe(0)
    expect(t.className).toBe('text-ink-3')
  })
  it('best grades read as ink, weak ones fade', () => {
    expect(gradeTone('A').className).toBe('text-ink')
    expect(gradeTone('F').className).toBe('text-ink-3')
  })
})

describe('percentileRank', () => {
  const vals = [10, 20, 30, 40, 50]
  it('higher is better: bigger value -> higher percentile', () => {
    expect(percentileRank(vals, 50, 'higher')).toBe(90)
    expect(percentileRank(vals, 10, 'higher')).toBe(10)
    expect(percentileRank(vals, 30, 'higher')).toBe(50)
  })
  it('lower is better flips it', () => {
    expect(percentileRank(vals, 10, 'lower')).toBe(90)
    expect(percentileRank(vals, 50, 'lower')).toBe(10)
    expect(percentileRank(vals, 30, 'lower')).toBe(50)
  })
  it('value outside the set', () => {
    expect(percentileRank(vals, 99, 'higher')).toBe(100)
    expect(percentileRank(vals, -1, 'higher')).toBe(0)
    expect(percentileRank(vals, 99, 'lower')).toBe(0)
  })
  it('ties use mid-rank', () => {
    expect(percentileRank([5, 5, 5, 5], 5)).toBe(50)
  })
  it('ignores null / NaN members; empty or bad v -> null', () => {
    expect(percentileRank([null, 10, NaN, 20, undefined], 20, 'higher')).toBe(75)
    expect(percentileRank([], 5)).toBeNull()
    expect(percentileRank([null, NaN], 5)).toBeNull()
    expect(percentileRank(vals, null)).toBeNull()
    expect(percentileRank(vals, NaN)).toBeNull()
  })
  it('defaults to higher-is-better', () => { expect(percentileRank(vals, 50)).toBe(90) })
})

describe('factorScore', () => {
  it('means the available percentiles', () => {
    expect(factorScore([80, 60, null, undefined])).toBe(70)
    expect(factorScore([])).toBeNull()
    expect(factorScore([null])).toBeNull()
  })
})
