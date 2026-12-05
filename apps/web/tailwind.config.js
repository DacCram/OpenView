/** @type {import('tailwindcss').Config} */
const v = (name) => `rgb(var(--${name}) / <alpha-value>)`

// OpenView v3 tokens. Every colour is a CSS variable owned by src/lib/theme.tsx (rgb triplets), so all four themes
// (obsidian / paper / frost / terminal) flip without touching components.
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: v('canvas'), panel: v('panel'), pop: v('pop'),
        ink: v('ink'), 'ink-2': v('ink-2'), 'ink-3': v('ink-3'),
        hover: v('hover'),
        accent: v('accent'), gain: v('gain'), loss: v('loss'),
        // amber/blue keep the numeric shades legacy code used (e.g. text-amber-400) mapped to the themed value
        amber: { DEFAULT: v('amber'), 300: v('amber'), 400: v('amber'), 500: v('amber'), 600: v('amber') },
        blue: { DEFAULT: v('blue'), 300: v('blue'), 400: v('blue'), 500: v('blue'), 600: v('blue') },
        line: 'var(--line)', 'line-strong': 'var(--line-strong)',
        // legacy alias for the elevated surface (pre-v3 `bg-popover`)
        popover: v('pop'),
        // legacy light-on-dark utilities (text-white/60, bg-white/5, border-white/10) follow the ink var
        white: v('ink'),
        black: '#000',
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', '"JetBrains Mono"', 'Menlo', 'Consolas', 'monospace'],
      },
      // v4 type scale (px): 11 / 12 / 13 / 15 / 20 / 28 / 44
      fontSize: {
        '2xs': ['0.6875rem', '1rem'],
        t11: ['11px', '16px'], t12: ['12px', '16px'], t13: ['13px', '18px'], t15: ['15px', '22px'],
        t20: ['20px', '26px'], t28: ['28px', '34px'], t44: ['44px', '48px'],
      },
      borderRadius: { card: 'var(--radius-card)', ctl: 'var(--radius-ctl)', dense: '6px' },
      boxShadow: { pop: 'var(--shadow)' },
      height: { bar: '44px' },
      // gutter/section follow the density toggle (see index.css header)
      spacing: { bar: '44px', dock: '44px', 'safe-b': 'env(safe-area-inset-bottom)', gutter: 'var(--gutter)', section: 'var(--gap)' },
      transitionDuration: { 120: '120ms' },
    },
  },
  plugins: [],
}
