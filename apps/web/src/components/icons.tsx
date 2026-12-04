import type { ReactNode, SVGProps } from 'react'

type P = SVGProps<SVGSVGElement> & { size?: number }
const base = (size: number, children: ReactNode, p: SVGProps<SVGSVGElement>) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...p}>{children}</svg>
)
export const IconDashboard = ({ size = 18, ...p }: P) => base(size, <><rect x="3.5" y="3.5" width="7" height="8" rx="2" /><rect x="13.5" y="3.5" width="7" height="5" rx="2" /><rect x="13.5" y="11.5" width="7" height="9" rx="2" /><rect x="3.5" y="14.5" width="7" height="6" rx="2" /></>, p)
export const IconChart = ({ size = 18, ...p }: P) => base(size, <><path d="M4 4v16h16" /><path d="M8 15l3.5-4 3 2.5L19 8" /></>, p)
export const IconScreener = ({ size = 18, ...p }: P) => base(size, <><path d="M4 5h16l-6 7.5V19l-4 1.5v-8z" /></>, p)
export const IconMacro = ({ size = 18, ...p }: P) => base(size, <><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17" /><path d="M12 3.5c2.6 2.4 2.6 14.6 0 17M12 3.5c-2.6 2.4-2.6 14.6 0 17" /></>, p)
export const IconBell = ({ size = 18, ...p }: P) => base(size, <><path d="M6 16.5V11a6 6 0 1112 0v5.5l1.5 1.5h-15z" /><path d="M10 20.5a2 2 0 004 0" /></>, p)
export const IconSearch = ({ size = 16, ...p }: P) => base(size, <><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.2-4.2" /></>, p)
export const IconRefresh = ({ size = 16, ...p }: P) => base(size, <><path d="M20 11a8 8 0 00-14.2-4.5L4 8.5" /><path d="M4 4v4.5h4.5" /><path d="M4 13a8 8 0 0014.2 4.5L20 15.5" /><path d="M20 20v-4.5h-4.5" /></>, p)
export const IconList = ({ size = 18, ...p }: P) => base(size, <><path d="M8.5 6.5H20M8.5 12H20M8.5 17.5H20" /><circle cx="4.5" cy="6.5" r=".8" fill="currentColor" /><circle cx="4.5" cy="12" r=".8" fill="currentColor" /><circle cx="4.5" cy="17.5" r=".8" fill="currentColor" /></>, p)
export const IconBars = ({ size = 18, ...p }: P) => base(size, <><path d="M5 20V12M10 20V6M15 20v-9M20 20V9" /></>, p)
export const IconNews = ({ size = 18, ...p }: P) => base(size, <><rect x="4" y="4.5" width="16" height="15" rx="2.5" /><path d="M8 9h8M8 12.5h8M8 16h5" /></>, p)
export const IconOdds = ({ size = 18, ...p }: P) => base(size, <><circle cx="12" cy="12" r="8.5" /><path d="M12 12V3.5" /><path d="M12 12l6 6" /></>, p)
export const IconLayers = ({ size = 18, ...p }: P) => base(size, <><path d="M12 4l8.5 4.5L12 13 3.5 8.5z" /><path d="M3.5 12.5L12 17l8.5-4.5" /><path d="M3.5 16.5L12 21l8.5-4.5" /></>, p)
export const IconEye = ({ size = 15, ...p }: P) => base(size, <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></>, p)
export const IconEyeOff = ({ size = 15, ...p }: P) => base(size, <><path d="M3 3l18 18" /><path d="M10.3 5.7c.55-.13 1.1-.2 1.7-.2 6 0 9.5 6.5 9.5 6.5a16 16 0 01-3 3.8M6.5 7.2A15 15 0 002.5 12S6 18.5 12 18.5c1.5 0 2.9-.4 4.1-1" /><path d="M9.8 9.8a3 3 0 004.4 4.4" /></>, p)
export const IconTrash = ({ size = 15, ...p }: P) => base(size, <><path d="M4.5 7h15M10 7V4.5h4V7M6.5 7l1 12.5h9l1-12.5" /><path d="M10 11v5M14 11v5" /></>, p)
export const IconX = ({ size = 14, ...p }: P) => base(size, <><path d="M6 6l12 12M18 6L6 18" /></>, p)
export const IconPlus = ({ size = 14, ...p }: P) => base(size, <><path d="M12 5v14M5 12h14" /></>, p)
export const IconChevron = ({ size = 14, ...p }: P) => base(size, <><path d="M9 6l6 6-6 6" /></>, p)
export const IconExternal = ({ size = 12, ...p }: P) => base(size, <><path d="M14 4h6v6" /><path d="M20 4l-9 9" /><path d="M18 14v4.5a1.5 1.5 0 01-1.5 1.5h-11A1.5 1.5 0 014 18.5v-11A1.5 1.5 0 015.5 6H10" /></>, p)
export const IconSpark = ({ size = 14, ...p }: P) => base(size, <><path d="M3 16l5-6 4 3 4-7 5 5" /></>, p)
export const IconPanel = ({ size = 18, ...p }: P) => base(size, <><rect x="3.5" y="4.5" width="17" height="15" rx="3" /><path d="M14.5 4.5v15" /></>, p)
