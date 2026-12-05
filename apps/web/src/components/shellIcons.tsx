import type { ReactNode, SVGProps } from 'react'

/** Icons used by the v4 shell (nav, sidebar, home). Same stroke style as icons.tsx. */
type P = SVGProps<SVGSVGElement> & { size?: number }
const base = (size: number, children: ReactNode, p: SVGProps<SVGSVGElement>) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...p}>{children}</svg>
)
export const IconHome = ({ size = 18, ...p }: P) => base(size, <><path d="M4 11l8-6.5 8 6.5" /><path d="M6 10v9h12v-9" /><path d="M10 19v-5h4v5" /></>, p)
export const IconPortfolio = ({ size = 18, ...p }: P) => base(size, <><rect x="3.5" y="7.5" width="17" height="12" rx="2.5" /><path d="M9 7.5V6a1.5 1.5 0 011.5-1.5h3A1.5 1.5 0 0115 6v1.5" /><path d="M3.5 12.5h17" /></>, p)
export const IconSidebar = ({ size = 16, ...p }: P) => base(size, <><rect x="3.5" y="4.5" width="17" height="15" rx="3" /><path d="M15 4.5v15" /></>, p)
export const IconDensity = ({ size = 16, ...p }: P) => base(size, <><path d="M5 7h14M5 12h14M5 17h14" /></>, p)
export const IconDensityCompact = ({ size = 16, ...p }: P) => base(size, <><path d="M5 6h14M5 9.5h14M5 13h14M5 16.5h14" /></>, p)
export const IconPin = ({ size = 13, ...p }: P) => base(size, <><path d="M9 4h6l-1 5 3 3v1.5H7V12l3-3z" /><path d="M12 13.5V20" /></>, p)
export const IconGrip = ({ size = 12, ...p }: P) => base(size, <><circle cx="9" cy="6.5" r=".9" fill="currentColor" /><circle cx="15" cy="6.5" r=".9" fill="currentColor" /><circle cx="9" cy="12" r=".9" fill="currentColor" /><circle cx="15" cy="12" r=".9" fill="currentColor" /><circle cx="9" cy="17.5" r=".9" fill="currentColor" /><circle cx="15" cy="17.5" r=".9" fill="currentColor" /></>, p)
export const IconMore = ({ size = 14, ...p }: P) => base(size, <><circle cx="5.5" cy="12" r="1" fill="currentColor" /><circle cx="12" cy="12" r="1" fill="currentColor" /><circle cx="18.5" cy="12" r="1" fill="currentColor" /></>, p)
export const IconUp = ({ size = 14, ...p }: P) => base(size, <><path d="M6 14l6-6 6 6" /></>, p)
export const IconDown = ({ size = 14, ...p }: P) => base(size, <><path d="M6 10l6 6 6-6" /></>, p)
export const IconWatch = ({ size = 18, ...p }: P) => base(size, <><path d="M12 4.5l2.2 4.7 5.1.6-3.8 3.5 1 5.1-4.5-2.6-4.5 2.6 1-5.1-3.8-3.5 5.1-.6z" /></>, p)
