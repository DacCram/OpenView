import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'

/**
 * OpenView v3 theme system (orchestrator-owned contract; UI workers consume it, don't redefine tokens).
 * - CSS variables are applied on <html> (style + data-theme + color-scheme). RGB-triplet vars ("11 13 17") so Tailwind can do alpha:
 *     Tailwind (configured by the design-system worker): canvas/panel/pop/ink/ink-2/ink-3/hover/accent/amber/blue/gain/loss
 *     = rgb(var(--x) / <alpha-value>);  `line` = var(--line);  and `white` is REMAPPED to rgb(var(--ink)/<alpha-value>) so every
 *     legacy `text-white/60`, `bg-white/5`, `border-white/10` class flips with the theme automatically.
 * - Charts (lightweight-charts canvases, SVG charts) read `useChartPalette()` and re-apply options on theme change.
 */
export type ThemeId = 'paper' | 'obsidian' | 'frost' | 'terminal'
export const THEME_IDS: ThemeId[] = ['obsidian', 'paper', 'frost', 'terminal']
export const DEFAULT_THEME: ThemeId = 'obsidian'
export const THEME_KEY = 'ov.theme'

export interface ChartPalette {
  bg: string; text: string; textMuted: string; grid: string; border: string; crosshair: string; crosshairLabel: string
  up: string; down: string; upWick: string; downWick: string; volUp: string; volDown: string
  line: string; accent: string; areaTop: string; areaBottom: string; watermark: string
  /** series colours for indicators/compare that stay readable on this bg */
  series: string[]
}
export interface ThemeDef {
  id: ThemeId; label: string; blurb: string; scheme: 'dark' | 'light'
  /** variable name (without --) -> value. rgb triplets for colour tokens that need alpha. */
  vars: Record<string, string>
  chart: ChartPalette
}

const dark = (extra: Record<string, string>): Record<string, string> => ({
  hover: '255 255 255', ...extra,
})

export const THEMES: Record<ThemeId, ThemeDef> = {
  obsidian: {
    id: 'obsidian', label: 'Obsidian', blurb: 'Editorial dark', scheme: 'dark',
    vars: dark({
      canvas: '11 13 17', panel: '18 21 28', pop: '26 31 43',
      ink: '243 245 248', 'ink-2': '163 171 184', 'ink-3': '107 115 128',
      line: 'rgba(255,255,255,.07)', 'line-strong': 'rgba(255,255,255,.14)',
      accent: '90 169 255', amber: '245 166 35', blue: '90 169 255',
      gain: '38 208 124', loss: '240 97 109',
      'shadow': '0 8px 28px rgba(0,0,0,.45)', spec: 'none', 'glass-blur': '0px', 'radius-card': '10px',
      'pad-scale': '1',
    }),
    chart: {
      bg: '#0B0D11', text: '#A3ABB8', textMuted: '#6B7380', grid: 'rgba(255,255,255,0.045)', border: 'rgba(255,255,255,0.10)',
      crosshair: 'rgba(255,255,255,0.35)', crosshairLabel: '#2A3140', up: '#26D07C', down: '#F0616D', upWick: '#26D07C', downWick: '#F0616D',
      volUp: 'rgba(38,208,124,0.35)', volDown: 'rgba(240,97,109,0.35)', line: '#5AA9FF', accent: '#5AA9FF',
      areaTop: 'rgba(90,169,255,0.28)', areaBottom: 'rgba(90,169,255,0.00)', watermark: 'rgba(255,255,255,0.045)',
      series: ['#F5A623', '#5AA9FF', '#C084FC', '#2DD4BF', '#FB7185', '#FACC15'],
    },
  },
  paper: {
    id: 'paper', label: 'Paper', blurb: 'Crisp light', scheme: 'light',
    vars: {
      canvas: '244 246 249', panel: '255 255 255', pop: '255 255 255',
      ink: '15 23 42', 'ink-2': '71 85 105', 'ink-3': '120 133 153', hover: '15 23 42',
      line: '#E5E7EB', 'line-strong': '#CBD2DC',
      accent: '37 99 235', amber: '217 119 6', blue: '37 99 235',
      gain: '14 159 110', loss: '220 38 38',
      shadow: '0 6px 24px rgba(15,23,42,.10)', spec: 'none', 'glass-blur': '0px', 'radius-card': '10px', 'pad-scale': '1',
    },
    chart: {
      bg: '#FFFFFF', text: '#475569', textMuted: '#788599', grid: 'rgba(15,23,42,0.06)', border: '#E5E7EB',
      crosshair: 'rgba(15,23,42,0.40)', crosshairLabel: '#0F172A', up: '#0E9F6E', down: '#DC2626', upWick: '#0E9F6E', downWick: '#DC2626',
      volUp: 'rgba(14,159,110,0.30)', volDown: 'rgba(220,38,38,0.30)', line: '#2563EB', accent: '#2563EB',
      areaTop: 'rgba(37,99,235,0.18)', areaBottom: 'rgba(37,99,235,0.00)', watermark: 'rgba(15,23,42,0.05)',
      series: ['#D97706', '#2563EB', '#7C3AED', '#0D9488', '#DB2777', '#CA8A04'],
    },
  },
  frost: {
    id: 'frost', label: 'Frost', blurb: 'Liquid glass', scheme: 'dark',
    vars: dark({
      canvas: '8 11 18', panel: '22 28 40', pop: '30 38 54',
      ink: '242 246 252', 'ink-2': '170 182 200', 'ink-3': '118 130 150',
      line: 'rgba(255,255,255,.10)', 'line-strong': 'rgba(255,255,255,.18)',
      accent: '120 200 255', amber: '250 176 60', blue: '120 200 255',
      gain: '52 211 153', loss: '251 113 133',
      shadow: '0 12px 40px rgba(0,0,0,.45)', spec: 'inset 0 1px 0 rgba(255,255,255,.10)', 'glass-blur': '22px', 'radius-card': '16px', 'pad-scale': '1',
    }),
    chart: {
      bg: 'rgba(0,0,0,0)', text: '#AAB6C8', textMuted: '#768296', grid: 'rgba(255,255,255,0.05)', border: 'rgba(255,255,255,0.12)',
      crosshair: 'rgba(255,255,255,0.38)', crosshairLabel: '#2A3550', up: '#34D399', down: '#FB7185', upWick: '#34D399', downWick: '#FB7185',
      volUp: 'rgba(52,211,153,0.32)', volDown: 'rgba(251,113,133,0.32)', line: '#78C8FF', accent: '#78C8FF',
      areaTop: 'rgba(120,200,255,0.30)', areaBottom: 'rgba(120,200,255,0.00)', watermark: 'rgba(255,255,255,0.05)',
      series: ['#FAB03C', '#78C8FF', '#C4A7FF', '#5EEAD4', '#FDA4AF', '#FDE047'],
    },
  },
  terminal: {
    id: 'terminal', label: 'Terminal', blurb: 'High-density quant', scheme: 'dark',
    vars: dark({
      canvas: '5 6 8', panel: '10 12 15', pop: '18 21 26',
      ink: '232 236 240', 'ink-2': '160 168 178', 'ink-3': '104 112 122',
      line: 'rgba(255,255,255,.08)', 'line-strong': 'rgba(255,255,255,.16)',
      accent: '255 176 0', amber: '255 176 0', blue: '86 156 214',
      gain: '0 214 143', loss: '255 90 95',
      shadow: '0 6px 20px rgba(0,0,0,.6)', spec: 'none', 'glass-blur': '0px', 'radius-card': '4px', 'pad-scale': '0.75',
    }),
    chart: {
      bg: '#050608', text: '#A0A8B2', textMuted: '#68707A', grid: 'rgba(255,255,255,0.05)', border: 'rgba(255,255,255,0.12)',
      crosshair: 'rgba(255,176,0,0.55)', crosshairLabel: '#3A2B00', up: '#00D68F', down: '#FF5A5F', upWick: '#00D68F', downWick: '#FF5A5F',
      volUp: 'rgba(0,214,143,0.32)', volDown: 'rgba(255,90,95,0.32)', line: '#FFB000', accent: '#FFB000',
      areaTop: 'rgba(255,176,0,0.22)', areaBottom: 'rgba(255,176,0,0.00)', watermark: 'rgba(255,255,255,0.045)',
      series: ['#FFB000', '#569CD6', '#C792EA', '#4EC9B0', '#F78C6C', '#DCDCAA'],
    },
  },
}

export function applyTheme(id: ThemeId): void {
  const t = THEMES[id]
  const root = document.documentElement
  for (const [k, v] of Object.entries(t.vars)) root.style.setProperty(`--${k}`, v)
  root.dataset.theme = id
  root.style.colorScheme = t.scheme
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', `rgb(${t.vars.canvas.split(' ').join(',')})`)
}

export function readStoredTheme(): ThemeId {
  try {
    const v = localStorage.getItem(THEME_KEY) as ThemeId | null
    if (v && v in THEMES) return v
  } catch { /* ignore */ }
  return DEFAULT_THEME
}

interface ThemeCtx { theme: ThemeId; def: ThemeDef; palette: ChartPalette; setTheme: (t: ThemeId) => void }
const Ctx = createContext<ThemeCtx | null>(null)

/** Apply the stored theme as early as possible (call in main.tsx before render to avoid a flash). */
export function bootTheme(): ThemeId { const id = readStoredTheme(); applyTheme(id); return id }

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, set] = useState<ThemeId>(readStoredTheme)
  useEffect(() => { applyTheme(theme) }, [theme])
  const setTheme = useCallback((t: ThemeId) => {
    set(t)
    try { localStorage.setItem(THEME_KEY, t) } catch { /* ignore */ }
  }, [])
  useEffect(() => {
    const on = (e: StorageEvent) => { if (e.key === THEME_KEY && e.newValue && e.newValue in THEMES) set(e.newValue as ThemeId) }
    window.addEventListener('storage', on); return () => window.removeEventListener('storage', on)
  }, [])
  const value = useMemo<ThemeCtx>(() => ({ theme, def: THEMES[theme], palette: THEMES[theme].chart, setTheme }), [theme, setTheme])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useTheme(): ThemeCtx {
  const v = useContext(Ctx)
  if (!v) throw new Error('useTheme outside ThemeProvider')
  return v
}
/** Palette for lightweight-charts / SVG charts; component must re-apply chart options when this object changes. */
export const useChartPalette = (): ChartPalette => useTheme().palette
