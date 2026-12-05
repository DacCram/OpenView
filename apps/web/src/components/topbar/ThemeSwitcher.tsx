import { setDensity, useDensity } from '../../lib/density'
import { THEMES, THEME_IDS, useTheme, type ThemeId } from '../../lib/theme'
import { IconCheck } from '../icons'
import { Menu } from './Menu'

/** Flat two-tone preview (page + surface, accent dot). Colours come from each theme's own vars so a swatch looks the same whichever theme is active. */
export function ThemeSwatch({ id, size = 18 }: { id: ThemeId; size?: number }) {
  const v = THEMES[id].vars
  const rgb = (k: string) => `rgb(${v[k].split(' ').join(',')})`
  return (
    <span aria-hidden className="relative inline-block rounded-full shrink-0 overflow-hidden"
      style={{ width: size, height: size, background: `linear-gradient(135deg, ${rgb('canvas')} 0 50%, ${rgb('panel')} 50% 100%)`, boxShadow: `inset 0 0 0 1px ${id === 'paper' ? '#CBD2DC' : 'rgba(255,255,255,.22)'}` }}>
      <span className="absolute rounded-full" style={{ width: size * 0.28, height: size * 0.28, right: size * 0.2, bottom: size * 0.2, background: rgb('accent') }} />
    </span>
  )
}

export function ThemeSwitcher() {
  const { theme, setTheme } = useTheme()
  const density = useDensity()
  return (
    <Menu width={248} label="Theme" trigger={({ open }) => (
      <button type="button" aria-label="Theme" aria-expanded={open} title="Theme" className="lift w-7 h-7 rounded-ctl inline-flex items-center justify-center">
        <ThemeSwatch id={theme} size={16} />
      </button>
    )}>
      {(close) => (
        <div className="p-2" role="radiogroup" aria-label="Theme">
          <div className="px-2 pt-1.5 pb-2 text-t12 font-medium text-ink-2">Theme</div>
          {THEME_IDS.map((id) => (
            <button key={id} type="button" role="radio" aria-checked={theme === id} onClick={() => { setTheme(id); close() }}
              className={`w-full flex items-center gap-3 px-2 py-2 rounded-ctl text-left transition-colors duration-120 ${theme === id ? 'bg-hover/[.07]' : 'hover:bg-hover/[.05]'}`}>
              <ThemeSwatch id={id} size={22} />
              <span className="flex-1 min-w-0">
                <span className="block text-t13 leading-tight font-medium">{THEMES[id].label}</span>
                <span className="block text-t11 leading-tight text-ink-3">{THEMES[id].blurb}</span>
              </span>
              {theme === id && <IconCheck size={14} className="text-accent shrink-0" />}
            </button>
          ))}
          <div className="mt-1 border-t border-line px-2 pt-3 pb-2" role="radiogroup" aria-label="Density">
            <div className="text-t12 font-medium text-ink-2 mb-2">Density</div>
            <div className="seg w-full">
              {(['comfortable', 'compact'] as const).map((d) => (
                <button key={d} type="button" role="radio" aria-checked={density === d} onClick={() => setDensity(d)}
                  className={`seg-btn flex-1 capitalize ${density === d ? 'bg-hover/[.10] rounded-ctl' : ''}`} aria-pressed={density === d}>{d}</button>
              ))}
            </div>
            <div className="text-t11 text-ink-3 mt-2">Shift D switches density.</div>
          </div>
        </div>
      )}
    </Menu>
  )
}
