/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        gain: '#00E676', loss: '#FF4D5E', accent: '#38E1FF', ink: '#06080C',
        canvas: '#06080C', panel: '#0B0F17', popover: '#111827',
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      },
      borderRadius: { card: '18px', dense: '14px' },
      height: { bar: '40px' },
      spacing: { bar: '40px', dock: '44px', 'safe-b': 'env(safe-area-inset-bottom)' },
    },
  },
  plugins: [],
}
