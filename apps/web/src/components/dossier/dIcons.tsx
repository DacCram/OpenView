import type { ReactNode, SVGProps } from 'react'

type P = SVGProps<SVGSVGElement> & { size?: number }
const base = (size: number, children: ReactNode, p: SVGProps<SVGSVGElement>) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...p}>{children}</svg>
)
export const IcChartLine = ({ size = 16, ...p }: P) => base(size, <><path d="M4 4v16h16" /><path d="M8 15l3.5-4 3 2.5L19 8" /></>, p)
export const IcAlert = ({ size = 16, ...p }: P) => base(size, <><path d="M6 16.5V11a6 6 0 1112 0v5.5l1.5 1.5h-15z" /><path d="M10 20.5a2 2 0 004 0" /></>, p)
export const IcCompare = ({ size = 16, ...p }: P) => base(size, <><path d="M4 18V9M10 18V5M16 18v-6M21 18V8" /></>, p)
export const IcStar = ({ size = 16, filled, ...p }: P & { filled?: boolean }) => base(size, <path d="M12 3.8l2.5 5.2 5.7.8-4.1 4 1 5.7L12 16.8 6.9 19.5l1-5.7-4.1-4 5.7-.8z" fill={filled ? 'currentColor' : 'none'} />, p)
export const IcChevDown = ({ size = 14, ...p }: P) => base(size, <path d="M6 9l6 6 6-6" />, p)
export const IcChevUp = ({ size = 14, ...p }: P) => base(size, <path d="M6 15l6-6 6 6" />, p)
export const IcArrowRight = ({ size = 12, ...p }: P) => base(size, <path d="M5 12h14M13 6l6 6-6 6" />, p)
export const IcArrowLeft = ({ size = 12, ...p }: P) => base(size, <path d="M19 12H5M11 6l-6 6 6 6" />, p)
export const IcExternal = ({ size = 12, ...p }: P) => base(size, <><path d="M14 4h6v6" /><path d="M20 4l-9 9" /><path d="M18 14v4.5a1.5 1.5 0 01-1.5 1.5h-11A1.5 1.5 0 014 18.5v-11A1.5 1.5 0 015.5 6H10" /></>, p)
export const IcCheck = ({ size = 14, ...p }: P) => base(size, <path d="M5 12.5l4.5 4.5L19 7.5" />, p)
export const IcX = ({ size = 14, ...p }: P) => base(size, <path d="M6 6l12 12M18 6L6 18" />, p)
export const IcPlus = ({ size = 14, ...p }: P) => base(size, <path d="M12 5v14M5 12h14" />, p)
export const IcTrash = ({ size = 14, ...p }: P) => base(size, <><path d="M4.5 7h15M10 7V4.5h4V7M6.5 7l1 12.5h9l1-12.5" /><path d="M10 11v5M14 11v5" /></>, p)
