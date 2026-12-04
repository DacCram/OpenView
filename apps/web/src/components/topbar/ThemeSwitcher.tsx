import { THEMES, THEME_IDS, useTheme, type ThemeId } from '../../lib/theme'
import { IconCheck } from '../icons'
import { Menu } from './Menu'

/** Mini two-tone preview circle. Colours come from the theme's own vars so each swatch looks the same whichever theme is active. */
export function ThemeSwatch({ id, size = 18 }: { id: ThemeId; size?: number }) {
  const v = THEMES[id].vars
  const rgb = (k: string) => `rgb(${v[k].split(' ').join(',')})`
  let background = `linear-gradient(135deg, ${rgb('canvas')} 0 50%, ${rgb('panel')} 50% 100%)`
  if (id === 'frost') background = `linear-gradient(135deg, rgba(120,90,255,.55), rgba(120,200,255,.6)), ${rgb('canvas')}`
  if (id === 'terminal') background = `linear-gradient(135deg, ${rgb('canvas')} 0 52%, ${rgb('accent')} 52% 100%)`
  if (id === 'obsidian') background = `linear-gradient(135deg, ${rgb('canvas')} 0 50%, ${rgb('pop')} 50% 100%)`
  return (
    <span aria-hidden className="relative inline-block rounded-full shrink-0" style={{ width: size, height: size, background, boxShadow: `inset 0 0 0 1px ${id === 'paper' ? '#CBD2DC' : 'rgba(255,255,255,.22)'}` }}>
      {id !== 'terminal' && <span className="absolute rounded-full" style={{ width: size * 0.26, height: size * 0.26, right: size * 0.2, bottom: size * 0.2, background: rgb('accent') }} />}
      {id === 'frost' && <span className="absolute inset-0 rounded-full" style={{ background: 'linear-gradient(160deg, rgba(255,255,255,.45), rgba(255,255,255,0) 55%)' }} />}
    </span>
  )
}

export function ThemeSwitcher() {
  const { theme, setTheme } = useTheme()
  return (
    <Menu width={232} label="Theme" trigger={({ open }) => (
      <button type="button" aria-label="Theme" aria-expanded={open} title="Theme" className="lift w-7 h-7 rounded-ctl inline-flex items-center justify-center">
        <ThemeSwatch id={theme} size={16} />
      </button>
    )}>
      {(close) => (
        <div className="p-1.5" role="radiogroup" aria-label="Theme">
          <div className="label px-2 pt-1 pb-1.5">Theme</div>
          {THEME_IDS.map((id) => (
            <button key={id} type="button" role="radio" aria-checked={theme === id} onClick={() => { setTheme(id); close() }}
              className={`w-full flex items-center gap-2.5 px-2 py-1.5 rounded-ctl text-left transition-colors duration-120 ${theme === id ? 'bg-hover/[.07]' : 'hover:bg-hover/[.05]'}`}>
              <ThemeSwatch id={id} size={22} />
              <span className="flex-1 min-w-0">
                <span className="block text-sm leading-tight font-medium">{THEMES[id].label}</span>
                <span className="block text-2xs leading-tight text-ink-3">{THEMES[id].blurb}</span>
              </span>
              {theme === id && <IconCheck size={14} className="text-accent shrink-0" />}
            </button>
          ))}
        </div>
      )}
    </Menu>
  )
}
