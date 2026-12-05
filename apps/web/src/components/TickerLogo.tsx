import { useState } from 'react'
import { API_BASE } from '../lib/api'
import { logoUrl } from '../lib/apiV2'

/** Symbols whose logo 404'd (or errored) this session: rows never refetch / flash a broken image. */
const failed = new Set<string>()
/** Symbols whose logo already loaded: skip the fade-in on remount. */
const loaded = new Set<string>()

const key = (s: string) => s.trim().toUpperCase()

/** Bond / commodity / index / crypto ETFs have no logo source (the backend 404s): skip the request and render the monogram directly. */
const NO_LOGO = new Set([
  'TLT', 'IEF', 'SHY', 'HYG', 'LQD', 'VCIT', 'JNK', 'GLD', 'SLV', 'USO',
  'SPY', 'QQQ', 'DIA', 'IWM', 'EFA', 'EWJ', 'SMH', 'ITA', 'IBIT', 'ETHA', 'FBTC', 'GBTC', 'BITO',
])
const SECTOR_ETF = /^XL[A-Z]{1,2}$/
/** Non-US listings (7203.T, SHEL.L, SAP.DE ...): the logo sources only know US tickers, so skip the call that would 404 into the console. */
const FOREIGN_LISTING = /\.(L|T|KS|KQ|DE|PA|AS|MI|MC|SW|HK|SS|SZ|TO|V|AX|SI|F|VI|ST|CO|HE|OL|BR|LS|IR|TW|NS|BO)$/
/** Indices (^GSPC), futures (GC=F), FX (EURUSD=X) and the ETFs above are not companies/crypto: no /api/logo call. */
export const hasLogo = (symbol: string): boolean => {
  const k = key(symbol)
  return !!k && !k.startsWith('^') && !k.endsWith('=F') && !k.endsWith('=X') && !NO_LOGO.has(k) && !SECTOR_ETF.test(k) && !FOREIGN_LISTING.test(k)
}

/** Letters shown in the fallback monogram: base of X-USD crypto pairs, else the cleaned symbol (1-2 chars). */
export function monogramText(symbol: string): string {
  let s = symbol.trim().toUpperCase().replace(/^\^/, '')
  if (/^[A-Z0-9]+-USD[T]?$/.test(s)) s = s.replace(/-USD[T]?$/, '')
  s = s.replace(/[^A-Z0-9]/g, '')
  return s.slice(0, 2) || '?'
}

/** Deterministic hue (0-359) from the symbol. */
export function monogramHue(symbol: string): number {
  let h = 7
  for (const ch of key(symbol)) h = (h * 33 + ch.charCodeAt(0)) >>> 0
  return h % 360
}

/** Crisp bespoke SVG monogram: perfectly circular, theme-aware muted hue (lightness switches via CSS on html[data-theme]). */
function Monogram({ symbol, size }: { symbol: string; size: number }) {
  const t = monogramText(symbol)
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden style={{ ['--h' as string]: monogramHue(symbol), display: 'block' }}>
      <circle cx="50" cy="50" r="50" className="mono-bg" />
      <text x="50" y="50" dy=".35em" textAnchor="middle" className="mono-fg" fontFamily="Inter, ui-sans-serif, system-ui, sans-serif" fontWeight="600"
        fontSize={t.length === 1 ? 46 : 40} letterSpacing="-1.5" style={{ fontKerning: 'none' }}>{t}</text>
    </svg>
  )
}

/**
 * Full-bleed circular company logo. Backend `/api/logo/{symbol}` returns normalised opaque squares, so the image fills the circle.
 * 404 / error => deterministic SVG monogram (remembered per session). The ONLY way to render a company/issuer/crypto logo.
 */
export function TickerLogo(props: { symbol: string; name?: string | null; size?: number; className?: string }) {
  return <LogoInner key={key(props.symbol)} {...props} />
}

function LogoInner({ symbol, name, size = 32, className = '' }: { symbol: string; name?: string | null; size?: number; className?: string }) {
  const k = key(symbol)
  const [bad, setBad] = useState(() => failed.has(k) || !hasLogo(k))
  const [ok, setOk] = useState(() => loaded.has(k))
  const showImg = !bad && !!k
  return (
    <span className={`logo-ring relative inline-block rounded-full overflow-hidden shrink-0 align-middle select-none ${className}`}
      style={{ width: size, height: size, background: 'rgb(var(--panel))' }} role="img" aria-label={name || symbol}>
      {(!ok || !showImg) && <span className="absolute inset-0 block"><Monogram symbol={symbol} size={size} /></span>}
      {showImg && (
        <img src={logoUrl(k, API_BASE)} alt="" loading="lazy" decoding="async" draggable={false}
          className="absolute inset-0 w-full h-full object-cover scale-[1.04]"
          style={{ opacity: ok ? 1 : 0, transition: 'opacity .15s' }}
          onLoad={(e) => { if (e.currentTarget.naturalWidth > 0) { loaded.add(k); setOk(true) } else { failed.add(k); setBad(true) } }}
          onError={() => { failed.add(k); setBad(true) }} />
      )}
    </span>
  )
}

export default TickerLogo
