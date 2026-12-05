/**
 * Factor-grade helpers (ARCHITECTURE v4 "Grades"). Shared by the research panel and the screener grade pill.
 * Pure functions only. Grades are rendered on a NEUTRAL ramp (ink/accent intensity) - never green/red.
 */
import type { CSSProperties } from 'react'
import type { Grade } from './apiV4'

/** Best -> worst. Index in this array = sort order (0 = A+). */
export const GRADES: readonly Grade[] = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'D-', 'F']

/** Minimum score (0..100 sector percentile) for each grade, best first. `F` is the catch-all. */
export const GRADE_CUTOFFS: readonly (readonly [Grade, number])[] = [
  ['A+', 92], ['A', 85], ['A-', 78], ['B+', 70], ['B', 62], ['B-', 55], ['C+', 48],
  ['C', 40], ['C-', 33], ['D+', 26], ['D', 18], ['D-', 10],
]

const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

/** Score (0..100) -> letter grade. Scores above 100 clamp to A+, below 0 to F. Non-finite / null -> null. */
export function gradeFromScore(score: number): Grade
export function gradeFromScore(score: number | null | undefined): Grade | null
export function gradeFromScore(score: number | null | undefined): Grade | null {
  if (!isNum(score)) return null
  for (const [g, min] of GRADE_CUTOFFS) if (score >= min) return g
  return 'F'
}

/** Rank 0..12 where HIGHER IS BETTER (A+ = 12, F = 0), so it sorts naturally descending. Unknown / null -> -1. */
export function gradeRank(grade: Grade | string | null | undefined): number {
  if (!grade) return -1
  const i = GRADES.indexOf(grade as Grade)
  return i < 0 ? -1 : GRADES.length - 1 - i
}

/** Letter family 'A' | 'B' | 'C' | 'D' | 'F' (or null). */
export const gradeLetter = (grade: Grade | null | undefined): 'A' | 'B' | 'C' | 'D' | 'F' | null =>
  grade ? (grade[0] as 'A' | 'B' | 'C' | 'D' | 'F') : null

export interface GradeTone {
  /** 0..1 position on the ramp (F = 0, A+ = 1). `null` grade -> 0 */
  intensity: number
  /** Tailwind text class that stays readable on the tinted background. */
  className: string
  /** Self-contained inline style (accent tint scaled by intensity + hairline); safe to spread on any element. */
  style: CSSProperties
}

/**
 * Neutral ramp: the better the grade, the more accent-tinted the chip; weak grades fade to plain ink-3 on a hairline.
 * Uses only theme variables (accent / ink) so all four themes work.
 */
export function gradeTone(grade: Grade | null | undefined): GradeTone {
  const rank = gradeRank(grade)
  if (rank < 0) {
    return { intensity: 0, className: 'text-ink-3', style: { background: 'transparent', boxShadow: 'inset 0 0 0 1px var(--line)' } }
  }
  const intensity = rank / (GRADES.length - 1)
  const alpha = 0.05 + intensity * 0.30
  const ring = 0.10 + intensity * 0.45
  return {
    intensity,
    className: intensity >= 0.5 ? 'text-ink' : intensity >= 0.25 ? 'text-ink-2' : 'text-ink-3',
    style: { background: `rgb(var(--accent) / ${alpha.toFixed(3)})`, boxShadow: `inset 0 0 0 1px rgb(var(--accent) / ${ring.toFixed(3)})` },
  }
}

/**
 * Percentile (0..100) of `v` within `values` using mid-rank for ties. `better: 'lower'` flips it, so 100 always means "best".
 * Non-finite entries in `values` are ignored; empty set or non-finite `v` -> null.
 */
export function percentileRank(values: readonly (number | null | undefined)[], v: number | null | undefined, better: 'higher' | 'lower' = 'higher'): number | null {
  if (!isNum(v)) return null
  const xs = values.filter(isNum)
  if (!xs.length) return null
  let less = 0
  let equal = 0
  for (const x of xs) { if (x < v) less++; else if (x === v) equal++ }
  const p = ((less + 0.5 * equal) / xs.length) * 100
  return better === 'lower' ? 100 - p : p
}

/** Mean of the available (non-null) percentiles; null when none. Mirrors the backend factor score. */
export function factorScore(percentiles: readonly (number | null | undefined)[]): number | null {
  const xs = percentiles.filter(isNum)
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null
}
